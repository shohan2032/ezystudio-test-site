import {abilitiesOf, type AbilitiesOf, codenamesOf, CORE_PERMISSIONS, definePermissions} from '../platform/auth/codenames';

/**
 * THE permission catalogue: every codename this site checks, declared ONCE.
 * Adding an entry here is the whole job (docs/agent/roles-and-permissions.md):
 *
 *   - `PERMISSIONS.<KEY>` is its codename, for `requirePermission` / `can`;
 *   - `ability` adds a flag to `/me` `abilities` (and to the `Abilities` type)
 *     for the UI: portal nav items, buttons, `pageContext()` pages;
 *   - the row reaches the `permissions` table (the roles screen) on the next
 *     signed-in request after deploy, and `roles` get it that first time only
 *     (`src/platform/permission-sync.ts`). No migration.
 *
 * Never rename or reuse a shipped codename: roles hold it by name. Browser-safe
 * (no server imports): the portal reads the `Abilities` type from here.
 */
export const CATALOGUE = definePermissions({
  ...CORE_PERMISSIONS,
  /** Post, edit, close and delete jobs (`/dashboard/jobs`). */
  JOB_MANAGE: {
    codename: 'site:job:manage',
    title: 'Manage jobs',
    description: 'Post, edit, close and delete jobs on the job board.',
    group: 'Jobs',
    ability: 'manageJobs',
    roles: ['admin'],
  },
  /** See, confirm, decline and cancel table bookings (`/dashboard/bookings`). */
  BOOKING_MANAGE: {
    codename: 'site:booking:manage',
    title: 'Manage bookings',
    description: 'See every table booking with the guest’s contact details; confirm, decline or cancel them.',
    group: 'Restaurant',
    ability: 'manageBookings',
    roles: ['admin'],
  },
  /** Read and answer private dining and events enquiries (`/dashboard/enquiries`). */
  ENQUIRY_MANAGE: {
    codename: 'site:enquiry:manage',
    title: 'Manage enquiries',
    description: 'Read private dining and events enquiries with the sender’s contact details; mark them replied or closed.',
    group: 'Restaurant',
    ability: 'manageEnquiries',
    roles: ['admin'],
  },
  /** Keep today’s specials board current (`/dashboard/specials`). */
  MENU_MANAGE: {
    codename: 'site:menu:manage',
    title: 'Manage specials',
    description: 'Add, edit and remove dishes on today’s specials board, and switch them on and off.',
    group: 'Restaurant',
    ability: 'manageMenu',
    roles: ['admin'],
  },
  /** Take delivery orders and move them along (`/dashboard/orders`). */
  ORDER_MANAGE: {
    codename: 'site:order:manage',
    title: 'Manage delivery orders',
    description: 'See every delivery order with the customer’s name, phone and address; accept, send out, mark delivered or cancel.',
    group: 'Restaurant',
    ability: 'manageOrders',
    roles: ['admin'],
  },
  /** Edit the delivery menu and the areas we deliver to (`/dashboard/delivery-menu`, `/dashboard/delivery-areas`). */
  DELIVERY_MANAGE: {
    codename: 'site:delivery:manage',
    title: 'Manage the delivery menu',
    description: 'Add, edit and remove dishes on the delivery menu, mark them sold out, and set delivery areas, fees and minimum orders.',
    group: 'Restaurant',
    ability: 'manageDelivery',
    roles: ['admin'],
  },
  /** Send a test email to check the app's email works (`/dashboard/email-test`). */
  EMAIL_TEST: {
    codename: 'site:email:test',
    title: 'Send test emails',
    description: 'Send a test email from the app to an address you own, and see whether it went.',
    group: 'Site',
    ability: 'testEmail',
    roles: ['admin'],
  },
});

/** Codenames by key: `PERMISSIONS.JOB_MANAGE` is `'site:job:manage'`. */
export const PERMISSIONS = codenamesOf(CATALOGUE);

export type Codename = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** What the UI may SHOW the visitor (`/me`); every route checks again. */
export type Abilities = AbilitiesOf<typeof CATALOGUE>;

/** The abilities a set of granted codenames gives (`/me`). */
export const abilitiesFor = (permissions: ReadonlySet<string>): Abilities => abilitiesOf(CATALOGUE, permissions);

/** A guest's abilities: every flag false. */
export const NO_ABILITIES: Abilities = abilitiesFor(new Set());
