import assert from "node:assert/strict";
import test from "node:test";
import {
  sanitizeDeadlockDiagnostics,
  sanitizeStartupDiagnostics,
} from "./sanitize-startup-diagnostics.mjs";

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

test("keeps the last applied migrations and the lock cycle of a deadlock", () => {
  const output = sanitizeDeadlockDiagnostics(
    [
      "[MIGRATIONS] Applied FirstMigration1709000000001 successfully.",
      "[MIGRATIONS] Applied SecondMigration1709000000002 successfully.",
      "[MIGRATIONS] Applied ThirdMigration1709000000003 successfully.",
      "[MIGRATIONS] Applied FourthMigration1709000000004 successfully.",
      "2026-12-15 01:45:09.912 UTC [1234] ERROR:  deadlock detected",
      "2026-12-15 01:45:09.912 UTC [1234] DETAIL:  Process 1234 waits for AccessExclusiveLock on relation 16781 of database 16384; blocked by process 5678.",
      "\tProcess 5678: SELECT 1",
      "2026-12-15 01:45:09.912 UTC [1234] STATEMENT:  ALTER TABLE \"aprs\" ADD COLUMN x int",
      "unrelated line",
    ].join("\n"),
  );

  assert.doesNotMatch(output, /FirstMigration/);
  assert.match(output, /FourthMigration1709000000004/);
  assert.match(output, /deadlock detected/);
  assert.match(output, /waits for AccessExclusiveLock/);
  assert.match(output, /STATEMENT:\s+ALTER TABLE/);
  assert.doesNotMatch(output, /unrelated line/);
});

test("keeps every wait and statement of a multi-process deadlock cycle", () => {
  const prefix = "postgres-loadtest-1  | ";
  const output = sanitizeDeadlockDiagnostics(
    [
      `${prefix}2026-12-15 01:45:09.912 UTC [1234] ERROR:  deadlock detected`,
      `${prefix}2026-12-15 01:45:09.912 UTC [1234] DETAIL:  Process 1234 waits for ShareLock on transaction 9876543; blocked by process 5678.`,
      `${prefix}\tProcess 5678 waits for RowExclusiveLock on relation 16781 of database 16384; blocked by process 9012.`,
      `${prefix}\tProcess 9012 waits for AccessExclusiveLock on relation 16790 of database 16384; blocked by process 1234.`,
      `${prefix}\tProcess 1234: ALTER TABLE "aprs" ADD COLUMN x int`,
      `${prefix}\tProcess 5678: UPDATE "pts" SET status = 'x'`,
      `${prefix}\tProcess 9012: CREATE INDEX "idx" ON "dds" (company_id)`,
      `${prefix}2026-12-15 01:45:09.912 UTC [1234] HINT:  See server log for query details.`,
    ].join("\n"),
  );

  assert.match(output, /Process 1234 waits for ShareLock on transaction \[N\]; blocked by process 5678/);
  assert.match(output, /Process 5678 waits for RowExclusiveLock on relation 16781/);
  assert.match(output, /Process 9012 waits for AccessExclusiveLock on relation 16790/);
  assert.match(output, /Process 1234: ALTER TABLE/);
  assert.match(output, /Process 5678: UPDATE "pts"/);
  assert.match(output, /Process 9012: CREATE INDEX/);
  assert.match(output, /HINT:\s+See server log/);
});

test("masks long numbers and drops sensitive lock context lines", () => {
  const output = sanitizeDeadlockDiagnostics(
    [
      "DETAIL:  Process 1234 waits for ShareLock on transaction 1234567890; blocked by process 4321.",
      "STATEMENT:  ALTER ROLE sgs_backup PASSWORD 'synthetic-do-not-print'",
    ].join("\n"),
  );

  assert.match(output, /transaction \[N\]/);
  assert.doesNotMatch(output, /1234567890|synthetic-do-not-print/);
  assert.match(output, /Sensitive lock context line redacted\./);
});

test("returns a safe fallback when there is no lock context", () => {
  assert.equal(
    sanitizeDeadlockDiagnostics("API started"),
    "No migration or lock context available.",
  );
});
