/**
 * Delivery rules, ONCE, for the order page (`/order/`), the tracking page,
 * the dashboard and the Site API (`src/server/routes/orders.ts`,
 * `delivery.ts`). Browser-safe and pure: no server imports, `now` is always
 * passed in so tests can pin the clock.
 *
 * Orders are paid in cash on delivery. We take them while the kitchen is
 * open: from a sitting's opening time to its last table
 * (`OPENING_HOURS` in `src/lib/booking.ts`).
 */

import {isPhone, LIMITS, londonMinutes, OPENING_HOURS, TIME_ZONE} from './booking';

/** Different dishes on one order. */
export const MAX_LINES = 30;
/** Of one dish on one order. */
export const MAX_QUANTITY = 20;

export const ORDER_LIMITS = {name: LIMITS.name, phone: LIMITS.phone, address: 120, notes: 300} as const;

export type OrderStatus = 'placed' | 'accepted' | 'on_the_way' | 'delivered' | 'cancelled';
export const ORDER_STATUSES: OrderStatus[] = ['placed', 'accepted', 'on_the_way', 'delivered', 'cancelled'];
/** Orders the kitchen still has to deal with. */
export const ACTIVE_STATUSES: OrderStatus[] = ['placed', 'accepted', 'on_the_way'];

/** What the customer reads. */
export const STATUS_TEXT: Record<OrderStatus, string> = {
  placed: 'Received: waiting for the kitchen',
  accepted: 'Being cooked',
  on_the_way: 'On its way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** What staff read in the dashboard. */
export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: 'New',
  accepted: 'Cooking',
  on_the_way: 'On the way',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/**
 * The moves staff may make: each status may only come from these. One
 * conditional update on the server enforces it, so two people pressing at
 * once can't move an order twice.
 */
export const STATUS_FROM: Record<Exclude<OrderStatus, 'placed'>, OrderStatus[]> = {
  accepted: ['placed'],
  on_the_way: ['accepted'],
  delivered: ['on_the_way'],
  cancelled: ['placed', 'accepted'],
};

/** The next step for an order, as the dashboard's main button offers it. */
export const NEXT_STEP: Partial<Record<OrderStatus, {status: OrderStatus; label: string; pending: string}>> = {
  placed: {status: 'accepted', label: 'Accept', pending: 'Accepting…'},
  accepted: {status: 'on_the_way', label: 'Send out', pending: 'Sending out…'},
  on_the_way: {status: 'delivered', label: 'Delivered', pending: 'Saving…'},
};

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The London weekday (0 = Sunday) of an instant. */
function londonWeekday(now: Date): number {
  const name = new Intl.DateTimeFormat('en-GB', {timeZone: TIME_ZONE, weekday: 'short'}).format(now);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

/** True while the kitchen takes delivery orders: a sitting's opening time to its last table. */
export function takingOrders(now: Date): boolean {
  const minutes = londonMinutes(now);
  return (OPENING_HOURS[londonWeekday(now)] ?? []).some(s => minutes >= minutesOf(s.open) && minutes <= minutesOf(s.last));
}

// -------------------------------------------------------------- postcodes --

const POSTCODE_RE = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/;
const OUTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?$/;

/** `bs2 8qp` → `{postcode: 'BS2 8QP', outcode: 'BS2'}`, or null when it isn't a UK postcode. */
export function parsePostcode(value: string): {postcode: string; outcode: string} | null {
  const compact = value.toUpperCase().replace(/\s+/g, '');
  const match = POSTCODE_RE.exec(compact);
  return match ? {postcode: `${match[1]} ${match[2]}`, outcode: match[1]} : null;
}

/** A postcode district on its own: `bs16` → `BS16`, or null. */
export function parseOutcode(value: string): string | null {
  const compact = value.toUpperCase().replace(/\s+/g, '');
  return OUTCODE_RE.test(compact) ? compact : null;
}

// --------------------------------------------------------------- checkout --

export interface CheckoutInput {
  name: string;
  phone: string;
  address1: string;
  address2: string;
  postcode: string;
  outcode: string;
  notes: string;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * The delivery details. Returns the cleaned input, or the problems by field
 * in words that say how to fix them. Whether we deliver to that postcode is
 * checked on the server, against the delivery areas.
 */
export function checkCheckout(raw: Record<string, unknown>): {ok: true; value: CheckoutInput} | {ok: false; fields: Record<string, string>} {
  const fields: Record<string, string> = {};
  const name = str(raw.name);
  const phone = str(raw.phone);
  const address1 = str(raw.address1);
  const address2 = str(raw.address2);
  const notes = str(raw.notes);
  const postcode = parsePostcode(str(raw.postcode));

  if (!name) fields.name = 'Enter the name for the order.';
  else if (name.length > ORDER_LIMITS.name) fields.name = `Use at most ${ORDER_LIMITS.name} characters.`;
  if (!phone) fields.phone = 'Enter a phone number so the driver can reach you.';
  else if (!isPhone(phone)) fields.phone = 'Use digits, spaces and + only, like 07700 900123.';
  if (!address1) fields.address1 = 'Enter the house number and street.';
  else if (address1.length > ORDER_LIMITS.address) fields.address1 = `Use at most ${ORDER_LIMITS.address} characters.`;
  if (address2.length > ORDER_LIMITS.address) fields.address2 = `Use at most ${ORDER_LIMITS.address} characters.`;
  if (!str(raw.postcode)) fields.postcode = 'Enter your postcode.';
  else if (!postcode) fields.postcode = 'Enter a full UK postcode, like BS2 8QP.';
  if (notes.length > ORDER_LIMITS.notes) fields.notes = `Use at most ${ORDER_LIMITS.notes} characters.`;

  if (Object.keys(fields).length || !postcode) return {ok: false, fields};
  return {ok: true, value: {name, phone, address1, address2, notes, postcode: postcode.postcode, outcode: postcode.outcode}};
}

export interface BasketLine {
  id: number;
  quantity: number;
}

/** The basket as sent: 1 to `MAX_LINES` different dishes, each 1 to `MAX_QUANTITY`. */
export function checkBasket(raw: unknown): {ok: true; value: BasketLine[]} | {ok: false; message: string} {
  if (!Array.isArray(raw) || raw.length === 0) return {ok: false, message: 'Your basket is empty. Add a dish first.'};
  if (raw.length > MAX_LINES) return {ok: false, message: `An order takes up to ${MAX_LINES} different dishes.`};
  const seen = new Set<number>();
  const lines: BasketLine[] = [];
  for (const entry of raw) {
    const {id, quantity} = (entry ?? {}) as {id?: unknown; quantity?: unknown};
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || seen.has(id)) {
      return {ok: false, message: 'Your basket has a dish we don’t recognise. Refresh the page and try again.'};
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return {ok: false, message: `Order between 1 and ${MAX_QUANTITY} of each dish.`};
    }
    seen.add(id);
    lines.push({id, quantity});
  }
  return {ok: true, value: lines};
}
