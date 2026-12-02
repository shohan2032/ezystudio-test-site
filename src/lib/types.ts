/**
 * The shapes the Site API answers with. Browser-safe (no server code): pages,
 * the portal and `src/server/` all import them from here.
 *
 * Every one is OUR shape, built field by field from the platform's answers and
 * the database's rows, so nothing added later (another user's email, say)
 * reaches a page by accident.
 */

export type {Access, AdminUser, AuditRow, PermissionRow, RoleRow, Site, Viewer, ViewerState} from '../platform/types';

/** Blog posts are a content collection (Markdown): see `src/lib/posts.ts`. */

export type JobType = 'full-time' | 'part-time' | 'contract' | 'internship';
export const JOB_TYPES: JobType[] = ['full-time', 'part-time', 'contract', 'internship'];

export interface JobSummary {
  id: number;
  slug: string;
  title: string;
  company: string;
  location: string;
  type: string;
  remote: boolean;
  status: string;
  createdAt: string;
}

export interface Job extends JobSummary {
  description: string;
  applyUrl: string;
}

export interface JobsPage {
  jobs: JobSummary[];
  /** Pass back as `?before=` for the next page; null on the last one. */
  nextBefore: number | null;
}

// ------------------------------------------------------------- restaurant --

export type BookingStatus = 'requested' | 'confirmed' | 'declined' | 'cancelled';
export const BOOKING_STATUSES: BookingStatus[] = ['requested', 'confirmed', 'declined', 'cancelled'];

/** A booking as the GUEST sees it (their own, from `/site-api/bookings/mine`). */
export interface OwnBooking {
  id: number;
  reference: string;
  partySize: number;
  date: string;
  time: string;
  status: string;
}

/** A booking as STAFF see it (`site:booking:manage`): with the guest's contact details. */
export interface Booking extends OwnBooking {
  name: string;
  email: string;
  phone: string;
  notes: string;
  createdAt: string;
}

export interface BookingsPage {
  bookings: Booking[];
  nextBefore: number | null;
}

export type EnquiryStatus = 'new' | 'replied' | 'closed';
export const ENQUIRY_STATUSES: EnquiryStatus[] = ['new', 'replied', 'closed'];

export interface Enquiry {
  id: number;
  name: string;
  email: string;
  phone: string;
  kind: string;
  guests: number;
  eventDate: string | null;
  message: string;
  status: string;
  createdAt: string;
}

export interface EnquiriesPage {
  enquiries: Enquiry[];
  nextBefore: number | null;
}

export interface Special {
  id: number;
  title: string;
  description: string;
  priceCents: number;
  available: boolean;
}

// --------------------------------------------------------------- delivery --

/** A dish on the delivery menu (public). */
export interface MenuDish {
  id: number;
  categoryId: number;
  name: string;
  description: string;
  priceCents: number;
  vegetarian: boolean;
  vegan: boolean;
  glutenFree: boolean;
  available: boolean;
  position: number;
}

export interface MenuCategoryRow {
  id: number;
  name: string;
  position: number;
  dishes: MenuDish[];
}

/** A postcode district we deliver to (public: no personal data). */
export interface DeliveryAreaRow {
  id: number;
  outcode: string;
  label: string;
  feeCents: number;
  minOrderCents: number;
  active: boolean;
}

/** `/site-api/delivery/menu`: what `/order/` shows. */
export interface DeliveryMenu {
  categories: MenuCategoryRow[];
  areas: Omit<DeliveryAreaRow, 'id' | 'active'>[];
}

export interface OrderLineRow {
  id: number;
  name: string;
  unitPriceCents: number;
  quantity: number;
}

/** An order as its CUSTOMER sees it (tracking link, "Your orders"). */
export interface OwnOrder {
  id: number;
  reference: string;
  status: string;
  /** Only the district: the tracking link may be forwarded. */
  outcode: string;
  subtotalCents: number;
  deliveryFeeCents: number;
  totalCents: number;
  createdAt: string;
  lines: OrderLineRow[];
}

/** An order as STAFF see it (`site:order:manage`): with the delivery details. */
export interface StaffOrder extends OwnOrder {
  name: string;
  phone: string;
  address1: string;
  address2: string;
  postcode: string;
  notes: string;
}

export interface OrdersPage<T = StaffOrder> {
  orders: T[];
  nextBefore: number | null;
}

/**
 * What the UI may SHOW the visitor (every route checks again). Derived from
 * the permission catalogue: add an `ability` there, never a field here.
 */
export {type Abilities, NO_ABILITIES} from '../server/permissions';

// ------------------------------------------------------------- email test --

/** One test email, as the `/dashboard/email-test` screen shows it. Never the full address. */
export interface EmailTestSend {
  id: number;
  toMasked: string;
  /** `sending`, `accepted` or `failed`. */
  status: string;
  /** Why it failed, in plain words for the owner (never the platform's code). */
  problem: string | null;
  /** Where the platform said it stood when it took it: `queued`, `delivered` (the Preview)… */
  deliveryStatus: string | null;
  /** Sent from the Preview: nothing really left. */
  test: boolean;
  createdAt: string;
}
