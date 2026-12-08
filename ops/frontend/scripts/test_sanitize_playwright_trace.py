import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from sanitize_playwright_trace import safe_error_description, sanitize_trace_archives


class SanitizePlaywrightTraceTests(unittest.TestCase):
    def test_removes_queries_credentials_and_network_bodies(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "trace.zip"
            event = {
                "type": "resource-snapshot",
                "snapshot": {
                    "request": {
                        "url": "https://storage.example.invalid/bucket/object?signature=synthetic-signature",
                        "method": "PUT",
                        "headers": [
                            {"name": "cookie", "value": "session=synthetic-cookie"},
                            {"name": "authorization", "value": "Bearer synthetic-token"},
                        ],
                        "postData": "synthetic-upload-body",
                    },
                    "response": {
                        "status": 201,
                        "headers": [{"name": "set-cookie", "value": "session=synthetic-cookie"}],
                        "content": {"sha1": "synthetic-body-digest"},
                    },
                },
            }
            network_event = {
                "type": "event",
                "url": "http://127.0.0.1:8088/dashboard?resume_videos=1",
                "message": "request to https://storage.example.invalid/object?signature=another-value failed",
                "relativePath": "/dashboard?resume_videos=1",
            }
            fill_event = {
                "type": "before",
                "apiName": "locator.fill",
                "params": {
                    "selector": "getByRole('textbox', { name: 'Senha' })",
                    "value": "synthetic-fill-password",
                },
            }
            evaluate_event = {
                "type": "before",
                "apiName": "page.evaluate",
                "params": {
                    "expression": "(args) => submit(args.token)",
                    "arg": {"token": "synthetic-evaluation-token"},
                },
            }
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(
                    "trace.trace",
                    "\n".join(json.dumps(item) for item in (event, fill_event, evaluate_event)),
                )
                archive.writestr("trace.network", json.dumps(network_event))
                archive.writestr("trace.stacks", json.dumps({"frames": []}))
                archive.writestr("resources/raw-response", "synthetic-body-and-cookie")

            self.assertEqual((1, 0), sanitize_trace_archives(Path(temporary_directory)))

            with zipfile.ZipFile(archive_path, "r") as archive:
                names = set(archive.namelist())
                text = "\n".join(archive.read(name).decode("utf-8") for name in names)

            self.assertNotIn("resources/raw-response", names)
            self.assertNotIn("signature=", text)
            self.assertNotIn("resume_videos=", text)
            self.assertNotIn("synthetic-cookie", text)
            self.assertNotIn("synthetic-token", text)
            self.assertNotIn("synthetic-upload-body", text)
            self.assertNotIn("synthetic-body-digest", text)
            self.assertNotIn("synthetic-fill-password", text)
            self.assertNotIn("synthetic-evaluation-token", text)
            self.assertNotIn('"headers"', text)
            self.assertNotIn('"params"', text)
            self.assertIn("locator.fill", text)
            self.assertIn("https://storage.example.invalid/bucket/object", text)
            self.assertIn('"status":201', text)

    def test_preserves_empty_optional_trace_streams(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "trace.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("trace.trace", json.dumps({"type": "context-options"}))
                archive.writestr("trace.network", b"")
                archive.writestr("trace.stacks", b"")

            self.assertEqual((1, 0), sanitize_trace_archives(Path(temporary_directory)))

            with zipfile.ZipFile(archive_path, "r") as archive:
                self.assertEqual(b"", archive.read("trace.network"))
                self.assertEqual(b"", archive.read("trace.stacks"))
                self.assertIn(b"context-options", archive.read("trace.trace"))

    def test_rejects_empty_required_trace_stream(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "trace.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("trace.trace", b"")

            with self.assertRaises(ValueError):
                sanitize_trace_archives(Path(temporary_directory))

    def test_discards_archive_without_required_trace_stream(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            archive_path = root / "trace.zip"
            synthetic_marker = "synthetic" + "-secret"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(
                    "trace.network",
                    json.dumps({"headers": synthetic_marker}),
                )

            self.assertEqual((0, 1), sanitize_trace_archives(root))
            self.assertFalse(archive_path.exists())

    def test_tolerates_missing_trace_directory(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            missing_directory = Path(temporary_directory) / "test-results"

            self.assertEqual((0, 0), sanitize_trace_archives(missing_directory))

    def test_safe_error_description_does_not_echo_untrusted_detail(self) -> None:
        detail = safe_error_description(ValueError("untrusted diagnostic marker"))
        self.assertEqual("invalid trace structure", detail)
        self.assertNotIn("untrusted diagnostic marker", detail)


if __name__ == "__main__":
    unittest.main()
