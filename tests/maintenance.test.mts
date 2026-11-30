import assert from "node:assert/strict";
import { test } from "node:test";
import { maintenanceMode, maintenanceRefusal } from "../src/lib/maintenance";

test("maintenance is off unless set, and a misspelt value closes the application", () => {
  assert.equal(maintenanceMode(undefined), "off");
  assert.equal(maintenanceMode(""), "off");
  assert.equal(maintenanceMode("off"), "off");
  assert.equal(maintenanceMode(" Read-Only "), "read-only");
  assert.equal(maintenanceMode("closed"), "closed");
  assert.equal(maintenanceMode("readonly"), "closed");
  assert.equal(maintenanceRefusal("off", "POST", "/api/worklog/action"), null);
});

test("read-only maintenance keeps reading and signing in, and refuses every other change", () => {
  for (const path of ["/", "/executive", "/api/reports", "/api/worklog/state"]) {
    assert.equal(maintenanceRefusal("read-only", "GET", path), null, path);
  }
  for (const path of ["/login", "/auth/complete", "/api/auth/signout", "/api/auth/callback/microsoft-entra-id"]) {
    assert.equal(maintenanceRefusal("read-only", "POST", path), null, path);
  }
  for (const path of ["/", "/onboarding", "/invite/abc", "/api/worklog/action", "/api/worklog/attachments", "/api/complaints", "/api/admin/actions", "/api/mobile/onboarding", "/api/authx", "/login/dev"]) {
    assert.match(maintenanceRefusal("read-only", "POST", path) ?? "", /read-only/, path);
  }
  assert.match(maintenanceRefusal("read-only", "DELETE", "/api/worklog/attachments/1") ?? "", /read-only/);
});

test("closed maintenance refuses everything", () => {
  for (const [method, path] of [["GET", "/login"], ["GET", "/api/auth/session"], ["GET", "/api/reports"], ["POST", "/api/worklog/action"]]) {
    assert.match(maintenanceRefusal("closed", method, path) ?? "", /paused/, path);
  }
});
