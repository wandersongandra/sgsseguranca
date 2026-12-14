const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const test = require("node:test");
const { resolveSyntheticSeedProfile } = require("./seed-loadtest.config.cjs");

test("passes the out-of-scope TST site fixture to the disposable seed service", () => {
  const compose = fs
    .readFileSync(path.join(__dirname, "..", "compose.yml"), "utf8")
    .replace(/\r\n/g, "\n");
  const seedService = compose.match(
    /^  seed-loadtest:\n([\s\S]*?)(?=^  [\w-]+:|^networks:|^volumes:)/m,
  );

  assert.ok(seedService, "seed-loadtest service must exist in compose.yml");
  assert.match(
    seedService[1],
    /^\s{6}LOADTEST_SITE_OUT_OF_SCOPE_ID:\s*\$\{LOADTEST_SITE_OUT_OF_SCOPE_ID:-00000000-0000-4000-8000-000000000012\}$/m,
  );
});

test("creates isolated synthetic seed credentials in test mode", () => {
  const profile = resolveSyntheticSeedProfile({ NODE_ENV: "test" });

  assert.equal(profile.companyTwoCpf, "11144477735");
  assert.equal(profile.collaboratorCpf, "12345678909");
  assert.match(profile.companyTwoPassword, /^[A-Za-z0-9_-]{43}$/);
  assert.match(profile.collaboratorPassword, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(profile.companyTwoPassword, profile.collaboratorPassword);
});

test("keeps synthetic credentials mandatory outside development and test", () => {
  assert.throws(
    () => resolveSyntheticSeedProfile({ NODE_ENV: "production" }),
    /synthetic user credentials are missing/,
  );
});

test("uses explicitly supplied synthetic credentials", () => {
  const profile = resolveSyntheticSeedProfile({
    NODE_ENV: "test",
    LOADTEST_COMPANY_TWO_ADMIN_CPF: "52998224725",
    LOADTEST_COMPANY_TWO_ADMIN_PASSWORD: "synthetic-admin-password",
    LOADTEST_COLLABORATOR_CPF: "98765432100",
    LOADTEST_COLLABORATOR_PASSWORD: "synthetic-collaborator-password",
  });

  assert.equal(profile.companyTwoCpf, "52998224725");
  assert.equal(profile.companyTwoPassword, "synthetic-admin-password");
  assert.equal(profile.collaboratorCpf, "98765432100");
  assert.equal(profile.collaboratorPassword, "synthetic-collaborator-password");
});

test("accepts complete optional role-separated users for two tenants", () => {
  const profile = resolveSyntheticSeedProfile({
    NODE_ENV: "test",
    LOADTEST_TST_A_CPF: "98765432100",
    LOADTEST_TST_A_PASSWORD: "synthetic-tst-a",
    LOADTEST_WORKER_A_CPF: "11122233396",
    LOADTEST_WORKER_A_PASSWORD: "synthetic-worker-a",
    LOADTEST_TST_B_CPF: "44455566619",
    LOADTEST_TST_B_PASSWORD: "synthetic-tst-b",
    LOADTEST_WORKER_B_CPF: "22233344405",
    LOADTEST_WORKER_B_PASSWORD: "synthetic-worker-b",
  });

  assert.deepEqual(
    [
      profile.tstA?.cpf,
      profile.workerA?.cpf,
      profile.tstB?.cpf,
      profile.workerB?.cpf,
    ],
    ["98765432100", "11122233396", "44455566619", "22233344405"],
  );
});

test("rejects incomplete optional synthetic users", () => {
  assert.throws(
    () =>
      resolveSyntheticSeedProfile({
        NODE_ENV: "test",
        LOADTEST_TST_A_CPF: "98765432100",
      }),
    /optional synthetic user credentials are incomplete/,
  );
});
