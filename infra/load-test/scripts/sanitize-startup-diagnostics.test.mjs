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

test("omits credential, token, cookie, and personal-data log lines", () => {
  const output = sanitizeStartupDiagnostics(
    [
      "Error: password=synthetic-do-not-print",
      "Authorization: Bearer synthetic-token-value",
      "Error: session cookie rejected",
      "Error: invalid CPF 12345678901",
      "TypeError: module initialization failed safely",
    ].join("\n"),
  );

  assert.equal(output, "TypeError: module initialization failed safely");
  assert.doesNotMatch(
    output,
    /synthetic-do-not-print|synthetic-token-value|12345678901/i,
  );
});

test("returns a safe fallback when no non-sensitive error excerpt exists", () => {
  assert.equal(
    sanitizeStartupDiagnostics("API started; access token: synthetic-value"),
    "No non-sensitive startup error excerpt available.",
  );
});
