import { Suspense } from "react";
import { connection } from "next/server";
import { requireConfigAdminPage } from "@/lib/auth/authorize";
import { AdminShell } from "./AdminShell";
import { DepartmentsView } from "./DepartmentsView";
import { OrganisationsView } from "./OrganisationsView";
import { UsersView } from "./UsersView";

const VIEWS = { organisations: OrganisationsView, departments: DepartmentsView, users: UsersView };

async function Guarded({ section }: { section: keyof typeof VIEWS }) {
  await connection();
  // Pages are guarded here; every API call checks permission again.
  const membership = await requireConfigAdminPage();
  const View = VIEWS[section];
  return (
    <AdminShell section={section} membership={membership}>
      <View />
    </AdminShell>
  );
}

export function AdminRoute({ section }: { section: keyof typeof VIEWS }) {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-dvh place-items-center bg-white text-[13px] text-[#4E536D]" role="status">
          Loading administration…
        </main>
      }
    >
      <Guarded section={section} />
    </Suspense>
  );
}
