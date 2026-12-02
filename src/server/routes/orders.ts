import {Hono} from 'hono';
import {validator} from 'hono/validator';

import {formatPrice} from '../../lib/booking';
import {
  ACTIVE_STATUSES,
  type BasketLine,
  checkBasket,
  checkCheckout,
  type CheckoutInput,
  MAX_LINES,
  ORDER_STATUSES,
  type OrderStatus,
  STATUS_FROM,
  takingOrders,
} from '../../lib/delivery';
import type {OrdersPage, OwnOrder, StaffOrder} from '../../lib/types';
import {sha256Hex, toBase64Url, utf8} from '../../platform/auth/encoding';
import {hmacKey} from '../../platform/auth/keys';
import {problem, requireAuth, requirePermission, withAuthCore, withDb, withViewer} from '../../platform/guards';
import {requesterHash, tooManyRecent} from '../abuse';
import {isUniqueViolation} from '../db-errors';
import {PERMISSIONS} from '../permissions';

/**
 * Delivery orders (tables `delivery_orders`, `delivery_order_lines`), paid in cash on delivery.
 * Menu and areas: `routes/delivery.ts`. Rules: `src/lib/delivery.ts`.
 *
 * Public:
 *   POST /site-api/orders                 place an order (guest or signed in), with an `idempotency-key` header
 *   GET  /site-api/orders/track?t=        one order, by its private tracking link
 *   POST /site-api/orders/track/cancel    {t} cancel it while the kitchen hasn't started
 *
 * Signed in, their own orders (`userId`):
 *   GET  /site-api/orders/mine?before=
 *   POST /site-api/orders/mine/:id/cancel
 *
 * Holders of `site:order:manage` (`/dashboard/orders`):
 *   GET   /site-api/orders/manage?view=active|past&before=
 *   PATCH /site-api/orders/manage/:id {status}
 *
 * Money: every price comes from the database when the order is placed, never
 * from the browser; the browser's total is only compared, so a price changed
 * meanwhile is shown to the customer before they order (409 `price_changed`).
 *
 * Once: the browser sends one key per attempt (same on every retry), stored
 * as `request_key` (unique). A repeat answers with the order already placed.
 *
 * Tracking link: `/order/track/?t=<token>`. The token is an HMAC of the
 * request key (so a repeat can answer with the same link); only its SHA-256
 * is stored, and the page it opens shows no name, phone or street.
 */

const PAGE_SIZE = 20;
/** Active orders at once: far more than a kitchen holds; bounds the read. */
const ACTIVE_LIMIT = 100;
/** Orders per sender (IP hash) per hour. */
const HOURLY_LIMIT = 5;
const PAST = ['delivered', 'cancelled'];

const lineSelect = {id: true, name: true, unitPriceCents: true, quantity: true} as const;
const ownSelect = {
  id: true,
  reference: true,
  status: true,
  postcode: true,
  subtotalCents: true,
  deliveryFeeCents: true,
  totalCents: true,
  createdAt: true,
  lines: {select: lineSelect, orderBy: {id: 'asc' as const}, take: MAX_LINES},
} as const;
const staffSelect = {...ownSelect, name: true, phone: true, address1: true, address2: true, notes: true} as const;

type OwnRow = {
  id: number;
  reference: string;
  status: string;
  postcode: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  createdAt: Date;
  lines: {id: number; name: string; unitPriceCents: number; quantity: number}[];
};
type StaffRow = OwnRow & {name: string; phone: string; address1: string; address2: string; notes: string};

const toOwn = (row: OwnRow): OwnOrder => ({
  id: row.id,
  reference: row.reference,
  status: row.status,
  outcode: row.postcode.split(' ')[0],
  subtotalCents: row.subtotalCents,
  deliveryFeeCents: row.deliveryFeeCents,
  totalCents: row.totalCents,
  createdAt: row.createdAt.toISOString(),
  lines: row.lines.map(line => ({id: line.id, name: line.name, unitPriceCents: line.unitPriceCents, quantity: line.quantity})),
});

const toStaff = (row: StaffRow): StaffOrder => ({
  ...toOwn(row),
  name: row.name,
  phone: row.phone,
  address1: row.address1,
  address2: row.address2,
  postcode: row.postcode,
  notes: row.notes,
});

const cursorOf = (value: unknown) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
};
const idOf = (value: string) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** `FD-` + 6 characters with no look-alikes (0/O, 1/I/L), from WebCrypto. */
function newReference(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `FD-${Array.from(bytes, b => alphabet[b % alphabet.length]).join('')}`;
}

/** The tracking token for an order's request key: the same key always gives the same link. */
async function trackingToken(secret: string, requestKey: string): Promise<string> {
  const key = await hmacKey(secret, 'subject-hash');
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(`order-track:${requestKey}`))));
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const KEY_RE = /^[A-Za-z0-9_-]{16,100}$/;

type PlaceInput = CheckoutInput & {items: BasketLine[]; expectedTotalCents: number | null};

const placeBody = validator('json', (value, c) => {
  const raw = (value ?? {}) as Record<string, unknown>;
  const checked = checkCheckout(raw);
  if (!checked.ok) return c.json({...problem('invalid_input', 'Some details need another look.'), fields: checked.fields}, 422);
  const basket = checkBasket(raw.items);
  if (!basket.ok) return c.json(problem('invalid_basket', basket.message), 422);
  const expected = raw.expectedTotalCents;
  const input: PlaceInput = {
    ...checked.value,
    items: basket.value,
    expectedTotalCents: typeof expected === 'number' && Number.isSafeInteger(expected) ? expected : null,
  };
  return input;
});

const tokenQuery = validator('query', (value, c) => {
  const t = typeof value.t === 'string' ? value.t : '';
  if (!TOKEN_RE.test(t)) return c.json(problem('not_found', 'We can’t find that order. Check the link, or call us.'), 404);
  return {t};
});
const tokenBody = validator('json', (value, c) => {
  const t = (value as {t?: unknown})?.t;
  if (typeof t !== 'string' || !TOKEN_RE.test(t)) return c.json(problem('not_found', 'We can’t find that order.'), 404);
  return {t};
});

const statusBody = validator('json', (value, c) => {
  const status = (value as {status?: unknown})?.status;
  if (typeof status !== 'string' || status === 'placed' || !(ORDER_STATUSES as string[]).includes(status)) {
    return c.json(problem('invalid_input', 'Status is accepted, on_the_way, delivered or cancelled.'), 422);
  }
  return {status: status as Exclude<OrderStatus, 'placed'>};
});

const manageQuery = validator('query', value => ({
  view: value.view === 'past' ? 'past' : 'active',
  before: typeof value.before === 'string' ? value.before : '',
}));
const pageQuery = validator('query', value => ({before: typeof value.before === 'string' ? value.before : ''}));

const MANAGE = PERMISSIONS.ORDER_MANAGE;
const TOO_LATE = 'The kitchen has already started on this order, so it can’t be cancelled online. Call us.';

export const orderRoutes = new Hono()
  // ---- public ---------------------------------------------------------------
  .post('/', placeBody, withViewer, withAuthCore, async c => {
    const input = c.req.valid('json');
    const db = c.var.db;
    const key = c.req.header('idempotency-key') ?? '';
    if (!KEY_RE.test(key)) return c.json(problem('key_required', 'Something went wrong. Refresh the page and try again.'), 400);
    if (!takingOrders(new Date())) {
      return c.json(problem('closed', 'The kitchen isn’t taking delivery orders right now. Have a look at our opening hours.'), 409);
    }

    const userId = c.var.viewer.state === 'user' ? c.var.viewer.id : null;
    // Scoped to who sends it: one person's key can never reach another's order.
    const requestKey = await sha256Hex(`${userId ? `user:${userId}` : 'guest'}:${key}`);
    const ipHash = await requesterHash(c, c.var.secret);
    const token = await trackingToken(c.var.secret, requestKey);
    const placed = (row: OwnRow, status: 200 | 201) =>
      c.json({order: toOwn(row), trackingToken: token, message: 'Thank you. The kitchen has your order: pay the driver when it arrives.'}, status);

    // One round trip: a repeat of this attempt, the sender's recent orders, the dishes, the area.
    const [repeat, busy, dishes, area] = await Promise.all([
      db.deliveryOrder.findUnique({where: {requestKey}, select: ownSelect}),
      tooManyRecent(db, 'order', ipHash, HOURLY_LIMIT),
      db.menuItem.findMany({
        where: {id: {in: input.items.map(line => line.id)}},
        select: {id: true, name: true, priceCents: true, available: true},
        take: MAX_LINES,
      }),
      db.deliveryArea.findUnique({where: {outcode: input.outcode}, select: {active: true, feeCents: true, minOrderCents: true}}),
    ]);
    if (repeat) return placed(repeat, 200);
    if (busy) return c.json(problem('too_many', 'That’s a lot of orders in an hour. Call us and we’ll sort it out.'), 429);

    if (!area?.active) {
      return c.json(
        {
          ...problem('outside_area', 'We don’t deliver there yet.'),
          fields: {postcode: `Sorry, we don’t deliver to ${input.outcode} yet. The areas we cover are listed beside the form.`},
        },
        422
      );
    }
    const byId = new Map(dishes.map(dish => [dish.id, dish]));
    if (input.items.some(line => !byId.has(line.id))) {
      return c.json(problem('menu_changed', 'The menu changed while you were choosing. We’ve refreshed it: check your basket.'), 409);
    }
    const soldOut = input.items.map(line => byId.get(line.id)!).filter(dish => !dish.available);
    if (soldOut.length) {
      return c.json(
        {
          ...problem('sold_out', `${soldOut.map(dish => dish.name).join(', ')} just sold out. Take ${soldOut.length === 1 ? 'it' : 'them'} out of your basket to carry on.`),
          soldOut: soldOut.map(dish => dish.id),
        },
        409
      );
    }

    const lines = input.items.map(line => {
      const dish = byId.get(line.id)!;
      return {menuItemId: dish.id, name: dish.name, unitPriceCents: dish.priceCents, quantity: line.quantity};
    });
    const subtotalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
    if (subtotalCents < area.minOrderCents) {
      return c.json(
        problem(
          'below_minimum',
          `The minimum order for ${input.outcode} is ${formatPrice(area.minOrderCents)}. Add ${formatPrice(area.minOrderCents - subtotalCents)} more.`
        ),
        422
      );
    }
    const totalCents = subtotalCents + area.feeCents;
    if (input.expectedTotalCents !== null && input.expectedTotalCents !== totalCents) {
      return c.json(
        {...problem('price_changed', `Prices changed while you were choosing. Your new total is ${formatPrice(totalCents)}: check it and order again.`), totalCents},
        409
      );
    }

    const data = {
      status: 'placed',
      name: input.name,
      phone: input.phone,
      address1: input.address1,
      address2: input.address2,
      postcode: input.postcode,
      notes: input.notes,
      subtotalCents,
      deliveryFeeCents: area.feeCents,
      totalCents,
      userId,
      trackingHash: await sha256Hex(token),
      requestKey,
      ipHash,
      lines: {create: lines},
    };
    // The order and its lines are one statement. A reference collision is ~1 in 10^8: try once more.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const row = await db.deliveryOrder.create({data: {...data, reference: newReference()}, select: ownSelect});
        return placed(row, 201);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // The same attempt landed meanwhile (a double click, a retry after a lost answer): answer with it.
        const landed = await db.deliveryOrder.findUnique({where: {requestKey}, select: ownSelect});
        if (landed) return placed(landed, 200);
        if (attempt === 1) throw err;
      }
    }
    return c.json(problem('internal_error', 'Something went wrong.'), 500);
  })

  .get('/track', tokenQuery, withDb, async c => {
    const trackingHash = await sha256Hex(c.req.valid('query').t);
    const row = await c.var.db.deliveryOrder.findUnique({where: {trackingHash}, select: ownSelect});
    c.header('Cache-Control', 'private, no-store');
    if (!row) return c.json(problem('not_found', 'We can’t find that order. Check the link, or call us.'), 404);
    return c.json({order: toOwn(row)});
  })

  .post('/track/cancel', tokenBody, withDb, async c => {
    const trackingHash = await sha256Hex(c.req.valid('json').t);
    // Only while still waiting for the kitchen: one conditional update.
    const {count} = await c.var.db.deliveryOrder.updateMany({where: {trackingHash, status: 'placed'}, data: {status: 'cancelled'}});
    if (!count) return c.json(problem('too_late', TOO_LATE), 409);
    return c.json({ok: true});
  })

  // ---- the signed-in customer's own orders -----------------------------------
  .get('/mine', pageQuery, withViewer, requireAuth, withDb, async c => {
    const cursor = cursorOf(c.req.valid('query').before);
    const rows = await c.var.db.deliveryOrder.findMany({
      select: ownSelect,
      where: {userId: c.var.viewer.id!, ...(cursor ? {id: {lt: cursor}} : {})},
      orderBy: {id: 'desc'},
      take: PAGE_SIZE + 1,
    });
    const orders = rows.slice(0, PAGE_SIZE).map(toOwn);
    const page: OrdersPage<OwnOrder> = {orders, nextBefore: rows.length > PAGE_SIZE ? orders.at(-1)!.id : null};
    c.header('Cache-Control', 'private, no-store');
    return c.json(page);
  })

  .post('/mine/:id/cancel', withViewer, requireAuth, withDb, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(problem('not_found', 'No such order.'), 404);
    // Only theirs, only while still waiting for the kitchen.
    const {count} = await c.var.db.deliveryOrder.updateMany({
      where: {id, userId: c.var.viewer.id!, status: 'placed'},
      data: {status: 'cancelled'},
    });
    if (!count) return c.json(problem('too_late', TOO_LATE), 409);
    return c.json({ok: true});
  })

  // ---- staff ----------------------------------------------------------------
  .get('/manage', manageQuery, withViewer, requireAuth, requirePermission(MANAGE), withDb, async c => {
    const {view, before} = c.req.valid('query');
    c.header('Cache-Control', 'private, no-store');
    if (view === 'active') {
      // Oldest first: the kitchen works through them in order. Index: orders(status, id).
      const rows = await c.var.db.deliveryOrder.findMany({
        select: staffSelect,
        where: {status: {in: ACTIVE_STATUSES}},
        orderBy: {id: 'asc'},
        take: ACTIVE_LIMIT,
      });
      const page: OrdersPage = {orders: rows.map(toStaff), nextBefore: null};
      return c.json(page);
    }
    const cursor = cursorOf(before);
    const rows = await c.var.db.deliveryOrder.findMany({
      select: staffSelect,
      where: {status: {in: PAST}, ...(cursor ? {id: {lt: cursor}} : {})},
      orderBy: {id: 'desc'},
      take: PAGE_SIZE + 1,
    });
    const orders = rows.slice(0, PAGE_SIZE).map(toStaff);
    const page: OrdersPage = {orders, nextBefore: rows.length > PAGE_SIZE ? orders.at(-1)!.id : null};
    return c.json(page);
  })

  .patch('/manage/:id', statusBody, withViewer, requireAuth, requirePermission(MANAGE), withDb, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(problem('not_found', 'No such order.'), 404);
    const {status} = c.req.valid('json');
    const db = c.var.db;
    // Only from the status before it: two people pressing at once move it once.
    const {count} = await db.deliveryOrder.updateMany({where: {id, status: {in: STATUS_FROM[status]}}, data: {status}});
    const row = await db.deliveryOrder.findUnique({where: {id}, select: staffSelect});
    if (!row) return c.json(problem('not_found', 'No such order.'), 404);
    if (!count) {
      return c.json({...problem('moved_on', 'Someone else updated this order meanwhile. It’s been refreshed.'), order: toStaff(row)}, 409);
    }
    return c.json({order: toStaff(row)});
  });
