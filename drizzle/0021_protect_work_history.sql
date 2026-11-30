-- 0021: block removal of work history. The application never deletes from these
-- tables (it voids, archives or withdraws), so only accidents and scripts are stopped.
-- This does not stop someone who disables triggers or drops the schema.
CREATE OR REPLACE FUNCTION "forbid_removal"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION '% on % is blocked to protect work history', TG_OP, TG_TABLE_NAME;
END $$;
--> statement-breakpoint
DO $$
DECLARE protected text;
BEGIN
	FOREACH protected IN ARRAY ARRAY[
		'time_entries', 'tasks', 'task_cycles', 'task_subtasks', 'task_progress_updates',
		'task_progress_update_revisions', 'task_status_history', 'subtask_status_history',
		'audit_events', 'complaints', 'complaint_messages', 'complaint_status_history'
	] LOOP
		EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION "forbid_removal"()', protected || '_no_delete', protected);
		EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "forbid_removal"()', protected || '_no_truncate', protected);
	END LOOP;
END $$;
