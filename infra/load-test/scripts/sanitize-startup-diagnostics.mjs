import { fileURLToPath } from "node:url";

const SENSITIVE_LINE =
  /\b(?:password|passwd|pass|secret|credential|credentials|token|cookie|authorization|bearer|cpf|phone|mobile|telefone|jwt)\b|api[_-]?key|access[_-]?key|(?:DATABASE|POSTGRES|REDIS|AWS|MAIL|SMTP|JWT|MFA|CSRF|FIELD_ENCRYPTION)_[A-Z0-9_]*|\b\d{10,11}\b|@/i;
const ERROR_LINE =
  /\b(?:error|exception|fatal|refused|failed|cannot|unable|invalid|missing|rejected)\b/i;
const ERROR_CATEGORIES = [
  ["database-config", /(?:DATABASE|POSTGRES|PGHOST|PGUSER|PGPASSWORD|SQL)(?:_[A-Z0-9]+)*/i],
  ["mail-config", /(?:MAIL|SMTP|EMAIL)(?:_[A-Z0-9]+)*/i],
  ["redis-config", /REDIS(?:_[A-Z0-9]+)*/i],
  ["storage-config", /(?:AWS|S3|MINIO|STORAGE)(?:_[A-Z0-9]+)*/i],
  ["auth-config", /(?:JWT|MFA|AUTH|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)(?:_[A-Z0-9]+)*/i],
  ["personal-data", /\b(?:CPF|PHONE|MOBILE|TELEFONE)\b|@|\b\d{10,11}\b/i],
];

// ESC (0x1b) is built at runtime: a control character written into a regex
// literal trips no-control-regex.
const ANSI_COLOR_CODE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, "g");

function classifySensitiveError(line) {
  const categories = ERROR_CATEGORIES.filter(([, pattern]) => pattern.test(line)).map(
    ([category]) => category,
  );
  return `Sensitive startup error redacted (category: ${categories.join(", ") || "unspecified"}).`;
}

export function sanitizeStartupDiagnostics(input) {
  const lines = String(input)
    .split(/\r?\n/)
    .filter((line) => ERROR_LINE.test(line))
    .map((line) => {
      if (SENSITIVE_LINE.test(line)) return classifySensitiveError(line);
      return line
        .replace(ANSI_COLOR_CODE, "")
        .replace(/\b[0-9a-f]{32,}\b/gi, "[REDACTED_HEX]")
        .replace(/\b\d{11}\b/g, "[REDACTED_ID]");
    })
    .slice(-20);

  return lines.length > 0
    ? lines.join("\n")
    : "No non-sensitive startup error excerpt available.";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  process.stdout.write(`${sanitizeStartupDiagnostics(input)}\n`);
}
