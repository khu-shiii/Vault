-- AlterTable
ALTER TABLE "documents" ADD COLUMN "is_public" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "transparency_checkpoints" (
    "id" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "merkle_root" TEXT NOT NULL,
    "entry_count" INTEGER NOT NULL,
    "entries" JSONB NOT NULL,
    "signature" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transparency_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transparency_checkpoints_day_key" ON "transparency_checkpoints"("day");
