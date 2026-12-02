import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';

import {app} from '../../src/server/app';
import {Browser, configureEnv, DATABASE_URL, db, resetDatabase, signedIn, userId} from './support/harness';

/**
 * Delivery orders against a real Postgres: guests and members order, a
 * double click places ONE order, prices come from the database, members see
 * only their own orders, and only holders of the delivery codenames (the
 * seeded `admin` role) see the kitchen's list and edit the menu.
 */

/** Friday 6 November 2026, 19:00 London: the kitchen is taking orders. */
const OPEN = new Date('2026-11-06T19:00:00Z');

async function makeAdmin(email: string) {
  const id = await userId(email);
  const admin = await db.role.findUniqueOrThrow({where: {slug: 'admin'}, select: {id: true}});
  await db.userRole.deleteMany({where: {userId: id}});
  await db.userRole.create({data: {userId: id, roleId: admin.id}});
}

async function seedMenu() {
  const mains = await db.menuCategory.create({data: {name: 'Mains'}, select: {id: true}});
  const chicken = await db.menuItem.create({data: {categoryId: mains.id, name: 'Chicken', priceCents: 2100}, select: {id: true}});
  const hake = await db.menuItem.create({data: {categoryId: mains.id, name: 'Hake', priceCents: 2400, available: false}, select: {id: true}});
  await db.deliveryArea.create({data: {outcode: 'BS2', feeCents: 250, minOrderCents: 1500}});
  return {chicken: chicken.id, hake: hake.id};
}

const details = {name: 'Ada Lovelace', phone: '07700 900123', address1: '1 Picton Street', address2: '', postcode: 'bs2 8qp', notes: ''};

describe.skipIf(!DATABASE_URL)('delivery orders (integration, real Postgres)', () => {
  beforeAll(configureEnv);
  beforeEach(async () => {
    await resetDatabase();
    vi.useFakeTimers({toFake: ['Date']});
    vi.setSystemTime(OPEN);
  });
  afterEach(() => vi.useRealTimers());
  afterAll(() => db.$disconnect());

  it('places a guest order once, priced on the server, and tracks it by its private link', async () => {
    const {chicken} = await seedMenu();
    const guest = new Browser(app);
    const body = {...details, items: [{id: chicken, quantity: 2}], expectedTotalCents: 4450};
    const key = {'idempotency-key': 'attempt-0000000000000001'};

    // A double click: the same key twice at once makes ONE order, the same answer.
    const [a, b] = await Promise.all([guest.request('POST', '/site-api/orders', body, key), guest.request('POST', '/site-api/orders', body, key)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((a.json.order as {reference: string}).reference).toBe((b.json.order as {reference: string}).reference);
    expect(a.json.trackingToken).toBe(b.json.trackingToken);
    expect(await db.deliveryOrder.count()).toBe(1);
    const order = a.json.order as {totalCents: number; deliveryFeeCents: number};
    expect([order.totalCents, order.deliveryFeeCents]).toEqual([4450, 250]);
    // The customer's view carries no name, phone or street.
    expect(a.json.order).not.toHaveProperty('phone');
    expect(a.json.order).not.toHaveProperty('address1');

    const tracked = await guest.get(`/site-api/orders/track?t=${a.json.trackingToken as string}`);
    expect(tracked.status).toBe(200);
    expect((tracked.json.order as {status: string; outcode: string}).outcode).toBe('BS2');
    expect((await guest.get(`/site-api/orders/track?t=${'x'.repeat(43)}`)).status).toBe(404);

    // A changed price is shown before it is charged.
    const stale = await guest.request('POST', '/site-api/orders', {...body, expectedTotalCents: 999}, {'idempotency-key': 'attempt-0000000000000002'});
    expect(stale.status).toBe(409);
    expect(stale.json.error).toBe('price_changed');

    // Cancel by link while still waiting; not once the kitchen has it.
    expect((await guest.post('/site-api/orders/track/cancel', {t: a.json.trackingToken})).status).toBe(200);
    expect((await guest.post('/site-api/orders/track/cancel', {t: a.json.trackingToken})).status).toBe(409);
  });

  it('refuses what it should, in words', async () => {
    const {chicken, hake} = await seedMenu();
    const guest = new Browser(app, '203.0.113.31');
    const send = (over: Record<string, unknown>, n: number) =>
      guest.request('POST', '/site-api/orders', {...details, items: [{id: chicken, quantity: 1}], ...over}, {'idempotency-key': `attempt-refuse-${String(n).padStart(8, '0')}`});

    expect((await guest.request('POST', '/site-api/orders', {...details, items: [{id: chicken, quantity: 1}]})).status).toBe(400); // no key
    const outside = await send({postcode: 'BS9 1AA'}, 1);
    expect(outside.status).toBe(422);
    expect(outside.json.fields).toHaveProperty('postcode');
    expect((await send({items: [{id: hake, quantity: 1}]}, 2)).json.error).toBe('sold_out');
    await db.deliveryArea.update({where: {outcode: 'BS2'}, data: {minOrderCents: 5000}});
    expect((await send({}, 3)).json.error).toBe('below_minimum');
  });

  it('shows members their own orders only, and staff everyone’s', async () => {
    const {chicken} = await seedMenu();
    const ada = await signedIn(app, 'ada@example.com');
    const bob = await signedIn(app, 'bob@example.com', undefined, '203.0.113.20');
    const placed = await ada.request('POST', '/site-api/orders', {...details, items: [{id: chicken, quantity: 1}]}, {'idempotency-key': 'attempt-ada-00000001'});
    expect(placed.status).toBe(201);
    const id = (placed.json.order as {id: number}).id;

    expect(((await ada.get('/site-api/orders/mine?before=')).json.orders as unknown[]).length).toBe(1);
    expect(((await bob.get('/site-api/orders/mine?before=')).json.orders as unknown[]).length).toBe(0);
    expect((await bob.post(`/site-api/orders/mine/${id}/cancel`)).status).toBe(409);
    expect((await bob.get('/site-api/orders/manage?view=active&before=')).status).toBe(403);
    expect((await bob.request('PATCH', `/site-api/orders/manage/${id}`, {status: 'accepted'})).status).toBe(403);
    expect((await bob.post('/site-api/delivery/manage/areas', {outcode: 'BS3', feeCents: 0, minOrderCents: 0})).status).toBe(403);
    expect((await new Browser(app).get('/site-api/orders/manage?view=active&before=')).status).toBe(401);

    await makeAdmin('bob@example.com');
    const active = await bob.get('/site-api/orders/manage?view=active&before=');
    expect((active.json.orders as {phone: string}[])[0]!.phone).toBe('07700 900123');
    expect((await bob.request('PATCH', `/site-api/orders/manage/${id}`, {status: 'delivered'})).status).toBe(409); // skips a step
    expect((await bob.request('PATCH', `/site-api/orders/manage/${id}`, {status: 'accepted'})).status).toBe(200);
    expect((await bob.request('PATCH', `/site-api/orders/manage/999999`, {status: 'accepted'})).status).toBe(404);
    // The kitchen has it: the customer can no longer cancel online.
    expect((await ada.post(`/site-api/orders/mine/${id}/cancel`)).status).toBe(409);

    expect((await bob.post('/site-api/delivery/manage/areas', {outcode: 'bs3', feeCents: 300, minOrderCents: 1500})).status).toBe(201);
    expect((await bob.post('/site-api/delivery/manage/areas', {outcode: 'BS3', feeCents: 300, minOrderCents: 1500})).status).toBe(409);
  });
});
