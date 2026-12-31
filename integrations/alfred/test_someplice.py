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


STATIC_ROUTES = {
    ("GET", "/api/v1/today"): (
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
    ),
    ("POST", "/api/v1/intentions/batch"): (
        201,
        {"day": "2026-12-27", "intentions": [{"id": 11}, {"id": 12}]},
    ),
    ("GET", "/api/v1/goals?active=true"): (
        200,
        {
            "goals": [
                {"id": 1, "title": "Ship", "color": "#000", "orderNumber": 1, "active": 1},
                {"id": 2, "title": "Move", "color": "#0a0", "orderNumber": 2, "active": 1},
            ]
        },
    ),
    ("GET", "/api/v1/focus"): (
        200,
        {
            "now": 100000,
            "active": None,
            "totals": {"pomodoros": 2, "seconds": 3000},
            "intentions": [
                {
                    "id": 10,
                    "goalId": 1,
                    "text": "Review PR",
                    "goalTitle": "Ship",
                    "goalColor": "#000",
                }
            ],
            "preferences": {
                "workMinutes": 25,
                "hourglassMinutes": 30,
                "shortBreakMinutes": 5,
                "longBreakMinutes": 15,
            },
        },
    ),
    ("POST", "/api/v1/intentions"): (201, {"intention": {"id": 13}}),
    ("POST", "/api/v1/focus"): (200, {"active": None}),
    ("GET", "/api/v1/drafts"): (
        200,
        {
            "drafts": [
                {
                    "id": 1,
                    "goalId": 1,
                    "orderNumber": 1,
                    "text": "Prep demo",
                    "subIntentionQualifier": None,
                },
                {
                    "id": 2,
                    "goalId": 99,
                    "orderNumber": 2,
                    "text": "Archived goal draft",
                    "subIntentionQualifier": None,
                },
            ],
            "text": "1) Prep demo",
        },
    ),
    ("DELETE", "/api/v1/drafts"): (204, None),
}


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

        route = STATIC_ROUTES.get((method, self.path))
        if route is not None:
            self._send(*route)
            return

        if method == "PATCH" and self.path.startswith("/api/v1/intentions/"):
            self._send(200, {"intention": {"id": 10, "status": (body or {}).get("status")}})
            return

        if method == "POST" and self.path == "/api/v1/drafts":
            self._send(
                201,
                {
                    "drafts": [{"id": 1}, {"id": 2}, {"id": 3}],
                    "text": "1) Prep demo\n" + str((body or {}).get("text", "")),
                },
            )
            return

        if method == "PUT" and self.path == "/api/v1/drafts":
            items = (body or {}).get("items")
            if isinstance(items, list):
                self._send(200, {"drafts": items, "text": ""})
            else:
                text = (body or {}).get("text", "")
                lines = [line for line in text.splitlines() if line.strip()]
                self._send(
                    200,
                    {
                        "drafts": [{"id": i + 1} for i in range(len(lines))],
                        "text": "\n".join(lines),
                    },
                )
            return

        self._send(404, {"message": "Not found"})

    def do_GET(self) -> None:
        self._handle("GET")

    def do_POST(self) -> None:
        self._handle("POST")

    def do_PATCH(self) -> None:
        self._handle("PATCH")

    def do_PUT(self) -> None:
        self._handle("PUT")

    def do_DELETE(self) -> None:
        self._handle("DELETE")


class SomepliceAlfredTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MockSomepliceHandler)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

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

    def calls(self) -> list[tuple[str, str]]:
        return [(m, p) for m, p, _, _ in MockSomepliceHandler.recorded]

    def action(self, payload: dict) -> str:
        return someplice.cmd_action(json.dumps(payload))

    def test_info_plist_valid(self) -> None:
        with (WORKFLOW_DIR / "info.plist").open("rb") as fh:
            plist = plistlib.load(fh)
        self.assertEqual(plist["bundleid"], "com.someplice.alfred")
        vars_ = {entry["variable"] for entry in plist["userconfigurationconfig"]}
        self.assertEqual(vars_, {"SOMEPLICE_URL", "SOMEPLICE_TOKEN"})
        self.assertIn("SOMEPLICE_TOKEN", plist["variablesdontexport"])
        objects = {obj["uid"]: obj for obj in plist["objects"]}
        self.assertEqual(set(plist["uidata"].keys()), set(objects.keys()))
        sp = objects["SP-TODAY-FILTER"]["config"]
        self.assertEqual(sp["argumenttype"], 1)
        self.assertTrue(sp["withspace"])
        self.assertTrue(sp["alfredfiltersresults"])
        self.assertEqual(objects["SP-ADD-FILTER"]["type"], "alfred.workflow.input.scriptfilter")
        keywords = {
            obj["config"]["keyword"]
            for obj in plist["objects"]
            if "keyword" in obj.get("config", {})
        }
        self.assertEqual(keywords, {"sp", "spa", "spd", "spf"})

    def test_drafts_list_add_remove_and_clear(self) -> None:
        listed = json.loads(someplice.cmd_drafts(""))
        titles = [item["title"] for item in listed["items"]]
        self.assertIn("1) Prep demo", titles)
        self.assertIn("[archived] Archived goal draft", titles)
        self.assertIn("Clear tomorrow's draft (2)", titles)

        add_menu = json.loads(someplice.cmd_drafts("2) Run 5k"))
        self.assertEqual(add_menu["items"][0]["title"], "Add to tomorrow's draft: 2) Run 5k")

        MockSomepliceHandler.recorded.clear()
        msg = self.action({"op": "draft-add", "text": "2) Run 5k"})
        self.assertEqual(msg, "Saved tomorrow draft (3 drafts)")
        self.assertEqual(self.calls(), [("POST", "/api/v1/drafts")])
        self.assertEqual(MockSomepliceHandler.recorded[0][2], {"text": "2) Run 5k"})

        MockSomepliceHandler.recorded.clear()
        msg = self.action({"op": "draft-remove", "id": 1})
        self.assertEqual(msg, "Removed draft (1 draft left)")
        self.assertEqual(
            self.calls(),
            [("GET", "/api/v1/drafts"), ("PUT", "/api/v1/drafts")],
        )
        self.assertEqual(
            MockSomepliceHandler.recorded[1][2],
            {"items": [{"goalId": 99, "text": "Archived goal draft", "subIntentionQualifier": None}]},
        )

        MockSomepliceHandler.recorded.clear()
        self.assertEqual(self.action({"op": "draft-clear"}), "Cleared tomorrow's draft")
        self.assertEqual(self.calls(), [("DELETE", "/api/v1/drafts")])

    def test_today_includes_timer_rerun_hourglass_review_and_notdone(self) -> None:
        out = json.loads(someplice.cmd_today())
        self.assertEqual(out.get("rerun"), 1)
        titles = [item["title"] for item in out["items"]]
        self.assertTrue(any("20:00 left" in t for t in titles))
        timer_item = next(item for item in out["items"] if "20:00 left" in item["title"])
        self.assertIn("Enter to stop & save", timer_item["subtitle"])
        self.assertIn("Review due: 2026-12-26", titles)
        intention_item = next(item for item in out["items"] if item["title"] == "[ ] 1a) Review PR")
        self.assertNotIn("cmd", intention_item["mods"])
        self.assertNotIn("shift", intention_item["mods"])
        self.assertNotIn("Pomodoro", intention_item["subtitle"])

        orig_today = STATIC_ROUTES[("GET", "/api/v1/today")]
        STATIC_ROUTES[("GET", "/api/v1/today")] = (200, {**orig_today[1], "timer": None})
        try:
            idle_out = json.loads(someplice.cmd_today())
        finally:
            STATIC_ROUTES[("GET", "/api/v1/today")] = orig_today
        idle_intention = next(item for item in idle_out["items"] if item["title"] == "[ ] 1a) Review PR")
        cmd_arg = json.loads(idle_intention["mods"]["cmd"]["arg"])
        self.assertNotIn("minutes", cmd_arg)
        shift_arg = json.loads(idle_intention["mods"]["shift"]["arg"])
        self.assertEqual(shift_arg["kind"], "hourglass")

        notdone_item = next(
            item for item in out["items"] if item["title"] == "↩ 1))) Old task ⟶ old strategy"
        )
        bring_arg = json.loads(notdone_item["arg"])
        self.assertEqual(bring_arg["text"], "Old task")
        self.assertEqual(MockSomepliceHandler.recorded[0][3], "Bearer spl_test_token")

    def test_add_preview_and_batch_shorthand(self) -> None:
        empty_preview = json.loads(someplice.cmd_add_preview(""))
        self.assertNotIn("cache", empty_preview)
        self.assertEqual(empty_preview["items"][0]["autocomplete"], "1) ")
        self.assertFalse(empty_preview["items"][0]["valid"])

        shorthand_preview = json.loads(someplice.cmd_add_preview("1) Ship PR"))
        self.assertEqual(shorthand_preview["items"][0]["title"], "Add to today: 1) Ship PR")
        self.assertEqual(
            json.loads(shorthand_preview["items"][0]["mods"]["cmd"]["arg"]),
            {"op": "draft-add", "text": "1) Ship PR"},
        )

        msg = someplice.cmd_add("1) Ship\n1a) Test")
        self.assertEqual(msg, "Added 2 intentions for 2026-12-27")
        method, path, body, _ = MockSomepliceHandler.recorded[-1]
        self.assertEqual((method, path), ("POST", "/api/v1/intentions/batch"))
        self.assertEqual(body, {"text": "1) Ship\n1a) Test"})

    def test_focus_custom_minutes_and_pending_intentions(self) -> None:
        out = json.loads(someplice.cmd_focus("45"))
        titles = [item["title"] for item in out["items"]]
        self.assertIn("Start 45m Pomodoro", titles)
        self.assertIn("Start 45m Hourglass", titles)
        self.assertIn("Start Pomodoro (25m)", titles)
        focus_item = next(item for item in out["items"] if item["title"] == "Focus: Review PR")
        self.assertEqual(json.loads(focus_item["arg"])["intentionId"], 10)
        self.assertEqual(json.loads(focus_item["mods"]["cmd"]["arg"])["kind"], "hourglass")

    def test_actions(self) -> None:
        self.assertEqual(
            self.action({"op": "status", "id": 10, "status": "done"}),
            "Marked intention done",
        )
        self.assertEqual(
            self.action({"op": "bring", "goalId": 1, "text": "Old task", "subIntentionQualifier": None}),
            "Brought into today: Old task",
        )
        self.assertEqual(
            self.action({"op": "focus", "action": "start", "kind": "pomodoro", "minutes": 25}),
            "Focus timer: start",
        )
        self.assertEqual(
            self.action({"op": "add", "text": "1) Via action"}),
            "Added 2 intentions for 2026-12-27",
        )
        self.assertEqual(
            self.action({"op": "open", "url": "https://someplice.example/today"}),
            "Unknown action: open",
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

    def test_hardening_and_edge_cases(self) -> None:
        # 1. URL scheme validation
        with mock.patch.dict(os.environ, {"SOMEPLICE_URL": "ftp://example.com"}, clear=False):
            with self.assertRaisesRegex(ValueError, "http:// or https://"):
                someplice.get_config()

        # 2. Bare prefix in cmd_add_preview and cmd_drafts avoids double prefixing
        bare_add = json.loads(someplice.cmd_add_preview("1) "))
        self.assertFalse(bare_add["items"][0]["valid"])
        self.assertEqual(bare_add["items"][0]["autocomplete"], "1) ")
        self.assertIn("Keep typing after 1) ", bare_add["items"][0]["title"])

        bare_draft = json.loads(someplice.cmd_drafts("2a)"))
        self.assertFalse(bare_draft["items"][0]["valid"])
        self.assertEqual(bare_draft["items"][0]["autocomplete"], "2a) ")

        # 3. cmd_drafts non-shorthand query offers goal-autocomplete draft items
        draft_picker = json.loads(someplice.cmd_drafts("Write docs"))
        self.assertEqual(draft_picker["items"][0]["title"], "1) Write docs")
        self.assertEqual(
            json.loads(draft_picker["items"][0]["arg"]),
            {"op": "draft-add", "text": "1) Write docs"},
        )

        # 4. Empty drafts list skips GET /goals?active=true
        orig_drafts = STATIC_ROUTES[("GET", "/api/v1/drafts")]
        STATIC_ROUTES[("GET", "/api/v1/drafts")] = (200, {"drafts": [], "text": ""})
        try:
            MockSomepliceHandler.recorded.clear()
            empty_out = json.loads(someplice.cmd_drafts(""))
            self.assertEqual(empty_out["items"][0]["title"], "No tomorrow drafts saved")
            self.assertEqual(self.calls(), [("GET", "/api/v1/drafts")])
        finally:
            STATIC_ROUTES[("GET", "/api/v1/drafts")] = orig_drafts

        # 5. Non-JSON 200 response raises clear RuntimeError
        class HtmlHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                return

            def do_GET(self) -> None:
                body = b"<html>login page</html>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        html_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HtmlHandler)
        html_port = html_server.server_address[1]
        threading.Thread(target=html_server.serve_forever, daemon=True).start()
        try:
            with mock.patch.dict(
                os.environ, {"SOMEPLICE_URL": f"http://127.0.0.1:{html_port}"}, clear=False
            ):
                with self.assertRaisesRegex(RuntimeError, "non-JSON"):
                    someplice.api_request("GET", "/today")
        finally:
            html_server.shutdown()
            html_server.server_close()


if __name__ == "__main__":
    unittest.main()
