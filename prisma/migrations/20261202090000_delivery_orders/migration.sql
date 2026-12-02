BEGIN;

-- CreateTable
CREATE TABLE "menu_categories" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "menu_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "menu_items" (
    "id" SERIAL NOT NULL,
    "category_id" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(300) NOT NULL DEFAULT '',
    "price_cents" INTEGER NOT NULL,
    "vegetarian" BOOLEAN NOT NULL DEFAULT false,
    "vegan" BOOLEAN NOT NULL DEFAULT false,
    "gluten_free" BOOLEAN NOT NULL DEFAULT false,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_areas" (
    "id" SERIAL NOT NULL,
    "outcode" VARCHAR(4) NOT NULL,
    "label" VARCHAR(60) NOT NULL DEFAULT '',
    "fee_cents" INTEGER NOT NULL,
    "min_order_cents" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "delivery_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_orders" (
    "id" SERIAL NOT NULL,
    "reference" VARCHAR(12) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'placed',
    "name" VARCHAR(80) NOT NULL,
    "phone" VARCHAR(30) NOT NULL,
    "address_1" VARCHAR(120) NOT NULL,
    "address_2" VARCHAR(120) NOT NULL DEFAULT '',
    "postcode" VARCHAR(8) NOT NULL,
    "notes" VARCHAR(300) NOT NULL DEFAULT '',
    "subtotal_cents" INTEGER NOT NULL,
    "delivery_fee_cents" INTEGER NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'GBP',
    "user_id" INTEGER,
    "tracking_hash" VARCHAR(64) NOT NULL,
    "request_key" VARCHAR(64) NOT NULL,
    "ip_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "delivery_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_order_lines" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "menu_item_id" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "delivery_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "menu_categories_position_id_idx" ON "menu_categories"("position", "id");

-- CreateIndex
CREATE INDEX "menu_items_category_id_position_id_idx" ON "menu_items"("category_id", "position", "id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_areas_outcode_key" ON "delivery_areas"("outcode");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_orders_reference_key" ON "delivery_orders"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_orders_tracking_hash_key" ON "delivery_orders"("tracking_hash");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_orders_request_key_key" ON "delivery_orders"("request_key");

-- CreateIndex
CREATE INDEX "delivery_orders_status_id_idx" ON "delivery_orders"("status", "id");

-- CreateIndex
CREATE INDEX "delivery_orders_user_id_id_idx" ON "delivery_orders"("user_id", "id");

-- CreateIndex
CREATE INDEX "delivery_orders_ip_hash_created_at_idx" ON "delivery_orders"("ip_hash", "created_at");

-- CreateIndex
CREATE INDEX "delivery_order_lines_order_id_id_idx" ON "delivery_order_lines"("order_id", "id");

-- AddForeignKey
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "menu_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_order_lines" ADD CONSTRAINT "delivery_order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "delivery_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Checks the schema can't express (the validators check first).
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ("price_cents" >= 0);
ALTER TABLE "delivery_areas" ADD CONSTRAINT "delivery_areas_money_check" CHECK ("fee_cents" >= 0 AND "min_order_cents" >= 0);
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_status_check"
  CHECK ("status" IN ('placed', 'accepted', 'on_the_way', 'delivered', 'cancelled'));
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_money_check"
  CHECK ("subtotal_cents" >= 0 AND "delivery_fee_cents" >= 0 AND "total_cents" = "subtotal_cents" + "delivery_fee_cents");
ALTER TABLE "delivery_order_lines" ADD CONSTRAINT "delivery_order_lines_quantity_check" CHECK ("quantity" > 0 AND "unit_price_cents" >= 0);

COMMIT;
