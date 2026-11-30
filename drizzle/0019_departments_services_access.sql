-- 0019: departments, organisation projects and services, and client access.
-- Additive only: new tables, one nullable column and one defaulted column.
-- No existing row is changed. Marking the internal organisation and granting
-- access are separate, approved data steps (scripts/transition).
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_membership_id" uuid REFERENCES "worktrack_memberships"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departments_name_not_blank" CHECK ("name" ~ '\S')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "departments_name_key" ON "departments" (lower(btrim("name")));
--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "department_id" uuid REFERENCES "departments"("id");
--> statement-breakpoint
CREATE INDEX "employees_department_idx" ON "employees" ("department_id");
--> statement-breakpoint
-- Marks TechSpecialist itself. An organisation's kind cannot change, so this is a flag.
ALTER TABLE "organisations" ADD COLUMN "is_internal" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_internal_is_employer" CHECK (NOT "is_internal" OR "kind" = 'employer');
--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_one_internal" ON "organisations" ("is_internal") WHERE "is_internal";
--> statement-breakpoint
-- Official projects and services, configured by administrators for each organisation.
CREATE TABLE "organisation_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL REFERENCES "organisations"("id"),
	"name" text NOT NULL,
	"service_type" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_membership_id" uuid NOT NULL REFERENCES "worktrack_memberships"("id"),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_services_name_not_blank" CHECK ("name" ~ '\S'),
	CONSTRAINT "organisation_services_type_check" CHECK ("service_type" IN ('project', 'service'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_services_name_key" ON "organisation_services" ("organisation_id", lower(btrim("name"))) WHERE "archived_at" IS NULL;
--> statement-breakpoint
-- Lets a work entry prove that its service belongs to its organisation.
CREATE UNIQUE INDEX "organisation_services_id_organisation_key" ON "organisation_services" ("id", "organisation_id");
--> statement-breakpoint
-- Which client organisations a person may report work for. Revoked, never deleted.
CREATE TABLE "employee_organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL REFERENCES "employees"("id"),
	"organisation_id" uuid NOT NULL REFERENCES "organisations"("id"),
	"granted_by_membership_id" uuid REFERENCES "worktrack_memberships"("id"),
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by_membership_id" uuid REFERENCES "worktrack_memberships"("id"),
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "employee_organisations_open_key" ON "employee_organisations" ("employee_id", "organisation_id") WHERE "revoked_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "employee_organisations_organisation_idx" ON "employee_organisations" ("organisation_id");
--> statement-breakpoint
-- The application connects as the table owner. Supabase's public API roles get nothing.
ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "organisation_services" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "employee_organisations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE api_role text;
BEGIN
	FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
			EXECUTE format('REVOKE ALL ON "departments", "organisation_services", "employee_organisations" FROM %I', api_role);
		END IF;
	END LOOP;
END $$;
