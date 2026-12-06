-- DropTable
DROP TABLE IF EXISTS "actions" CASCADE;
DROP TABLE IF EXISTS "decisions" CASCADE;
DROP TABLE IF EXISTS "interaction_events" CASCADE;
DROP TABLE IF EXISTS "sdk_events" CASCADE;
DROP TABLE IF EXISTS "anonymous_identities" CASCADE;
DROP TABLE IF EXISTS "customers" CASCADE;
DROP TABLE IF EXISTS "api_keys" CASCADE;

-- AlterTable
ALTER TABLE "organizations" DROP COLUMN IF EXISTS "event_mappings";
