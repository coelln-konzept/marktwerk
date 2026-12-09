ALTER TABLE "app"."permit" ADD COLUMN "rejected_on" date;--> statement-breakpoint
-- Data migration (product owner 2026-12-01, "Permit statuses"; Fahrplan TV3): the picker shows only Fehlt · Beantragt
-- · Erteilt. `preparing` ("In Vorbereitung") becomes `not_started` (Fehlt). `rejected` becomes `not_started` as well
-- and keeps the day of the rejection in `rejected_on`: the latest audit entry that set the status to `rejected`
-- (`permit.status`, also an undo), else the row's `updated_at`, both as the Berlin day. The enum keeps its values;
-- the app no longer writes them.
UPDATE "app"."permit" p SET
	"rejected_on" = COALESCE(
		(
			SELECT (a."at" AT TIME ZONE 'Europe/Berlin')::date
			FROM "app"."audit_log" a
			WHERE a."entity_type" = 'permit' AND a."entity_id" = p."id" AND a."action" = 'permit.status'
				AND a."diff" ->> 'to' = 'rejected'
			ORDER BY a."at" DESC, a."id" DESC
			LIMIT 1
		),
		(p."updated_at" AT TIME ZONE 'Europe/Berlin')::date
	),
	"status" = 'not_started'
WHERE p."status" = 'rejected';--> statement-breakpoint
UPDATE "app"."permit" SET "status" = 'not_started' WHERE "status" = 'preparing';
