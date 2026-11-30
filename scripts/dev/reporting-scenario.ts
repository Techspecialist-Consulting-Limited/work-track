// Representative management-reporting data. This is deliberately separate from the
// migration-stress fixture in seed-synthetic.mts: `rpt-*` identifies this normal scenario.
import { createHash } from "node:crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../src/lib/db/schema";
import { splitIntervalMinutes } from "../../src/lib/worklog/time";
import { zonedDateTimeToDate } from "../../src/lib/worktrack/schedule-config";
import { DEV_TENANT_ID } from "../../src/lib/auth/dev/accounts.mjs";

const DAYS = [
  "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
  "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13",
  "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20",
  "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26",
] as const;

const people = [
  ["rpt-001", "Amara Okafor", "Product Engineer", "Delivery Engineering", true],
  ["rpt-002", "Chidi Balogun", "Software Engineer", "Delivery Engineering", true],
  ["rpt-003", "Ifeoma Eze", "Business Analyst", "Client Services", true],
  ["rpt-004", "Kunle Adeyemi", "Implementation Specialist", "Client Services", true],
  ["rpt-005", "Mariam Yusuf", "Service Analyst", "Client Services", true],
  ["rpt-006", "Nneka Obi", "Quality Engineer", "Delivery Engineering", true],
  ["rpt-007", "Segun Afolabi", "Operations Officer", "Business Operations", true],
  ["rpt-008", "Zainab Musa", "Technical Consultant", "Client Services", true],
  ["rpt-009", "Sade Martins", "Former Project Coordinator", "Business Operations", false],
  ["rpt-010", "Tunde Akinola", "Former Support Engineer", "Delivery Engineering", false],
] as const;

const departmentNames = ["Delivery Engineering", "Client Services", "Business Operations"] as const;
const clientNames = ["Atlas Health", "Harbour Retail", "Cedar Energy"] as const;

type ServiceKey =
  | "internal-product" | "internal-operations" | "internal-controls"
  | "atlas-portal" | "atlas-support"
  | "harbour-reliability" | "harbour-reporting"
  | "cedar-rollout" | "cedar-advisory";

const serviceDefinitions: Array<[ServiceKey, "internal" | typeof clientNames[number], string, "project" | "service"]> = [
  ["internal-product", "internal", "Product Platform", "project"],
  ["internal-operations", "internal", "Internal Operations", "service"],
  ["internal-controls", "internal", "Quality and Controls", "service"],
  ["atlas-portal", "Atlas Health", "Patient Portal Upgrade", "project"],
  ["atlas-support", "Atlas Health", "Service Operations", "service"],
  ["harbour-reliability", "Harbour Retail", "Commerce Reliability", "project"],
  ["harbour-reporting", "Harbour Retail", "Data Reporting", "service"],
  ["cedar-rollout", "Cedar Energy", "Field Systems Rollout", "project"],
  ["cedar-advisory", "Cedar Energy", "Technical Advisory", "service"],
];

const plans: ServiceKey[][] = [
  ["internal-product", "atlas-portal", "harbour-reliability"],
  ["internal-product", "atlas-portal", "cedar-rollout"],
  ["atlas-portal", "harbour-reporting", "internal-operations"],
  ["cedar-rollout", "atlas-portal", "harbour-reliability"],
  ["atlas-support", "harbour-reliability", "cedar-advisory"],
  ["internal-controls", "atlas-portal", "cedar-rollout"],
  ["internal-operations", "harbour-reporting", "atlas-support"],
  ["cedar-advisory", "harbour-reliability", "atlas-portal"],
  ["internal-operations", "atlas-portal"],
  ["atlas-support", "internal-controls"],
];

const descriptions: Record<ServiceKey, [string, string, string]> = {
  "internal-product": [
    "Implemented the reporting data pipeline and reviewed the automated checks.",
    "Investigated edge cases in date filtering and prepared the correction notes.",
    "Reviewed the release checklist with operations and recorded the remaining actions.",
  ],
  "internal-operations": [
    "Reconciled the weekly operating register and followed up outstanding actions.",
    "Prepared the internal planning pack with current service updates.",
    "Reviewed administration requests and documented the agreed changes.",
  ],
  "internal-controls": [
    "Executed regression checks and documented the observed results.",
    "Reviewed evidence against the control checklist and recorded exceptions.",
    "Updated the test scenarios for historical and overlapping records.",
  ],
  "atlas-portal": [
    "Implemented patient onboarding validation and reviewed integration feedback.",
    "Mapped the referral workflow with the client team and documented open questions.",
    "Tested the portal release candidate and recorded reproducible defects.",
  ],
  "atlas-support": [
    "Triaged service requests and coordinated the agreed technical responses.",
    "Reviewed recurring incidents and updated the support runbook.",
    "Validated the resolved requests with the client service owner.",
  ],
  "harbour-reliability": [
    "Analysed checkout failures and implemented the agreed resilience changes.",
    "Reviewed monitoring alerts with the platform team and refined thresholds.",
    "Tested the recovery workflow and documented the observed timings.",
  ],
  "harbour-reporting": [
    "Reconciled sales extracts and investigated differences in the weekly report.",
    "Prepared the data-quality summary and reviewed it with the client analyst.",
    "Updated the reporting queries for the agreed product classifications.",
  ],
  "cedar-rollout": [
    "Configured the field rollout package and verified the installation sequence.",
    "Reviewed site feedback and updated the deployment readiness log.",
    "Tested device synchronisation and documented the remaining site issues.",
  ],
  "cedar-advisory": [
    "Reviewed the integration design and prepared technical recommendations.",
    "Facilitated the architecture discussion and recorded the agreed decisions.",
    "Assessed the implementation risks and updated the advisory note.",
  ],
};

function uuid(key: string): string {
  const hash = createHash("sha256").update(`worktrack-reporting-scenario:${key}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function at(day: string, hour: number, minute = 0) {
  const [year, month, date] = day.split("-").map(Number);
  return zonedDateTimeToDate(year, month, date, hour, minute);
}

export async function addReportingScenario(client: postgres.Sql) {
  const [{ present }] = await client<{ present: boolean }[]>`
    select exists (select 1 from employees where employee_code = 'rpt-001') as present`;
  if (present) {
    console.log("Representative reporting data is already present.");
    return;
  }

  const [{ internalOrganisationId }] = await client<{ internalOrganisationId: string }[]>`
    select id as "internalOrganisationId" from organisations
    where is_internal or kind = 'employer'
    order by is_internal desc
    limit 1`;
  const [{ adminMembershipId }] = await client<{ adminMembershipId: string }[]>`
    select id as "adminMembershipId" from worktrack_memberships
    where is_config_admin
    order by created_at
    limit 1`;
  const [{ legacyTeamId }] = await client<{ legacyTeamId: string }[]>`
    select id as "legacyTeamId" from teams order by is_default desc, created_at limit 1`;
  if (!internalOrganisationId || !adminMembershipId || !legacyTeamId) {
    throw new Error("The base synthetic structure must be seeded before the reporting scenario.");
  }

  const db = drizzle(client, { schema });
  await db.transaction(async (tx) => {
    const departments = departmentNames.map((name) => ({
      id: uuid(`department:${name}`), name, description: "Synthetic reporting scenario", createdByMembershipId: adminMembershipId,
    }));
    await tx.insert(schema.departments).values(departments).onConflictDoNothing();
    const departmentId = new Map(departments.map((row) => [row.name, row.id]));

    const clients = clientNames.map((name) => ({
      id: uuid(`organisation:${name}`), name, kind: "client", description: "Synthetic reporting scenario",
      createdByMembershipId: adminMembershipId,
    }));
    await tx.insert(schema.organisations).values(clients).onConflictDoNothing();
    const organisationId = new Map<string, string>([["internal", internalOrganisationId]]);
    for (const row of clients) organisationId.set(row.name, row.id);

    const services = serviceDefinitions.map(([key, organisation, name, serviceType]) => ({
      id: uuid(`service:${key}`), organisationId: organisationId.get(organisation)!, name, serviceType,
      createdByMembershipId: adminMembershipId,
    }));
    await tx.insert(schema.organisationServices).values(services).onConflictDoNothing();
    const service = new Map(serviceDefinitions.map(([key, organisation], index) => [key, {
      id: services[index].id, organisationId: organisationId.get(organisation)!,
    }]));

    const employees = people.map(([code, fullName, jobTitle, department, isActive]) => ({
      id: uuid(`employee:${code}`), employeeCode: code, fullName, jobTitle, department: "", isActive,
      workArrangement: "in_house", employerOrganisationId: internalOrganisationId, departmentId: departmentId.get(department),
    }));
    await tx.insert(schema.employees).values(employees);
    const employeeId = new Map(people.map(([code], index) => [code, employees[index].id]));

    const memberships = people.map(([code, , , , isActive]) => ({
      id: uuid(`membership:${code}`), employeeId: employeeId.get(code)!, role: "staff" as const,
      microsoftTenantId: DEV_TENANT_ID, microsoftObjectId: `dev-${code}`, isActive,
    }));
    await tx.insert(schema.memberships).values(memberships);
    const membershipId = new Map(people.map(([code], index) => [code, memberships[index].id]));

    await tx.insert(schema.employeeOrganisations).values(
      people.flatMap(([code], personIndex) => [...new Set(plans[personIndex].map((key) => service.get(key)!.organisationId))]
        .filter((id) => id !== internalOrganisationId)
        .map((id) => ({
          id: uuid(`access:${code}:${id}`), employeeId: employeeId.get(code)!, organisationId: id,
          grantedByMembershipId: adminMembershipId,
        })))
    );

    const legacyTasks = people.slice(8).map(([code]) => ({
      id: uuid(`legacy-task:${code}`), employeeId: employeeId.get(code)!, teamId: legacyTeamId,
      title: code === "rpt-009" ? "Earlier project coordination" : "Earlier service support",
      currentStatus: "done" as const, createdByMembershipId: membershipId.get(code),
    }));
    await tx.insert(schema.tasks).values(legacyTasks);

    const entries: (typeof schema.timeEntries.$inferInsert)[] = [];
    const evidence: (typeof schema.timeEntryAttachments.$inferInsert)[] = [];
    for (let personIndex = 0; personIndex < people.length; personIndex++) {
      const [code, , , department, isActive] = people[personIndex];
      const lastDay = isActive ? DAYS.length : personIndex === 8 ? 9 : 12;
      for (let dayIndex = 0; dayIndex < lastDay; dayIndex++) {
        const day = DAYS[dayIndex];
        if ((personIndex * 3 + dayIndex) % 17 === 0) continue; // A reporting gap, with no reason inferred.
        const primaryKey = plans[personIndex][(dayIndex + personIndex) % plans[personIndex].length];
        const secondaryKey = plans[personIndex][(dayIndex + personIndex + 1) % plans[personIndex].length];
        const slots: Array<[number, number, number, number, ServiceKey, string]> = [
          [9, 0, 10, 0, primaryKey, descriptions[primaryKey][0]],
          [10, 0, 11, 0, primaryKey, descriptions[primaryKey][0]],
          [11, 0, 12, 30, primaryKey, descriptions[primaryKey][1]],
          [13, 15, 15, 0, secondaryKey, descriptions[secondaryKey][1]],
          [15, 0, 16, 30, secondaryKey, descriptions[secondaryKey][2]],
        ];
        if ((personIndex + dayIndex) % 6 === 0) {
          slots.push([17, 0, 18, 30, primaryKey, descriptions[primaryKey][2]]);
        }
        if ((personIndex * 2 + dayIndex) % 19 === 5) {
          slots.push([14, 30, 15, 30, primaryKey, "Joined a parallel client review while monitoring the scheduled implementation."]);
        }
        for (let slotIndex = 0; slotIndex < slots.length; slotIndex++) {
          const [startHour, startMinute, endHour, endMinute, serviceKey, description] = slots[slotIndex];
          const chosen = service.get(serviceKey)!;
          const startAt = at(day, startHour, startMinute);
          const endAt = at(day, endHour, endMinute);
          const split = splitIntervalMinutes(startAt.toISOString(), endAt.toISOString());
          const id = uuid(`entry:${code}:${day}:${slotIndex}`);
          const hasEvidence = (personIndex * 11 + dayIndex * 5 + slotIndex) % 31 === 0;
          entries.push({
            id, employeeId: employeeId.get(code)!, entryType: "work", recordSource: "app",
            organisationId: chosen.organisationId, serviceId: chosen.id, departmentId: departmentId.get(department),
            description, startAt, endAt, durationMinutes: Math.round((endAt.getTime() - startAt.getTime()) / 60_000),
            normalMinutes: split.normalMinutes, overtimeMinutes: split.overtimeMinutes,
            workType: split.normalMinutes === 0 ? "overtime" : "normal", workLocation: (personIndex + dayIndex) % 4 === 0 ? "home" : "office",
            evidenceLink: hasEvidence ? `https://example.invalid/worktrack-evidence/${id}` : null,
            createdByMembershipId: membershipId.get(code), createdAt: endAt, updatedAt: endAt,
          });
          if (hasEvidence) evidence.push({
            id: uuid(`attachment:${id}`), entryId: id, employeeId: employeeId.get(code)!,
            fileName: `synthetic-evidence-${day}.pdf`, mimeType: "application/pdf", sizeBytes: 48_000 + dayIndex * 137,
            storagePath: `synthetic-reporting/${code}/${day}.pdf`, uploadedByMembershipId: membershipId.get(code),
            createdAt: endAt, updatedAt: endAt,
          });
        }
        const breakStart = at(day, 12, 30);
        entries.push({
          id: uuid(`break:${code}:${day}`), employeeId: employeeId.get(code)!, entryType: "break",
          startAt: breakStart, endAt: at(day, 13, 15), durationMinutes: 45,
          createdByMembershipId: membershipId.get(code), createdAt: breakStart, updatedAt: breakStart,
        });
      }
    }

    for (let index = 0; index < legacyTasks.length; index++) {
      const [code] = people[index + 8];
      const day = index === 0 ? "2026-10-29" : "2026-10-30";
      const startAt = at(day, 10);
      const endAt = at(day, 12);
      entries.push({
        id: uuid(`legacy-entry:${code}`), employeeId: employeeId.get(code)!, entryType: "work", recordSource: "legacy_rebuilt",
        taskId: legacyTasks[index].id, organisationId: internalOrganisationId,
        legacyLabel: legacyTasks[index].title, description: "", startAt, endAt, durationMinutes: 120,
        normalMinutes: 120, overtimeMinutes: 0, workType: "normal", workLocation: "unknown",
        createdAt: endAt, updatedAt: endAt,
      });
    }

    for (let index = 0; index < entries.length; index += 200) {
      await tx.insert(schema.timeEntries).values(entries.slice(index, index + 200));
    }
    if (evidence.length) await tx.insert(schema.timeEntryAttachments).values(evidence);
    console.log(`Added representative reporting data: ${people.length} people, ${entries.length} time records and ${evidence.length} evidence references.`);
  });
}
