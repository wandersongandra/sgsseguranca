"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { readFileSync, writeFileSync, unlinkSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
  CI_COMPOSE_SECRET_NAMES,
  PRODUCTION_COMPOSE_SECRET_NAMES,
  main,
  parseEnvironmentFile,
  validateComposeSecretValues,
  validateSecretValues,
} = require("./check-secrets.cjs");

function randomSecret() {
  return randomBytes(32).toString("hex");
}

function migrationUrl(password) {
  return [
    "postgresql",
    "://",
    "sgs_migrator",
    ":",
    password,
    "@postgres:5432/sgs",
  ].join("");
}

function composeValues(names) {
  return Object.fromEntries(
    names.map((name) => [
      name,
      name === "DATABASE_MIGRATION_URL"
        ? migrationUrl(randomSecret())
        : randomSecret(),
    ]),
  );
}

/** The production example as the operator leaves it: every blank filled in. */
function filledProductionFile() {
  const example = parseEnvironmentFile(
    readFileSync(join(__dirname, "..", ".env.production.example"), "utf8"),
  );
  for (const [name, value] of Object.entries(example)) {
    if (!value) example[name] = `operator-${randomSecret()}`;
    if (name.endsWith("_IMAGE") && /REPLACE_WITH/.test(value)) {
      const digest = randomBytes(32).toString("hex");
      example[name] = `registry.example.test/sgs@sha256:${digest}`;
    }
  }
  example.RELEASE_BUILD_ID = randomBytes(20).toString("hex");
  return example;
}

/** Runs the command line and returns its exit code and everything it printed. */
function run(argv, environment) {
  const printed = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (message) => printed.push(String(message));
  console.error = (message) => printed.push(String(message));
  try {
    return { code: main(argv, environment), printed: printed.join(" ") };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

function strongValues() {
  return {
    JWT_SECRET: randomSecret(),
    JWT_REFRESH_SECRET: randomSecret(),
    MFA_JWT_SECRET: randomSecret(),
  };
}

test("accepts distinct strong authentication secrets", () => {
  assert.deepEqual(validateSecretValues(strongValues()), []);
});

test("rejects missing, short, weak, and equal authentication secrets by name", () => {
  const values = strongValues();
  delete values.MFA_JWT_SECRET;
  values.JWT_SECRET = "a".repeat(64);
  values.JWT_REFRESH_SECRET = values.JWT_SECRET;
  const errors = validateSecretValues(values);
  assert.ok(errors.some((error) => error.startsWith("MFA_JWT_SECRET:")));
  assert.ok(errors.some((error) => error.startsWith("JWT_SECRET: weak")));
  assert.ok(errors.some((error) => error.includes("must differ")));
  assert.equal(
    errors.some((error) => error.includes("aaaaaaaa")),
    false,
  );
});

test("parses a protected env file without logging values", () => {
  const values = parseEnvironmentFile(
    `JWT_SECRET=${randomSecret()}\n# ignored\n`,
  );
  assert.equal(values.JWT_SECRET.length, 64);
  assert.equal(Object.keys(values).length, 1);
});

test("environment mode rejects an invalid secret set without printing values", () => {
  const weak = "a".repeat(64);
  const { code, printed } = run(["--env"], {
    JWT_SECRET: weak,
    JWT_REFRESH_SECRET: weak,
    MFA_JWT_SECRET: randomSecret(),
  });
  assert.equal(code, 1);
  assert.equal(printed.includes(weak), false);
  assert.ok(printed.includes("JWT_SECRET"));
});

test("accepts the production example once the operator fills it in", () => {
  assert.deepEqual(validateComposeSecretValues(filledProductionFile()), []);
});

test("rejects each production secret left empty", () => {
  for (const name of PRODUCTION_COMPOSE_SECRET_NAMES) {
    const values = { ...filledProductionFile(), [name]: "" };
    assert.deepEqual(validateComposeSecretValues(values), [
      `${name}: missing or empty`,
    ]);
  }
});

test("rejects the production example exactly as it is published", () => {
  const example = parseEnvironmentFile(
    readFileSync(join(__dirname, "..", ".env.production.example"), "utf8"),
  );
  const errors = validateComposeSecretValues(example);
  for (const name of PRODUCTION_COMPOSE_SECRET_NAMES) {
    assert.ok(errors.includes(`${name}: missing or empty`), name);
  }
  for (const name of [
    "API_IMAGE",
    "WORKER_IMAGE",
    "FRONTEND_IMAGE",
    "POSTGRES_IMAGE",
    "RELEASE_BUILD_ID",
  ]) {
    assert.ok(errors.includes(`${name}: contains a placeholder`), name);
  }
});

test("rejects a placeholder in any variable without printing it", () => {
  const values = {
    ...filledProductionFile(),
    BACKUP_CIPHER_PASSPHRASE: "__SYNTHETIC_BACKUP_CIPHER_PASSPHRASE__",
    WORKER_IMAGE: `registry.example.test/sgs@sha256:${"0".repeat(64)}`,
  };
  const errors = validateComposeSecretValues(values);
  assert.deepEqual(errors.sort(), [
    "BACKUP_CIPHER_PASSPHRASE: contains a placeholder",
    "WORKER_IMAGE: contains a placeholder",
  ]);
});

test("requires the CI-only names only with --ci", () => {
  const production = composeValues(PRODUCTION_COMPOSE_SECRET_NAMES);
  assert.deepEqual(validateComposeSecretValues(production), []);
  assert.deepEqual(
    validateComposeSecretValues(production, { ci: true }),
    CI_COMPOSE_SECRET_NAMES.map((name) => `${name}: missing or empty`),
  );
  assert.deepEqual(
    validateComposeSecretValues(
      { ...production, ...composeValues(CI_COMPOSE_SECRET_NAMES) },
      { ci: true },
    ),
    [],
  );
});

test("compose-env-file mode validates the file without printing secret values", () => {
  const file = join(tmpdir(), `sgs-compose-env-${process.pid}-${Date.now()}`);
  const values = composeValues(PRODUCTION_COMPOSE_SECRET_NAMES);
  const contents = Object.entries(values).map((pair) => pair.join("="));
  writeFileSync(file, `${contents.join("\n")}\n`, { mode: 0o600 });
  try {
    const production = run(["--compose-env-file", file]);
    const ci = run(["--compose-env-file", file, "--ci"]);
    assert.equal(production.code, 0);
    assert.equal(ci.code, 1);
    for (const value of Object.values(values)) {
      assert.equal(
        `${production.printed} ${ci.printed}`.includes(value),
        false,
      );
    }
  } finally {
    unlinkSync(file);
  }
});

test("--ci without a compose file is a usage error", () => {
  assert.equal(run(["--env", "--ci"], strongValues()).code, 2);
});
