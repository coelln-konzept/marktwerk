CREATE TYPE "app"."permit_blueprint_scope" AS ENUM('per_season', 'per_event');--> statement-breakpoint
CREATE TYPE "app"."permit_scope" AS ENUM('market_season', 'event', 'season_bundle');--> statement-breakpoint
CREATE TYPE "app"."permit_starter_default" AS ENUM('all', 'municipal', 'private', 'none');--> statement-breakpoint
CREATE TABLE "app"."market_permit_blueprint" (
	"id" uuid PRIMARY KEY NOT NULL,
	"preset_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" "app"."permit_category" DEFAULT 'city' NOT NULL,
	"scope" "app"."permit_blueprint_scope" DEFAULT 'per_season' NOT NULL,
	"authority_contact_id" uuid,
	"lead_time_days" integer DEFAULT 180 NOT NULL,
	"apply_by_md" text,
	"typical_fee_cents" integer,
	"notes" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "market_permit_blueprint_lead_time" CHECK ("app"."market_permit_blueprint"."lead_time_days" >= 0),
	CONSTRAINT "market_permit_blueprint_fee" CHECK ("app"."market_permit_blueprint"."typical_fee_cents" is null or "app"."market_permit_blueprint"."typical_fee_cents" >= 0),
	CONSTRAINT "market_permit_blueprint_apply_by_md" CHECK ("app"."market_permit_blueprint"."apply_by_md" is null or "app"."market_permit_blueprint"."apply_by_md" ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
);
--> statement-breakpoint
CREATE TABLE "app"."permit_market" (
	"permit_id" uuid NOT NULL,
	"preset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "permit_market_permit_id_preset_id_pk" PRIMARY KEY("permit_id","preset_id")
);
--> statement-breakpoint
CREATE TABLE "app"."permit_starter_item" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"category" "app"."permit_category" DEFAULT 'city' NOT NULL,
	"scope" "app"."permit_blueprint_scope" DEFAULT 'per_season' NOT NULL,
	"default_for_venue_kind" "app"."permit_starter_default" DEFAULT 'none' NOT NULL,
	"lead_time_days" integer DEFAULT 180 NOT NULL,
	"apply_by_md" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "permit_starter_lead_time" CHECK ("app"."permit_starter_item"."lead_time_days" >= 0),
	CONSTRAINT "permit_starter_apply_by_md" CHECK ("app"."permit_starter_item"."apply_by_md" is null or "app"."permit_starter_item"."apply_by_md" ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
);
--> statement-breakpoint
CREATE TABLE "app"."season_bundle_template" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"category" "app"."permit_category" DEFAULT 'external' NOT NULL,
	"authority_contact_id" uuid,
	"lead_time_days" integer DEFAULT 60 NOT NULL,
	"apply_by_md" text,
	"typical_fee_cents" integer,
	"notes" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "season_bundle_template_lead_time" CHECK ("app"."season_bundle_template"."lead_time_days" >= 0),
	CONSTRAINT "season_bundle_template_fee" CHECK ("app"."season_bundle_template"."typical_fee_cents" is null or "app"."season_bundle_template"."typical_fee_cents" >= 0),
	CONSTRAINT "season_bundle_template_apply_by_md" CHECK ("app"."season_bundle_template"."apply_by_md" is null or "app"."season_bundle_template"."apply_by_md" ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
);
--> statement-breakpoint
CREATE TABLE "app"."season_bundle_template_market" (
	"template_id" uuid NOT NULL,
	"preset_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_bundle_template_market_template_id_preset_id_pk" PRIMARY KEY("template_id","preset_id")
);
--> statement-breakpoint
-- ADR 0026: clean up legacy synthetic permit data before reshaping app.permit (no production data yet).
UPDATE "app"."payable" SET "permit_id" = NULL WHERE "permit_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "app"."document" WHERE "permit_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "app"."task" WHERE "source" IN ('permit', 'permit_condition');--> statement-breakpoint
DELETE FROM "app"."checklist" WHERE "permit_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "app"."permit";--> statement-breakpoint
ALTER TABLE "app"."event_permit" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."permit_requirement" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "app"."event_permit" CASCADE;--> statement-breakpoint
DROP TABLE "app"."permit_requirement" CASCADE;--> statement-breakpoint
ALTER TABLE "app"."checklist" DROP CONSTRAINT IF EXISTS "checklist_one_owner";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP CONSTRAINT IF EXISTS "permit_requirement_id_permit_requirement_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."permit" DROP CONSTRAINT IF EXISTS "permit_venue_id_venue_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."permit" DROP CONSTRAINT IF EXISTS "permit_responsible_staff_member_id_staff_member_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."permit" DROP CONSTRAINT IF EXISTS "permit_supersedes_id_permit_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."checklist" DROP CONSTRAINT IF EXISTS "checklist_permit_id_permit_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."task" DROP CONSTRAINT IF EXISTS "task_permit_id_permit_id_fk";
--> statement-breakpoint
ALTER TABLE "app"."permit" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "app"."permit" ALTER COLUMN "status" SET DEFAULT 'open'::text;--> statement-breakpoint
DROP TYPE "app"."permit_status";--> statement-breakpoint
CREATE TYPE "app"."permit_status" AS ENUM('open', 'applied', 'granted', 'not_required');--> statement-breakpoint
ALTER TABLE "app"."permit" ALTER COLUMN "status" SET DEFAULT 'open'::"app"."permit_status";--> statement-breakpoint
ALTER TABLE "app"."permit" ALTER COLUMN "status" SET DATA TYPE "app"."permit_status" USING "status"::"app"."permit_status";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."permit_venue_id_season_index";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."permit_requirement_id_index";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."permit_responsible_staff_member_id_index";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."checklist_permit_id_index";--> statement-breakpoint
DROP INDEX IF EXISTS "app"."task_permit_id_index";--> statement-breakpoint
ALTER TABLE "app"."permit" ALTER COLUMN "category" SET DEFAULT 'city';--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "scope" "app"."permit_scope" NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "preset_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "blueprint_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "bundle_template_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD COLUMN "dates_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."market_permit_blueprint" ADD CONSTRAINT "market_permit_blueprint_preset_id_event_preset_id_fk" FOREIGN KEY ("preset_id") REFERENCES "app"."event_preset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."market_permit_blueprint" ADD CONSTRAINT "market_permit_blueprint_authority_contact_id_contact_id_fk" FOREIGN KEY ("authority_contact_id") REFERENCES "app"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."permit_market" ADD CONSTRAINT "permit_market_permit_id_permit_id_fk" FOREIGN KEY ("permit_id") REFERENCES "app"."permit"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."permit_market" ADD CONSTRAINT "permit_market_preset_id_event_preset_id_fk" FOREIGN KEY ("preset_id") REFERENCES "app"."event_preset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."season_bundle_template" ADD CONSTRAINT "season_bundle_template_authority_contact_id_contact_id_fk" FOREIGN KEY ("authority_contact_id") REFERENCES "app"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."season_bundle_template_market" ADD CONSTRAINT "season_bundle_template_market_template_id_season_bundle_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "app"."season_bundle_template"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."season_bundle_template_market" ADD CONSTRAINT "season_bundle_template_market_preset_id_event_preset_id_fk" FOREIGN KEY ("preset_id") REFERENCES "app"."event_preset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "market_permit_blueprint_preset_id_index" ON "app"."market_permit_blueprint" USING btree ("preset_id");--> statement-breakpoint
CREATE INDEX "market_permit_blueprint_authority_contact_id_index" ON "app"."market_permit_blueprint" USING btree ("authority_contact_id");--> statement-breakpoint
CREATE INDEX "permit_market_preset_id_index" ON "app"."permit_market" USING btree ("preset_id");--> statement-breakpoint
CREATE INDEX "season_bundle_template_authority_contact_id_index" ON "app"."season_bundle_template" USING btree ("authority_contact_id");--> statement-breakpoint
CREATE INDEX "season_bundle_template_market_preset_id_index" ON "app"."season_bundle_template_market" USING btree ("preset_id");--> statement-breakpoint
ALTER TABLE "app"."permit" ADD CONSTRAINT "permit_preset_id_event_preset_id_fk" FOREIGN KEY ("preset_id") REFERENCES "app"."event_preset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD CONSTRAINT "permit_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "app"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD CONSTRAINT "permit_blueprint_id_market_permit_blueprint_id_fk" FOREIGN KEY ("blueprint_id") REFERENCES "app"."market_permit_blueprint"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."permit" ADD CONSTRAINT "permit_bundle_template_id_season_bundle_template_id_fk" FOREIGN KEY ("bundle_template_id") REFERENCES "app"."season_bundle_template"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "permit_preset_id_season_index" ON "app"."permit" USING btree ("preset_id","season");--> statement-breakpoint
CREATE INDEX "permit_event_id_index" ON "app"."permit" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "permit_season_index" ON "app"."permit" USING btree ("season");--> statement-breakpoint
CREATE INDEX "permit_blueprint_id_index" ON "app"."permit" USING btree ("blueprint_id");--> statement-breakpoint
CREATE INDEX "permit_bundle_template_id_index" ON "app"."permit" USING btree ("bundle_template_id");--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "requirement_id";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "venue_id";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "permit_type";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "apply_by_overridden";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "rejected_on";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "conditions";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "deliverables_received";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "responsible_staff_member_id";--> statement-breakpoint
ALTER TABLE "app"."permit" DROP COLUMN "supersedes_id";--> statement-breakpoint
ALTER TABLE "app"."checklist" DROP COLUMN "permit_id";--> statement-breakpoint
ALTER TABLE "app"."task" DROP COLUMN "permit_id";--> statement-breakpoint
ALTER TABLE "app"."task" DROP COLUMN "permit_type";--> statement-breakpoint
ALTER TABLE "app"."template_item" DROP COLUMN "permit_type";--> statement-breakpoint
ALTER TABLE "app"."permit" ADD CONSTRAINT "permit_scope_owner" CHECK (("app"."permit"."scope" = 'market_season' and "app"."permit"."preset_id" is not null and "app"."permit"."season" is not null and "app"."permit"."event_id" is null)
        or ("app"."permit"."scope" = 'event' and "app"."permit"."event_id" is not null)
        or ("app"."permit"."scope" = 'season_bundle' and "app"."permit"."season" is not null and "app"."permit"."preset_id" is null and "app"."permit"."event_id" is null));--> statement-breakpoint
DROP TYPE "app"."permit_type";--> statement-breakpoint
DROP TYPE "app"."permit_cadence";