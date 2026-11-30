// The development marker is positive proof that a database may be destroyed.
// It exists only in development databases; production never receives it.
// It lives in its own schema so it survives a reset of "public" and stays out of backups.

/** Returns the marked environment name, or null when there is no marker. */
export async function readMarker(sql) {
  return sql.begin("read only", async (tx) => {
    const [{ present }] = await tx`select to_regclass('worktrack_env.marker') is not null as present`;
    if (!present) return null;
    const rows = await tx`select environment from worktrack_env.marker`;
    return rows.length === 1 ? rows[0].environment : null;
  });
}

export async function writeDevelopmentMarker(sql) {
  await sql.begin(async (tx) => {
    await tx`create schema if not exists worktrack_env`;
    await tx`create table if not exists worktrack_env.marker (
      environment text primary key check (environment = 'development'),
      marked_at timestamptz not null default now()
    )`;
    await tx`insert into worktrack_env.marker (environment) values ('development') on conflict do nothing`;
  });
}
