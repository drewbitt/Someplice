#!/usr/bin/env python3
"""Zero-dependency Alfred 5 companion script for Someplice REST API v1."""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.request
from typing import Any


def get_config() -> tuple[str, str]:
    base_url = os.environ.get("SOMEPLICE_URL", "").strip().rstrip("/")
    token = os.environ.get("SOMEPLICE_TOKEN", "").strip()
    if not base_url:
        raise ValueError("Set SOMEPLICE_URL in Alfred workflow configuration.")
    if not token:
        raise ValueError("Set SOMEPLICE_TOKEN in Alfred workflow configuration.")
    return base_url, token


def api_request(
    base_url: str,
    token: str,
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
) -> Any:
    url = f"{base_url}/api/v1{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status == 204:
                return None
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        message = f"HTTP {exc.code}"
        try:
            payload = json.loads(raw)
            if isinstance(payload, dict) and isinstance(payload.get("message"), str):
                message = payload["message"]
        except json.JSONDecodeError:
            pass
        if exc.code == 401:
            message = f"{message} (check SOMEPLICE_TOKEN)"
        elif exc.code == 403:
            message = f"{message} (use the Raycast / Alfred scope preset in /settings)"
        raise RuntimeError(message) from None
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach Someplice: {exc.reason}") from None


def format_remaining(seconds: int | float) -> str:
    clamped = max(0, round(seconds))
    mins, secs = divmod(clamped, 60)
    return f"{mins}:{secs:02d}"


def alfred_output(items: list[dict[str, Any]]) -> str:
    return json.dumps({"items": items})


def error_items(title: str, subtitle: str) -> str:
    return alfred_output(
        [
            {
                "title": title,
                "subtitle": subtitle,
                "valid": False,
            }
        ]
    )


def cmd_today() -> str:
    try:
        base_url, token = get_config()
        data = api_request(base_url, token, "GET", "/today")
    except Exception as exc:
        return error_items("Someplice error", str(exc))

    items: list[dict[str, Any]] = []
    goal_order = {g["id"]: g["orderNumber"] for g in data.get("goals", [])}
    goal_title = {g["id"]: g["title"] for g in data.get("goals", [])}

    timer = data.get("timer")
    if timer:
        label = timer.get("intentionText") or "Unassigned session"
        rem = format_remaining(timer.get("remainingSeconds", 0))
        timer_hint = "Enter to stop & save" if timer["kind"] == "hourglass" else "Enter to cancel timer"
        items.append(
            {
                "title": f"Timer: {timer['kind']} ({timer['status']}) · {rem} left",
                "subtitle": f"{label} — {timer_hint}",
                "arg": json.dumps(
                    {
                        "op": "focus",
                        "action": "stop" if timer["kind"] == "hourglass" else "cancel",
                    }
                ),
                "mods": {
                    "cmd": {
                        "valid": timer["kind"] == "hourglass",
                        "arg": json.dumps(
                            {
                                "op": "focus",
                                "action": "resume" if timer["status"] == "paused" else "pause",
                            }
                        ),
                        "subtitle": (
                            "Resume Hourglass"
                            if timer["status"] == "paused"
                            else "Pause Hourglass"
                            if timer["kind"] == "hourglass"
                            else "Pomodoro/Break cannot pause"
                        ),
                    }
                },
            }
        )

    if data.get("hasOutstandingReview") and data.get("outstandingReviewDate"):
        items.append(
            {
                "title": f"Review due: {data['outstandingReviewDate']}",
                "subtitle": "Open Someplice in browser to finish outcome review",
                "arg": f"{base_url}/today",
            }
        )

    for entry in data.get("intentions", []):
        slot = goal_order.get(entry["goalId"])
        qual = entry.get("subIntentionQualifier") or ""
        prefix = f"{slot}{qual}) " if slot else ""
        status = entry["status"]
        mark = "[x]" if status == "done" else "[-]" if status == "not_today" else "[ ]"
        next_status = "pending" if status == "done" else "done"
        defer_status = "pending" if status == "not_today" else "not_today"
        items.append(
            {
                "title": f"{mark} {prefix}{entry['text']}",
                "subtitle": (
                    f"{goal_title.get(entry['goalId'], 'Goal')} · "
                    f"Enter: mark {next_status} · ⌘: Pomodoro · ⌥: {defer_status} · ⌃: open"
                ),
                "arg": json.dumps({"op": "status", "id": entry["id"], "status": next_status}),
                "mods": {
                    "cmd": {
                        "valid": True,
                        "arg": json.dumps(
                            {
                                "op": "focus",
                                "action": "start",
                                "kind": "pomodoro",
                                "intentionId": entry["id"],
                            }
                        ),
                        "subtitle": "Start Pomodoro on this intention",
                    },
                    "alt": {
                        "valid": True,
                        "arg": json.dumps({"op": "status", "id": entry["id"], "status": defer_status}),
                        "subtitle": f"Mark {defer_status}",
                    },
                    "ctrl": {
                        "valid": True,
                        "arg": f"{base_url}/today",
                        "subtitle": "Open Today in browser",
                    },
                },
            }
        )

    for nd in data.get("notDones", []):
        slot = goal_order.get(nd["goalId"])
        qual = nd.get("subIntentionQualifier") or ""
        parens = ")" * (1 + int(nd.get("missCount", 0)))
        prefix = f"{slot}{qual}{parens} " if slot else ""
        kind_label = "Deferred" if nd.get("status") == "not_today" else "Unfinished"
        clean_text = re.sub(r" ⟶ .*$", "", nd["text"]).strip()
        items.append(
            {
                "title": f"↩ {prefix}{nd['text']}",
                "subtitle": f"NotDone from {nd['day']} ({kind_label}) — Enter to bring into today",
                "arg": json.dumps(
                    {
                        "op": "bring",
                        "goalId": nd["goalId"],
                        "text": clean_text,
                        "subIntentionQualifier": nd.get("subIntentionQualifier"),
                    }
                ),
            }
        )

    if not items:
        items.append(
            {
                "title": "No intentions for today",
                "subtitle": "Use `spa 1) Your task` to add one",
                "arg": f"{base_url}/today",
            }
        )

    return alfred_output(items)


def cmd_add(raw_text: str) -> str:
    text = raw_text.strip()
    if not text:
        return "Enter an intention, e.g. 1) Ship Milestone 0.8"
    try:
        base_url, token = get_config()
        res = api_request(base_url, token, "POST", "/intentions/batch", {"text": text})
    except Exception as exc:
        return f"Failed to add intention: {exc}"
    count = len(res.get("intentions", []))
    noun = "intention" if count == 1 else "intentions"
    return f"Added {count} {noun} for {res.get('day', 'today')}"


def cmd_focus(query: str) -> str:
    try:
        base_url, token = get_config()
        state = api_request(base_url, token, "GET", "/focus")
    except Exception as exc:
        return error_items("Someplice Focus error", str(exc))

    items: list[dict[str, Any]] = []
    active = state.get("active")
    prefs = state.get("preferences", {})
    totals = state.get("totals", {})
    summary = f"{totals.get('pomodoros', 0)} pomodoros · {round(totals.get('seconds', 0) / 60)}m today"

    if active:
        extra = 0.0
        if active.get("status") == "running" and active.get("lastStartedAt") is not None:
            extra = max(0.0, (state.get("now", 0) - active["lastStartedAt"]) / 1000.0)
        rem = format_remaining(active.get("plannedSeconds", 0) - (active.get("elapsedSeconds", 0) + extra))
        if active.get("kind") == "hourglass":
            toggle = "resume" if active.get("status") == "paused" else "pause"
            items.append(
                {
                    "title": f"{toggle.title()} Hourglass ({rem} left)",
                    "subtitle": f"{active.get('intentionText') or 'Unassigned'} · {summary}",
                    "arg": json.dumps({"op": "focus", "action": toggle}),
                }
            )
            items.append(
                {
                    "title": "Save & Stop Hourglass",
                    "subtitle": summary,
                    "arg": json.dumps({"op": "focus", "action": "stop"}),
                }
            )
            items.append(
                {
                    "title": "+5 minutes",
                    "subtitle": "Extend active Hourglass",
                    "arg": json.dumps({"op": "focus", "action": "adjust", "deltaMinutes": 5}),
                }
            )
            items.append(
                {
                    "title": "-5 minutes",
                    "subtitle": "Shorten active Hourglass",
                    "arg": json.dumps({"op": "focus", "action": "adjust", "deltaMinutes": -5}),
                }
            )
        items.append(
            {
                "title": f"Cancel {active['kind']} ({rem} left)",
                "subtitle": summary,
                "arg": json.dumps({"op": "focus", "action": "cancel"}),
            }
        )
        return alfred_output(items)

    trimmed = query.strip()
    if trimmed.isdigit():
        mins = int(trimmed)
        if 1 <= mins <= 180:
            items.append(
                {
                    "title": f"Start {mins}m Pomodoro",
                    "subtitle": summary,
                    "arg": json.dumps({"op": "focus", "action": "start", "kind": "pomodoro", "minutes": mins}),
                }
            )
            items.append(
                {
                    "title": f"Start {mins}m Hourglass",
                    "subtitle": summary,
                    "arg": json.dumps({"op": "focus", "action": "start", "kind": "hourglass", "minutes": mins}),
                }
            )

    work = prefs.get("workMinutes", 25)
    hourglass = prefs.get("hourglassMinutes", 25)
    short_break = prefs.get("shortBreakMinutes", 5)
    long_break = prefs.get("longBreakMinutes", 20)
    items.extend(
        [
            {
                "title": f"Start Pomodoro ({work}m)",
                "subtitle": summary,
                "arg": json.dumps({"op": "focus", "action": "start", "kind": "pomodoro", "minutes": work}),
            },
            {
                "title": f"Start Hourglass ({hourglass}m)",
                "subtitle": f"Pausable · {summary}",
                "arg": json.dumps({"op": "focus", "action": "start", "kind": "hourglass", "minutes": hourglass}),
            },
            {
                "title": f"Take Short Break ({short_break}m)",
                "subtitle": summary,
                "arg": json.dumps({"op": "focus", "action": "start", "kind": "break", "minutes": short_break}),
            },
            {
                "title": f"Take Long Break ({long_break}m)",
                "subtitle": summary,
                "arg": json.dumps({"op": "focus", "action": "start", "kind": "break", "minutes": long_break}),
            },
        ]
    )
    return alfred_output(items)


def cmd_action(raw_payload: str) -> str:
    try:
        payload = json.loads(raw_payload)
        if not isinstance(payload, dict):
            return "Invalid action payload."
        op = payload.get("op")
        if op == "open":
            return str(payload.get("url", ""))
        base_url, token = get_config()
        if op == "status":
            api_request(
                base_url,
                token,
                "PATCH",
                f"/intentions/{int(payload['id'])}",
                {"status": payload["status"]},
            )
            return f"Marked intention {payload['status']}"
        if op == "bring":
            api_request(
                base_url,
                token,
                "POST",
                "/intentions",
                {
                    "goalId": int(payload["goalId"]),
                    "text": payload["text"],
                    "subIntentionQualifier": payload.get("subIntentionQualifier"),
                },
            )
            return f"Brought into today: {payload['text']}"
        if op == "focus":
            body: dict[str, Any] = {"action": payload["action"]}
            for field in ("kind", "minutes", "intentionId", "deltaMinutes"):
                if field in payload and payload[field] is not None:
                    body[field] = payload[field]
            api_request(base_url, token, "POST", "/focus", body)
            return f"Focus timer: {payload['action']}"
        return f"Unknown action: {op}"
    except Exception as exc:
        return f"Someplice error: {exc}"


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(error_items("Usage", "someplice.py <today|add|focus|action> [arg]"))
        return 1
    cmd = argv[1]
    arg = argv[2] if len(argv) > 2 else ""
    if cmd == "today":
        print(cmd_today())
    elif cmd == "add":
        print(cmd_add(arg))
    elif cmd == "focus":
        print(cmd_focus(arg))
    elif cmd == "action":
        print(cmd_action(arg))
    else:
        print(error_items("Unknown command", cmd))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
