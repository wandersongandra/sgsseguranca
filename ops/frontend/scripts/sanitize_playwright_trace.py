from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

TRACE_MEMBERS = {"trace.trace", "trace.network", "trace.stacks"}
SENSITIVE_KEY_PARTS = ("authorization", "cookie", "credential", "password", "secret", "token")
SENSITIVE_FIELDS = {
    "arg",
    "args",
    "arguments",
    "body",
    "content",
    "headers",
    "params",
    "postdata",
    "serializedargs",
    "serializedarguments",
}
URL_PATTERN = re.compile(r'''(?i)\b(?:https?|wss?)://[^\s<>"']+''')
BEARER_PATTERN = re.compile(r"(?i)\bBearer\s+\S+")
CREDENTIAL_PATTERN = re.compile(
    r"(?i)\b(?:access[_-]?token|refresh[_-]?token|csrf[_-]?token|authorization|cookie|"
    r"set-cookie|password|secret|api[_-]?key)\b[\"']?\s*[:=]\s*[\"']?[^\s,;\"']+"
)
IDENTIFIER_PATTERN = re.compile(r"\b\d{11}\b")
SAFE_TRACE_VALUE_ERRORS = {
    "trace entry contains no valid events",
    "Playwright trace archive has no trace.trace member",
}


def safe_error_description(error: Exception) -> str:
    if isinstance(error, json.JSONDecodeError):
        return f"invalid JSON at line {error.lineno}, column {error.colno}"
    if isinstance(error, zipfile.BadZipFile):
        return "invalid trace ZIP archive"
    if isinstance(error, FileNotFoundError):
        return "trace artifact file not found"
    if isinstance(error, ValueError):
        if str(error) in SAFE_TRACE_VALUE_ERRORS:
            return str(error)
        return "invalid trace structure"
    if isinstance(error, OSError):
        return "artifact I/O error"
    return "unexpected sanitization error"


def sanitize_url(value: str) -> str:
    parsed = urlsplit(value)
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path, "", ""))


def sanitize_text(value: str) -> str:
    value = URL_PATTERN.sub(lambda match: sanitize_url(match.group(0)), value)
    value = re.sub(r"\?[^\s\"'<>]*", "", value)
    value = BEARER_PATTERN.sub("Bearer [REDACTED]", value)
    value = CREDENTIAL_PATTERN.sub("[CREDENTIAL REDACTED]", value)
    return IDENTIFIER_PATTERN.sub("[IDENTIFIER REDACTED]", value)


def sanitize_object(value: object) -> object:
    if isinstance(value, dict):
        clean: dict[str, object] = {}
        for key, item in value.items():
            normalized = re.sub(r"[^a-z]", "", str(key).lower())
            if (
                normalized in SENSITIVE_FIELDS
                or normalized.endswith("headers")
                or any(part in normalized for part in SENSITIVE_KEY_PARTS)
            ):
                continue
            if normalized == "url" and isinstance(item, str):
                clean[str(key)] = sanitize_url(item)
            else:
                clean[str(key)] = sanitize_object(item)
        return clean
    if isinstance(value, list):
        return [sanitize_object(item) for item in value]
    if isinstance(value, str):
        return sanitize_text(value)
    return value


def sanitize_json_lines(data: bytes) -> bytes:
    lines = []
    for line in data.decode("utf-8").splitlines():
        if not line.strip():
            continue
        parsed = json.loads(line)
        lines.append(json.dumps(sanitize_object(parsed), ensure_ascii=False, separators=(",", ":")))
    if not lines:
        raise ValueError("trace entry contains no valid events")
    return ("\n".join(lines) + "\n").encode("utf-8")


def sanitize_trace_archive(archive_path: Path) -> None:
    with zipfile.ZipFile(archive_path, "r") as source:
        available = set(source.namelist())
        if "trace.trace" not in available:
            raise ValueError("Playwright trace archive has no trace.trace member")
        safe_entries: dict[str, bytes] = {}
        for name in sorted(TRACE_MEMBERS & available):
            data = source.read(name)
            if not data.strip():
                if name == "trace.trace":
                    raise ValueError("trace entry contains no valid events")
                safe_entries[name] = b""
                continue
            safe_entries[name] = sanitize_json_lines(data)

    temporary_path = archive_path.with_name(f"{archive_path.name}.sanitized")
    try:
        with zipfile.ZipFile(temporary_path, "w", compression=zipfile.ZIP_DEFLATED) as output:
            for name, content in safe_entries.items():
                output.writestr(name, content)
        temporary_path.replace(archive_path)
    finally:
        temporary_path.unlink(missing_ok=True)


def sanitize_trace_archives(root: Path) -> int:
    archives = sorted(root.rglob("trace.zip"))
    if not archives:
        raise FileNotFoundError("no Playwright trace archive found")
    for archive in archives:
        sanitize_trace_archive(archive)
    return len(archives)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: sanitize_playwright_trace.py <test-results-directory>", file=sys.stderr)
        return 2
    try:
        count = sanitize_trace_archives(Path(sys.argv[1]))
    except (OSError, ValueError, zipfile.BadZipFile, json.JSONDecodeError) as error:
        error_type = type(error).__name__
        detail = safe_error_description(error)
        print(
            f"Playwright trace sanitization failed ({error_type}: {detail}); "
            "raw artifacts were not uploaded",
            file=sys.stderr,
        )
        return 1
    print(f"Sanitized {count} Playwright trace archive(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
