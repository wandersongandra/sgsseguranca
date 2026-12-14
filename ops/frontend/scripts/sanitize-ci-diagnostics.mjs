#!/usr/bin/env node
import { createInterface } from "node:readline";

const patterns = [
  [/(https?:\/\/[^\s?#]+)\?[^\s#]*/gi, "$1?[REDACTED]"],
  [/([A-Z][A-Z0-9+.-]*:\/\/)[^/@\s:]+:[^/@\s]+@/gi, "$1[REDACTED]@"],
  [/\b(?:bearer|basic)\s+[^\s,;]+/gi, "[REDACTED_AUTH]"],
  [
    /(\b[\w-]*(?:authorization|proxy-authorization)[\w-]*\b\s*[:=]\s*).*/gi,
    "$1[REDACTED]",
  ],
  [/(\b[\w-]*(?:cookie|set-cookie)[\w-]*\b\s*[:=]\s*).*/gi, "$1[REDACTED]"],
  [
    /\b([\w-]*(?:authorization|cookie|token|password|passwd|secret|signature|credential|api[_-]?key|session(?:[_-]?id)?|jwt|key)[\w-]*)\b(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    "$1$2[REDACTED]",
  ],
  [
    /([?&][^=\s&]*(?:token|signature|secret|password|credential|auth|key)[^=\s&]*=)[^&#\s]+/gi,
    "$1[REDACTED]",
  ],
  [/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[REDACTED_ID]"],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]"],
];

function redact(value) {
  let result = value;
  for (const [pattern, replacement] of patterns) {
    result = result.replace(pattern, replacement);
  }
  return result.length > 4000 ? `${result.slice(0, 4000)} [TRUNCATED]` : result;
}

for await (const line of createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})) {
  process.stdout.write(`${redact(line)}\n`);
}
