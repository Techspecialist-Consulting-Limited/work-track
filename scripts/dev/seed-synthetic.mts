// Made-up development data: placeholder accounts plus legacy-shaped records, including the
// irregularities found in production, so migration can be rehearsed. Contains no real data.
// Local, marked development databases only. Adds records; never deletes. Safe to repeat.
import { createHash } from "node:crypto";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "../../src/lib/db/schema";
import { splitIntervalMinutes } from "../../src/lib/worklog/time";
import { getZonedDateKey, zonedDateTimeToDate } from "../../src/lib/worktrack/schedule-config";
import { DEV_ACCOUNTS, DEV_TENANT_ID } from "../../src/lib/auth/dev/accounts.mjs";
import { databaseTarget } from "../../src/lib/env/environment.mjs";
import { requireSafeTarget, sslFor } from "../safety/script-guard.mjs";
import { readMarker } from "../safety/marker.mjs";
import { addReportingScenario } from "./reporting-scenario";

/** Stable ids, so repeating the seed adds nothing. */
function uuid(key: string): string {
  const h = createHash("sha256").update(`worktrack-synthetic:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Lets the made-up Staff account report for two clients. Adds only if it never had any access. */
async function addStaffAccess(client: postgres.Sql) {
  const added = await client`
    insert into employee_organisations (employee_id, organisation_id)
    select e.id, o.id from employees e
    cross join lateral (select id from organisations where kind = 'client' and name in ('Sample Client A', 'Sample Client B')) o
    where e.employee_code = ${DEV_ACCOUNTS.staff.employeeCode}
      and not exists (select 1 from employee_organisations g where g.employee_id = e.id)
    returning id`;
  if (added.length) console.log("Gave the made-up Staff account access to two made-up clients.");
}

/** Made-up departments, projects and services for the new structure. Adds once. */
async function addStructure(client: postgres.Sql) {
  const [{ present }] = await client<{ present: boolean }[]>`select exists (select 1 from departments) as present`;
  if (present) return;
  await drizzle(client, { schema }).transaction(async (tx) => {
    const admin = uuid(`membership:${DEV_ACCOUNTS.executive.employeeCode}`);
    const departments = ["Sample Engineering", "Sample Operations"].map((name) => ({ id: uuid(`department:${name}`), name, createdByMembershipId: admin }));
    await tx.insert(schema.departments).values(departments);
    // Some people stay unassigned, as new starters will be.
    for (const [index, code] of [DEV_ACCOUNTS.staff.employeeCode, DEV_ACCOUNTS.executive.employeeCode, "syn-001", "syn-002"].entries()) {
      await tx.update(schema.employees).set({ departmentId: departments[index % 2].id }).where(eq(schema.employees.employeeCode, code));
    }
    const organisations = await tx.select().from(schema.organisations);
    const services = organisations.flatMap((organisation) => {
      const offered: Array<[string, "project" | "service"]> = organisation.kind === "employer"
        ? [["Application Development", "project"], ["Business Development", "service"], ["Internal Administration", "service"]]
        : [["IT Support", "service"], ["Project Implementation", "project"]];
      return offered.map(([name, serviceType]) => ({
        id: uuid(`service:${organisation.id}:${name}`), organisationId: organisation.id, name, serviceType, createdByMembershipId: admin,
      }));
    });
    await tx.insert(schema.organisationServices).values(services);
    console.log(`Added ${departments.length} made-up departments and ${services.length} projects and services.`);
  });
}

async function main() {
  await requireSafeTarget({ operation: "add synthetic development data", level: "write", argv: [] });
  if (databaseTarget(process.env.DATABASE_URL).kind !== "local") {
    console.error("Refused: synthetic data is only added to a database on this computer.");
    process.exit(1);
  }
  const client = postgres(process.env.DATABASE_URL!, { ssl: sslFor(process.env.DATABASE_URL!), max: 1, max_pipeline: 1 });
  try {
    if ((await readMarker(client)) !== "development") throw new Error("Refused: the database has no development marker.");
    const [{ real }] = await client<{ real: number }[]>`
      select ((select count(*) from employees
               where coalesce(employee_code, '') not like 'syn-%'
                 and coalesce(employee_code, '') not like 'rpt-%')
            + (select count(*) from worktrack_memberships where microsoft_tenant_id <> ${DEV_TENANT_ID}))::int as real`;
    if (real > 0) throw new Error("Refused: this database holds records that are not synthetic.");
    const [{ seeded }] = await client<{ seeded: boolean }[]>`select exists (select 1 from employees where employee_code = 'syn-staff') as seeded`;
    if (seeded) {
      console.log("Synthetic data is already present.");
      await addStructure(client);
      await addStaffAccess(client);
      await addReportingScenario(client);
      return;
    }
    const [{ employer }] = await client<{ employer: string }[]>`select id as employer from organisations where kind = 'employer' limit 1`;
    const [{ general }] = await client<{ general: string }[]>`select id as general from teams where is_default limit 1`;

    await drizzle(client, { schema }).transaction(async (tx) => {
      const clients = ["Sample Client A", "Sample Client B", "Sample Client C"].map((name) => ({ id: uuid(`org:${name}`), name }));
      await tx.insert(schema.organisations).values(clients.map((c) => ({ ...c, kind: "client", description: "Synthetic" })));

      const teams = ["Sample Platform Team", "Sample Support Team"].map((name) => ({ id: uuid(`team:${name}`), name }));
      await tx.insert(schema.teams).values(teams);

      // code, name, job title, text department, client index (client-site), team index, active
      const people: Array<[string, string, string, string, number | null, number | null, boolean]> = [
        [DEV_ACCOUNTS.staff.employeeCode, DEV_ACCOUNTS.staff.name, "Developer", "", null, 0, true],
        [DEV_ACCOUNTS.executive.employeeCode, DEV_ACCOUNTS.executive.name, "Head of Operations", "Operations", null, 0, true],
        ["syn-001", "Sample Analyst", "Analyst", "Sample Platform Team", null, 0, true],
        ["syn-002", "Sample Engineer", "Support Engineer", "", null, 1, true],
        ["syn-003", "Sample Client Officer", "IT Officer", "", 0, null, true],
        ["syn-004", "Sample Site Engineer", "IT Officer", "", 1, null, true],
        ["syn-005", "Sample New Starter", "Associate", "", null, null, true],
        ["syn-006", "Sample Former Colleague", "Engineer", "", null, 1, false],
      ];
      const employee = (code: string) => uuid(`employee:${code}`);
      await tx.insert(schema.employees).values(
        people.map(([code, fullName, jobTitle, department, client, , isActive]) => ({
          id: employee(code), employeeCode: code, fullName, jobTitle, department, isActive,
          workArrangement: client === null ? "in_house" : "client_site",
          employerOrganisationId: employer,
          clientOrganisationId: client === null ? null : clients[client].id,
        }))
      );
      await tx.insert(schema.employeeTeams).values(
        people.flatMap(([code, , , , client, team]) =>
          client === null ? [{ employeeId: employee(code), teamId: team === null ? general : teams[team].id }] : [])
      );

      const membership = (code: string) => uuid(`membership:${code}`);
      await tx.insert(schema.memberships).values(
        people.map(([code, , , , , team, isActive]) => {
          const account = Object.values(DEV_ACCOUNTS).find((a) => a.employeeCode === code);
          const executive = code === DEV_ACCOUNTS.executive.employeeCode;
          return {
            id: membership(code), employeeId: employee(code),
            role: executive ? ("hr" as const) : ("staff" as const),
            isConfigAdmin: executive, isActive,
            microsoftTenantId: DEV_TENANT_ID, microsoftObjectId: account?.oid ?? `dev-${code}`,
            activeTeamId: team === null ? null : teams[team].id,
          };
        })
      );

      const categories = clients.map((c, i) => ({ id: uuid(`category:${i}`), clientOrganisationId: c.id, name: ["IT Support", "Systems", "Training"][i] }));
      await tx.insert(schema.clientCategories).values(categories);
      const subcategories = categories.flatMap((c, i) =>
        ["Hardware", "Software"].map((name) => ({ id: uuid(`subcategory:${i}:${name}`), clientOrganisationId: c.clientOrganisationId, categoryId: c.id, name })));
      await tx.insert(schema.clientSubcategories).values(subcategories);

      const projects = ["Internal Portal", "Service Desk", "Report Automation"].map((name, i) => ({
        id: uuid(`project:${name}`), teamId: teams[i % 2].id, name, origin: i === 2 ? "staff" : "admin",
      }));
      await tx.insert(schema.teamProjects).values(projects);

      // The last 15 working days before today, oldest first.
      const days: string[] = [];
      for (let back = 1; days.length < 15; back++) {
        const date = new Date(Date.now() - back * 86_400_000);
        const weekday = new Date(`${getZonedDateKey(date)}T12:00:00Z`).getUTCDay();
        if (weekday !== 0 && weekday !== 6) days.unshift(getZonedDateKey(date));
      }
      const at = (day: string, hour: number) => {
        const [y, m, d] = day.split("-").map(Number);
        return zonedDateTimeToDate(y, m, d, hour, 0);
      };

      const entries: (typeof schema.timeEntries.$inferInsert)[] = [];
      const tasks: (typeof schema.tasks.$inferInsert)[] = [];
      const cycles = new Map<string, typeof schema.taskCycles.$inferInsert>();
      let n = 0;
      for (const [code, , , , client, team] of people) {
        const own = client === null
          ? [0, 1].map((i) => ({
              id: uuid(`task:${code}:${i}`), employeeId: employee(code),
              // One project task and one older free-title task, as production has both.
              projectId: i === 0 ? projects[(team ?? 0) % 3].id : null,
              teamId: i === 0 ? projects[(team ?? 0) % 3].teamId : null,
              title: i === 0 ? projects[(team ?? 0) % 3].name : "Sample ongoing maintenance",
              currentStatus: i === 0 ? ("ongoing" as const) : ("done" as const),
              // A finished task with no completion time.
              completedAt: null, createdByMembershipId: i === 0 ? membership(code) : null,
            }))
          : [];
        tasks.push(...own);
        days.forEach((day, d) => {
          for (const hour of [9, 10, 11, 14, 15, ...(d % 7 === 3 ? [17] : [])]) {
            const start = at(day, hour);
            const end = at(day, hour + 1);
            const split = splitIntervalMinutes(start.toISOString(), end.toISOString());
            // The oldest week looks like rebuilt history: no creator, location or description.
            const rebuilt = d < 5;
            const task = own.length ? own[hour % own.length] : undefined;
            const subcategory = client === null ? null : subcategories.filter((s) => s.clientOrganisationId === clients[client].id)[hour % 2];
            if (task) cycles.set(`${task.id}:${day}`, { id: uuid(`cycle:${task.id}:${day}`), taskId: task.id!, workDate: day });
            entries.push({
              id: uuid(`entry:${n++}`), employeeId: employee(code), entryType: "work",
              taskId: task?.id ?? null,
              clientCategoryId: subcategory?.categoryId ?? null, clientSubcategoryId: subcategory?.id ?? null,
              description: rebuilt ? "" : client !== null || hour % 2 ? `Sample work: resolved a made-up request (${hour}:00).` : "",
              startAt: start, endAt: end, durationMinutes: 60,
              normalMinutes: split.normalMinutes, overtimeMinutes: split.overtimeMinutes,
              workType: split.overtimeMinutes >= 60 ? "overtime" : "normal",
              workLocation: rebuilt ? "unknown" : d % 3 === 0 ? "home" : "office",
              createdByMembershipId: rebuilt ? null : membership(code),
              voidedAt: d === 8 && hour === 15 ? end : null, voidReason: d === 8 && hour === 15 ? "Removed by author" : null,
              createdAt: end, updatedAt: end,
            });
          }
          const start = at(day, 13);
          entries.push({
            id: uuid(`break:${n++}`), employeeId: employee(code), entryType: "break",
            startAt: start, endAt: new Date(start.getTime() + 45 * 60_000), durationMinutes: 45,
            createdByMembershipId: membership(code), createdAt: start, updatedAt: start,
          });
        });
        // An exact duplicate, which also overlaps.
        const source = entries.findLast((e) => e.employeeId === employee(code) && e.entryType === "work" && !e.voidedAt)!;
        if (code === "syn-001") entries.push({ ...source, id: uuid(`overlap:${code}`) });
      }
      await tx.insert(schema.tasks).values(tasks);
      await tx.insert(schema.taskCycles).values([...cycles.values()]);
      for (let i = 0; i < entries.length; i += 200) await tx.insert(schema.timeEntries).values(entries.slice(i, i + 200));

      const complaint = uuid("complaint:1");
      await tx.insert(schema.complaints).values({
        id: complaint, reference: "WT-0001", employeeId: employee(DEV_ACCOUNTS.staff.employeeCode),
        subject: "Sample request: a service is missing", description: "Made-up request used to test the support conversation.",
      });
      await tx.insert(schema.complaintMessages).values({
        id: uuid("message:1"), complaintId: complaint, senderType: "staff",
        senderMembershipId: membership(DEV_ACCOUNTS.staff.employeeCode), senderEmployeeId: employee(DEV_ACCOUNTS.staff.employeeCode),
        senderName: DEV_ACCOUNTS.staff.name, senderRole: "Staff", body: "Made-up request used to test the support conversation.",
      });
      await tx.insert(schema.complaintStatusHistory).values({
        complaintId: complaint, toStatus: "new", changedByName: DEV_ACCOUNTS.staff.name, changedByRole: "Staff",
      });
      console.log(`Added ${people.length} made-up people, ${tasks.length} tasks and ${entries.length} time records.`);
    });
    await addStructure(client);
    await addStaffAccess(client);
    await addReportingScenario(client);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
