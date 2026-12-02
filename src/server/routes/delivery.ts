import {Hono} from 'hono';
import {validator} from 'hono/validator';

import {MENU} from '../../content/menu';
import {parseOutcode} from '../../lib/delivery';
import type {DeliveryAreaRow, DeliveryMenu, MenuCategoryRow, MenuDish} from '../../lib/types';
import {problem, requireAuth, requirePermission, withDb, withViewer} from '../../platform/guards';
import {isForeignKeyViolation, isNotFound, isUniqueViolation} from '../db-errors';
import {PERMISSIONS} from '../permissions';

/**
 * The delivery menu and the areas we deliver to (tables `menu_categories`,
 * `menu_items`, `delivery_areas`). `/order/` reads the public menu in the
 * browser; staff keep it current from `/dashboard/delivery-menu` and
 * `/dashboard/delivery-areas`.
 *
 * Public:
 *   GET /site-api/delivery/menu     sections, dishes (sold-out ones too, marked) and areas
 *                                   (same for everyone: cached 30 s; orders re-read prices)
 *
 * Holders of `site:delivery:manage`:
 *   GET    /site-api/delivery/manage                 everything, for the editors
 *   POST   /site-api/delivery/manage/import          copy the website's menu in (only while empty)
 *   POST   /site-api/delivery/manage/categories      PATCH|DELETE …/categories/:id
 *   POST   /site-api/delivery/manage/dishes          PATCH|DELETE …/dishes/:id
 *   POST   /site-api/delivery/manage/areas           PATCH|DELETE …/areas/:id
 *
 * All three are small by nature and capped (`MAX_*`), so every read is one
 * bounded query and the three run together.
 */

const MAX_CATEGORIES = 30;
const MAX_DISHES = 300;
const MAX_AREAS = 100;
const MAX_PRICE = 100_000;

const categorySelect = {id: true, name: true, position: true} as const;
const dishSelect = {
  id: true,
  categoryId: true,
  name: true,
  description: true,
  priceCents: true,
  vegetarian: true,
  vegan: true,
  glutenFree: true,
  available: true,
  position: true,
} as const;
const areaSelect = {id: true, outcode: true, label: true, feeCents: true, minOrderCents: true, active: true} as const;

const idOf = (value: string) => {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

type Raw = Record<string, unknown>;
type Fields = Record<string, string>;

/** Field readers: each returns the clean value, or writes its problem to `fields`. */
const text = (v: Raw, key: string, max: number, fields: Fields, required: string | null) => {
  const value = typeof v[key] === 'string' ? (v[key] as string).trim() : '';
  if (!value && required) fields[key] = required;
  else if (value.length > max) fields[key] = `Use at most ${max} characters.`;
  return value;
};
const money = (v: Raw, key: string, fields: Fields, message: string) => {
  const n = v[key];
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_PRICE) fields[key] = message;
  return n as number;
};
const flag = (v: Raw, key: string, fields: Fields) => {
  if (typeof v[key] !== 'boolean') fields[key] = 'Choose yes or no.';
  return v[key] as boolean;
};
const order = (v: Raw, key: string, fields: Fields) => {
  const n = v[key];
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 10_000) fields[key] = 'Use a whole number from 0 to 10000.';
  return n as number;
};

/**
 * One validator per body: `read` takes the raw JSON and returns only the
 * fields it knows (built field by field, never the body itself). `partial`
 * (PATCH) checks only the fields sent.
 */
function body<T>(partial: boolean, read: (v: Raw, has: (key: string) => boolean, fields: Fields) => T) {
  return validator('json', (value, c) => {
    const v = (value ?? {}) as Raw;
    const fields: Fields = {};
    const out = read(v, key => !partial || v[key] !== undefined, fields);
    if (Object.keys(fields).length) return c.json({...problem('invalid_input', 'Check the highlighted fields.'), fields}, 422);
    return out;
  });
}

const categoryBody = (partial: boolean) =>
  body(partial, (v, has, fields) => ({
    ...(has('name') ? {name: text(v, 'name', 60, fields, 'Name the section, like Mains.')} : {}),
    ...(v.position !== undefined ? {position: order(v, 'position', fields)} : {}),
  }));

const PRICE_MESSAGE = 'Enter a price between £0 and £1000, like 14.50.';

const dishBody = (partial: boolean) =>
  body(partial, (v, has, fields) => {
    const out: Partial<Omit<MenuDish, 'id'>> = {};
    if (has('categoryId')) {
      const id = v.categoryId;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) fields.categoryId = 'Choose a section.';
      else out.categoryId = id;
    }
    if (has('name')) out.name = text(v, 'name', 100, fields, 'Name the dish.');
    if (has('description')) out.description = text(v, 'description', 300, fields, null);
    if (has('priceCents')) out.priceCents = money(v, 'priceCents', fields, PRICE_MESSAGE);
    for (const key of ['vegetarian', 'vegan', 'glutenFree', 'available'] as const) {
      if (v[key] !== undefined) out[key] = flag(v, key, fields);
    }
    if (v.position !== undefined) out.position = order(v, 'position', fields);
    return out;
  });

const areaBody = (partial: boolean) =>
  body(partial, (v, has, fields) => {
    const out: Partial<Omit<DeliveryAreaRow, 'id'>> = {};
    if (has('outcode')) {
      const outcode = typeof v.outcode === 'string' ? parseOutcode(v.outcode) : null;
      if (!outcode) fields.outcode = 'Enter the first half of a postcode, like BS2 or BS16.';
      else out.outcode = outcode;
    }
    if (has('label')) out.label = text(v, 'label', 60, fields, null);
    if (has('feeCents')) out.feeCents = money(v, 'feeCents', fields, 'Enter a fee between £0 and £1000, like 2.50.');
    if (has('minOrderCents')) out.minOrderCents = money(v, 'minOrderCents', fields, 'Enter a minimum between £0 and £1000, like 15.');
    if (v.active !== undefined) out.active = flag(v, 'active', fields);
    return out;
  });

const MANAGE = PERMISSIONS.DELIVERY_MANAGE;
const staff = [withViewer, requireAuth, requirePermission(MANAGE), withDb] as const;

const notFound = (what: string) => problem('not_found', `No such ${what}.`);
const duplicateArea = {
  ...problem('duplicate', 'That postcode district is already on the list.'),
  fields: {outcode: 'That district is already on the list: edit it instead.'},
};

/** Sections in order, each with its dishes in order. */
function groupMenu(categories: {id: number; name: string; position: number}[], dishes: MenuDish[]): MenuCategoryRow[] {
  const byCategory = new Map<number, MenuDish[]>(categories.map(c => [c.id, []]));
  for (const dish of dishes) byCategory.get(dish.categoryId)?.push(dish);
  return categories.map(c => ({...c, dishes: byCategory.get(c.id) ?? []}));
}

export const deliveryRoutes = new Hono()
  // ---- public ---------------------------------------------------------------
  // Never reads the visitor and is the same for everyone: a short public cache
  // is fine. Placing an order re-reads every price and sold-out flag.
  .get('/menu', withDb, async c => {
    const db = c.var.db;
    const [categories, dishes, areas] = await Promise.all([
      db.menuCategory.findMany({select: categorySelect, orderBy: [{position: 'asc'}, {id: 'asc'}], take: MAX_CATEGORIES}),
      db.menuItem.findMany({select: dishSelect, orderBy: [{position: 'asc'}, {id: 'asc'}], take: MAX_DISHES}),
      db.deliveryArea.findMany({
        select: {outcode: true, label: true, feeCents: true, minOrderCents: true},
        where: {active: true},
        orderBy: {outcode: 'asc'},
        take: MAX_AREAS,
      }),
    ]);
    const menu: DeliveryMenu = {categories: groupMenu(categories, dishes).filter(c => c.dishes.length), areas};
    c.header('Cache-Control', 'public, max-age=30');
    return c.json(menu);
  })

  // ---- staff ----------------------------------------------------------------
  .get('/manage', ...staff, async c => {
    const db = c.var.db;
    const [categories, dishes, areas] = await Promise.all([
      db.menuCategory.findMany({select: categorySelect, orderBy: [{position: 'asc'}, {id: 'asc'}], take: MAX_CATEGORIES}),
      db.menuItem.findMany({select: dishSelect, orderBy: [{position: 'asc'}, {id: 'asc'}], take: MAX_DISHES}),
      db.deliveryArea.findMany({select: areaSelect, orderBy: {outcode: 'asc'}, take: MAX_AREAS}),
    ]);
    c.header('Cache-Control', 'private, no-store');
    return c.json({categories: groupMenu(categories, dishes), areas: areas as DeliveryAreaRow[]});
  })

  /** A head start: the website's menu (`src/content/menu.ts`) as delivery dishes. Only while the delivery menu is empty. */
  .post('/manage/import', ...staff, async c => {
    const db = c.var.db;
    const any = await db.menuCategory.findFirst({select: {id: true}});
    if (any) return c.json(problem('not_empty', 'The delivery menu already has sections. Edit them instead.'), 409);
    await db.$transaction(
      MENU.slice(0, MAX_CATEGORIES).map((section, index) =>
        db.menuCategory.create({
          data: {
            name: section.title.slice(0, 60),
            position: index,
            items: {
              create: section.dishes.map((dish, position) => ({
                name: dish.name.slice(0, 100),
                description: dish.description.slice(0, 300),
                priceCents: dish.price,
                vegetarian: Boolean(dish.tags?.includes('v') || dish.tags?.includes('ve')),
                vegan: Boolean(dish.tags?.includes('ve')),
                glutenFree: Boolean(dish.tags?.includes('gf')),
                position,
              })),
            },
          },
          select: {id: true},
        })
      )
    );
    return c.json({ok: true}, 201);
  })

  .post('/manage/categories', categoryBody(false), ...staff, async c => {
    const input = c.req.valid('json');
    const db = c.var.db;
    const existing = await db.menuCategory.findMany({select: {id: true}, take: MAX_CATEGORIES});
    if (existing.length >= MAX_CATEGORIES) {
      return c.json(problem('too_many', `The menu holds up to ${MAX_CATEGORIES} sections.`), 409);
    }
    const row = await db.menuCategory.create({
      data: {name: input.name!, position: input.position ?? existing.length},
      select: categorySelect,
    });
    return c.json({category: row}, 201);
  })

  .patch('/manage/categories/:id', categoryBody(true), ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('section'), 404);
    const input = c.req.valid('json');
    try {
      const row = await c.var.db.menuCategory.update({
        where: {id},
        data: {
          ...(input.name !== undefined ? {name: input.name} : {}),
          ...(input.position !== undefined ? {position: input.position} : {}),
        },
        select: categorySelect,
      });
      return c.json({category: row});
    } catch (err) {
      if (isNotFound(err)) return c.json(notFound('section'), 404);
      throw err;
    }
  })

  .delete('/manage/categories/:id', ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('section'), 404);
    try {
      const {count} = await c.var.db.menuCategory.deleteMany({where: {id}});
      return count ? c.json({ok: true}) : c.json(notFound('section'), 404);
    } catch (err) {
      // The foreign key refuses while dishes point at it.
      if (isForeignKeyViolation(err)) {
        return c.json(problem('not_empty', 'This section still has dishes. Move or delete them first.'), 409);
      }
      throw err;
    }
  })

  .post('/manage/dishes', dishBody(false), ...staff, async c => {
    const input = c.req.valid('json');
    const db = c.var.db;
    const existing = await db.menuItem.findMany({select: {id: true}, take: MAX_DISHES});
    if (existing.length >= MAX_DISHES) {
      return c.json(problem('too_many', `The delivery menu holds up to ${MAX_DISHES} dishes. Delete an old one first.`), 409);
    }
    try {
      const row = await db.menuItem.create({
        data: {
          categoryId: input.categoryId!,
          name: input.name!,
          description: input.description ?? '',
          priceCents: input.priceCents!,
          vegetarian: input.vegetarian ?? false,
          vegan: input.vegan ?? false,
          glutenFree: input.glutenFree ?? false,
          available: input.available ?? true,
          position: input.position ?? existing.length,
        },
        select: dishSelect,
      });
      return c.json({dish: row as MenuDish}, 201);
    } catch (err) {
      if (isForeignKeyViolation(err)) {
        return c.json({...problem('invalid_input', 'Choose a section.'), fields: {categoryId: 'That section no longer exists. Choose another.'}}, 422);
      }
      throw err;
    }
  })

  .patch('/manage/dishes/:id', dishBody(true), ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('dish'), 404);
    const input = c.req.valid('json');
    try {
      const row = await c.var.db.menuItem.update({
        where: {id},
        data: {
          ...(input.categoryId !== undefined ? {categoryId: input.categoryId} : {}),
          ...(input.name !== undefined ? {name: input.name} : {}),
          ...(input.description !== undefined ? {description: input.description} : {}),
          ...(input.priceCents !== undefined ? {priceCents: input.priceCents} : {}),
          ...(input.vegetarian !== undefined ? {vegetarian: input.vegetarian} : {}),
          ...(input.vegan !== undefined ? {vegan: input.vegan} : {}),
          ...(input.glutenFree !== undefined ? {glutenFree: input.glutenFree} : {}),
          ...(input.available !== undefined ? {available: input.available} : {}),
          ...(input.position !== undefined ? {position: input.position} : {}),
        },
        select: dishSelect,
      });
      return c.json({dish: row as MenuDish});
    } catch (err) {
      if (isNotFound(err)) return c.json(notFound('dish'), 404);
      if (isForeignKeyViolation(err)) {
        return c.json({...problem('invalid_input', 'Choose a section.'), fields: {categoryId: 'That section no longer exists. Choose another.'}}, 422);
      }
      throw err;
    }
  })

  // Past orders keep the dish's name and price (delivery_order_lines), so deleting is safe.
  .delete('/manage/dishes/:id', ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('dish'), 404);
    const {count} = await c.var.db.menuItem.deleteMany({where: {id}});
    return count ? c.json({ok: true}) : c.json(notFound('dish'), 404);
  })

  .post('/manage/areas', areaBody(false), ...staff, async c => {
    const input = c.req.valid('json');
    const db = c.var.db;
    const existing = await db.deliveryArea.findMany({select: {id: true}, take: MAX_AREAS});
    if (existing.length >= MAX_AREAS) return c.json(problem('too_many', `Up to ${MAX_AREAS} delivery areas.`), 409);
    try {
      const row = await db.deliveryArea.create({
        data: {
          outcode: input.outcode!,
          label: input.label ?? '',
          feeCents: input.feeCents!,
          minOrderCents: input.minOrderCents!,
          active: input.active ?? true,
        },
        select: areaSelect,
      });
      return c.json({area: row as DeliveryAreaRow}, 201);
    } catch (err) {
      if (isUniqueViolation(err)) return c.json(duplicateArea, 409);
      throw err;
    }
  })

  .patch('/manage/areas/:id', areaBody(true), ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('area'), 404);
    const input = c.req.valid('json');
    try {
      const row = await c.var.db.deliveryArea.update({
        where: {id},
        data: {
          ...(input.outcode !== undefined ? {outcode: input.outcode} : {}),
          ...(input.label !== undefined ? {label: input.label} : {}),
          ...(input.feeCents !== undefined ? {feeCents: input.feeCents} : {}),
          ...(input.minOrderCents !== undefined ? {minOrderCents: input.minOrderCents} : {}),
          ...(input.active !== undefined ? {active: input.active} : {}),
        },
        select: areaSelect,
      });
      return c.json({area: row as DeliveryAreaRow});
    } catch (err) {
      if (isNotFound(err)) return c.json(notFound('area'), 404);
      if (isUniqueViolation(err)) return c.json(duplicateArea, 409);
      throw err;
    }
  })

  .delete('/manage/areas/:id', ...staff, async c => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json(notFound('area'), 404);
    const {count} = await c.var.db.deliveryArea.deleteMany({where: {id}});
    return count ? c.json({ok: true}) : c.json(notFound('area'), 404);
  });
