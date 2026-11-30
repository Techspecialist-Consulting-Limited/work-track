-- 0025: the status staff give each new work entry. Additive: existing and older entries keep
-- no status and nothing is filled in. The application requires it for new work; the database
-- only limits it to the known values, on work entries.
ALTER TABLE "time_entries" ADD COLUMN "work_status" text;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_work_status_check" CHECK ("work_status" IS NULL OR ("entry_type" = 'work' AND "work_status" IN ('done', 'in_progress', 'pending', 'blocked')));
