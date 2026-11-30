-- 0026: the project or service a support request is about, if the person names one. Additive;
-- existing requests have none. Naming one creates and grants nothing.
ALTER TABLE "complaints" ADD COLUMN "service_id" uuid;
--> statement-breakpoint
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_service_fk" FOREIGN KEY ("service_id") REFERENCES "organisation_services"("id");
