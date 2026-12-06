-- Phase 4: Enterprise SSO, Custom Roles/Permissions, Org Settings, Usage/Quotas

-- 1. Organization enterprise settings & quota columns
ALTER TABLE "organizations"
  ADD COLUMN "allowed_domains" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "sso_auto_provision" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "sso_default_role_name" TEXT NOT NULL DEFAULT 'VIEWER',
  ADD COLUMN "allowed_mime_types" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "max_file_size_bytes" INTEGER,
  ADD COLUMN "ip_allowlist" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "default_public_badge" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "plan" TEXT NOT NULL DEFAULT 'FREE',
  ADD COLUMN "monthly_upload_limit" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN "monthly_verify_limit" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN "monthly_bytes_limit" BIGINT NOT NULL DEFAULT 1073741824;

-- 2. Custom Role & Permission tables
CREATE TABLE "permissions" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

CREATE TABLE "roles" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_org_role_name" ON "roles"("organization_id", "name");
CREATE INDEX "idx_roles_org_id" ON "roles"("organization_id");
ALTER TABLE "roles" ADD CONSTRAINT "roles_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "role_permissions" (
  "role_id" TEXT NOT NULL,
  "permission_id" TEXT NOT NULL,
  CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id", "permission_id")
);
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey"
  FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Convert User.role and Invitation.role from Role enum to TEXT, allow nullable password_hash, add role_id
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "role" TYPE TEXT USING "role"::TEXT;
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'VIEWER';
ALTER TABLE "users" ADD COLUMN "role_id" TEXT;
CREATE INDEX "idx_users_role_id" ON "users"("role_id");
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "invitations" ALTER COLUMN "role" TYPE TEXT USING "role"::TEXT;
ALTER TABLE "invitations" ADD COLUMN "role_id" TEXT;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_id_fkey"
  FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP TYPE IF EXISTS "Role";

-- 4. OAuth accounts for Google / Microsoft SSO
CREATE TABLE "oauth_accounts" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "provider_account_id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "oauth_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_oauth_provider_account" ON "oauth_accounts"("provider", "provider_account_id");
CREATE INDEX "idx_oauth_accounts_user_id" ON "oauth_accounts"("user_id");
ALTER TABLE "oauth_accounts" ADD CONSTRAINT "oauth_accounts_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 5. Monthly usage tracking per org
CREATE TABLE "org_monthly_usage" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "uploads_count" INTEGER NOT NULL DEFAULT 0,
  "verifications_count" INTEGER NOT NULL DEFAULT 0,
  "bytes_processed" BIGINT NOT NULL DEFAULT 0,
  "blocks_count" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "org_monthly_usage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_org_usage_month" ON "org_monthly_usage"("organization_id", "month");
CREATE INDEX "idx_org_usage_org_id" ON "org_monthly_usage"("organization_id");
ALTER TABLE "org_monthly_usage" ADD CONSTRAINT "org_monthly_usage_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
