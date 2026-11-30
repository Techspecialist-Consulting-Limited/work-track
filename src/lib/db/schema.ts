import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const membershipRoleEnum = pgEnum("membership_role", ["staff", "hr", "chairman"]);
export const taskStatusEnum = pgEnum("task_status", ["ongoing", "done", "blocked", "dropped"]);
export const entryTypeEnum = pgEnum("entry_type", ["work", "break"]);
export const workLocationEnum = pgEnum("work_location", ["office", "home", "unknown"]);
export const workTypeEnum = pgEnum("work_type", ["normal", "overtime"]);

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/**
 * Organisations are either employers (kind='employer') or client sites
 * (kind='client'). An employee's employing organisation is never replaced by
 * the client they are deployed to. Kind is immutable — enforced by the
 * organisations_kind_immutable trigger in migration 0008 (not representable
 * in Drizzle).
 */
export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    /** Marks TechSpecialist itself; at most one, and always an employer. */
    isInternal: boolean("is_internal").notNull().default(false),
    /** Kept for history but no longer offered anywhere. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByMembershipId: uuid("created_by_membership_id").references((): AnyPgColumn => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("organisations_one_internal").on(t.isInternal).where(sql`${t.isInternal}`),
    check("organisations_internal_is_employer", sql`NOT is_internal OR kind = 'employer'`),
    uniqueIndex("organisations_kind_name_key").on(
      t.kind,
      sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`
    ),
    index("organisations_kind_idx").on(t.kind, t.isActive),
    check("organisations_name_not_blank", sql`length(btrim(name)) > 0`),
    check("organisations_kind_check", sql`kind IN ('employer', 'client')`),
  ]
);

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeCode: text("employee_code"),
    fullName: text("full_name").notNull(),
    jobTitle: text("job_title").notNull(),
    department: text("department").notNull().default(""),
    avatarUrl: text("avatar_url"),
    isActive: boolean("is_active").notNull().default(true),
    /** 'in_house' reports against projects/tasks; 'client_site' reports against the assigned client's catalogue. */
    workArrangement: text("work_arrangement").notNull().default("in_house"),
    employerOrganisationId: uuid("employer_organisation_id").references(() => organisations.id),
    /** Client deployment — only set when work_arrangement = 'client_site'. */
    clientOrganisationId: uuid("client_organisation_id").references(() => organisations.id),
    /** Assigned by an administrator. Replaces teams and the free-text department. */
    departmentId: uuid("department_id").references((): AnyPgColumn => departments.id),
    ...timestamps,
  },
  (t) => [
    check("employees_work_arrangement_check", sql`work_arrangement IN ('in_house', 'client_site')`),
    check(
      "employees_arrangement_client_check",
      sql`(work_arrangement = 'in_house' AND client_organisation_id IS NULL) OR (work_arrangement = 'client_site' AND client_organisation_id IS NOT NULL)`
    ),
    index("employees_client_organisation_idx").on(t.clientOrganisationId),
    index("employees_employer_organisation_idx").on(t.employerOrganisationId),
    index("employees_department_idx").on(t.departmentId),
  ]
);

export const memberships = pgTable(
  "worktrack_memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").references(() => employees.id),
    role: membershipRoleEnum("role").notNull(),
    microsoftTenantId: text("microsoft_tenant_id").notNull(),
    microsoftObjectId: text("microsoft_object_id").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /** Configuration permission, independent of HR/chairman reporting access. */
    isConfigAdmin: boolean("is_config_admin").notNull().default(false),
    /** Set when switched off with the whole account; reactivation restores only these. */
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    /** Last team the staff member selected; validated against employee_teams on use. */
    activeTeamId: uuid("active_team_id").references((): AnyPgColumn => teams.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("memberships_tenant_oid_role_key").on(
      t.microsoftTenantId,
      t.microsoftObjectId,
      t.role
    ),
    index("memberships_employee_idx").on(t.employeeId),
    index("memberships_active_team_idx").on(t.activeTeamId),
    check(
      "memberships_staff_requires_employee",
      sql`role <> 'staff' OR employee_id IS NOT NULL`
    ),
  ]
);

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    /** Exactly one default team keeps auto-provisioned staff usable. */
    isDefault: boolean("is_default").notNull().default(false),
    /** 'backfill' marks teams auto-created from employee departments, unverified. */
    origin: text("origin").notNull().default("admin"),
    createdByMembershipId: uuid("created_by_membership_id").references((): AnyPgColumn => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("teams_name_key").on(sql`lower(${t.name})`),
    uniqueIndex("teams_default_key")
      .on(t.isDefault)
      .where(sql`${t.isDefault}`),
    index("teams_active_idx").on(t.isActive),
    check("teams_name_not_blank", sql`length(btrim(name)) > 0`),
    check("teams_origin_check", sql`origin IN ('admin', 'backfill')`),
  ]
);

export const employeeTeams = pgTable(
  "employee_teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("employee_teams_employee_team_key").on(t.employeeId, t.teamId),
    index("employee_teams_team_idx").on(t.teamId),
  ]
);

export const teamProjects = pgTable(
  "team_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    /** 'staff' projects were added from the staff form and may await promotion. */
    origin: text("origin").notNull().default("admin"),
    createdByEmployeeId: uuid("created_by_employee_id").references(() => employees.id),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    promotedAt: timestamp("promoted_at", { withTimezone: true }),
    promotedByMembershipId: uuid("promoted_by_membership_id").references(() => memberships.id),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("team_projects_team_name_key")
      .on(t.teamId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    index("team_projects_team_idx").on(t.teamId, t.isActive),
    check("team_projects_name_not_blank", sql`length(btrim(name)) > 0`),
    check("team_projects_origin_check", sql`origin IN ('admin', 'staff')`),
  ]
);

/**
 * Per-client category catalogue for client-site reporting. Admin-created rows
 * are 'approved'; staff suggestions are 'pending' until reviewed. Rejected
 * rows are never deleted so historical entries keep resolving. Name uniqueness
 * is case- and whitespace-insensitive via the normalised expression index
 * (same expression as migration 0008).
 *
 * The client_categories_client_kind / client_subcategories_client_kind
 * triggers (migration 0008) enforce that client_organisation_id references a
 * kind='client' organisation — not representable in Drizzle.
 */
export const clientCategories = pgTable(
  "client_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientOrganisationId: uuid("client_organisation_id")
      .notNull()
      .references(() => organisations.id),
    name: text("name").notNull(),
    approvalStatus: text("approval_status").notNull().default("approved"),
    isActive: boolean("is_active").notNull().default(true),
    createdByEmployeeId: uuid("created_by_employee_id").references(() => employees.id),
    reviewedByMembershipId: uuid("reviewed_by_membership_id").references(() => memberships.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("client_categories_name_key")
      .on(t.clientOrganisationId, sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`)
      .where(sql`approval_status <> 'rejected'`),
    uniqueIndex("client_categories_id_client_key").on(t.id, t.clientOrganisationId),
    index("client_categories_client_idx").on(t.clientOrganisationId, t.approvalStatus, t.isActive),
    check("client_categories_name_not_blank", sql`length(btrim(name)) > 0`),
    check("client_categories_status_check", sql`approval_status IN ('approved', 'pending', 'rejected')`),
  ]
);

export const clientSubcategories = pgTable(
  "client_subcategories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientOrganisationId: uuid("client_organisation_id")
      .notNull()
      .references(() => organisations.id),
    categoryId: uuid("category_id").notNull(),
    name: text("name").notNull(),
    approvalStatus: text("approval_status").notNull().default("approved"),
    isActive: boolean("is_active").notNull().default(true),
    createdByEmployeeId: uuid("created_by_employee_id").references(() => employees.id),
    reviewedByMembershipId: uuid("reviewed_by_membership_id").references(() => memberships.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    ...timestamps,
  },
  (t) => [
    // Subcategory's client must equal its parent category's client.
    foreignKey({
      columns: [t.categoryId, t.clientOrganisationId],
      foreignColumns: [clientCategories.id, clientCategories.clientOrganisationId],
      name: "client_subcategories_category_client_fk",
    }),
    uniqueIndex("client_subcategories_name_key")
      .on(t.categoryId, sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`)
      .where(sql`approval_status <> 'rejected'`),
    uniqueIndex("client_subcategories_id_category_key").on(t.id, t.categoryId),
    index("client_subcategories_client_idx").on(t.clientOrganisationId, t.approvalStatus, t.isActive),
    index("client_subcategories_category_idx").on(t.categoryId, t.approvalStatus, t.isActive),
    check("client_subcategories_name_not_blank", sql`length(btrim(name)) > 0`),
    check("client_subcategories_status_check", sql`approval_status IN ('approved', 'pending', 'rejected')`),
  ]
);

/* Catalogue template library — independent snapshots applied to client catalogues. */
export const catalogueTemplates = pgTable(
  "catalogue_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("catalogue_templates_name_key").on(
      sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`
    ),
    check("catalogue_templates_name_not_blank", sql`length(btrim(name)) > 0`),
  ]
);

export const catalogueTemplateCategories = pgTable(
  "catalogue_template_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => catalogueTemplates.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("catalogue_template_categories_name_key").on(
      t.templateId,
      sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`
    ),
    index("catalogue_template_categories_template_idx").on(t.templateId),
    check("catalogue_template_categories_name_not_blank", sql`length(btrim(name)) > 0`),
  ]
);

export const catalogueTemplateSubcategories = pgTable(
  "catalogue_template_subcategories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateCategoryId: uuid("template_category_id")
      .notNull()
      .references(() => catalogueTemplateCategories.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("catalogue_template_subcategories_name_key").on(
      t.templateCategoryId,
      sql`regexp_replace(lower(btrim(${t.name})), '\s+', ' ', 'g')`
    ),
    index("catalogue_template_subcategories_category_idx").on(t.templateCategoryId),
    check("catalogue_template_subcategories_name_not_blank", sql`length(btrim(name)) > 0`),
  ]
);

export const taskCategories = pgTable(
  "task_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("task_categories_name_key").on(t.name)]
);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    categoryId: uuid("category_id").references(() => taskCategories.id),
    /** Team the task belongs to; null on legacy tasks created before teams existed. */
    teamId: uuid("team_id").references(() => teams.id),
    /** Catalog project this task represents; null on legacy tasks. */
    projectId: uuid("project_id").references(() => teamProjects.id),
    title: text("title").notNull(),
    description: text("description"),
    currentStatus: taskStatusEnum("current_status").notNull().default("ongoing"),
    blockerReason: text("blocker_reason"),
    droppedReason: text("dropped_reason"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }).notNull().defaultNow(),
    managementReview: jsonb("management_review").$type<{
      status: "accepted" | "needs_changes";
      note?: string;
      reviewedAt: string;
    } | null>(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    /** 'recovery_default' when the status was not recorded and a default was used. */
    statusSource: text("status_source").notNull().default("recorded"),
    /** 'recovery_provisional' when the description/details were never recorded. */
    detailsSource: text("details_source").notNull().default("recorded"),
    recoveryImportId: uuid("recovery_import_id").references(() => recoveryImports.id),
    ...timestamps,
  },
  (t) => [
    index("tasks_employee_idx").on(t.employeeId),
    index("tasks_category_idx").on(t.categoryId),
    index("tasks_team_idx").on(t.teamId),
    index("tasks_project_idx").on(t.projectId),
    uniqueIndex("tasks_employee_project_key")
      .on(t.employeeId, t.projectId)
      .where(sql`${t.projectId} IS NOT NULL AND ${t.archivedAt} IS NULL`),
    index("tasks_recovery_import_idx").on(t.recoveryImportId),
    check(
      "tasks_status_source_check",
      sql`status_source IN ('recorded', 'recovery_default')`
    ),
    check(
      "tasks_details_source_check",
      sql`details_source IN ('recorded', 'recovery_default', 'recovery_provisional')`
    ),
  ]
);

/**
 * A main task is reusable across days. Each working date gets one cycle so
 * subtask checklists and daily completion stay independent of task status.
 */
export const taskCycles = pgTable(
  "task_cycles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id),
    workDate: date("work_date", { mode: "string" }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("task_cycles_task_date_key").on(t.taskId, t.workDate)]
);

export const taskSubtasks = pgTable(
  "task_subtasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id),
    cycleId: uuid("cycle_id")
      .notNull()
      .references(() => taskCycles.id),
    workDate: date("work_date", { mode: "string" }).notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: taskStatusEnum("status").notNull().default("ongoing"),
    displayOrder: integer("display_order").notNull().default(0),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    statusSource: text("status_source").notNull().default("recorded"),
    detailsSource: text("details_source").notNull().default("recorded"),
    recoveryImportId: uuid("recovery_import_id").references(() => recoveryImports.id),
    ...timestamps,
  },
  (t) => [
    index("task_subtasks_task_order_idx").on(t.taskId, t.displayOrder),
    index("task_subtasks_task_date_idx").on(t.taskId, t.workDate),
    index("task_subtasks_recovery_import_idx").on(t.recoveryImportId),
    check("task_subtasks_title_not_blank", sql`length(btrim(title)) > 0`),
    check(
      "task_subtasks_status_source_check",
      sql`status_source IN ('recorded', 'recovery_default')`
    ),
    check(
      "task_subtasks_details_source_check",
      sql`details_source IN ('recorded', 'recovery_default', 'recovery_provisional')`
    ),
  ]
);

export const taskProgressUpdates = pgTable(
  "task_progress_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id),
    subtaskId: uuid("subtask_id").references(() => taskSubtasks.id),
    authorEmployeeId: uuid("author_employee_id")
      .notNull()
      .references(() => employees.id),
    body: text("body").notNull(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    editedByMembershipId: uuid("edited_by_membership_id").references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    index("task_progress_updates_task_idx").on(t.taskId),
    index("task_progress_updates_subtask_idx").on(t.subtaskId),
    check("task_progress_updates_body_not_blank", sql`length(btrim(body)) > 0`),
  ]
);

export const taskProgressUpdateRevisions = pgTable(
  "task_progress_update_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    progressUpdateId: uuid("progress_update_id")
      .notNull()
      .references(() => taskProgressUpdates.id),
    previousBody: text("previous_body").notNull(),
    revisedByMembershipId: uuid("revised_by_membership_id").references(() => memberships.id),
    revisedAt: timestamp("revised_at", { withTimezone: true }).notNull().defaultNow(),
    revisionReason: text("revision_reason"),
  },
  (t) => [index("task_progress_update_revisions_update_idx").on(t.progressUpdateId)]
);

export const taskStatusHistory = pgTable(
  "task_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id),
    previousStatus: taskStatusEnum("previous_status"),
    newStatus: taskStatusEnum("new_status").notNull(),
    changedByMembershipId: uuid("changed_by_membership_id").references(() => memberships.id),
    changeNote: text("change_note"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("task_status_history_task_idx").on(t.taskId)]
);

export const subtaskStatusHistory = pgTable(
  "subtask_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subtaskId: uuid("subtask_id")
      .notNull()
      .references(() => taskSubtasks.id),
    previousStatus: taskStatusEnum("previous_status"),
    newStatus: taskStatusEnum("new_status").notNull(),
    changedByMembershipId: uuid("changed_by_membership_id").references(() => memberships.id),
    changeNote: text("change_note"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("subtask_status_history_subtask_idx").on(t.subtaskId)]
);

/* -------------------------------------------------------------------------- */
/* Departments, organisation services and client access (migration 0019).     */
/* -------------------------------------------------------------------------- */

export const departments = pgTable(
  "departments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdByMembershipId: uuid("created_by_membership_id").references((): AnyPgColumn => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("departments_name_key").on(sql`lower(btrim(${t.name}))`),
    check("departments_name_not_blank", sql`name ~ '\\S'`),
  ]
);

/** Official projects and services of one organisation. Only administrators write these. */
export const organisationServices = pgTable(
  "organisation_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id),
    name: text("name").notNull(),
    serviceType: text("service_type").$type<"project" | "service">().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByMembershipId: uuid("created_by_membership_id")
      .notNull()
      .references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("organisation_services_name_key")
      .on(t.organisationId, sql`lower(btrim(${t.name}))`)
      .where(sql`${t.archivedAt} IS NULL`),
    uniqueIndex("organisation_services_id_organisation_key").on(t.id, t.organisationId),
    check("organisation_services_name_not_blank", sql`name ~ '\\S'`),
    check("organisation_services_type_check", sql`service_type IN ('project', 'service')`),
  ]
);

/** Client access. A grant is revoked, never deleted. */
export const employeeOrganisations = pgTable(
  "employee_organisations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id),
    grantedByMembershipId: uuid("granted_by_membership_id").references(() => memberships.id),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    revokedByMembershipId: uuid("revoked_by_membership_id").references(() => memberships.id),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("employee_organisations_open_key")
      .on(t.employeeId, t.organisationId)
      .where(sql`${t.revokedAt} IS NULL`),
    index("employee_organisations_organisation_idx").on(t.organisationId),
  ]
);

export const timeEntries = pgTable(
  "time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    entryType: entryTypeEnum("entry_type").notNull(),
    taskId: uuid("task_id").references(() => tasks.id),
    subtaskId: uuid("subtask_id").references(() => taskSubtasks.id),
    /** Client-site work references — set instead of taskId, never both (DB check). */
    clientCategoryId: uuid("client_category_id").references(() => clientCategories.id),
    clientSubcategoryId: uuid("client_subcategory_id").references(() => clientSubcategories.id),
    description: text("description"),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    /** Null while a break is still running. */
    endAt: timestamp("end_at", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    normalMinutes: integer("normal_minutes"),
    overtimeMinutes: integer("overtime_minutes"),
    workLocation: workLocationEnum("work_location"),
    workType: workTypeEnum("work_type"),
    evidenceLink: text("evidence_link"),
    isReportedOvertime: boolean("is_reported_overtime").notNull().default(false),
    revisionCount: integer("revision_count").notNull().default(0),
    createdByMembershipId: uuid("created_by_membership_id").references(() => memberships.id),
    updatedByMembershipId: uuid("updated_by_membership_id").references(() => memberships.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidReason: text("void_reason"),
    recoveryImportId: uuid("recovery_import_id").references(() => recoveryImports.id),
    /** 'app' for the unified form; older rows are 'legacy', 'legacy_rebuilt' or 'demo'. */
    recordSource: text("record_source").$type<"app" | "legacy" | "legacy_rebuilt" | "demo">().notNull().default("legacy"),
    organisationId: uuid("organisation_id").references(() => organisations.id),
    serviceId: uuid("service_id"),
    departmentId: uuid("department_id").references(() => departments.id),
    deliverable: text("deliverable"),
    /** Chosen by staff for work recorded from now on; empty on older entries. */
    workStatus: text("work_status").$type<"done" | "in_progress" | "pending" | "blocked">(),
    /** Earlier classification of an old entry, kept as text. */
    legacyLabel: text("legacy_label"),
    ...timestamps,
  },
  (t) => [
    index("time_entries_organisation_start_idx").on(t.organisationId, t.startAt),
    index("time_entries_service_idx").on(t.serviceId),
    index("time_entries_department_start_idx").on(t.departmentId, t.startAt),
    // The service must belong to the entry's organisation.
    foreignKey({
      columns: [t.serviceId, t.organisationId],
      foreignColumns: [organisationServices.id, organisationServices.organisationId],
      name: "time_entries_service_organisation_fk",
    }),
    check("time_entries_record_source_check", sql`record_source IN ('app', 'legacy', 'legacy_rebuilt', 'demo')`),
    check(
      "time_entries_work_status_check",
      sql`work_status IS NULL OR (entry_type = 'work' AND work_status IN ('done', 'in_progress', 'pending', 'blocked'))`
    ),
    check(
      "time_entries_break_unclassified",
      sql`entry_type <> 'break' OR (organisation_id IS NULL AND service_id IS NULL AND deliverable IS NULL)`
    ),
    index("time_entries_employee_start_idx").on(t.employeeId, t.startAt),
    index("time_entries_start_idx").on(t.startAt),
    index("time_entries_task_idx").on(t.taskId),
    index("time_entries_subtask_idx").on(t.subtaskId),
    index("time_entries_client_category_idx").on(t.clientCategoryId),
    index("time_entries_client_subcategory_idx").on(t.clientSubcategoryId),
    index("time_entries_recovery_import_idx").on(t.recoveryImportId),
    // The entry's category must be the subcategory's own category.
    foreignKey({
      columns: [t.clientSubcategoryId, t.clientCategoryId],
      foreignColumns: [clientSubcategories.id, clientSubcategories.categoryId],
      name: "time_entries_client_pair_fk",
    }),
    check(
      "time_entries_end_after_start",
      sql`end_at IS NULL OR end_at > start_at`
    ),
    check(
      "time_entries_work_fields",
      sql`entry_type <> 'work' OR (work_location IS NOT NULL AND work_type IS NOT NULL AND end_at IS NOT NULL AND duration_minutes IS NOT NULL AND ((record_source = 'app' AND organisation_id IS NOT NULL AND service_id IS NOT NULL AND description IS NOT NULL AND description ~ '\\S' AND client_category_id IS NULL AND client_subcategory_id IS NULL AND task_id IS NULL AND subtask_id IS NULL) OR (record_source <> 'app' AND ((task_id IS NOT NULL AND client_category_id IS NULL AND client_subcategory_id IS NULL) OR (task_id IS NULL AND client_category_id IS NOT NULL AND client_subcategory_id IS NOT NULL)))))`
    ),
    check(
      "time_entries_break_fields",
      sql`entry_type <> 'break' OR (task_id IS NULL AND subtask_id IS NULL AND work_location IS NULL AND work_type IS NULL)`
    ),
  ]
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorMembershipId: uuid("actor_membership_id").references(() => memberships.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    requestId: text("request_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_events_entity_idx").on(t.entityType, t.entityId)]
);

export const recoveryImports = pgTable(
  "recovery_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    importKey: text("import_key").notNull(),
    sourceFile: text("source_file").notNull(),
    sourceSha256: text("source_sha256").notNull(),
    sourceExportedAt: timestamp("source_exported_at", { withTimezone: true }).notNull(),
    timezone: text("timezone").notNull(),
    summary: jsonb("summary").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("recovery_imports_key_key").on(t.importKey)]
);

export const recoveryImportRecords = pgTable(
  "recovery_import_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    importId: uuid("import_id")
      .notNull()
      .references(() => recoveryImports.id),
    entityType: text("entity_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    targetId: uuid("target_id"),
    canonicalSourceId: uuid("canonical_source_id"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("recovery_import_records_unique").on(t.importId, t.entityType, t.sourceId),
    index("recovery_import_records_target_idx").on(t.entityType, t.targetId),
  ]
);

export const invitations = pgTable(
  "worktrack_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    role: membershipRoleEnum("role").notNull(),
    invitedByMembershipId: uuid("invited_by_membership_id").references(() => memberships.id),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    /** sha256 of the single-use token; NULL for legacy chairman email invites. */
    tokenHash: text("token_hash"),
    /** AES-GCM ciphertext of the raw token so admins can re-copy the invite link. */
    tokenCipher: text("token_cipher"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    employerOrganisationId: uuid("employer_organisation_id").references(() => organisations.id),
    clientOrganisationId: uuid("client_organisation_id").references(() => organisations.id),
    workArrangement: text("work_arrangement"),
    teamId: uuid("team_id").references(() => teams.id),
    /** Department the person is placed in when they accept. */
    departmentId: uuid("department_id").references((): AnyPgColumn => departments.id),
    /** Email delivery state for the invitation link: sent | failed | skipped. */
    emailStatus: text("email_status"),
    emailAttemptedAt: timestamp("email_attempted_at", { withTimezone: true }),
    emailLastError: text("email_last_error"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("invitations_email_role_key").on(t.email, t.role),
    uniqueIndex("invitations_token_hash_key").on(t.tokenHash).where(sql`${t.tokenHash} IS NOT NULL`),
    index("invitations_email_idx").on(t.email),
    check(
      "invitations_work_arrangement_check",
      sql`${t.workArrangement} IS NULL OR ${t.workArrangement} IN ('in_house', 'client_site')`
    ),
  ]
);

/**
 * The one protected owner: a single row pointing at a membership. Triggers (migration 0023)
 * stop it being removed and keep that membership's access.
 */
export const worktrackOwner = pgTable(
  "worktrack_owner",
  {
    singleton: boolean("singleton").primaryKey().default(true),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  () => [check("worktrack_owner_single_row", sql`singleton`)]
);

/** Client organisations an invitation grants. */
export const invitationOrganisations = pgTable(
  "invitation_organisations",
  {
    invitationId: uuid("invitation_id")
      .notNull()
      .references(() => invitations.id, { onDelete: "cascade" }),
    organisationId: uuid("organisation_id")
      .notNull()
      .references(() => organisations.id),
  },
  (t) => [primaryKey({ name: "invitation_organisations_pkey", columns: [t.invitationId, t.organisationId] })]
);

export const worktrackSettings = pgTable("worktrack_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Evidence files attached to work entries. Binaries live in private object
 * storage (Supabase Storage bucket `worktrack-evidence`); this table only
 * holds metadata. `entry_id` is NULL between upload and entry save — pending
 * uploads are linked by addWorkEntry/editWorkEntry and abandoned rows are
 * reaped by the attachments API.
 */
export const timeEntryAttachments = pgTable(
  "time_entry_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id").references(() => timeEntries.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** Object key inside the private storage bucket. */
    storagePath: text("storage_path").notNull(),
    uploadedByMembershipId: uuid("uploaded_by_membership_id").references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    index("time_entry_attachments_entry_idx").on(t.entryId),
    index("time_entry_attachments_employee_idx").on(t.employeeId),
    index("time_entry_attachments_pending_idx").on(t.employeeId, t.createdAt).where(sql`${t.entryId} IS NULL`),
  ]
);

/* -------------------------------------------------------------------------- */
/* Complaints: one shared record + one conversation history (web + mobile).   */
/* Binaries live in private Supabase Storage; DB stores metadata/links only.   */
/* -------------------------------------------------------------------------- */

export const complaints = pgTable(
  "complaints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Human-readable reference, e.g. WT-0001. */
    reference: text("reference").notNull(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    subject: text("subject").notNull(),
    description: text("description").notNull(),
    /** The project or service the request is about, when the person named one. */
    serviceId: uuid("service_id").references((): AnyPgColumn => organisationServices.id),
    status: text("status").notNull().default("new"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    unreadByManagement: boolean("unread_by_management").notNull().default(true),
    unreadByStaff: boolean("unread_by_staff").notNull().default(false),
    assignedToMembershipId: uuid("assigned_to_membership_id").references(() => memberships.id),
    assignedToLabel: text("assigned_to_label"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    /** Soft delete: a withdrawn complaint stays in the DB for audit but leaves all inboxes. */
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnByMembershipId: uuid("withdrawn_by_membership_id").references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("complaints_reference_key").on(t.reference),
    index("complaints_employee_idx").on(t.employeeId, t.submittedAt),
    index("complaints_status_idx").on(t.status, t.lastMessageAt),
    check(
      "complaints_status_check",
      sql`status IN ('new', 'in_progress', 'awaiting_staff', 'resolved', 'reopened')`
    ),
    check(
      "complaints_category_check",
      sql`category IN ('payroll', 'workplace', 'scheduling', 'equipment', 'policy', 'other')`
    ),
    check("complaints_subject_not_blank", sql`length(btrim(subject)) > 0`),
  ]
);

export const complaintMessages = pgTable(
  "complaint_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    senderType: text("sender_type").notNull(),
    senderMembershipId: uuid("sender_membership_id").references(() => memberships.id),
    senderEmployeeId: uuid("sender_employee_id").references(() => employees.id),
    senderName: text("sender_name").notNull(),
    senderRole: text("sender_role"),
    body: text("body").notNull(),
    meta: jsonb("meta").$type<{
      type?: "status_change" | "resolution" | "request_info";
      fromStatus?: string;
      toStatus?: string;
    } | null>(),
    ...timestamps,
  },
  (t) => [
    index("complaint_messages_complaint_idx").on(t.complaintId, t.createdAt),
    check(
      "complaint_messages_sender_type_check",
      sql`sender_type IN ('staff', 'management', 'system')`
    ),
    check("complaint_messages_body_not_blank", sql`length(btrim(body)) > 0`),
  ]
);

export const complaintStatusHistory = pgTable(
  "complaint_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    changedByMembershipId: uuid("changed_by_membership_id").references(() => memberships.id),
    changedByName: text("changed_by_name").notNull(),
    changedByRole: text("changed_by_role").notNull(),
    note: text("note"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("complaint_status_history_complaint_idx").on(t.complaintId, t.changedAt),
    check(
      "complaint_status_history_to_check",
      sql`to_status IN ('new', 'in_progress', 'awaiting_staff', 'resolved', 'reopened')`
    ),
  ]
);

export const complaintMessageAttachments = pgTable(
  "complaint_message_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    complaintId: uuid("complaint_id")
      .notNull()
      .references(() => complaints.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => complaintMessages.id, { onDelete: "cascade" }),
    /** Who owns/initiated the upload (staff employee or uploader context). */
    employeeId: uuid("employee_id").references(() => employees.id),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storagePath: text("storage_path").notNull(),
    uploadedByMembershipId: uuid("uploaded_by_membership_id").references(() => memberships.id),
    ...timestamps,
  },
  (t) => [
    index("complaint_message_attachments_complaint_idx").on(t.complaintId),
    index("complaint_message_attachments_message_idx").on(t.messageId),
    index("complaint_message_attachments_pending_idx")
      .on(t.complaintId, t.createdAt)
      .where(sql`${t.messageId} IS NULL`),
  ]
);
