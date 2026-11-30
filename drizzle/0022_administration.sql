-- 0022: administration. Additive only: nullable columns and one new table.
-- No existing row is changed.
ALTER TABLE "organisations" ADD COLUMN "archived_at" timestamp with time zone;
--> statement-breakpoint
-- Marks a role switched off because the whole account was deactivated, so that
-- reactivating restores exactly those roles and not ones removed on purpose.
ALTER TABLE "worktrack_memberships" ADD COLUMN "suspended_at" timestamp with time zone;
--> statement-breakpoint
-- What an invitation grants besides the role: a department and client access.
ALTER TABLE "worktrack_invitations" ADD COLUMN "department_id" uuid REFERENCES "departments"("id");
--> statement-breakpoint
CREATE TABLE "invitation_organisations" (
	"invitation_id" uuid NOT NULL REFERENCES "worktrack_invitations"("id") ON DELETE CASCADE,
	"organisation_id" uuid NOT NULL REFERENCES "organisations"("id"),
	CONSTRAINT "invitation_organisations_pkey" PRIMARY KEY ("invitation_id", "organisation_id")
);
--> statement-breakpoint
ALTER TABLE "invitation_organisations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE api_role text;
BEGIN
	FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
			EXECUTE format('REVOKE ALL ON "invitation_organisations" FROM %I', api_role);
		END IF;
	END LOOP;
END $$;
