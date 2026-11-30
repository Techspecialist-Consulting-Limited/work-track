import { test } from "node:test";
import assert from "node:assert/strict";
import { validateProfileField } from "../src/lib/worklog/onboarding";

test("profile fields are trimmed and length-capped", () => {
  assert.equal(validateProfileField("  Engineer  ", 80), "Engineer");
  assert.equal(validateProfileField("x".repeat(200), 80).length, 80);
  assert.equal(validateProfileField(undefined, 80), "");
});
