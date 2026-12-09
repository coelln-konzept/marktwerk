-- Fahrplan TV5 (ADR 0025, spec 2026-12-01 A1): Typvorlagen and the base of each template copy.
-- (A) generated columns, keys and indexes · (B) HAND-WRITTEN backfill of `synced_from_version_id` for market copies.
ALTER TABLE "app"."checklist_template" ADD COLUMN "type_template_for_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."checklist_template" ADD COLUMN "synced_from_version_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."checklist_template" ADD CONSTRAINT "checklist_template_type_template_for_id_event_type_id_fk" FOREIGN KEY ("type_template_for_id") REFERENCES "app"."event_type"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."checklist_template" ADD CONSTRAINT "checklist_template_synced_from_version_id_template_version_id_fk" FOREIGN KEY ("synced_from_version_id") REFERENCES "app"."template_version"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checklist_template_synced_from_version_id_index" ON "app"."checklist_template" USING btree ("synced_from_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_template_one_type_template" ON "app"."checklist_template" USING btree ("type_template_for_id") WHERE "app"."checklist_template"."type_template_for_id" is not null and "app"."checklist_template"."archived_at" is null;--> statement-breakpoint
ALTER TABLE "app"."checklist_template" ADD CONSTRAINT "checklist_template_one_level" CHECK (("app"."checklist_template"."is_master")::int + ("app"."checklist_template"."type_template_for_id" is not null)::int + ("app"."checklist_template"."owner_preset_id" is not null)::int <= 1);--> statement-breakpoint

-- (B) HAND-WRITTEN BEGIN ----------------------------------------------------------------------------------
-- Every market's own task template ("<Markt> – Aufgaben", `owner_preset_id` set) was a copy of the Grundvorlage's
-- published version at the time it was made. Its base is that master version: the newest master version that was
-- published (now published or retired) at or before the copy was created. A copy whose `template.create` audit
-- entry names another source (Archiv: "Als Vorlage speichern" copies a market's template) keeps null, as does a
-- copy made before the master had a published version (null = every differing item counts as changed by the market).
UPDATE "app"."checklist_template" c
SET "synced_from_version_id" = (
	SELECT v."id"
	FROM "app"."template_version" v
	JOIN "app"."checklist_template" m ON m."id" = v."template_id" AND m."is_master"
	WHERE v."status" <> 'draft' AND v."published_at" IS NOT NULL AND v."published_at" <= c."created_at"
	ORDER BY v."published_at" DESC, v."version" DESC
	LIMIT 1
)
WHERE c."owner_preset_id" IS NOT NULL
	AND c."synced_from_version_id" IS NULL
	AND NOT EXISTS (
		SELECT 1
		FROM "app"."audit_log" a
		JOIN "app"."checklist_template" m ON m."is_master"
		WHERE a."action" = 'template.create'
			AND a."entity_type" = 'checklist_template'
			AND a."entity_id" = c."id"
			AND a."diff" ? 'copiedFromTemplateId'
			AND a."diff" ->> 'copiedFromTemplateId' <> m."id"::text
	);
-- HAND-WRITTEN END ------------------------------------------------------------------------------------------
