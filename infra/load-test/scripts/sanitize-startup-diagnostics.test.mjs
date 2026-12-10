import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeStartupDiagnostics } from "./sanitize-startup-diagnostics.mjs";

test("keeps non-sensitive startup errors and redacts long opaque identifiers", () => {
  const output = sanitizeStartupDiagnostics(
    `Error: startup failed for ${"a".repeat(64)} at postgres-loadtest:5432`,
  );

  assert.match(output, /startup failed/);
  assert.match(output, /\[REDACTED_HEX\]/);
  assert.doesNotMatch(output, new RegExp("a".repeat(64)));
});

test("strips terminal color codes from kept error lines", () => {
  assert.equal(
    sanitizeStartupDiagnostics("\u001b[31mError: worker failed to start\u001b[0m"),
    "Error: worker failed to start",
  );
});

test("classifies sensitive errors without including credential or personal values", () => {
  const output = sanitizeStartupDiagnostics(
    [
      "Error: password=synthetic-do-not-print",
      "Authorization: Bearer synthetic-token-value",
      "Error: session cookie rejected",
      "Error: invalid CPF 12345678901",
      "TypeError: module initialization failed safely",
    ].join("\n"),
  );

  assert.match(output, /category: auth-config/);
  assert.match(output, /category: personal-data/);
  assert.match(output, /TypeError: module initialization failed safely/);
  assert.doesNotMatch(
    output,
    /synthetic-do-not-print|synthetic-token-value|12345678901/i,
  );
});

test("reports only component categories for sensitive startup failures", () => {
  const output = sanitizeStartupDiagnostics(
    "Error: DATABASE_ADMIN_URL rejected for user sgs-admin with password not-a-secret",
  );

  assert.equal(
    output,
    "Sensitive startup error redacted (category: database-config, auth-config).",
  );
  assert.doesNotMatch(output, /sgs-admin|not-a-secret|DATABASE_ADMIN_URL/i);
});

test("returns a safe fallback when no non-sensitive error excerpt exists", () => {
  assert.equal(
    sanitizeStartupDiagnostics("API started; access token: synthetic-value"),
    "No non-sensitive startup error excerpt available.",
  );
});
