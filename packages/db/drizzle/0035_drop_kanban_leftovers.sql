-- Kanban leftovers, permit task sources and company-wide notifications (decision 2026-12-08).
-- Data first, then the schema: the enum can only lose values no row still uses, NOT NULL needs no null rows.

-- 1. Permit task sources. 0034 deleted those tasks and nothing creates them any more (ADR 0026); a row that still
--    has one is an app-made task, so it becomes `system`.
UPDATE "app"."task" SET "source" = 'system' WHERE "source" IN ('permit', 'permit_condition');--> statement-breakpoint
ALTER TABLE "app"."task" ALTER COLUMN "source" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "app"."task" ALTER COLUMN "source" SET DEFAULT 'manual'::text;--> statement-breakpoint
DROP TYPE "app"."task_source";--> statement-breakpoint
CREATE TYPE "app"."task_source" AS ENUM('template', 'manual', 'obligation', 'rental', 'email', 'system');--> statement-breakpoint
ALTER TABLE "app"."task" ALTER COLUMN "source" SET DEFAULT 'manual'::"app"."task_source";--> statement-breakpoint
ALTER TABLE "app"."task" ALTER COLUMN "source" SET DATA TYPE "app"."task_source" USING "source"::"app"."task_source";--> statement-breakpoint

-- 2. Company-wide notifications (recipient null): the notification center is retired. Their outbound messages keep
--    their rows (`notification_id` is `on delete set null`).
DELETE FROM "app"."notification" WHERE "recipient_staff_member_id" IS NULL;--> statement-breakpoint
DROP INDEX "app"."notification_company_dedupe";--> statement-breakpoint
ALTER TABLE "app"."notification" ALTER COLUMN "recipient_staff_member_id" SET NOT NULL;--> statement-breakpoint

-- 3. The Kanban column override of the retired Board (`board_sort` stays: the manual order within an event's list).
ALTER TABLE "app"."task" DROP COLUMN "board_column";--> statement-breakpoint
DROP TYPE "app"."board_column";
