"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { writeFileSync, unlinkSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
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
  const output = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (message) => output.push(String(message));
  console.error = (message) => errors.push(String(message));
  try {
    assert.equal(
      main(["--env"], {
        JWT_SECRET: weak,
        JWT_REFRESH_SECRET: weak,
        MFA_JWT_SECRET: randomSecret(),
      }),
      1,
    );
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  assert.equal([...output, ...errors].join(" ").includes(weak), false);
  assert.ok(errors.join(" ").includes("JWT_SECRET"));
});

test("rejects empty and placeholder secrets from compose.env", () => {
  const values = {
    POSTGRES_BOOTSTRAP_PASSWORD: randomSecret(),
    POSTGRES_MIGRATOR_PASSWORD: randomSecret(),
    DATABASE_PASSWORD: randomSecret(),
    DATABASE_ADMIN_PASSWORD: randomSecret(),
    DATABASE_MIGRATION_URL: migrationUrl("private"),
    REDIS_PASSWORD: randomSecret(),
    BACKUP_ACCESS_KEY_ID: randomSecret(),
    BACKUP_SECRET_ACCESS_KEY: randomSecret(),
    BACKUP_CIPHER_PASSPHRASE: randomSecret(),
    TRUSTED_PROXY_AUTH_SECRET: randomSecret(),
    FIELD_ENCRYPTION_KEY: randomSecret(),
    FIELD_ENCRYPTION_HASH_KEY: randomSecret(),
    S3_CI_BOOTSTRAP_FILES_ACCESS_KEY: randomSecret(),
    S3_CI_BOOTSTRAP_FILES_SECRET_KEY: randomSecret(),
    S3_CI_BOOTSTRAP_BACKUP_ACCESS_KEY: randomSecret(),
    S3_CI_BOOTSTRAP_BACKUP_SECRET_KEY: randomSecret(),
    LOADTEST_ADMIN_PASSWORD: randomSecret(),
    LOADTEST_COMPANY_TWO_ADMIN_PASSWORD: randomSecret(),
    LOADTEST_COLLABORATOR_PASSWORD: randomSecret(),
  };
  assert.deepEqual(validateComposeSecretValues(values), []);

  values.BACKUP_CIPHER_PASSPHRASE = "__SYNTHETIC_BACKUP_CIPHER_PASSPHRASE__";
  values.REDIS_PASSWORD = "";
  const errors = validateComposeSecretValues(values);
  assert.ok(
    errors.some((error) => error.startsWith("BACKUP_CIPHER_PASSPHRASE:")),
  );
  assert.ok(errors.some((error) => error.startsWith("REDIS_PASSWORD:")));
  assert.equal(errors.join(" ").includes("__SYNTHETIC_"), false);
});

test("compose-env-file mode validates the file without printing secret values", () => {
  const file = join(tmpdir(), `sgs-compose-env-${process.pid}-${Date.now()}`);
  const secret = randomSecret();
  const lines = [
    `POSTGRES_BOOTSTRAP_PASSWORD=${secret}`,
    ...[
      "POSTGRES_MIGRATOR_PASSWORD",
      "DATABASE_PASSWORD",
      "DATABASE_ADMIN_PASSWORD",
      "REDIS_PASSWORD",
      "BACKUP_ACCESS_KEY_ID",
      "BACKUP_SECRET_ACCESS_KEY",
      "BACKUP_CIPHER_PASSPHRASE",
      "TRUSTED_PROXY_AUTH_SECRET",
      "FIELD_ENCRYPTION_KEY",
      "FIELD_ENCRYPTION_HASH_KEY",
      "S3_CI_BOOTSTRAP_FILES_ACCESS_KEY",
      "S3_CI_BOOTSTRAP_FILES_SECRET_KEY",
      "S3_CI_BOOTSTRAP_BACKUP_ACCESS_KEY",
      "S3_CI_BOOTSTRAP_BACKUP_SECRET_KEY",
      "LOADTEST_ADMIN_PASSWORD",
      "LOADTEST_COMPANY_TWO_ADMIN_PASSWORD",
      "LOADTEST_COLLABORATOR_PASSWORD",
    ].map((name) => `${name}=${randomSecret()}`),
    `DATABASE_MIGRATION_URL=${migrationUrl(randomSecret())}`,
  ];
  writeFileSync(file, `${lines.join("\n")}\n`, { mode: 0o600 });
  const output = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (message) => output.push(String(message));
  console.error = (message) => errors.push(String(message));
  try {
    assert.equal(main(["--compose-env-file", file]), 0);
  } finally {
    console.log = originalLog;
    console.error = originalError;
    unlinkSync(file);
  }
  assert.equal([...output, ...errors].join(" ").includes(secret), false);
});
