#!/usr/bin/env python3
"""Aster v3.0 — Local Google Cloud Vertex AI ADK LLM Auditor Bridge (llm-auditor-30982).

Runs a lightweight local HTTP server on http://127.0.0.1:8787 alongside Ollama
(E:\\AsterRuntime\\ollama.exe), and exposes a reusable Python helper `audit_draft()`
for aster_cli.py, aster_desktop.py, and aster_copilot.py.

Authentication:
  1. Uses Application Default Credentials via google.auth.default() when available.
  2. Falls back automatically to `gcloud auth print-access-token` on Windows/macOS/Linux.

Endpoints:
  GET  http://127.0.0.1:8787/health
  POST http://127.0.0.1:8787/audit
"""

import html
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple

PROJECT_ID = "project-112821b2-38f8-428e-a2a"
LOCATION = "us-east1"
REASONING_ENGINE_ID = "7365486557471440896"
AGENT_NAME = "llm-auditor-30982"
DEFAULT_USER_ID = "aster-local-user"

QUERY_ENDPOINT = (
    f"https://{LOCATION}-aiplatform.googleapis.com/v1/"
    f"projects/{PROJECT_ID}/locations/{LOCATION}/"
    f"reasoningEngines/{REASONING_ENGINE_ID}:query"
)
STREAM_QUERY_ENDPOINT = (
    f"https://{LOCATION}-aiplatform.googleapis.com/v1/"
    f"projects/{PROJECT_ID}/locations/{LOCATION}/"
    f"reasoningEngines/{REASONING_ENGINE_ID}:streamQuery?alt=sse"
)

BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = int(os.environ.get("ASTER_AUDITOR_PORT", "8787"))

URL_REGEX = re.compile(r"https?://[^\s<>'\"`\]\)]+", re.IGNORECASE)
TITLE_REGEX = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)

_SESSION_LOCK = threading.Lock()
_SESSION_CACHE: Dict[str, str] = {}

_TOKEN_LOCK = threading.Lock()
_TOKEN_CACHE: Dict[str, Any] = {"token": None, "expires_at": 0.0}


def get_gcp_access_token(force_refresh: bool = False) -> str:
    """Obtain a GCP OAuth2 access token via google.auth.default() or gcloud CLI."""
    now = time.time()
    with _TOKEN_LOCK:
        if not force_refresh and _TOKEN_CACHE["token"] and now < _TOKEN_CACHE["expires_at"]:
            return _TOKEN_CACHE["token"]

    # 1. Try google-auth ADC first
    try:
        import google.auth
        from google.auth.transport.requests import Request as GoogleAuthRequest

        creds, _ = google.auth.default(
            scopes=["https://www.googleapis.com/auth/cloud-platform"]
        )
        if not creds.valid or force_refresh:
            creds.refresh(GoogleAuthRequest())
        if creds.token:
            with _TOKEN_LOCK:
                _TOKEN_CACHE["token"] = creds.token
                _TOKEN_CACHE["expires_at"] = now + 2400
            return creds.token
    except Exception:
        pass

    # 2. Fallback to gcloud auth print-access-token (safe list invocation, shell=False)
    gcloud_bin = (
        shutil.which("gcloud")
        or shutil.which("gcloud.cmd")
        or shutil.which("gcloud.exe")
    )
    if not gcloud_bin:
        raise RuntimeError(
            "Unable to authenticate with Google Cloud. Install google-auth with ADC "
            "(`gcloud auth application-default login`) or ensure `gcloud` CLI is in PATH."
        )

    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        [gcloud_bin, "auth", "print-access-token"],
        capture_output=True,
        text=True,
        timeout=15,
        shell=False,
        creationflags=creationflags,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        err_msg = (proc.stderr or "gcloud returned no access token").strip()
        raise RuntimeError(f"gcloud authentication failed: {err_msg}")

    token = proc.stdout.strip()
    with _TOKEN_LOCK:
        _TOKEN_CACHE["token"] = token
        _TOKEN_CACHE["expires_at"] = now + 2400
    return token


def _is_public_safe_url(raw_url: str) -> Tuple[bool, Optional[str]]:
    """Validate URL scheme and reject loopback, link-local, and private network targets."""
    try:
        parsed = urllib.parse.urlparse(raw_url)
        if parsed.scheme not in ("http", "https"):
            return False, "Unsupported URL scheme"
        hostname = parsed.hostname
        if not hostname:
            return False, "Missing hostname"
        lower_host = hostname.lower()
        if lower_host in ("localhost", "localhost.localdomain") or lower_host.endswith(".local"):
            return False, "Localhost URL skipped"
        infos = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
        for info in infos:
            ip_str = info[4][0]
            ip_obj = ipaddress.ip_address(ip_str)
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_reserved
                or ip_obj.is_multicast
                or ip_obj.is_unspecified
            ):
                return False, "Private or internal IP skipped"
        return True, None
    except socket.gaierror:
        return True, None  # Allow check to report DNS failure clearly as unreachable
    except Exception as exc:
        return False, str(exc)


def extract_urls(text: str) -> List[str]:
    """Extract unique http:// and https:// URLs from draft text."""
    seen = set()
    urls: List[str] = []
    for match in URL_REGEX.findall(text or ""):
        cleaned = match.rstrip(".,;:!?\"')]>}")
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            urls.append(cleaned)
    return urls[:10]


def check_single_url(url: str, timeout: float = 5.0) -> Dict[str, Any]:
    """Perform a fast HTTP check (5s timeout) and extract the real HTML <title>."""
    safe, reason = _is_public_safe_url(url)
    if not safe:
        return {
            "url": url,
            "ok": False,
            "status": None,
            "title": "",
            "error": reason or "Blocked non-public URL",
        }

    headers = {
        "User-Agent": "Aster-Auditor-LinkCheck/3.0 (+https://localhost)",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    }
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", None) or resp.getcode()
            content_type = resp.headers.get("Content-Type", "")
            title = ""
            if "text/html" in content_type.lower() or "xhtml" in content_type.lower():
                raw_bytes = resp.read(65536)
                decoded = raw_bytes.decode("utf-8", errors="ignore")
                m = TITLE_REGEX.search(decoded)
                if m:
                    title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip()[:160]
            return {
                "url": url,
                "ok": 200 <= int(status) < 400,
                "status": int(status),
                "title": title,
            }
    except urllib.error.HTTPError as exc:
        return {
            "url": url,
            "ok": False,
            "status": int(exc.code),
            "title": "",
            "error": f"HTTP {exc.code} {exc.reason}",
        }
    except Exception as exc:
        return {
            "url": url,
            "ok": False,
            "status": None,
            "title": "",
            "error": str(exc)[:180],
        }


def check_urls_in_draft(draft: str, timeout: float = 5.0) -> List[Dict[str, Any]]:
    """Extract and concurrently check all URLs found in the local LLM draft."""
    urls = extract_urls(draft)
    if not urls:
        return []

    results: List[Optional[Dict[str, Any]]] = [None] * len(urls)
    threads: List[threading.Thread] = []

    def worker(idx: int, target_url: str) -> None:
        results[idx] = check_single_url(target_url, timeout=timeout)

    for i, u in enumerate(urls):
        t = threading.Thread(target=worker, args=(i, u), daemon=True)
        t.start()
        threads.append(t)

    for t in threads:
        t.join(timeout=timeout + 1.0)

    return [
        r if r is not None else {"url": urls[i], "ok": False, "status": None, "error": "Timed out"}
        for i, r in enumerate(results)
    ]


AUDITOR_CLEAN_STYLE_DIRECTIVE = (
    "Formatting requirement for both critic_agent and reviser_agent: Write strictly in clean "
    "natural English prose plus legitimate Unicode mathematical and scientific symbols/notation and plain "
    "https:// URLs where relevant. Do NOT use decorative emojis, control characters, <think> tags, "
    "raw LaTeX ($...$, $$...$$, \\pi, \\sqrt{}), or raw Markdown clutter such as ### headers, ** asterisks, "
    "__ underscores, --- dividers, or backticks."
)

EMOJI_REGEX = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000026FF\U00002700-\U000027BF"
    "\U0001F1E6-\U0001F1FF\uFE0E\uFE0F\u200D]+",
    flags=re.UNICODE,
)


def strip_think_blocks(raw: str) -> str:
    """Remove Qwen3 / reasoning <think>...</think> blocks cleanly."""
    if not raw:
        return ""
    text = re.sub(r"<think\b[^>]*>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE)
    text = re.sub(r"<think\b[^>]*>[\s\S]*$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"</?think\b[^>]*>", "", text, flags=re.IGNORECASE)
    return text.strip()


def _flatten_markdown_tables(text: str) -> str:
    lines = text.split("\n")
    out: List[str] = []
    headers: Optional[List[str]] = None
    sep_re = re.compile(r"^\|?[\s:]*-{3,}[\s:]*(\|[\s:]*-{3,}[\s:]*)+\|?$")

    for i, line in enumerate(lines):
        trimmed = line.strip()
        if sep_re.match(trimmed):
            continue
        if "|" in trimmed and (trimmed.startswith("|") or trimmed.endswith("|")):
            cells = [c.strip() for c in trimmed.strip("|").split("|") if c.strip()]
            if not cells:
                continue
            next_trimmed = lines[i + 1].strip() if i + 1 < len(lines) else ""
            if sep_re.match(next_trimmed):
                headers = cells
                continue
            if headers and len(headers) == len(cells):
                pairs = [f"{headers[idx]}: {cell}" for idx, cell in enumerate(cells)]
                out.append("- " + " | ".join(pairs))
            else:
                out.append("- " + " | ".join(cells))
            continue
        headers = None
        out.append(line)
    return "\n".join(out)


_LATEX_COMMAND_MAP: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"\\alpha\b"), "α"),
    (re.compile(r"\\beta\b"), "β"),
    (re.compile(r"\\gamma\b"), "γ"),
    (re.compile(r"\\delta\b"), "δ"),
    (re.compile(r"\\varepsilon\b|\\epsilon\b"), "ε"),
    (re.compile(r"\\zeta\b"), "ζ"),
    (re.compile(r"\\eta\b"), "η"),
    (re.compile(r"\\vartheta\b|\\theta\b"), "θ"),
    (re.compile(r"\\iota\b"), "ι"),
    (re.compile(r"\\kappa\b"), "κ"),
    (re.compile(r"\\lambda\b"), "λ"),
    (re.compile(r"\\mu\b"), "μ"),
    (re.compile(r"\\nu\b"), "ν"),
    (re.compile(r"\\xi\b"), "ξ"),
    (re.compile(r"\\varpi\b|\\pi\b"), "π"),
    (re.compile(r"\\varrho\b|\\rho\b"), "ρ"),
    (re.compile(r"\\varsigma\b|\\sigma\b"), "σ"),
    (re.compile(r"\\tau\b"), "τ"),
    (re.compile(r"\\upsilon\b"), "υ"),
    (re.compile(r"\\varphi\b|\\phi\b"), "φ"),
    (re.compile(r"\\chi\b"), "χ"),
    (re.compile(r"\\psi\b"), "ψ"),
    (re.compile(r"\\omega\b"), "ω"),
    (re.compile(r"\\Gamma\b"), "Γ"),
    (re.compile(r"\\Delta\b"), "Δ"),
    (re.compile(r"\\Theta\b"), "Θ"),
    (re.compile(r"\\Lambda\b"), "Λ"),
    (re.compile(r"\\Xi\b"), "Ξ"),
    (re.compile(r"\\Pi\b"), "Π"),
    (re.compile(r"\\Sigma\b"), "Σ"),
    (re.compile(r"\\Phi\b"), "Φ"),
    (re.compile(r"\\Psi\b"), "Ψ"),
    (re.compile(r"\\Omega\b"), "Ω"),
    (re.compile(r"\\times\b"), "×"),
    (re.compile(r"\\div\b"), "÷"),
    (re.compile(r"\\cdot\b"), "·"),
    (re.compile(r"\\pm\b"), "±"),
    (re.compile(r"\\mp\b"), "∓"),
    (re.compile(r"\\infty\b"), "∞"),
    (re.compile(r"\\approx\b"), "≈"),
    (re.compile(r"\\neq\b|\\ne\b"), "≠"),
    (re.compile(r"\\leq\b|\\le\b"), "≤"),
    (re.compile(r"\\geq\b|\\ge\b"), "≥"),
    (re.compile(r"\\equiv\b"), "≡"),
    (re.compile(r"\\sim\b"), "∼"),
    (re.compile(r"\\propto\b"), "∝"),
    (re.compile(r"\\partial\b"), "∂"),
    (re.compile(r"\\nabla\b"), "∇"),
    (re.compile(r"\\oint\b"), "∮"),
    (re.compile(r"\\iint\b"), "∬"),
    (re.compile(r"\\int\b"), "∫"),
    (re.compile(r"\\sum\b"), "∑"),
    (re.compile(r"\\prod\b"), "∏"),
    (re.compile(r"\^\s*\{\s*\\circ\s*\}|\^\s*\\circ\b|\\degree\b|\\circ\b"), "°"),
    (re.compile(r"\\angle\b"), "∠"),
    (re.compile(r"\\perp\b"), "⊥"),
    (re.compile(r"\\parallel\b"), "∥"),
    (re.compile(r"\\Rightarrow\b|\\implies\b"), "⇒"),
    (re.compile(r"\\Leftrightarrow\b|\\iff\b"), "⇔"),
    (re.compile(r"\\rightarrow\b|\\to\b"), "→"),
    (re.compile(r"\\leftarrow\b"), "←"),
    (re.compile(r"\\leftrightarrow\b"), "↔"),
    (re.compile(r"\\forall\b"), "∀"),
    (re.compile(r"\\exists\b"), "∃"),
    (re.compile(r"\\notin\b"), "∉"),
    (re.compile(r"\\in\b"), "∈"),
    (re.compile(r"\\subseteq\b"), "⊆"),
    (re.compile(r"\\subset\b"), "⊂"),
    (re.compile(r"\\cup\b"), "∪"),
    (re.compile(r"\\cap\b"), "∩"),
    (re.compile(r"\\emptyset\b|\\varnothing\b"), "∅"),
    (re.compile(r"\\hbar\b"), "ħ"),
    (re.compile(r"\\ell\b"), "ℓ"),
    (re.compile(r"\\cdots\b|\\ldots\b|\\dots\b"), "…"),
    (
        re.compile(
            r"\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|"
            r"log|ln|exp|lim|max|min|det|mod|deg|arg|gcd|lcm)\b"
        ),
        r"\1",
    ),
]


def convert_latex_to_unicode_math(text: str) -> str:
    """Convert raw LaTeX delimiters and commands into clean Unicode math notation."""
    if not text:
        return ""
    text = re.sub(r"\$\$([\s\S]*?)\$\$", lambda m: m.group(1).strip(), text)
    text = re.sub(r"\\\[([\s\S]*?)\\\]", lambda m: m.group(1).strip(), text)
    text = re.sub(r"\\\(([\s\S]*?)\\\)", lambda m: m.group(1).strip(), text)

    def _strip_inline_dollar(m: re.Match) -> str:
        inner = m.group(1).strip()
        if not inner:
            return ""
        if re.match(r"^\d[\d,.]*\s+[a-zA-Z]{2,}", inner) and not re.search(
            r"[\\^_=<>±×÷≈≠≤≥√∫∑πθΔΩ]", inner
        ):
            return m.group(0)
        return inner

    text = re.sub(r"(?<!\\)\$([^$\n]+?)(?<!\\)\$", _strip_inline_dollar, text)

    def _unwrap_sizing(m: re.Match) -> str:
        delim = m.group(1)
        if delim == ".":
            return ""
        if delim == r"\{":
            return "{"
        if delim == r"\}":
            return "}"
        return delim

    text = re.sub(r"\\(?:left|right|big|Big|bigg|Bigg)\s*([()\[\]|.]|\\[{}])", _unwrap_sizing, text)

    for src_bb, dst_bb in (
        (r"\mathbb{R}", "ℝ"),
        (r"\mathbb{Z}", "ℤ"),
        (r"\mathbb{N}", "ℕ"),
        (r"\mathbb{Q}", "ℚ"),
        (r"\mathbb{C}", "ℂ"),
    ):
        text = text.replace(src_bb, dst_bb)

    def _fmt_frac(m: re.Match) -> str:
        n = m.group(1).strip()
        d = m.group(2).strip()
        nw = f"({n})" if re.search(r"[+\-\s]", n) else n
        dw = f"({d})" if re.search(r"[+\-\s]", d) else d
        return f"{nw}/{dw}"

    for _ in range(4):
        text = re.sub(r"\^\{([^{}]+)\}", r"^(\1)", text)
        text = re.sub(r"_\{([^{}]+)\}", r"_(\1)", text)
        text = re.sub(r"\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}", _fmt_frac, text)
        text = re.sub(
            r"\\sqrt\s*\[([^\]]+)\]\s*\{([^{}]+)\}",
            lambda m: f"{m.group(1).strip()}√({m.group(2).strip()})",
            text,
        )
        text = re.sub(r"\\sqrt\s*\{([^{}]+)\}", lambda m: f"√({m.group(1).strip()})", text)
        text = re.sub(
            r"\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|operatorname|overline|bar|hat|vec|tilde)\s*\{([^{}]+)\}",
            r"\1",
            text,
        )

    text = re.sub(r"\\sqrt\s+([a-zA-Z0-9]+)", r"√(\1)", text)

    for pattern, repl in _LATEX_COMMAND_MAP:
        text = pattern.sub(repl, text)

    text = re.sub(r"\^\{([^{}]+)\}", r"^(\1)", text)
    text = re.sub(r"_\{([^{}]+)\}", r"_(\1)", text)

    text = re.sub(r"\\(?:quad|qquad)\b", " ", text)
    text = re.sub(r"\\[,;:! ]", " ", text)
    text = (
        text.replace(r"\%", "%")
        .replace(r"\{", "{")
        .replace(r"\}", "}")
        .replace(r"\$", "$")
        .replace("$$", "")
    )
    return text


def clean_aster_text(raw: str) -> str:
    """Enforce natural English prose + legitimate math/science notation and clean URLs."""
    if not raw:
        return ""
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = strip_think_blocks(text)

    # Repair common mojibake and strip control / replacement chars and decorative emojis
    for bad, good in (
        ("\u00e2\u20ac\u201d", "\u2014"),
        ("\u00e2\u20ac\u201c", "\u2013"),
        ("\u00e2\u20ac\u2122", "'"),
        ("\u00c2\u00b0", "\u00b0"),
        ("\u00c2\u00b1", "\u00b1"),
        ("\u00c3\u0097", "\u00d7"),
        ("\u00c3\u00b7", "\u00f7"),
    ):
        text = text.replace(bad, good)
    text = text.replace("\ufffd", "")
    text = re.sub(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]", "", text)
    text = EMOJI_REGEX.sub("", text)

    # Convert markdown links [label](https://...) -> label (https://...)
    def _md_link(m: re.Match) -> str:
        lbl = m.group(1).strip()
        url = m.group(2).strip()
        return url if (not lbl or lbl == url) else f"{lbl} ({url})"

    text = re.sub(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", _md_link, text, flags=re.IGNORECASE)

    # Shield valid URLs before removing markdown syntax
    urls: List[str] = []

    def _shield(m: re.Match) -> str:
        idx = len(urls)
        urls.append(m.group(0))
        return f"ASTERURLTOKEN{idx}ENDTOKEN"

    text = URL_REGEX.sub(_shield, text)
    text = convert_latex_to_unicode_math(text)
    text = _flatten_markdown_tables(text)

    text = re.sub(r"```[a-zA-Z0-9_-]*\n?", "", text)
    text = re.sub(r"`([^`\n]+)`", r"\1", text).replace("`", "")
    text = re.sub(r"^\s*#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*([-*_])\1{2,}\s*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*>\s?", "", text, flags=re.MULTILINE)
    text = re.sub(r"\*\*([^*\n]+?)\*\*", r"\1", text)
    text = re.sub(r"__([^_\n]+?)__", r"\1", text)
    text = re.sub(
        r"(^|[\s(\[{\"\'])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=[\s.,;:!?)\]}\"\']|$)",
        r"\1\2",
        text,
    )
    text = re.sub(
        r"(^|[\s(\[{\"\'])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=[\s.,;:!?)\]}\"\']|$)",
        r"\1\2",
        text,
    )
    text = re.sub(r"~~([^~\n]+?)~~", r"\1", text)
    text = re.sub(r"^(\s*)\*\s+", r"\1- ", text, flags=re.MULTILINE)
    text = text.replace("**", "").replace("__", "")

    # Restore shielded URLs
    def _restore(m: re.Match) -> str:
        idx = int(m.group(1))
        return urls[idx] if idx < len(urls) else ""

    text = re.sub(r"ASTERURLTOKEN(\d+)ENDTOKEN", _restore, text)

    cleaned_lines = [re.sub(r"[ \t]{2,}", " ", ln.rstrip(" \t")) for ln in text.split("\n")]
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_lines)).strip()
    return text


def clean_audit_report_text(raw: str) -> str:
    return clean_aster_text(raw)


OLLAMA_UNAVAILABLE_RE = re.compile(
    r"local ollama runtime|not currently running|not reachable", re.IGNORECASE
)


def normalize_audit_draft(question: str, draft: str) -> Tuple[str, bool]:
    """Return (effective_draft, has_real_draft), replacing empty/offline notices with a direct research prompt."""
    cleaned = clean_aster_text(draft or "")
    if not cleaned or OLLAMA_UNAVAILABLE_RE.search(cleaned):
        return f"Provide a direct, accurate, web-verified answer to: {question.strip()}", False
    return cleaned, True


def build_structured_audit_prompt(
    question: str, draft: str, link_checks: List[Dict[str, Any]]
) -> str:
    """Format the audit message matching the llm-auditor-30982 input contract."""
    effective_draft, _ = normalize_audit_draft(question, draft)
    prompt = f"User Question: {question.strip()}\n\nDraft LLM Answer: {effective_draft}"
    if link_checks:
        lines = ["\n\n[Automated Link Check Summary]"]
        for item in link_checks:
            if item.get("ok"):
                title_part = f' | Page Title: "{item["title"]}"' if item.get("title") else ""
                lines.append(f"- {item['url']} -> REACHABLE (HTTP {item['status']}{title_part})")
            else:
                status_str = f"HTTP {item['status']}" if item.get("status") else "UNREACHABLE"
                err_str = f" ({item['error']})" if item.get("error") else ""
                lines.append(f"- {item['url']} -> BROKEN / DEAD ({status_str}{err_str})")
        lines.append(
            "Instruction: Verify all factual claims and replace any broken, 404, unreachable, "
            "or hallucinated links with verified working official URLs."
        )
        prompt += "\n".join(lines)
    prompt += f"\n\n[{AUDITOR_CLEAN_STYLE_DIRECTIVE}]"
    return prompt


def _http_post_json(url: str, payload: Dict[str, Any], token: str, timeout: float = 300.0) -> Tuple[int, str]:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream, application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = getattr(resp, "status", None) or resp.getcode()
        raw = resp.read().decode("utf-8", errors="replace")
        return int(status), raw


def create_or_get_session(
    conversation_id: str, token: str, user_id: str = DEFAULT_USER_ID, force_new: bool = False
) -> str:
    """Create or reuse a Vertex AI ADK session ID cached per conversation."""
    cache_key = f"{user_id}:{conversation_id or 'default'}"
    with _SESSION_LOCK:
        if not force_new and cache_key in _SESSION_CACHE:
            return _SESSION_CACHE[cache_key]

    payload = {
        "class_method": "async_create_session",
        "input": {"user_id": user_id},
    }
    _, raw = _http_post_json(QUERY_ENDPOINT, payload, token, timeout=300.0)
    data = json.loads(raw)
    session_id = (
        (data.get("output") or {}).get("id")
        if isinstance(data.get("output"), dict)
        else None
    ) or data.get("id")

    if not session_id:
        raise RuntimeError(f"Vertex AI session creation returned no session ID: {raw[:240]}")

    session_id = str(session_id)
    with _SESSION_LOCK:
        _SESSION_CACHE[cache_key] = session_id
    return session_id


def _extract_event_text(ev: Dict[str, Any]) -> str:
    content = ev.get("content")
    if isinstance(content, dict):
        parts = content.get("parts")
        if isinstance(parts, list):
            texts = []
            for p in parts:
                if isinstance(p, dict) and p.get("text") and not p.get("thought"):
                    texts.append(str(p["text"]))
            return "".join(texts).strip()
    if isinstance(ev.get("text"), str):
        return ev["text"].strip()
    return ""


def _extract_event_references(ev: Dict[str, Any]) -> List[Dict[str, str]]:
    refs: List[Dict[str, str]] = []
    gm = ev.get("grounding_metadata") or ev.get("groundingMetadata") or {}
    if isinstance(gm, dict):
        chunks = gm.get("grounding_chunks") or gm.get("groundingChunks") or []
        if isinstance(chunks, list):
            for ch in chunks:
                web = ch.get("web") if isinstance(ch, dict) else None
                if isinstance(web, dict) and web.get("uri"):
                    refs.append(
                        {
                            "title": str(web.get("title") or web["uri"]),
                            "url": str(web["uri"]),
                        }
                    )
    return refs


def parse_adk_sse_response(raw_sse: str) -> Dict[str, Any]:
    """Parse SSE `data:` JSON events from Vertex AI ADK streamQuery."""
    events: List[Dict[str, Any]] = []
    for raw_line in raw_sse.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("data:"):
            line = line[5:].strip()
        if not line or line == "[DONE]":
            continue
        try:
            parsed = json.loads(line)
            if isinstance(parsed, dict):
                events.append(parsed)
        except json.JSONDecodeError:
            continue

    critic_parts: List[str] = []
    reviser_parts: List[str] = []
    ordered_agent_texts: List[Tuple[str, str]] = []
    references: List[Dict[str, str]] = []
    seen_ref_urls = set()

    for ev in events:
        author = str(ev.get("author") or "").strip().lower()
        text = _extract_event_text(ev)
        for ref in _extract_event_references(ev):
            if ref["url"] not in seen_ref_urls:
                seen_ref_urls.add(ref["url"])
                references.append(ref)

        if not text:
            continue

        ordered_agent_texts.append((author, text))
        if "critic" in author:
            critic_parts.append(text)
        elif "reviser" in author or "revise" in author:
            reviser_parts.append(text)

    audit_report = "\n\n".join(critic_parts).strip()
    verified_answer = "\n\n".join(reviser_parts).strip()

    # Fallback ordering if custom agent authors differ
    if not audit_report and ordered_agent_texts:
        audit_report = ordered_agent_texts[0][1]
    if not verified_answer and ordered_agent_texts:
        verified_answer = ordered_agent_texts[-1][1]

    # Also harvest any verified https:// links referenced in critic_agent text
    for u in extract_urls(audit_report):
        if u not in seen_ref_urls:
            seen_ref_urls.add(u)
            references.append({"title": urllib.parse.urlparse(u).netloc or u, "url": u})

    return {
        "auditReport": clean_audit_report_text(audit_report),
        "verifiedAnswer": clean_aster_text(verified_answer),
        "references": references[:12],
        "eventCount": len(events),
    }


def audit_draft(
    question: str,
    draft: str,
    conversation_id: str = "default",
    session_id: Optional[str] = None,
    user_id: str = DEFAULT_USER_ID,
) -> Dict[str, Any]:
    """Verify a local SLM draft response via live URL pre-check + llm-auditor-30982."""
    effective_draft, has_real_draft = normalize_audit_draft(question, draft)
    link_checks = check_urls_in_draft(effective_draft, timeout=5.0) if has_real_draft else []
    structured_prompt = build_structured_audit_prompt(question, effective_draft, link_checks)

    token = get_gcp_access_token()
    active_session_id = session_id or create_or_get_session(
        conversation_id, token, user_id=user_id
    )

    payload = {
        "class_method": "async_stream_query",
        "input": {
            "user_id": user_id,
            "session_id": active_session_id,
            "message": structured_prompt,
        },
    }

    try:
        _, raw_sse = _http_post_json(STREAM_QUERY_ENDPOINT, payload, token, timeout=300.0)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            # Retry once with refreshed access token
            token = get_gcp_access_token(force_refresh=True)
            active_session_id = create_or_get_session(
                conversation_id, token, user_id=user_id, force_new=True
            )
            payload["input"]["session_id"] = active_session_id
            _, raw_sse = _http_post_json(STREAM_QUERY_ENDPOINT, payload, token, timeout=300.0)
        elif exc.code in (400, 404):
            # Session may have expired; recreate session once
            active_session_id = create_or_get_session(
                conversation_id, token, user_id=user_id, force_new=True
            )
            payload["input"]["session_id"] = active_session_id
            _, raw_sse = _http_post_json(STREAM_QUERY_ENDPOINT, payload, token, timeout=300.0)
        else:
            raise

    parsed = parse_adk_sse_response(raw_sse)
    verified_answer = clean_aster_text(
        parsed["verifiedAnswer"] or parsed["auditReport"] or effective_draft
    )

    return {
        "ok": True,
        "agentName": AGENT_NAME,
        "transport": "local-bridge",
        "sessionId": active_session_id,
        "originalDraft": effective_draft if has_real_draft else "",
        "verifiedAnswer": verified_answer,
        "auditReport": clean_audit_report_text(parsed["auditReport"]),
        "linkChecks": link_checks,
        "references": parsed["references"],
        "auditedAt": datetime.now(timezone.utc).isoformat(),
    }


def _allowed_cors_origin(origin: Optional[str]) -> Optional[str]:
    if not origin:
        return None
    parsed = urllib.parse.urlparse(origin)
    host = (parsed.hostname or "").lower()
    if (
        host in ("127.0.0.1", "localhost")
        or host.endswith(".run.app")
        or host == "aistudio.google.com"
        or host.endswith(".googleusercontent.com")
    ):
        return origin
    return None


class AuditorBridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        print(f"[{ts}] aster_auditor_bridge: {format % args}")

    def _send_cors_headers(self) -> None:
        origin = _allowed_cors_origin(self.headers.get("Origin"))
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, status_code: int, body: Dict[str, Any]) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path.rstrip("/") == "/health":
            auth_ready = True
            auth_error = None
            try:
                get_gcp_access_token()
            except Exception as exc:
                auth_ready = False
                auth_error = str(exc)
            self._send_json(
                200,
                {
                    "status": "ok",
                    "agent": AGENT_NAME,
                    "project": PROJECT_ID,
                    "location": LOCATION,
                    "reasoningEngineId": REASONING_ENGINE_ID,
                    "authReady": auth_ready,
                    "authError": auth_error,
                },
            )
            return
        self._send_json(404, {"ok": False, "error": "Not found"})

    def do_POST(self) -> None:
        if self.path.rstrip("/") != "/audit":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 2_000_000:
                self._send_json(400, {"ok": False, "error": "Invalid request body size"})
                return
            raw_body = self.rfile.read(length).decode("utf-8", errors="replace")
            data = json.loads(raw_body)
            question = str(data.get("question") or "").strip()
            draft = str(data.get("draft") or "").strip()
            conversation_id = str(data.get("conversation_id") or data.get("conversationId") or "default").strip()
            session_id = data.get("session_id") or data.get("sessionId")

            if not question:
                self._send_json(400, {"ok": False, "error": "Field 'question' is required."})
                return

            draft, _ = normalize_audit_draft(question, draft)

            result = audit_draft(
                question=question,
                draft=draft,
                conversation_id=conversation_id,
                session_id=str(session_id) if session_id else None,
            )
            self._send_json(200, result)
        except Exception as exc:
            self._send_json(502, {"ok": False, "error": str(exc)})


def serve_bridge(host: str = BRIDGE_HOST, port: int = BRIDGE_PORT) -> None:
    server = ThreadingHTTPServer((host, port), AuditorBridgeHandler)
    print("=" * 68)
    print(f"  ASTER v3.0 · LOCAL LLM AUDITOR BRIDGE ({AGENT_NAME})")
    print(f"  Listening on http://{host}:{port}/audit (CORS enabled)")
    print(f"  Vertex AI Engine: {PROJECT_ID} / {LOCATION} / {REASONING_ENGINE_ID}")
    print("=" * 68)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Aster Auditor Bridge.")
    finally:
        server.server_close()


if __name__ == "__main__":
    serve_bridge()
