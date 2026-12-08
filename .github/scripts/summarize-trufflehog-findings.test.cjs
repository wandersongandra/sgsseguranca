const assert = require("node:assert/strict");
const { test } = require("node:test");
const { summarizeNdjson } = require("./summarize-trufflehog-findings.cjs");

test("prints only detector, path, line, pass, and verification status", () => {
  const sentinel = "SYNTHETIC-OUTPUT-REDACTION-MARKER";
  const record = {
    DetectorName: "Postgres",
    Verified: false,
    VerificationError: sentinel,
    Raw: sentinel,
    RawV2: sentinel,
    Redacted: sentinel,
    ExtraData: { account: sentinel },
    SourceMetadata: {
      Data: {
        Git: { file: "backend/example.env", line: 17 },
      },
    },
  };

  const [summary] = summarizeNdjson(
    JSON.stringify(record),
    "history-pass-2-dsn",
  );
  assert.deepEqual(JSON.parse(summary), {
    pass: "history-pass-2-dsn",
    detector: "Postgres",
    file: "backend/example.env",
    line: 17,
    status: "unknown",
  });
  assert.equal(summary.includes(sentinel), false);
});

test("escapes control characters in repository paths", () => {
  const record = {
    DetectorName: "URI",
    Verified: false,
    SourceMetadata: {
      Data: {
        Git: { file: "docs/line\n-injection.md", line: 4 },
      },
    },
  };

  const [summary] = summarizeNdjson(
    JSON.stringify(record),
    "history-pass-1-strict",
  );
  assert.equal(JSON.parse(summary).file, "docs/line?-injection.md");
});

test("rejects malformed output without echoing the source line", () => {
  const sentinel = "SYNTHETIC-RAW-INPUT-MUST-NOT-APPEAR";
  assert.throws(
    () => summarizeNdjson(sentinel, "history-pass-1-strict"),
    (error) => {
      assert.match(error.message, /Invalid TruffleHog JSON at result line 1\./);
      assert.equal(error.message.includes(sentinel), false);
      return true;
    },
  );
});
