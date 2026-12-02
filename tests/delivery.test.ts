import {describe, expect, it} from 'vitest';

import {checkBasket, checkCheckout, MAX_LINES, MAX_QUANTITY, NEXT_STEP, parseOutcode, parsePostcode, STATUS_FROM, takingOrders} from '../src/lib/delivery';

/** Delivery rules shared by `/order/`, the dashboard and the Site API (`src/lib/delivery.ts`). */
describe('delivery rules', () => {
  it('reads UK postcodes in any spacing and case', () => {
    expect(parsePostcode('bs2 8qp')).toEqual({postcode: 'BS2 8QP', outcode: 'BS2'});
    expect(parsePostcode('BS168QP')).toEqual({postcode: 'BS16 8QP', outcode: 'BS16'});
    expect(parsePostcode(' sw1a 1aa ')).toEqual({postcode: 'SW1A 1AA', outcode: 'SW1A'});
    expect(parsePostcode('BS2')).toBeNull();
    expect(parsePostcode('12345')).toBeNull();
    expect(parseOutcode('bs 16')).toBe('BS16');
    expect(parseOutcode('BS2 8QP')).toBeNull();
  });

  it('checks delivery details field by field, in words', () => {
    const ok = checkCheckout({name: ' Ada ', phone: '07700 900123', address1: '1 Picton St', address2: '', postcode: 'bs6 5qa', notes: ''});
    expect(ok).toEqual({
      ok: true,
      value: {name: 'Ada', phone: '07700 900123', address1: '1 Picton St', address2: '', postcode: 'BS6 5QA', outcode: 'BS6', notes: ''},
    });
    const bad = checkCheckout({name: '', phone: 'abc', address1: '', postcode: 'nowhere', notes: 'x'.repeat(301)});
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fields).sort()).toEqual(['address1', 'name', 'notes', 'phone', 'postcode']);
  });

  it('bounds the basket', () => {
    expect(checkBasket([{id: 1, quantity: 2}])).toEqual({ok: true, value: [{id: 1, quantity: 2}]});
    expect(checkBasket([]).ok).toBe(false);
    expect(checkBasket('nope').ok).toBe(false);
    expect(checkBasket([{id: 1, quantity: MAX_QUANTITY + 1}]).ok).toBe(false);
    expect(checkBasket([{id: 1, quantity: 0}]).ok).toBe(false);
    expect(checkBasket([{id: 1, quantity: 1.5}]).ok).toBe(false);
    expect(checkBasket([{id: 1, quantity: 1}, {id: 1, quantity: 1}]).ok).toBe(false);
    expect(checkBasket([{id: '1', quantity: 1}]).ok).toBe(false);
    expect(checkBasket(Array.from({length: MAX_LINES + 1}, (_, i) => ({id: i + 1, quantity: 1}))).ok).toBe(false);
  });

  it('takes orders from opening to last orders, London time', () => {
    // Friday 6 November 2026 (GMT): dinner 17:30 – last table 21:30 in OPENING_HOURS.
    expect(takingOrders(new Date('2026-11-06T17:29:00Z'))).toBe(false);
    expect(takingOrders(new Date('2026-11-06T17:30:00Z'))).toBe(true);
    expect(takingOrders(new Date('2026-11-06T21:30:00Z'))).toBe(true);
    expect(takingOrders(new Date('2026-11-06T21:31:00Z'))).toBe(false);
    // Monday: closed all day.
    expect(takingOrders(new Date('2026-11-09T19:00:00Z'))).toBe(false);
    // Summer time: Friday 3 July 2026, 18:00 London is 17:00 UTC.
    expect(takingOrders(new Date('2026-07-03T17:00:00Z'))).toBe(true);
  });

  it('only moves an order forward, one step at a time', () => {
    expect(STATUS_FROM.accepted).toEqual(['placed']);
    expect(STATUS_FROM.on_the_way).toEqual(['accepted']);
    expect(STATUS_FROM.delivered).toEqual(['on_the_way']);
    // Once it's out of the door it can't be cancelled from the dashboard.
    expect(STATUS_FROM.cancelled).not.toContain('on_the_way');
    for (const [from, step] of Object.entries(NEXT_STEP)) {
      expect(STATUS_FROM[step!.status as keyof typeof STATUS_FROM]).toContain(from);
    }
  });
});
