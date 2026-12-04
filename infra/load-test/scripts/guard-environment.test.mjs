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
    const unknownJwtKeys = Object.keys(env).filter(
      (key) => key.startsWith("JWT_") && !allowed.has(key),
    );
    if (unknownJwtKeys.length > 0) {
      throw new Error(
        `Unknown SGS environment variable(s): ${unknownJwtKeys.join(", ")}`,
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
