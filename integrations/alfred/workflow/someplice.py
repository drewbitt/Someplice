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
    if not re.match(r"^https?://", base_url, re.IGNORECASE):
        raise ValueError("SOMEPLICE_URL must start with http:// or https://.")
    if not token:
        raise ValueError("Set SOMEPLICE_TOKEN in Alfred workflow configuration.")
    return base_url, token


def app_url(path: str) -> str:
    return f"{get_config()[0]}{path}"


def api_request(method: str, path: str, body: dict[str, Any] | None = None) -> Any:
    base_url, token = get_config()
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        f"{base_url}/api/v1{path}", data=data, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status == 204:
                return None
            raw = resp.read().decode("utf-8")
            if not raw:
                return None
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                raise RuntimeError(
                    f"Someplice returned non-JSON response (HTTP {resp.status}). Check SOMEPLICE_URL."
                ) from None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        message = f"HTTP {exc.code}"
        try:
            payload = json.loads(raw)
            if isinstance(payload, dict) and isinstance(payload.get("message"), str):
                message = payload["message"]
        except json.JSONDecodeError:
            pass
        hints = {
            401: "check SOMEPLICE_TOKEN",
            403: "use the Raycast / Alfred scope preset in /settings",
        }
        if exc.code in hints:
            message = f"{message} ({hints[exc.code]})"
        raise RuntimeError(message) from None
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Could not reach Someplice: {exc.reason}") from None


def format_remaining(seconds: int | float) -> str:
    clamped = max(0, round(seconds))
    mins, secs = divmod(clamped, 60)
    return f"{mins}:{secs:02d}"


def alfred_output(
    items: list[dict[str, Any]],
    *,
    rerun: int | None = None,
    cache: dict[str, Any] | None = None,
) -> str:
    payload: dict[str, Any] = {"items": items}
    if rerun is not None:
        payload["rerun"] = rerun
    if cache is not None:
        payload["cache"] = cache
    return json.dumps(payload)


def item(
    title: str,
    subtitle: str,
    arg: str | dict[str, Any] | None = None,
    **fields: Any,
) -> dict[str, Any]:
    entry: dict[str, Any] = {"title": title, "subtitle": subtitle}
    if arg is not None:
        entry["arg"] = arg if isinstance(arg, str) else json.dumps(arg)
    entry.update(fields)
    return entry


def mod(
    arg: str | dict[str, Any],
    subtitle: str,
    *,
    valid: bool = True,
) -> dict[str, Any]:
    return {
        "valid": valid,
        "arg": arg if isinstance(arg, str) else json.dumps(arg),
        "subtitle": subtitle,
    }


def focus_arg(action: str, **fields: Any) -> dict[str, Any]:
    return {"op": "focus", "action": action, **fields}


def plural(count: int, noun: str) -> str:
    return f"{count} {noun}" if count == 1 else f"{count} {noun}s"


SHORTHAND_RE = re.compile(r"^[1-9][a-z]{0,3}\)\s*\S")
BARE_PREFIX_RE = re.compile(r"^([1-9][a-z]{0,3}\))\s*$")


def error_items(title: str, subtitle: str) -> str:
    return alfred_output([item(title, subtitle, valid=False)])


def cmd_today() -> str:
    try:
        data = api_request("GET", "/today")
    except Exception as exc:
        return error_items("Someplice error", str(exc))

    items: list[dict[str, Any]] = []
    goal_order = {g["id"]: g["orderNumber"] for g in data.get("goals", [])}
    goal_title = {g["id"]: g["title"] for g in data.get("goals", [])}

    timer = data.get("timer")
    timer_running = bool(timer and timer.get("status") == "running")
    if timer:
        hourglass = timer["kind"] == "hourglass"
        paused = timer["status"] == "paused"
        label = timer.get("intentionText") or "Unassigned session"
        rem = format_remaining(timer.get("remainingSeconds", 0))
        hint = "Enter to stop & save" if hourglass else "Enter to cancel timer"
        items.append(
            item(
                f"Timer: {timer['kind']} ({timer['status']}) · {rem} left",
                f"{label} — {hint}",
                focus_arg("stop" if hourglass else "cancel"),
                mods={
                    "cmd": mod(
                        focus_arg("resume" if paused else "pause"),
                        "Resume Hourglass"
                        if paused
                        else "Pause Hourglass"
                        if hourglass
                        else "Pomodoro/Break cannot pause",
                        valid=hourglass,
                    )
                },
            )
        )

    if data.get("hasOutstandingReview") and data.get("outstandingReviewDate"):
        items.append(
            item(
                f"Review due: {data['outstandingReviewDate']}",
                "Open Someplice in browser to finish outcome review",
                app_url("/today"),
            )
        )

    for entry in data.get("intentions", []):
        slot = goal_order.get(entry["goalId"])
        qual = entry.get("subIntentionQualifier") or ""
        prefix = f"{slot}{qual}) " if slot else ""
        status = entry["status"]
        iid = entry["id"]
        mark = {"done": "[x]", "not_today": "[-]"}.get(status, "[ ]")
        next_status = "pending" if status == "done" else "done"
        defer_status = "pending" if status == "not_today" else "not_today"
        can_focus = status == "pending" and not timer
        mods = {
            "alt": mod(
                {"op": "status", "id": iid, "status": defer_status},
                f"Mark {defer_status}",
            ),
            "ctrl": mod(app_url("/today"), "Open Today in browser"),
        }
        if can_focus:
            mods["cmd"] = mod(
                focus_arg("start", kind="pomodoro", intentionId=iid),
                "Start Pomodoro on this intention",
            )
            mods["shift"] = mod(
                focus_arg("start", kind="hourglass", intentionId=iid),
                "Start Hourglass on this intention",
            )
        subtitle = (
            f"{goal_title.get(entry['goalId'], 'Goal')} · "
            f"Enter: mark {next_status}"
            f"{' · ⌘: Pomodoro · ⇧: Hourglass' if can_focus else ''}"
            f" · ⌥: {defer_status} · ⌃: open"
        )
        items.append(
            item(
                f"{mark} {prefix}{entry['text']}",
                subtitle,
                {"op": "status", "id": iid, "status": next_status},
                mods=mods,
            )
        )

    for nd in data.get("notDones", []):
        parens = ")" * (1 + int(nd.get("missCount", 0)))
        slot = goal_order.get(nd["goalId"])
        qual = nd.get("subIntentionQualifier") or ""
        prefix = f"{slot}{qual}{parens} " if slot else ""
        kind_label = "Deferred" if nd.get("status") == "not_today" else "Unfinished"
        items.append(
            item(
                f"↩ {prefix}{nd['text']}",
                f"NotDone from {nd['day']} ({kind_label}) — Enter to bring into today",
                {
                    "op": "bring",
                    "goalId": nd["goalId"],
                    "text": re.sub(r" ⟶ .*$", "", nd["text"]).strip(),
                    "subIntentionQualifier": nd.get("subIntentionQualifier"),
                },
            )
        )

    if not items:
        items.append(
            item(
                "No intentions for today",
                "Use `spa 1) Your task` to add one",
                app_url("/today"),
            )
        )

    return alfred_output(items, rerun=1 if timer_running else None)


def cmd_add(raw_text: str) -> str:
    text = raw_text.strip()
    if not text:
        return "Enter an intention, e.g. 1) Ship release"
    try:
        res = api_request("POST", "/intentions/batch", {"text": text})
    except Exception as exc:
        return f"Failed to add intention: {exc}"
    count = len(res.get("intentions", []))
    return f"Added {plural(count, 'intention')} for {res.get('day', 'today')}"


def draft_mods(text: str) -> dict[str, Any]:
    return {
        "cmd": mod(
            {"op": "draft-add", "text": text},
            "Save to tomorrow's draft instead (prefill-only)",
        )
    }


def _goal_picker_items(
    trimmed: str,
    *,
    mode: str,
) -> str:
    bare_match = BARE_PREFIX_RE.match(trimmed)
    if bare_match:
        prefix = f"{bare_match.group(1)} "
        label = "tomorrow's draft" if mode == "draft" else "today"
        return alfred_output(
            [
                item(
                    f"Keep typing after {prefix}",
                    f"Enter an action for {label}, e.g. {prefix}Write summary",
                    autocomplete=prefix,
                    valid=False,
                )
            ]
        )

    try:
        data = api_request("GET", "/goals?active=true") or {}
    except Exception as exc:
        return error_items("Someplice Goals error", str(exc))

    items: list[dict[str, Any]] = []
    for goal in data.get("goals", []):
        prefix = f"{goal['orderNumber']}) "
        if trimmed:
            candidate = f"{prefix}{trimmed}"
            if mode == "draft":
                items.append(
                    item(
                        candidate,
                        f"{goal['title']} · Enter: save as tomorrow draft (POST /drafts)",
                        {"op": "draft-add", "text": candidate},
                        autocomplete=prefix,
                    )
                )
            else:
                items.append(
                    item(
                        candidate,
                        f"{goal['title']} · Enter: add today · ⌘: save as tomorrow draft",
                        {"op": "add", "text": candidate},
                        autocomplete=prefix,
                        mods=draft_mods(candidate),
                    )
                )
        else:
            items.append(
                item(
                    f"{prefix}{goal['title']}",
                    f"Select to autocomplete '{prefix}'",
                    autocomplete=prefix,
                    valid=False,
                )
            )

    if not items:
        return error_items("No active goals", "Add a goal in Someplice first.")
    return alfred_output(items)


def cmd_add_preview(query: str) -> str:
    trimmed = query.strip()
    if trimmed and SHORTHAND_RE.match(trimmed):
        return alfred_output(
            [
                item(
                    f"Add to today: {trimmed}",
                    "Enter: add today (POST /intentions/batch) · ⌘: tomorrow draft (POST /drafts)",
                    {"op": "add", "text": trimmed},
                    mods=draft_mods(trimmed),
                )
            ]
        )

    return _goal_picker_items(trimmed, mode="add")


def cmd_focus(query: str) -> str:
    try:
        state = api_request("GET", "/focus")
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
                item(
                    f"{toggle.title()} Hourglass ({rem} left)",
                    f"{active.get('intentionText') or 'Unassigned'} · {summary}",
                    focus_arg(toggle),
                )
            )
            items.append(item("Save & Stop Hourglass", summary, focus_arg("stop")))
            for delta, verb in ((5, "Extend"), (-5, "Shorten")):
                items.append(
                    item(
                        f"{delta:+d} minutes",
                        f"{verb} active Hourglass",
                        focus_arg("adjust", deltaMinutes=delta),
                    )
                )
        items.append(
            item(
                f"Cancel {active['kind']} ({rem} left)",
                summary,
                focus_arg("cancel"),
            )
        )
        return alfred_output(items, rerun=1 if active.get("status") == "running" else None)

    trimmed = query.strip()
    if trimmed.isdigit():
        mins = int(trimmed)
        if 1 <= mins <= 180:
            for kind, label in (("pomodoro", "Pomodoro"), ("hourglass", "Hourglass")):
                items.append(
                    item(
                        f"Start {mins}m {label}",
                        summary,
                        focus_arg("start", kind=kind, minutes=mins),
                    )
                )

    work = prefs.get("workMinutes", 25)
    hourglass = prefs.get("hourglassMinutes", 25)
    presets = (
        (work, "pomodoro", "Start Pomodoro", summary),
        (hourglass, "hourglass", "Start Hourglass", f"Pausable · {summary}"),
        (prefs.get("shortBreakMinutes", 5), "break", "Take Short Break", summary),
        (prefs.get("longBreakMinutes", 20), "break", "Take Long Break", summary),
    )
    for minutes, kind, label, subtitle in presets:
        items.append(
            item(
                f"{label} ({minutes}m)",
                subtitle,
                focus_arg("start", kind=kind, minutes=minutes),
            )
        )

    for entry in state.get("intentions", []):
        iid = entry["id"]
        items.append(
            item(
                f"Focus: {entry['text']}",
                f"{entry.get('goalTitle', 'Goal')} · Enter: Pomodoro ({work}m) · ⌘: Hourglass ({hourglass}m)",
                focus_arg("start", kind="pomodoro", minutes=work, intentionId=iid),
                mods={
                    "cmd": mod(
                        focus_arg("start", kind="hourglass", minutes=hourglass, intentionId=iid),
                        f"Start Hourglass ({hourglass}m) on this intention",
                    )
                },
            )
        )
    return alfred_output(items)


def cmd_drafts(query: str) -> str:
    trimmed = query.strip()
    if trimmed:
        if SHORTHAND_RE.match(trimmed):
            return alfred_output(
                [
                    item(
                        f"Add to tomorrow's draft: {trimmed}",
                        "Appends to saved draft list via POST /api/v1/drafts (prefill-only)",
                        {"op": "draft-add", "text": trimmed},
                    )
                ]
            )
        return _goal_picker_items(trimmed, mode="draft")

    try:
        data = api_request("GET", "/drafts") or {}
        draft_items = data.get("drafts", [])
        goals_data = api_request("GET", "/goals?active=true") or {} if draft_items else {}
    except Exception as exc:
        return error_items("Someplice Drafts error", str(exc))

    goal_order = {g["id"]: g["orderNumber"] for g in goals_data.get("goals", [])}
    items: list[dict[str, Any]] = []
    if draft_items:
        for entry in draft_items:
            slot = goal_order.get(entry.get("goalId"))
            qual = entry.get("subIntentionQualifier") or ""
            label = f"{slot}{qual}) {entry['text']}" if slot else f"[archived] {entry['text']}"
            items.append(
                item(
                    label,
                    "Saved draft for tomorrow · Enter: open Today · ⌘: remove this draft",
                    app_url("/today"),
                    mods={
                        "cmd": mod(
                            {"op": "draft-remove", "id": entry["id"]},
                            "Remove this draft (preserves archived-goal drafts)",
                        )
                    },
                )
            )
        items.append(
            item(
                f"Clear tomorrow's draft ({len(draft_items)})",
                "Calls DELETE /api/v1/drafts",
                {"op": "draft-clear"},
            )
        )
    else:
        items.append(
            item(
                "No tomorrow drafts saved",
                "Type `spd 1) Task` to draft an item for tomorrow",
                app_url("/today"),
            )
        )
    return alfred_output(items)


def cmd_action(raw_payload: str) -> str:
    try:
        payload = json.loads(raw_payload)
        if not isinstance(payload, dict):
            return "Invalid action payload."
        op = payload.get("op")
        if op == "add":
            return cmd_add(str(payload.get("text", "")))
        if op == "status":
            api_request(
                "PATCH",
                f"/intentions/{int(payload['id'])}",
                {"status": payload["status"]},
            )
            return f"Marked intention {payload['status']}"
        if op == "bring":
            api_request(
                "POST",
                "/intentions",
                {
                    "goalId": int(payload["goalId"]),
                    "text": payload["text"],
                    "subIntentionQualifier": payload.get("subIntentionQualifier"),
                },
            )
            return f"Brought into today: {payload['text']}"
        if op == "draft-add":
            addition = str(payload.get("text", "")).strip()
            if not addition:
                return "Enter a draft line, e.g. 1) Prep demo"
            res = api_request("POST", "/drafts", {"text": addition}) or {}
            count = len(res.get("drafts", []))
            return f"Saved tomorrow draft ({plural(count, 'draft')})"
        if op == "draft-remove":
            remove_id = int(payload["id"])
            existing = api_request("GET", "/drafts") or {}
            remaining = [
                {
                    "goalId": int(d["goalId"]),
                    "text": d["text"],
                    "subIntentionQualifier": d.get("subIntentionQualifier"),
                }
                for d in existing.get("drafts", [])
                if int(d["id"]) != remove_id
            ]
            res = api_request("PUT", "/drafts", {"items": remaining}) or {}
            count = len(res.get("drafts", []))
            return f"Removed draft ({plural(count, 'draft')} left)"
        if op == "draft-clear":
            api_request("DELETE", "/drafts")
            return "Cleared tomorrow's draft"
        if op == "focus":
            body: dict[str, Any] = {"action": payload["action"]}
            for field in ("kind", "minutes", "intentionId", "deltaMinutes"):
                if payload.get(field) is not None:
                    body[field] = payload[field]
            api_request("POST", "/focus", body)
            return f"Focus timer: {payload['action']}"
        return f"Unknown action: {op}"
    except Exception as exc:
        return f"Someplice error: {exc}"


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(error_items("Usage", "someplice.py <today|add|add-preview|drafts|focus|action> [arg]"))
        return 1
    cmd = argv[1]
    arg = argv[2] if len(argv) > 2 else ""
    if cmd == "today":
        print(cmd_today())
    elif cmd == "add":
        print(cmd_add(arg))
    elif cmd == "add-preview":
        print(cmd_add_preview(arg))
    elif cmd == "drafts":
        print(cmd_drafts(arg))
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
