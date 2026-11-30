-- 0023: a single protected owner, using the existing membership records. Additive only.
-- No existing row is changed; the first owner is assigned by an approved script.
CREATE TABLE "worktrack_owner" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"membership_id" uuid NOT NULL REFERENCES "worktrack_memberships"("id"),
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worktrack_owner_single_row" CHECK ("singleton")
);
--> statement-breakpoint
ALTER TABLE "worktrack_owner" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE api_role text;
BEGIN
	FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
		IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
			EXECUTE format('REVOKE ALL ON "worktrack_owner" FROM %I', api_role);
		END IF;
	END LOOP;
END $$;
--> statement-breakpoint
-- Ownership can move to another account but can never be removed.
CREATE FUNCTION keep_an_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'There must always be an owner: transfer ownership instead.';
END $$;
--> statement-breakpoint
CREATE TRIGGER "worktrack_owner_kept" BEFORE DELETE ON "worktrack_owner" FOR EACH ROW EXECUTE FUNCTION keep_an_owner();
--> statement-breakpoint
CREATE TRIGGER "worktrack_owner_not_emptied" BEFORE TRUNCATE ON "worktrack_owner" FOR EACH STATEMENT EXECUTE FUNCTION keep_an_owner();
--> statement-breakpoint
-- Only an active administrator can become the owner.
CREATE FUNCTION owner_must_be_administrator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM worktrack_memberships m LEFT JOIN employees e ON e.id = m.employee_id
		WHERE m.id = NEW.membership_id AND m.is_active AND m.is_config_admin AND coalesce(e.is_active, true)
	) THEN
		RAISE EXCEPTION 'The owner must be an active administrator.';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "worktrack_owner_is_administrator" BEFORE INSERT OR UPDATE ON "worktrack_owner" FOR EACH ROW EXECUTE FUNCTION owner_must_be_administrator();
--> statement-breakpoint
-- A second line of defence behind the application's rules: the owner's membership keeps
-- its access even if something else tries to change it.
CREATE FUNCTION protect_owner_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM worktrack_owner WHERE membership_id = OLD.id) THEN
		IF TG_OP = 'DELETE' THEN
			RAISE EXCEPTION 'The owner account is protected.';
		END IF;
		IF NOT NEW.is_active OR NOT NEW.is_config_admin OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
			OR NEW.microsoft_tenant_id <> OLD.microsoft_tenant_id OR NEW.microsoft_object_id <> OLD.microsoft_object_id THEN
			RAISE EXCEPTION 'The owner account is protected.';
		END IF;
	END IF;
	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "worktrack_memberships_protect_owner" BEFORE UPDATE OR DELETE ON "worktrack_memberships" FOR EACH ROW EXECUTE FUNCTION protect_owner_membership();
--> statement-breakpoint
CREATE FUNCTION protect_owner_employee() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT NEW.is_active AND EXISTS (
		SELECT 1 FROM worktrack_owner o JOIN worktrack_memberships m ON m.id = o.membership_id WHERE m.employee_id = OLD.id
	) THEN
		RAISE EXCEPTION 'The owner account is protected.';
	END IF;
	RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "employees_protect_owner" BEFORE UPDATE ON "employees" FOR EACH ROW EXECUTE FUNCTION protect_owner_employee();
