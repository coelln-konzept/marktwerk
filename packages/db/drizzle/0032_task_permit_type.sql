ALTER TABLE "app"."task" ADD COLUMN "permit_type" "app"."permit_type";--> statement-breakpoint
-- TV15 backfill: tasks of an unlinked copy (Einzeltermin "Starten mit …", spec B1) get the permit type of the item
-- they were copied from: the version is in the checklist's `checklist.create` audit entry (`startedFrom`), the item
-- is found by stable key. Existing duplicate apply tasks are left as they are.
UPDATE "app"."task" AS t
SET "permit_type" = ti."permit_type"
FROM "app"."audit_log" AS a, "app"."template_item" AS ti
WHERE a."action" = 'checklist.create'
  AND a."entity_id" = t."checklist_id"
  AND a."diff" ? 'startedFrom'
  AND ti."version_id" = (a."diff" -> 'startedFrom' ->> 'versionId')::uuid
  AND ti."stable_key" = t."template_stable_key"
  AND ti."permit_type" IS NOT NULL
  AND t."template_item_id" IS NULL
  AND t."permit_type" IS NULL;
