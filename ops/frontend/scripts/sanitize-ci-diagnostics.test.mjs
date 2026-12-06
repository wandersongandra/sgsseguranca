import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(
  new URL("./sanitize-ci-diagnostics.mjs", import.meta.url),
);

test("redacts credentials, signed queries, and personal identifiers", () => {
  const input = [
    "Authorization: Bearer synthetic-auth-value",
    "Cookie: session=synthetic-cookie-value",
    "X-Loadtest-Key=synthetic-proxy-key",
    "https://example.invalid/path?X-Amz-Signature=synthetic-signature",
    "postgres://fake:synthetic-password@db.invalid:5432/test",
    "CPF 529.982.247-25 email synthetic@example.invalid",
  ].join("\n");
  const result = spawnSync(process.execPath, [scriptPath], {
    input,
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  for (const value of [
    "synthetic-auth-value",
    "synthetic-cookie-value",
    "synthetic-proxy-key",
    "synthetic-signature",
    "synthetic-password",
    "529.982.247-25",
    "synthetic@example.invalid",
  ]) {
    assert.equal(result.stdout.includes(value), false, `leaked ${value}`);
  }
  assert.match(result.stdout, /\[REDACTED\]/);
  assert.match(result.stdout, /\[REDACTED_ID\]/);
  assert.match(result.stdout, /\[REDACTED_EMAIL\]/);
});
