-- prisma/seed.sql: made-up sample data. Never for a live database.
-- Where it is loaded: the Preview Database, a review copy, the staging database when the owner
-- presses "Load sample data" (never their live one), and your own machine with `npx prisma db seed`.
-- No users: people sign up. Safe to run twice (each block only fills an empty table), all or nothing.
BEGIN;

-- Stop when real data is there: the restaurant's site is already in use.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "jobs" WHERE "slug" NOT IN ('chef-de-partie', 'weekend-front-of-house'))
    OR EXISTS (SELECT 1 FROM "specials" WHERE "title" NOT IN ('Brixham crab on toast', 'Wood-roast partridge', 'Quince and almond tart'))
    OR EXISTS (SELECT 1 FROM "delivery_areas" WHERE "outcode" NOT IN ('BS1', 'BS2', 'BS6', 'BS7'))
  THEN
    RAISE EXCEPTION 'prisma/seed.sql is sample data and this site is already in use. Nothing was changed.';
  END IF;
END $$;

INSERT INTO "jobs" ("slug", "title", "company", "location", "type", "remote", "description", "apply_url", "status", "created_by", "updated_at")
SELECT v.slug, v.title, v.company, v.location, v.type, v.remote, v.description, v.apply_url, 'open', 0, now()
FROM (VALUES
  ('chef-de-partie', 'Chef de partie', 'Fennel & Fig', 'Stokes Croft, Bristol', 'full-time', false,
   E'Run the fire section four nights a week: hake, lamb, the Sunday roasts.\n\nWe close Monday and Tuesday, every week. Staff meal at 4pm, tips shared evenly across the floor and the kitchen.',
   'mailto:jobs@example.com'),
  ('weekend-front-of-house', 'Weekend front of house', 'Fennel & Fig', 'Stokes Croft, Bristol', 'part-time', false,
   E'Friday to Sunday on the floor and behind the bar.\n\nNo experience needed if you like people and can carry three plates; we teach the wine list.',
   'mailto:jobs@example.com')
) AS v(slug, title, company, location, type, remote, description, apply_url)
WHERE NOT EXISTS (SELECT 1 FROM "jobs");

-- Today's specials board (the owner keeps it current from /dashboard/specials).
INSERT INTO "specials" ("title", "description", "price_cents", "available", "updated_at")
SELECT v.title, v.description, v.price_cents, true, now()
FROM (VALUES
  ('Brixham crab on toast', 'Brown crab butter, pickled shallot, watercress', 1250),
  ('Wood-roast partridge', 'Bread sauce, game chips, blackberry jus', 2600),
  ('Quince and almond tart', 'With Jersey cream', 850)
) AS v(title, description, price_cents)
WHERE NOT EXISTS (SELECT 1 FROM "specials");

-- Example delivery areas around Stokes Croft (the owner sets the real ones in /dashboard/delivery-areas).
-- The delivery menu starts empty: "Copy in the website menu" in /dashboard/delivery-menu fills it.
INSERT INTO "delivery_areas" ("outcode", "label", "fee_cents", "min_order_cents", "active", "updated_at")
SELECT v.outcode, v.label, v.fee_cents, v.min_order_cents, true, now()
FROM (VALUES
  ('BS1', 'City centre, Harbourside', 250, 1500),
  ('BS2', 'St Pauls, St Philips', 200, 1500),
  ('BS6', 'Cotham, Redland, Montpelier', 250, 1500),
  ('BS7', 'Bishopston, Horfield', 350, 2000)
) AS v(outcode, label, fee_cents, min_order_cents)
WHERE NOT EXISTS (SELECT 1 FROM "delivery_areas");

COMMIT;
