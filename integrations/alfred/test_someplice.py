import http.server
import json
import os
import pathlib
import plistlib
import sys
import threading
import unittest
from unittest import mock

WORKFLOW_DIR = pathlib.Path(__file__).resolve().parent / "workflow"
sys.path.insert(0, str(WORKFLOW_DIR))
import someplice  # noqa: E402


class MockSomepliceHandler(http.server.BaseHTTPRequestHandler):
    recorded: list[tuple[str, str, dict | None, str | None]] = []
    status_override: dict[str, int] = {}

    def log_message(self, format: str, *args: object) -> None:
        return

    def _send(self, code: int, payload: dict | None = None) -> None:
        self.send_response(code)
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.end_headers()

    def _handle(self, method: str) -> None:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length).decode("utf-8") if length else ""
        body = json.loads(raw) if raw else None
        self.recorded.append((method, self.path, body, self.headers.get("Authorization")))

        if self.path in self.status_override:
            self._send(self.status_override[self.path], {"message": "Blocked"})
            return

        if method == "GET" and self.path == "/api/v1/today":
            self._send(
                200,
                {
                    "day": "2026-12-27",
                    "goals": [{"id": 1, "title": "Ship", "color": "#000", "orderNumber": 1}],
                    "intentions": [
                        {
                            "id": 10,
                            "goalId": 1,
                            "text": "Review PR",
                            "status": "pending",
                            "orderNumber": 1,
                            "subIntentionQualifier": "a",
                        }
                    ],
                    "nextAction": None,
                    "timer": {
                        "kind": "hourglass",
                        "status": "running",
                        "startedOn": "2026-12-27",
                        "intentionId": 10,
                        "intentionText": "Review PR",
                        "remainingSeconds": 1200,
                        "endsAt": None,
                    },
                    "hasOutstandingReview": True,
                    "outstandingReviewDate": "2026-12-26",
                    "notDones": [
                        {
                            "id": 5,
                            "goalId": 1,
                            "text": "Old task ⟶ old strategy",
                            "status": "pending",
                            "day": "2026-12-25",
                            "subIntentionQualifier": None,
                            "missCount": 2,
                        }
                    ],
                },
            )
            return

        if method == "POST" and self.path == "/api/v1/intentions/batch":
            self._send(201, {"day": "2026-12-27", "intentions": [{"id": 11}, {"id": 12}]})
            return

        if method == "GET" and self.path == "/api/v1/focus":
            self._send(
                200,
                {
                    "now": 100000,
                    "active": None,
                    "totals": {"pomodoros": 2, "seconds": 3000},
                    "preferences": {
                        "workMinutes": 25,
                        "hourglassMinutes": 30,
                        "shortBreakMinutes": 5,
                        "longBreakMinutes": 15,
                    },
                },
            )
            return

        if method == "PATCH" and self.path.startswith("/api/v1/intentions/"):
            self._send(200, {"intention": {"id": 10, "status": (body or {}).get("status")}})
            return

        if method == "POST" and self.path == "/api/v1/intentions":
            self._send(201, {"intention": {"id": 13}})
            return

        if method == "POST" and self.path == "/api/v1/focus":
            self._send(200, {"active": None})
            return

        self._send(404, {"message": "Not found"})

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_PATCH(self) -> None:
        self._handle("PATCH")


class SomepliceAlfredTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockSomepliceHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self) -> None:
        MockSomepliceHandler.recorded.clear()
        MockSomepliceHandler.status_override.clear()
        self.env = mock.patch.dict(
            os.environ,
            {
                "SOMEPLICE_URL": f"http://127.0.0.1:{self.port}/",
                "SOMEPLICE_TOKEN": "spl_test_token",
            },
            clear=False,
        )
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()

    def test_info_plist_valid(self) -> None:
        with (WORKFLOW_DIR / "info.plist").open("rb") as fh:
            plist = plistlib.load(fh)
        self.assertEqual(plist["bundleid"], "com.someplice.alfred")
        vars_ = {entry["variable"] for entry in plist["userconfigurationconfig"]}
        self.assertEqual(vars_, {"SOMEPLICE_URL", "SOMEPLICE_TOKEN"})
        keywords = {
            obj["config"]["keyword"]
            for obj in plist["objects"]
            if "keyword" in obj.get("config", {})
        }
        self.assertEqual(keywords, {"sp", "spa", "spf"})

    def test_today_includes_timer_review_intention_and_repeating_notdone(self) -> None:
        out = json.loads(someplice.cmd_today())
        titles = [item["title"] for item in out["items"]]
        self.assertTrue(any("20:00 left" in t for t in titles))
        timer_item = next(item for item in out["items"] if "20:00 left" in item["title"])
        self.assertIn("Enter to stop & save", timer_item["subtitle"])
        self.assertIn("Review due: 2026-12-26", titles)
        intention_item = next(item for item in out["items"] if item["title"] == "[ ] 1a) Review PR")
        cmd_arg = json.loads(intention_item["mods"]["cmd"]["arg"])
        self.assertNotIn("minutes", cmd_arg)
        notdone_item = next(
            item for item in out["items"] if item["title"] == "↩ 1))) Old task ⟶ old strategy"
        )
        bring_arg = json.loads(notdone_item["arg"])
        self.assertEqual(bring_arg["text"], "Old task")
        self.assertEqual(MockSomepliceHandler.recorded[0][3], "Bearer spl_test_token")

    def test_add_batch_shorthand(self) -> None:
        msg = someplice.cmd_add("1) Ship\n1a) Test")
        self.assertEqual(msg, "Added 2 intentions for 2026-12-27")
        method, path, body, _ = MockSomepliceHandler.recorded[0]
        self.assertEqual((method, path), ("POST", "/api/v1/intentions/batch"))
        self.assertEqual(body, {"text": "1) Ship\n1a) Test"})

    def test_focus_custom_minutes(self) -> None:
        out = json.loads(someplice.cmd_focus("45"))
        titles = [item["title"] for item in out["items"]]
        self.assertIn("Start 45m Pomodoro", titles)
        self.assertIn("Start 45m Hourglass", titles)
        self.assertIn("Start Pomodoro (25m)", titles)

    def test_actions(self) -> None:
        self.assertEqual(
            someplice.cmd_action(json.dumps({"op": "status", "id": 10, "status": "done"})),
            "Marked intention done",
        )
        self.assertEqual(
            someplice.cmd_action(
                json.dumps(
                    {
                        "op": "bring",
                        "goalId": 1,
                        "text": "Old task",
                        "subIntentionQualifier": None,
                    }
                )
            ),
            "Brought into today: Old task",
        )
        self.assertEqual(
            someplice.cmd_action(
                json.dumps({"op": "focus", "action": "start", "kind": "pomodoro", "minutes": 25})
            ),
            "Focus timer: start",
        )
        self.assertEqual(
            someplice.cmd_action(json.dumps({"op": "open", "url": "https://someplice.example/today"})),
            "https://someplice.example/today",
        )

    def test_missing_config_and_403_errors(self) -> None:
        with mock.patch.dict(os.environ, {"SOMEPLICE_TOKEN": ""}, clear=False):
            out = json.loads(someplice.cmd_today())
            self.assertFalse(out["items"][0]["valid"])
            self.assertIn("SOMEPLICE_TOKEN", out["items"][0]["subtitle"])

        MockSomepliceHandler.status_override["/api/v1/today"] = 403
        out = json.loads(someplice.cmd_today())
        self.assertFalse(out["items"][0]["valid"])
        self.assertIn("Raycast / Alfred", out["items"][0]["subtitle"])


if __name__ == "__main__":
    unittest.main()
