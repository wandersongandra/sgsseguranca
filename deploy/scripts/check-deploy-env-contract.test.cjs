"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const {
  ALLOWED_BLANK_OVERLAY_NAMES,
  extractComposeVariables,
  extractDocumentedVariableNames,
  parseEnvironmentExample,
  validateExampleValues,
  validateContract,
} = require("./check-deploy-env-contract.cjs");

const rootDir = path.resolve(__dirname, "..", "..");

test("keeps Compose variables, examples and deploy documentation consistent", () => {
  const report = validateContract(rootDir);

  assert.deepEqual(report.errors, []);
  assert.ok(report.requiredComposeVariables.size > 0);
  for (const [relativeFile, parsed] of report.examples) {
    if (relativeFile.endsWith(".env.example")) {
      assert.equal(parsed.values.size - parsed.empty.length, 1);
      assert.equal(parsed.values.get("TZ"), "UTC");
    } else {
      assert.ok(
        parsed.empty.every((name) => ALLOWED_BLANK_OVERLAY_NAMES.has(name)),
      );
    }
    assert.equal(parsed.duplicates.length, 0);
  }
});

test("extracts required interpolation without treating defaults as required", () => {
  const required = extractComposeVariables(
    "a: ${REQUIRED:?missing}\nb: ${WITH_DEFAULT:-value}\nc: ${PLAIN}",
    true,
  );

  assert.deepEqual([...required], ["REQUIRED"]);
});

test("rejects synthetic assignments and permits only the documented blank overlay names", () => {
  const parsed = parseEnvironmentExample(
    "# comment\nDATABASE_PASSWORD=\nTZ=UTC\n",
  );

  assert.equal(parsed.values.get("TZ"), "UTC");
  assert.deepEqual(
    validateExampleValues("deploy/.env.production.example", parsed),
    [],
  );
  assert.deepEqual(
    validateExampleValues(
      "deploy/.env.production.example",
      parseEnvironmentExample("API_IMAGE=__SYNTHETIC_API_IMAGE__\n"),
    ),
    [
      "deploy/.env.production.example: unresolved synthetic placeholder in API_IMAGE",
    ],
  );
});

test("uses a Set of README variable names for documentation membership", () => {
  const names = extractDocumentedVariableNames(
    "Use `DATABASE_PASSWORD` and API_ORIGIN; ignore lowercase words.",
  );
  assert.equal(names.has("DATABASE_PASSWORD"), true);
  assert.equal(names.has("API_ORIGIN"), true);
});
