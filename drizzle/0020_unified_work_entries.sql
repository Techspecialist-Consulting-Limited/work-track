-- 0020: one work entry shape for everyone (organisation + service + description).
-- Existing rows are not changed: record_source defaults to 'legacy', which keeps the
-- old rules, and inserts from the current application remain valid.
ALTER TABLE "time_entries" ADD COLUMN "record_source" text DEFAULT 'legacy' NOT NULL;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "organisation_id" uuid REFERENCES "organisations"("id");
--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "service_id" uuid;
--> statement-breakpoint
-- The person's department when the work was recorded; later moves do not rewrite it.
ALTER TABLE "time_entries" ADD COLUMN "department_id" uuid REFERENCES "departments"("id");
--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "deliverable" text;
--> statement-breakpoint
-- The earlier classification of an old entry, copied as text.
ALTER TABLE "time_entries" ADD COLUMN "legacy_label" text;
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_record_source_check" CHECK ("record_source" IN ('app', 'legacy', 'legacy_rebuilt', 'demo'));
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_service_organisation_fk" FOREIGN KEY ("service_id", "organisation_id") REFERENCES "organisation_services"("id", "organisation_id");
--> statement-breakpoint
-- Replaces one check with a wider one inside the migration transaction. No data
-- changes and every existing row still passes. Needs approval before production.
ALTER TABLE "time_entries" DROP CONSTRAINT "time_entries_work_fields";
--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_work_fields" CHECK (
	"entry_type" <> 'work' OR (
		"work_location" IS NOT NULL AND "work_type" IS NOT NULL
		AND "end_at" IS NOT NULL AND "duration_minutes" IS NOT NULL
		AND (
			(
				"record_source" = 'app'
				AND "organisation_id" IS NOT NULL AND "service_id" IS NOT NULL
				AND "description" IS NOT NULL AND "description" ~ '\S'
				AND "client_category_id" IS NULL AND "client_subcategory_id" IS NULL
				AND "task_id" IS NULL AND "subtask_id" IS NULL
			)
			OR (
				"record_source" <> 'app'
				AND (
					("task_id" IS NOT NULL AND "client_category_id" IS NULL AND "client_subcategory_id" IS NULL)
					OR ("task_id" IS NULL AND "client_category_id" IS NOT NULL AND "client_subcategory_id" IS NOT NULL)
				)
			)
		)
	)
);
--> statement-breakpoint
-- Breaks are not work for an organisation.
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_break_unclassified" CHECK (
	"entry_type" <> 'break' OR ("organisation_id" IS NULL AND "service_id" IS NULL AND "deliverable" IS NULL)
);
--> statement-breakpoint
CREATE INDEX "time_entries_organisation_start_idx" ON "time_entries" ("organisation_id", "start_at");
--> statement-breakpoint
CREATE INDEX "time_entries_service_idx" ON "time_entries" ("service_id");
--> statement-breakpoint
CREATE INDEX "time_entries_department_start_idx" ON "time_entries" ("department_id", "start_at");
