-- Fahrplan AU43 (product owner, 2026-12-01): drop schema nothing reads or writes, add the missing indexes, and make
-- "one live checklist per (event, template)" a database rule (audit step AU22).
-- (A) HAND-WRITTEN dedupe of event checklists · (B) generated drops and indexes.
-- (drizzle-kit also emitted `ALTER TABLE task_comment DISABLE ROW LEVEL SECURITY`; removed, RLS was never on.)

-- (A) HAND-WRITTEN BEGIN ----------------------------------------------------------------------------------
-- `ensureChecklist` used to select, then insert. Two parallel runs (instantiation and propagation, or two
-- propagations) could each insert a checklist for the same event and template, and then each its own copy of every
-- task. Nothing ever stopped that, so duplicates may exist; merge them before the unique index:
--   * Per (event_id, template_id), among live checklists (archived_at is null), keep the oldest (created_at, id),
--     the one `ensureChecklist` and template propagation already pick.
--   * A1. Twin tasks: within a group the template_stable_key must stay unique per checklist
--     (`task_checklist_stable_key`). The kept checklist's task keeps its key; a twin from a duplicate checklist loses
--     its key (it stays, with its status, notes and history, as a task the template no longer tracks; nothing is
--     deleted). Among duplicates the earlier checklist and the older task win.
--   * A2. Every task of a duplicate moves to the kept checklist (subtasks move with their parents, the event stays).
--   * A3. The duplicates, now empty (only `task.checklist_id` references a checklist), are deleted.
-- The kept checklist keeps its own template_version_id: propagation then re-offers later versions to all its tasks.
-- On a database without duplicates every statement touches 0 rows.
WITH grp AS (
	SELECT "id", first_value("id") OVER w AS "kept_id", row_number() OVER w AS "pos"
	FROM "app"."checklist"
	WHERE "archived_at" IS NULL AND "event_id" IS NOT NULL AND "template_id" IS NOT NULL
	WINDOW w AS (PARTITION BY "event_id", "template_id" ORDER BY "created_at", "id")
), twins AS (
	SELECT t."id",
		row_number() OVER (PARTITION BY g."kept_id", t."template_stable_key" ORDER BY g."pos", t."created_at", t."id") AS "n"
	FROM "app"."task" t
	JOIN grp g ON g."id" = t."checklist_id"
	WHERE t."template_stable_key" IS NOT NULL
		AND g."kept_id" IN (SELECT "kept_id" FROM grp WHERE "pos" > 1)
)
UPDATE "app"."task" t SET "template_stable_key" = NULL
FROM twins w
WHERE t."id" = w."id" AND w."n" > 1;--> statement-breakpoint

WITH grp AS (
	SELECT "id", first_value("id") OVER w AS "kept_id", row_number() OVER w AS "pos"
	FROM "app"."checklist"
	WHERE "archived_at" IS NULL AND "event_id" IS NOT NULL AND "template_id" IS NOT NULL
	WINDOW w AS (PARTITION BY "event_id", "template_id" ORDER BY "created_at", "id")
)
UPDATE "app"."task" t SET "checklist_id" = g."kept_id"
FROM grp g
WHERE t."checklist_id" = g."id" AND g."pos" > 1;--> statement-breakpoint

WITH grp AS (
	SELECT "id", row_number() OVER w AS "pos"
	FROM "app"."checklist"
	WHERE "archived_at" IS NULL AND "event_id" IS NOT NULL AND "template_id" IS NOT NULL
	WINDOW w AS (PARTITION BY "event_id", "template_id" ORDER BY "created_at", "id")
)
DELETE FROM "app"."checklist" c
USING grp g
WHERE c."id" = g."id" AND g."pos" > 1
	AND NOT EXISTS (SELECT 1 FROM "app"."task" t WHERE t."checklist_id" = c."id");--> statement-breakpoint
-- HAND-WRITTEN END ------------------------------------------------------------------------------------------

-- (B) generated ---------------------------------------------------------------------------------------------
DROP TABLE "app"."task_comment" CASCADE;--> statement-breakpoint
CREATE INDEX "event_season_index" ON "app"."event" USING btree ("season");--> statement-breakpoint
CREATE INDEX "checklist_template_id_index" ON "app"."checklist" USING btree ("template_id");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_event_template" ON "app"."checklist" USING btree ("event_id","template_id") WHERE "app"."checklist"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "task_duty_role_id_index" ON "app"."task" USING btree ("duty_role_id");--> statement-breakpoint
ALTER TABLE "app"."venue" DROP COLUMN "custom_fields";--> statement-breakpoint
ALTER TABLE "app"."event" DROP COLUMN "target_revenue_cents";--> statement-breakpoint
ALTER TABLE "app"."event" DROP COLUMN "health_override";--> statement-breakpoint
ALTER TABLE "app"."event" DROP COLUMN "health_override_reason";--> statement-breakpoint
ALTER TABLE "app"."event" DROP COLUMN "custom_fields";--> statement-breakpoint
ALTER TABLE "app"."settings" DROP COLUMN "reminder_policy";--> statement-breakpoint
ALTER TABLE "app"."task" DROP COLUMN "approval_status";--> statement-breakpoint
DROP TYPE "app"."approval_status";
