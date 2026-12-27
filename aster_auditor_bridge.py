#!/usr/bin/env python3
"""Aster v3.0 — Render Google ADK LLM Auditor Helper & Local Bridge.

Forwards local SLM drafts to the hosted Google ADK api_server on Render:
  https://asterslm-auditor.onrender.com/run

- POST /run with { appName: "app", userId: "aster_user", sessionId, newMessage }
- Automatically creates the ADK session on HTTP 404 via
  POST /apps/app/users/aster_user/sessions/<sessionId> with {} and retries /run
- Extracts the last reviser_agent event text as verifiedAnswer and the last
  critic_agent event text as auditReport (with Markdown references)
- Uses a 90-second request timeout for Render free-tier cold starts.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

ADK_SERVER_URL = os.environ.get(
    "ASTER_AUDITOR_URL", "https://asterslm-auditor.onrender.com"
).rstrip("/")
ADK_APP_NAME = "app"
ADK_USER_ID = "aster_user"
AGENT_NAME = "llm-auditor"
REQUEST_TIMEOUT_SEC = 90
HOST = os.environ.get("ASTER_AUDITOR_HOST", "127.0.0.1")
PORT = int(os.environ.get("ASTER_AUDITOR_PORT", "8787"))

MD_LINK_RE = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)", re.IGNORECASE)
URL_RE = re.compile(r"https?://[^\s<>'\"`\]\)]+", re.IGNORECASE)
OLLAMA_UNAVAILABLE_RE = re.compile(
    r"local ollama runtime|not currently running|not reachable", re.IGNORECASE
)


def _extract_references(raw_report: str) -> list[dict[str, str]]:
    refs: list[dict[str, str]] = []
    seen: set[str] = set()
    if not raw_report:
        return refs

    def _add(title: str, url: str) -> None:
        cleaned = url.strip().rstrip(".,;:!?'\"])}")
        if not cleaned.startswith(("http://", "https://")) or cleaned in seen:
            return
        seen.add(cleaned)
        label = title.strip() or urllib.parse.urlparse(cleaned).netloc or cleaned
        refs.append({"title": label, "url": cleaned})

    for match in MD_LINK_RE.finditer(raw_report):
        _add(match.group(1), match.group(2))
    for match in URL_RE.finditer(raw_report):
        _add("", match.group(0))
    return refs[:16]


def _parse_adk_events(events: Any) -> dict[str, Any]:
    if not isinstance(events, list):
        return {"verifiedAnswer": "", "auditReport": "", "references": []}

    last_reviser = ""
    last_critic = ""
    last_model = ""
    for ev in events:
        if not isinstance(ev, dict):
            continue
        author = str(ev.get("author") or "").strip()
        content = ev.get("content") or {}
        parts = content.get("parts") if isinstance(content, dict) else None
        if not isinstance(parts, list):
            continue
        texts = [
            p["text"]
            for p in parts
            if isinstance(p, dict)
            and isinstance(p.get("text"), str)
            and p["text"].strip()
            and p.get("thought") is not True
        ]
        joined = "\n".join(texts).strip()
        if not joined:
            continue
        if author == "reviser_agent":
            last_reviser = joined
        elif author == "critic_agent":
            last_critic = joined
        if isinstance(content, dict) and content.get("role") != "user":
            last_model = joined

    verified = last_reviser or last_model or last_critic
    return {
        "verifiedAnswer": verified,
        "auditReport": last_critic,
        "references": _extract_references(last_critic),
    }


def _http_post_json(url: str, payload: dict[str, Any]) -> tuple[int, str]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SEC) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        return exc.code, body


def audit_draft(
    question: str,
    draft: str,
    conversation_id: str | None = None,
    session_id: str | None = None,
) -> dict[str, Any]:
    """Verify a local SLM draft response via the Render Google ADK /run server."""
    q = (question or "").strip()
    d = (draft or "").strip()
    if not q:
        return {"ok": False, "error": "Question is required."}

    has_real_draft = bool(d) and not OLLAMA_UNAVAILABLE_RE.search(d)
    effective_draft = (
        d
        if has_real_draft
        else (
            "None provided. Please use web_search to research and answer the question "
            "directly, include the key verified facts and exact clickable [Title](URL) "
            "links under ### References, and have reviser_agent write the final answer."
        )
    )

    sid = (session_id or conversation_id or str(uuid.uuid4())).strip()
    payload = {
        "appName": ADK_APP_NAME,
        "userId": ADK_USER_ID,
        "sessionId": sid,
        "newMessage": {
            "role": "user",
            "parts": [{"text": f"Question: {q}\nAnswer: {effective_draft}"}],
        },
    }

    try:
        status, body = _http_post_json(f"{ADK_SERVER_URL}/run", payload)
        if status == 404:
            session_url = (
                f"{ADK_SERVER_URL}/apps/{ADK_APP_NAME}/users/{ADK_USER_ID}"
                f"/sessions/{urllib.parse.quote(sid, safe='')}"
            )
            _http_post_json(session_url, {})
            status, body = _http_post_json(f"{ADK_SERVER_URL}/run", payload)

        if status < 200 or status >= 300:
            return {
                "ok": False,
                "agentName": AGENT_NAME,
                "sessionId": sid,
                "error": f"ADK server returned HTTP {status}: {body[:200]}",
            }

        events = json.loads(body)
        parsed = _parse_adk_events(events)
        return {
            "ok": True,
            "agentName": AGENT_NAME,
            "transport": "render-adk",
            "sessionId": sid,
            "originalDraft": effective_draft if has_real_draft else "",
            "verifiedAnswer": parsed["verifiedAnswer"] or effective_draft,
            "auditReport": parsed["auditReport"],
            "references": parsed["references"],
            "linkChecks": [],
            "auditedAt": datetime.now(timezone.utc).isoformat(),
        }
    except Exception as exc:
        return {
            "ok": False,
            "agentName": AGENT_NAME,
            "sessionId": sid,
            "error": str(exc),
        }


class AuditorBridgeHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        if self.path.rstrip("/") in ("", "/health", "/list-apps"):
            self._send_json(
                200,
                {
                    "ok": True,
                    "connected": True,
                    "authReady": True,
                    "agent": AGENT_NAME,
                    "upstream": ADK_SERVER_URL,
                },
            )
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        if self.path.rstrip("/") != "/audit":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return
        result = audit_draft(
            question=str(body.get("question") or ""),
            draft=str(body.get("draft") or ""),
            conversation_id=body.get("conversation_id"),
            session_id=body.get("session_id"),
        )
        self._send_json(200 if result.get("ok") else 502, result)


if __name__ == "__main__":
    print(f"Aster v3.0 ADK Auditor helper listening on http://{HOST}:{PORT} -> {ADK_SERVER_URL}")
    ThreadingHTTPServer((HOST, PORT), AuditorBridgeHandler).serve_forever()
