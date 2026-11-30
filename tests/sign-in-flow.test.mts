import { test } from "node:test";
import assert from "node:assert/strict";
import { pickWebRole, ROLE_HOME } from "../src/lib/auth/identity";
import { resolveSignInStep, signInErrorMessage } from "../src/lib/auth/sign-in-flow";

const base = { accessState: "active" as const, preferences: [], hasPendingInvitation: false };

/* ---------------- web role resolution ---------------- */

test("a single role resolves with no preference", () => {
  assert.equal(pickWebRole([{ role: "staff" }], []), "staff");
});

test("a preference can select a held role but never grant one", () => {
  const both = [{ role: "staff" as const }, { role: "hr" as const }];
  assert.equal(pickWebRole(both, ["hr"]), "hr");
  assert.equal(pickWebRole([{ role: "staff" }], ["chairman"]), "staff");
  assert.equal(pickWebRole([{ role: "staff" }], ["superadmin"]), "staff");
  assert.equal(pickWebRole([], ["hr"]), null);
});

test("preferences apply in order and stale ones are skipped", () => {
  const both = [{ role: "staff" as const }, { role: "hr" as const }];
  assert.equal(pickWebRole(both, ["staff", "hr"]), "staff");
  assert.equal(pickWebRole(both, ["chairman", "hr"]), "hr");
  assert.equal(pickWebRole(both, [undefined, "chairman"]), null);
});

/* ---------------- post-authentication routing ---------------- */

test("a new organisational user goes to staff onboarding", () => {
  assert.deepEqual(resolveSignInStep({ ...base, accessState: "none", roles: [] }), {
    kind: "onboarding",
  });
});

test("a requested role cannot give a new user anything but onboarding", () => {
  for (const asked of ["hr", "chairman"]) {
    assert.deepEqual(
      resolveSignInStep({ ...base, accessState: "none", roles: [], preferences: [asked] }),
      { kind: "onboarding" }
    );
  }
});

test("a new user with a pending invitation is sent to their link", () => {
  assert.deepEqual(
    resolveSignInStep({ ...base, accessState: "none", roles: [], hasPendingInvitation: true }),
    { kind: "open-invitation" }
  );
});

test("existing single-role users enter their own interface", () => {
  for (const role of ["staff", "hr", "chairman"] as const) {
    assert.deepEqual(resolveSignInStep({ ...base, roles: [role] }), { kind: "enter", role });
  }
  assert.deepEqual(ROLE_HOME, { staff: "/", hr: "/executive", chairman: "/executive" });
});

test("an existing user with a pending invitation keeps their access", () => {
  assert.deepEqual(
    resolveSignInStep({ ...base, roles: ["staff"], hasPendingInvitation: true }),
    { kind: "enter", role: "staff" }
  );
});

test("multi-role users choose among the roles they hold, in a stable order", () => {
  assert.deepEqual(resolveSignInStep({ ...base, roles: ["hr", "staff"] }), {
    kind: "choose-workspace",
    roles: ["staff", "hr"],
  });
});

test("multi-role users with an invited or chosen role go straight in", () => {
  assert.deepEqual(
    resolveSignInStep({ ...base, roles: ["staff", "hr"], preferences: [undefined, "hr"] }),
    { kind: "enter", role: "hr" }
  );
});

test("deactivated accounts are blocked whatever else is true", () => {
  assert.deepEqual(
    resolveSignInStep({
      accessState: "deactivated",
      roles: [],
      preferences: ["staff"],
      hasPendingInvitation: true,
    }),
    { kind: "deactivated" }
  );
});

/* ---------------- error messages ---------------- */

test("sign-in errors map to fixed messages and never echo the code", () => {
  assert.equal(signInErrorMessage(undefined), null);
  assert.match(signInErrorMessage("AccessDenied")!, /isn’t allowed/);
  assert.match(signInErrorMessage("Configuration")!, /unavailable/);
  const hostile = signInErrorMessage("<script>alert(1)</script>")!;
  assert.ok(!hostile.includes("script"));
  assert.equal(signInErrorMessage(["OAuthCallbackError", "x"]), hostile);
});
