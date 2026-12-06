-- CreateEnum
CREATE TYPE "SigningMode" AS ENUM ('SEQUENTIAL', 'PARALLEL');

-- CreateEnum
CREATE TYPE "SigningRequestStatus" AS ENUM ('PENDING', 'PARTIALLY_SIGNED', 'COMPLETE', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SigningSlotStatus" AS ENUM ('PENDING', 'SIGNED', 'DECLINED');

-- CreateTable
CREATE TABLE "user_keys" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "user_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signing_requests" (
    "id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "merkle_root" TEXT NOT NULL,
    "mode" "SigningMode" NOT NULL,
    "threshold" INTEGER NOT NULL,
    "status" "SigningRequestStatus" NOT NULL DEFAULT 'PENDING',
    "deadline" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signing_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signing_slots" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "signer_user_id" TEXT NOT NULL,
    "user_key_id" TEXT,
    "order" INTEGER NOT NULL,
    "status" "SigningSlotStatus" NOT NULL DEFAULT 'PENDING',
    "signature" TEXT,
    "signed_at" TIMESTAMP(3),
    "declined_reason" TEXT,

    CONSTRAINT "signing_slots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_user_keys_user_id" ON "user_keys"("user_id");

-- CreateIndex
CREATE INDEX "idx_signing_requests_doc_id" ON "signing_requests"("document_id");

-- CreateIndex
CREATE INDEX "idx_signing_requests_org_id" ON "signing_requests"("organization_id");

-- CreateIndex
CREATE INDEX "idx_signing_slots_signer_status" ON "signing_slots"("signer_user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_signing_slot_req_signer" ON "signing_slots"("request_id", "signer_user_id");

-- AddForeignKey
ALTER TABLE "user_keys" ADD CONSTRAINT "user_keys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_requests" ADD CONSTRAINT "signing_requests_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_requests" ADD CONSTRAINT "signing_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_requests" ADD CONSTRAINT "signing_requests_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_slots" ADD CONSTRAINT "signing_slots_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "signing_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_slots" ADD CONSTRAINT "signing_slots_signer_user_id_fkey" FOREIGN KEY ("signer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signing_slots" ADD CONSTRAINT "signing_slots_user_key_id_fkey" FOREIGN KEY ("user_key_id") REFERENCES "user_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;
