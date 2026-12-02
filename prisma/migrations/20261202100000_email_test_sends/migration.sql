BEGIN;

-- CreateTable
CREATE TABLE "email_test_sends" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "request_key" VARCHAR(64) NOT NULL,
    "to_masked" VARCHAR(80) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'sending',
    "problem" VARCHAR(40),
    "message_id" VARCHAR(64),
    "delivery_status" VARCHAR(20),
    "test" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_test_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_test_sends_user_id_created_at_idx" ON "email_test_sends"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "email_test_sends_user_id_request_key_key" ON "email_test_sends"("user_id", "request_key");


ALTER TABLE "email_test_sends" ADD CONSTRAINT "email_test_sends_status_check"
  CHECK ("status" IN ('sending', 'accepted', 'failed'));

COMMIT;
