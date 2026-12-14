import assert from "node:assert/strict";
import test from "node:test";
import { assertLoadtestEnvironment } from "./guard-environment.mjs";

const valid = {
  APP_ENV: "loadtest",
  APP_LOADTEST_MARKER: "sgs-loadtest",
  NODE_ENV: "staging",
  DATABASE_NAME: "sgs_loadtest",
  DATABASE_HOST: "postgres-loadtest",
  DATABASE_URL: `${["postgres", "ql"].join("")}://sgs_app:test@postgres-loadtest:5432/sgs_loadtest`,
  DATABASE_MIGRATION_URL: `${["postgres", "ql"].join("")}://sgs_migrator:test@postgres-loadtest:5432/sgs_loadtest`,
  REDIS_URL: `${["red", "is"].join("")}://:test@redis-loadtest:6379`,
  API_PUBLIC_URL: "http://127.0.0.1:8088",
  AWS_BUCKET_NAME: "sgs-loadtest-documents",
};

const fixtureEnvironmentContract = {
  assertNoUnknownSgsEnvironmentKeys(env, _knownKeys, allowedUnknownKeys = []) {
    const allowed = new Set(allowedUnknownKeys);
    const knownLoadtestKeys = new Set([
      "LOADTEST_ADMIN_CPF",
      "LOADTEST_ADMIN_PASSWORD",
      "LOADTEST_API_URL",
      "LOADTEST_COMPANY_ID",
      "LOADTEST_SITE_ID",
      "LOADTEST_SITE_OUT_OF_SCOPE_ID",
      "LOADTEST_USER_ID",
    ]);
    const unknownKeys = Object.keys(env).filter((key) => {
      if (key.startsWith("JWT_")) return !allowed.has(key);
      if (key.startsWith("LOADTEST_")) {
        return !knownLoadtestKeys.has(key) && !allowed.has(key);
      }
      return false;
    });
    if (unknownKeys.length > 0) {
      throw new Error(
        `Unknown SGS environment variable(s): ${unknownKeys.join(", ")}`,
      );
    }
  },
};

function assertFixtureLoadtestEnvironment(env) {
  return assertLoadtestEnvironment(env, fixtureEnvironmentContract);
}

test("accepts an isolated load-test configuration", () => {
  assert.equal(assertFixtureLoadtestEnvironment(valid), true);
});

test("accepts the explicitly supported cross-tenant seed inputs", () => {
  assert.equal(
    assertFixtureLoadtestEnvironment({
      ...valid,
      LOADTEST_COMPANY_TWO_ADMIN_CPF: "00000000006",
      LOADTEST_COMPANY_TWO_ADMIN_PASSWORD: "synthetic-admin-password",
      LOADTEST_COLLABORATOR_CPF: "00000000007",
      LOADTEST_COLLABORATOR_PASSWORD: "synthetic-collaborator-password",
      LOADTEST_COMPANY_TWO_ID: "00000000-0000-4000-8000-000000000004",
      LOADTEST_SITE_TWO_ID: "00000000-0000-4000-8000-000000000005",
      LOADTEST_COMPANY_TWO_ADMIN_ID: "00000000-0000-4000-8000-000000000006",
      LOADTEST_COLLABORATOR_ID: "00000000-0000-4000-8000-000000000007",
    }),
    true,
  );
});

test("accepts role-separated module seed inputs only in load-test mode", () => {
  const moduleSeedInputs = {
    LOADTEST_TST_A_CPF: "synthetic-tst-a",
    LOADTEST_TST_A_PASSWORD: "synthetic-password-a",
    LOADTEST_TST_A_ID: "00000000-0000-4000-8000-000000000008",
    LOADTEST_WORKER_A_CPF: "synthetic-worker-a",
    LOADTEST_WORKER_A_PASSWORD: "synthetic-password-b",
    LOADTEST_WORKER_A_ID: "00000000-0000-4000-8000-000000000009",
    LOADTEST_TST_B_CPF: "synthetic-tst-b",
    LOADTEST_TST_B_PASSWORD: "synthetic-password-c",
    LOADTEST_TST_B_ID: "00000000-0000-4000-8000-000000000010",
    LOADTEST_SITE_OUT_OF_SCOPE_ID: "00000000-0000-4000-8000-000000000012",
    LOADTEST_WORKER_B_CPF: "synthetic-worker-b",
    LOADTEST_WORKER_B_PASSWORD: "synthetic-password-d",
    LOADTEST_WORKER_B_ID: "00000000-0000-4000-8000-000000000011",
  };

  assert.equal(
    assertFixtureLoadtestEnvironment({ ...valid, ...moduleSeedInputs }),
    true,
  );
  assert.throws(
    () =>
      assertFixtureLoadtestEnvironment({
        ...valid,
        ...moduleSeedInputs,
        NODE_ENV: "production",
      }),
    /Unknown SGS environment variable/,
  );
});

test("rejects an unknown SGS variable without printing its value", () => {
  assert.throws(
    () =>
      assertFixtureLoadtestEnvironment({
        ...valid,
        JWT_AUDIENCEE: "synthetic-secret-value",
      }),
    (error) => {
      assert.match(String(error), /JWT_AUDIENCEE/);
      assert.doesNotMatch(String(error), /synthetic-secret-value/);
      return true;
    },
  );
});

test("refuses when the canonical environment contract is unavailable without printing values", () => {
  assert.throws(
    () =>
      assertLoadtestEnvironment(
        { ...valid, JWT_AUDIENCEE: "synthetic-guard-sentinel" },
        null,
      ),
    (error) => {
      assert.match(String(error), /environment contract unavailable/i);
      assert.doesNotMatch(String(error), /synthetic-guard-sentinel/);
      return true;
    },
  );
});

for (const [name, mutation] of [
  ["production API", { API_PUBLIC_URL: "https://api.sgsseguranca.com.br" }],
  ["production app", { BASE_URL: "https://app.sgsseguranca.com.br" }],
  ["external storage SDK endpoint", { AWS_S3_ENDPOINT: "https://storage-sdk.example.invalid" }],
  ["external public storage endpoint", { AWS_S3_PUBLIC_ENDPOINT: "https://storage.example.invalid" }],
  ["external replica endpoint", { DR_STORAGE_REPLICA_ENDPOINT: "https://replica.example.invalid" }],
  [
    "Neon",
    {
      DATABASE_URL: `${["postgres", "ql"].join("")}://u:test@ep.example.neon.tech/db`,
    },
  ],
  ["wrong database", { DATABASE_NAME: "production" }],
  ["wrong bucket", { AWS_BUCKET_NAME: "sgs-production-documents" }],
  [
    "wrong redis",
    {
      REDIS_URL: `${["red", "iss"].join("")}://u:test@production.redis.example:6380`,
    },
  ],
  ["missing marker", { APP_ENV: "staging" }],
]) {
  test(`rejects ${name}`, () => {
    assert.throws(
      () => assertFixtureLoadtestEnvironment({ ...valid, ...mutation }),
      /REFUSED/,
    );
  });
}
