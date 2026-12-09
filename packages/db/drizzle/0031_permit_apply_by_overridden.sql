ALTER TABLE "app"."permit" ADD COLUMN "apply_by_overridden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Data migration (product owner 2026-12-01, "Moving a Termin and 'Antrag bis'" (UX-D3)): a moved Termin moves the
-- apply-by of its permits, except where a person set it. Until now nothing marked that, so the permits whose audit
-- log shows an edit of `applyBy` (`permit.update` with `changes.applyBy`, also an undo) count as set by hand.
UPDATE "app"."permit" p SET "apply_by_overridden" = true
WHERE EXISTS (
	SELECT 1 FROM "app"."audit_log" a
	WHERE a."entity_type" = 'permit' AND a."entity_id" = p."id" AND a."action" = 'permit.update'
		AND a."diff" -> 'changes' ? 'applyBy'
);
