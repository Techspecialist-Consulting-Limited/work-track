// Assigning and recovering the protected owner. Run inside one transaction.
// Used by scripts/owner.mts; day-to-day transfers happen in the application.

/** @typedef {{ query: (text: string, params?: any[]) => Promise<any[]> }} Db */

const required = (value, what) => {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`Give the ${what}.`);
  return text;
};

/** The active sign-in memberships of one account, preferred owner membership first. */
async function account(db, { employeeCode, membershipId }) {
  const rows = await db.query(
    `with chosen as (
       select m.microsoft_tenant_id as tenant, m.microsoft_object_id as object
       from worktrack_memberships m left join employees e on e.id = m.employee_id
       where ($1::text <> '' and e.employee_code = $1::text) or ($2::text <> '' and m.id::text = $2::text)
     )
     select distinct m.id::text as id, m.role::text as role, m.is_config_admin as admin
     from worktrack_memberships m
     join chosen c on c.tenant = m.microsoft_tenant_id and c.object = m.microsoft_object_id
     left join employees e on e.id = m.employee_id
     where m.is_active and coalesce(e.is_active, true) and m.microsoft_tenant_id <> 'deleted'`,
    [employeeCode ?? "", membershipId ?? ""],
  );
  if (!rows.length) throw new Error("No active sign-in account matches.");
  const rank = { hr: 0, chairman: 1, staff: 2 };
  return rows.sort((a, b) => Number(b.admin) - Number(a.admin) || rank[a.role] - rank[b.role]);
}

async function record(db, action, oldValues, newValues) {
  await db.query(
    "insert into audit_events (action, entity_type, entity_id, old_values, new_values) values ($1, 'membership', $2::text::uuid, $3::text::jsonb, $4::text::jsonb)",
    [action, newValues.membershipId, JSON.stringify(oldValues), JSON.stringify(newValues)],
  );
}

/**
 * First assignment only, to someone who is already an administrator.
 * @param {Db} db
 * @param {{ employeeCode?: string, membershipId?: string, authorisation?: string }} input
 */
export async function assignOwner(db, { employeeCode, membershipId, authorisation }) {
  const approved = required(authorisation, "authorisation reference");
  if ((await db.query("select 1 from worktrack_owner")).length) throw new Error("An owner is already assigned. Transfer in the application, or recover.");
  const [chosen] = await account(db, { employeeCode, membershipId });
  if (!chosen.admin) throw new Error("The first owner must already be an administrator.");
  await db.query("insert into worktrack_owner (membership_id) values ($1::text::uuid)", [chosen.id]);
  await record(db, "owner.assign", null, { membershipId: chosen.id, authorisation: approved, assignedAt: new Date().toISOString() });
  return { membershipId: chosen.id };
}

/**
 * For an owner who can no longer sign in, on independent company authorisation.
 * @param {Db} db
 * @param {{ employeeCode?: string, membershipId?: string, authorisation?: string, reason?: string }} input
 */
export async function recoverOwner(db, { employeeCode, membershipId, authorisation, reason }) {
  const approved = required(authorisation, "authorisation reference");
  const why = required(reason, "reason");
  const [current] = await db.query("select membership_id::text as id from worktrack_owner for update");
  if (!current) throw new Error("No owner is assigned yet. Use assign.");
  const rows = await account(db, { employeeCode, membershipId });
  if (rows.some((row) => row.id === current.id)) throw new Error("That account is already the owner.");
  await db.query(
    "update worktrack_memberships set is_config_admin = true, updated_at = now() where id::text in (select jsonb_array_elements_text($1::text::jsonb))",
    [JSON.stringify(rows.map((row) => row.id))],
  );
  await db.query("update worktrack_owner set membership_id = $1::text::uuid, assigned_at = now()", [rows[0].id]);
  await record(db, "owner.recover", { membershipId: current.id }, { membershipId: rows[0].id, authorisation: approved, reason: why, recoveredAt: new Date().toISOString() });
  return { membershipId: rows[0].id, previousMembershipId: current.id };
}
