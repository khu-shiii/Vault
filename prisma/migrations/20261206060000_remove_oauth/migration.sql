DROP TABLE IF EXISTS "oauth_accounts";

ALTER TABLE "organizations"
  DROP COLUMN IF EXISTS "allowed_domains",
  DROP COLUMN IF EXISTS "sso_auto_provision",
  DROP COLUMN IF EXISTS "sso_default_role_name";
