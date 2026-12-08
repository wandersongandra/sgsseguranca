const fs = require("node:fs");

function safeField(value) {
  const normalized = String(value ?? "unknown")
    .replace(/[^\p{L}\p{N}._/ -]/gu, "?")
    .slice(0, 240);

  return normalized || "unknown";
}

function summarizeNdjson(jsonText, passName) {
  return jsonText
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      let result;
      try {
        result = JSON.parse(line);
      } catch {
        throw new Error(`Invalid TruffleHog JSON at result line ${index + 1}.`);
      }

      const source = result.SourceMetadata?.Data?.Git ?? {};
      const status =
        result.Verified === true
          ? "verified"
          : result.VerificationError
            ? "unknown"
            : "unverified";
      const lineNumber = Number.isSafeInteger(source.line) ? source.line : null;

      return JSON.stringify({
        pass: safeField(passName),
        detector: safeField(result.DetectorName),
        file: safeField(source.file),
        line: lineNumber,
        status,
      });
    });
}

if (require.main === module) {
  const [resultPath, passName] = process.argv.slice(2);
  if (!resultPath || !passName) {
    process.stderr.write(
      "Usage: summarize-trufflehog-findings.cjs <json-file> <pass-name>\n",
    );
    process.exit(2);
  }

  try {
    const results = summarizeNdjson(
      fs.readFileSync(resultPath, "utf8"),
      passName,
    );
    for (const result of results) process.stdout.write(`${result}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}

module.exports = { summarizeNdjson };
