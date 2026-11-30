import { NextResponse, type NextRequest } from "next/server";
import { maintenanceMode, maintenanceRefusal } from "@/lib/maintenance";

/** Does nothing unless the recovery switch is on (see lib/maintenance.ts). */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const message = maintenanceRefusal(maintenanceMode(process.env.WORKTRACK_MAINTENANCE), request.method, pathname);
  if (!message) return NextResponse.next();

  const headers = { "retry-after": "600", "cache-control": "no-store" };
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ ok: false, error: message, message }, { status: 503, headers });
  }
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WorkTrack maintenance</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;color:#17172b;background:#fff"><main style="max-width:28rem;padding:1.5rem;text-align:center"><h1 style="font-size:1.25rem">WorkTrack</h1><p>${message}</p></main></body></html>`;
  return new NextResponse(page, { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|icon.svg).*)"] };
