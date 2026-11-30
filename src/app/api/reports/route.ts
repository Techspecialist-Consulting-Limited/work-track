import { connection } from "next/server";
import { NextResponse } from "next/server";
import { AuthzError, getRequestMembership } from "@/lib/auth/authorize";
import { loadReportData } from "@/lib/db/reporting-data";
import { shiftDate } from "@/lib/reporting/analysis";
import { isUuid } from "@/lib/admin/rules";

/** The longest period one report may cover. */
const MAX_DAYS = 400;

const isDate = (value: string | null): value is string =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && shiftDate(value, 0) === value);

/** Management reporting data. HR and the Chairman only: the screens and every export are made from it. */
export async function GET(request: Request) {
  await connection();
  try {
    const membership = await getRequestMembership(request);
    if (!membership) return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });
    if (membership.role !== "hr" && membership.role !== "chairman") {
      return NextResponse.json({ ok: false, message: "Management access required." }, { status: 403 });
    }

    const params = new URL(request.url).searchParams;
    const from = params.get("from");
    const to = params.get("to");
    const employeeId = params.get("employee");
    if (!isDate(from) || !isDate(to) || from > to) {
      return NextResponse.json({ ok: false, message: "Choose a start date on or before the end date." }, { status: 400 });
    }
    if (shiftDate(from, MAX_DAYS) <= to) {
      return NextResponse.json({ ok: false, message: `Choose a period of ${MAX_DAYS} days or less.` }, { status: 400 });
    }
    if (employeeId !== null && !isUuid(employeeId)) {
      return NextResponse.json({ ok: false, message: "Unknown employee." }, { status: 400 });
    }

    const data = await loadReportData({
      from,
      to,
      employeeId: employeeId ?? undefined,
      viewer: {
        name: membership.employee?.fullName ?? membership.user.name ?? (membership.role === "chairman" ? "Chairman" : "HR"),
        jobTitle: membership.employee?.jobTitle ?? (membership.role === "chairman" ? "Chairman" : "HR / Head of Operations"),
        avatarUrl: membership.employee?.avatarUrl ?? null,
        employeeId: membership.employeeId,
        role: membership.role,
        isAdministrator: membership.isConfigAdmin,
      },
    });
    return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
    }
    console.error("[reports]", error);
    return NextResponse.json({ ok: false, message: "The report could not be loaded." }, { status: 500 });
  }
}
