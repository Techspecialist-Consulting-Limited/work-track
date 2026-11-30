-- 0024: the database itself refuses an identical new work entry. Applies only to entries
-- from the unified form, so existing (historical) duplicates are left exactly as they are.
-- Identical: same person, organisation, project or service, times and description, where
-- descriptions are compared ignoring letter case and spacing. Removed entries do not count.
CREATE UNIQUE INDEX "time_entries_no_duplicate" ON "time_entries" (
	"employee_id",
	"organisation_id",
	"service_id",
	"start_at",
	"end_at",
	md5(lower(btrim(regexp_replace("description", '\s+', ' ', 'g'))))
) WHERE "record_source" = 'app' AND "entry_type" = 'work' AND "voided_at" IS NULL;
