"use strict";

const fs = require("node:fs");

const REQUIRED_SECRET_NAMES = [
  "JWT_SECRET",
  "JWT_REFRESH_SECRET",
  "MFA_JWT_SECRET",
];

// These values are interpolated from the private compose.env. Unlike the
// public examples, they must never be empty or contain a documentation
// placeholder when the deployment is assembled.
const PRODUCTION_COMPOSE_SECRET_NAMES = [
  "POSTGRES_BOOTSTRAP_PASSWORD",
  "POSTGRES_MIGRATOR_PASSWORD",
  "DATABASE_PASSWORD",
  "DATABASE_ADMIN_PASSWORD",
  "DATABASE_MIGRATION_URL",
  "REDIS_PASSWORD",
  "BACKUP_ACCESS_KEY_ID",
  "BACKUP_SECRET_ACCESS_KEY",
  "BACKUP_CIPHER_PASSPHRASE",
  "TRUSTED_PROXY_AUTH_SECRET",
];

// Interpolated only by compose.ci.yml: an operator has no such names to fill
// in, so they are required only with --ci.
const CI_COMPOSE_SECRET_NAMES = [
  "FIELD_ENCRYPTION_KEY",
  "FIELD_ENCRYPTION_HASH_KEY",
  "S3_CI_BOOTSTRAP_FILES_ACCESS_KEY",
  "S3_CI_BOOTSTRAP_FILES_SECRET_KEY",
  "S3_CI_BOOTSTRAP_BACKUP_ACCESS_KEY",
  "S3_CI_BOOTSTRAP_BACKUP_SECRET_KEY",
  "LOADTEST_ADMIN_PASSWORD",
  "LOADTEST_COMPANY_TWO_ADMIN_PASSWORD",
  "LOADTEST_COLLABORATOR_PASSWORD",
];

// The last alternative is the all-zero digest that the examples use for images
// not built yet.
const PLACEHOLDER_PATTERN =
  /__SYNTHETIC_[A-Z0-9_]+__|REPLACE_WITH|CHANGE_ME|YOUR_[A-Z0-9_]+|sha256:0{64}/i;

function parseEnvironmentFile(contents) {
  const values = Object.create(null);
  for (const originalLine of contents.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = originalLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const name = line.slice(0, separator).trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
    let value = line.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[name] = value;
  }
  return values;
}

function validateSecretValues(values) {
  const errors = [];
  for (const name of REQUIRED_SECRET_NAMES) {
    const value = String(values[name] ?? "");
    if (value.length < 64) {
      errors.push(`${name}: missing or shorter than 64 characters`);
      continue;
    }
    if (new Set(value).size < 12 || /^(.)\1+$/.test(value)) {
      errors.push(`${name}: weak value`);
    }
  }

  const supplied = REQUIRED_SECRET_NAMES.filter((name) => values[name]).map(
    (name) => [name, String(values[name])],
  );
  for (let left = 0; left < supplied.length; left += 1) {
    for (let right = left + 1; right < supplied.length; right += 1) {
      if (supplied[left][1] === supplied[right][1]) {
        errors.push(
          `${supplied[right][0]}: must differ from ${supplied[left][0]}`,
        );
      }
    }
  }
  return errors;
}

function validateComposeSecretValues(values, { ci = false } = {}) {
  const errors = [];
  const required = ci
    ? [...PRODUCTION_COMPOSE_SECRET_NAMES, ...CI_COMPOSE_SECRET_NAMES]
    : PRODUCTION_COMPOSE_SECRET_NAMES;
  for (const name of required) {
    if (!String(values[name] ?? "").trim()) {
      errors.push(`${name}: missing or empty`);
    }
  }
  // Images and the release identifier are not secrets, but a leftover
  // placeholder in any of them stops the deployment halfway.
  for (const [name, value] of Object.entries(values)) {
    if (PLACEHOLDER_PATTERN.test(String(value))) {
      errors.push(`${name}: contains a placeholder`);
    }
  }
  return errors;
}

function main(argv = process.argv.slice(2), environment = process.env) {
  const fileIndex = argv.indexOf("--file");
  const file = fileIndex >= 0 ? argv[fileIndex + 1] : undefined;
  const composeFileIndex = argv.indexOf("--compose-env-file");
  const composeFile =
    composeFileIndex >= 0 ? argv[composeFileIndex + 1] : undefined;
  const useEnvironment = argv.includes("--env");
  const ci = argv.includes("--ci");
  const selectedModes = [
    useEnvironment,
    Boolean(file),
    Boolean(composeFile),
  ].filter(Boolean).length;
  if (selectedModes !== 1 || (ci && !composeFile)) {
    console.error(
      "usage: node check-secrets.cjs (--env | --file <protected-env-file> | --compose-env-file <compose.env> [--ci])",
    );
    return 2;
  }

  let values;
  let errors;
  if (useEnvironment) {
    values = environment;
    errors = validateSecretValues(values);
  } else if (composeFile) {
    try {
      values = parseEnvironmentFile(fs.readFileSync(composeFile, "utf8"));
    } catch {
      console.error("compose environment file cannot be read");
      return 2;
    }
    errors = validateComposeSecretValues(values, { ci });
  } else {
    try {
      values = parseEnvironmentFile(fs.readFileSync(file, "utf8"));
    } catch {
      console.error("secret environment file cannot be read");
      return 2;
    }
    errors = validateSecretValues(values);
  }

  if (errors.length) {
    console.error(`secret preflight refused: ${errors.join("; ")}`);
    return 1;
  }
  console.log("secret preflight passed; values were not displayed");
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = {
  CI_COMPOSE_SECRET_NAMES,
  PRODUCTION_COMPOSE_SECRET_NAMES,
  main,
  parseEnvironmentFile,
  validateComposeSecretValues,
  validateSecretValues,
};
