"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BASE_COMPOSE_FILE = path.join("deploy", "compose.yml");
const CI_COMPOSE_FILE = path.join("deploy", "compose.ci.yml");
const EXAMPLE_FILES = [
  path.join("deploy", ".env.example"),
  path.join("deploy", ".env.production.example"),
  path.join("deploy", ".env.staging.example"),
];

// These are the only assignments allowed to remain empty in the production
// and staging overlays. They are either credentials/legal text supplied by
// an operator or provider-specific values that cannot be invented safely.
const ALLOWED_BLANK_OVERLAY_NAMES = new Set([
  "BACKUP_ACCESS_KEY_ID",
  "BACKUP_BUCKET",
  "BACKUP_CIPHER_PASSPHRASE",
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_REGION",
  "BACKUP_SECRET_ACCESS_KEY",
  "DATABASE_ADMIN_PASSWORD",
  "DATABASE_MIGRATION_URL",
  "DATABASE_PASSWORD",
  "NEXT_PUBLIC_LEGAL_COMPANY_ADDRESS",
  "NEXT_PUBLIC_LEGAL_COMPANY_DOCUMENT",
  "NEXT_PUBLIC_LEGAL_COMPANY_NAME",
  "NEXT_PUBLIC_LEGAL_CONTACT_EMAIL",
  "NEXT_PUBLIC_LEGAL_DPO_NAME",
  "NEXT_PUBLIC_LEGAL_FORUM_CITY_STATE",
  "NEXT_PUBLIC_LEGAL_PRIVACY_EMAIL",
  "NEXT_PUBLIC_LEGAL_SUPPORT_EMAIL",
  "NEXT_PUBLIC_SENTRY_DSN",
  "NEXT_PUBLIC_STORAGE_ALLOWED_URL_PREFIXES",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "POSTGRES_BOOTSTRAP_PASSWORD",
  "POSTGRES_MIGRATOR_PASSWORD",
  "REDIS_PASSWORD",
  "S3MOCK_BUCKETS",
  "TRUSTED_PROXY_AUTH_SECRET",
]);

const PLACEHOLDER_PATTERN =
  /__SYNTHETIC_[A-Z0-9_]+__|CHANGE_ME|YOUR_[A-Z0-9_]+/i;

function parseEnvironmentExample(contents) {
  const values = new Map();
  const duplicates = [];
  const empty = [];

  for (const originalLine of contents.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = originalLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;

    const [, name, rawValue] = match;
    if (values.has(name)) duplicates.push(name);
    const value = rawValue.trim();
    values.set(name, value);
    if (!value) empty.push(name);
  }

  return { values, duplicates, empty };
}

function extractComposeVariables(contents, requiredOnly = false) {
  const pattern = requiredOnly
    ? /\$\{([A-Z][A-Z0-9_]*):\?/g
    : /\$\{([A-Z][A-Z0-9_]*)/g;
  return new Set([...contents.matchAll(pattern)].map((match) => match[1]));
}

function extractDocumentedVariableNames(readme) {
  return new Set(readme.match(/\b[A-Z][A-Z0-9_]{2,}\b/g) || []);
}

function validateExampleValues(relativeFile, parsed) {
  const errors = [];
  const isGenericNamesOnly =
    relativeFile === path.join("deploy", ".env.example");

  for (const name of parsed.empty) {
    if (!isGenericNamesOnly && !ALLOWED_BLANK_OVERLAY_NAMES.has(name)) {
      errors.push(`${relativeFile}: unexpected empty assignment ${name}`);
    }
  }

  for (const [name, value] of parsed.values) {
    if (PLACEHOLDER_PATTERN.test(value)) {
      errors.push(
        `${relativeFile}: unresolved synthetic placeholder in ${name}`,
      );
    }
  }
  return errors;
}

function validateContract(rootDir) {
  const baseCompose = fs.readFileSync(
    path.join(rootDir, BASE_COMPOSE_FILE),
    "utf8",
  );
  const ciCompose = fs.readFileSync(
    path.join(rootDir, CI_COMPOSE_FILE),
    "utf8",
  );
  const readme = fs.readFileSync(
    path.join(rootDir, "deploy", "README.md"),
    "utf8",
  );
  const documentedVariableNames = extractDocumentedVariableNames(readme);
  const baseComposeVariables = extractComposeVariables(baseCompose);
  const ciComposeVariables = extractComposeVariables(ciCompose);
  const requiredComposeVariables = new Set([
    ...extractComposeVariables(baseCompose, true),
    ...extractComposeVariables(ciCompose, true),
  ]);
  const errors = [];
  const parsedExamples = new Map();

  for (const relativeFile of EXAMPLE_FILES) {
    const file = path.join(rootDir, relativeFile);
    const parsed = parseEnvironmentExample(fs.readFileSync(file, "utf8"));
    parsedExamples.set(relativeFile, parsed);

    errors.push(...validateExampleValues(relativeFile, parsed));
    if (parsed.duplicates.length) {
      errors.push(
        `${relativeFile}: duplicate assignments: ${parsed.duplicates.join(", ")}`,
      );
    }
  }

  const genericExample = parsedExamples.get(
    path.join("deploy", ".env.example"),
  );
  const productionExample = parsedExamples.get(
    path.join("deploy", ".env.production.example"),
  );
  const stagingExample = parsedExamples.get(
    path.join("deploy", ".env.staging.example"),
  );

  for (const name of baseComposeVariables) {
    for (const [label, parsed] of [
      ["deploy/.env.example", genericExample],
      ["deploy/.env.production.example", productionExample],
      ["deploy/.env.staging.example", stagingExample],
    ]) {
      if (!parsed.values.has(name))
        errors.push(`${label}: missing Compose variable ${name}`);
    }
  }

  for (const name of ciComposeVariables) {
    if (!genericExample.values.has(name)) {
      errors.push(`deploy/.env.example: missing CI Compose variable ${name}`);
    }
  }

  for (const name of requiredComposeVariables) {
    if (!documentedVariableNames.has(name)) {
      errors.push(
        `deploy/README.md: missing documentation for required variable ${name}`,
      );
    }
  }

  if ((baseCompose.match(/\n\s+TZ:\s+UTC\s*\n/g) || []).length < 3) {
    errors.push(
      "deploy/compose.yml: API, worker and migrations must set TZ: UTC",
    );
  }
  if (!/\n\s+- timezone=UTC\s*\n/.test(baseCompose)) {
    errors.push("deploy/compose.yml: PostgreSQL must set timezone=UTC");
  }
  for (const [label, parsed] of [
    ["deploy/.env.example", genericExample],
    ["deploy/.env.production.example", productionExample],
    ["deploy/.env.staging.example", stagingExample],
  ]) {
    if (parsed.values.get("TZ") !== "UTC")
      errors.push(`${label}: TZ must be UTC`);
  }
  if (!readme.includes("UTC") || !readme.includes("America/Sao_Paulo")) {
    errors.push(
      "deploy/README.md: must document UTC storage and Brazil display time",
    );
  }

  return {
    errors,
    documentedVariableNames,
    baseComposeVariables,
    ciComposeVariables,
    requiredComposeVariables,
    examples: parsedExamples,
  };
}

function main(rootDir = path.resolve(__dirname, "..", "..")) {
  const report = validateContract(rootDir);
  if (report.errors.length) {
    console.error(`[deploy-env-contract] ${report.errors.join("; ")}`);
    return 1;
  }

  console.log(
    `[deploy-env-contract] passed: ${report.baseComposeVariables.size} base Compose variables, ` +
      `${report.ciComposeVariables.size} CI Compose variables, ` +
      `${report.examples.size} examples; values were not displayed`,
  );
  return 0;
}

if (require.main === module) process.exitCode = main();

module.exports = {
  EXAMPLE_FILES,
  ALLOWED_BLANK_OVERLAY_NAMES,
  extractComposeVariables,
  extractDocumentedVariableNames,
  main,
  parseEnvironmentExample,
  validateExampleValues,
  validateContract,
};
