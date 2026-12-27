# Aster v3.0 — Hybrid Local SLM & Google ADK Audited Workspace

**Live Web App:** [https://localslm.ai.studio](https://localslm.ai.studio)

Aster v3.0 is a calm, 3D soft-claymorphic AI workspace combining a private local Small Language Model (**Ollama `aster:latest`**), an exact offline scientific calculator & function plotter, a private browser-side BM25 document RAG library, and live web-search claim & link verification powered by **Google ADK (`llm-auditor`)** hosted on Render.

---

## Architecture Overview

```
┌────────────────────────────────────────────────────────────────────────────┐
│  Aster v3.0 Web & PWA Workspace  (https://localslm.ai.studio)              │
│  React 19 · TypeScript · Tailwind CSS · KaTeX · Motion                     │
└──────────────┬─────────────────────────┬───────────────────────────────────┘
               │                         │
   (Local-First Draft)          (Online Verified Mode — Default ON)
               │                         │
               ▼                         ▼
┌──────────────────────────┐  ┌──────────────────────────────────────────────┐
│  Local Ollama Runtime    │  │  Google ADK API Server (Render)              │
│  http://127.0.0.1:11434  │  │  https://asterslm-auditor.onrender.com       │
│  Model: aster:latest     │  │  POST /run (90s wake-up timeout)             │
│  (q8_0 KV Cache + Flash) │  │  Auto-session POST on HTTP 404               │
└──────────────────────────┘  │  critic_agent + reviser_agent                │
                              └──────────────────────────────────────────────┘
```

---

## Core Workspaces

1. **Chat (Hybrid Local SLM + Render ADK LLM Auditor)**
   - **Online Verified Mode (Default ON):** Generates a local draft via Ollama (`http://127.0.0.1:11434`, `aster:latest`) when running locally and sends the question and draft to `https://asterslm-auditor.onrender.com/run` (`appName: "app"`, `userId: "aster_user"`). If `/run` returns HTTP 404 for a new session, Aster automatically creates the session at `/apps/app/users/aster_user/sessions/<sessionId>` and retries.
   - **Claim & Link Audit Drawer:** Expand **View Claim & Link Audit Report** under verified assistant replies to inspect the `critic_agent` report, clickable Markdown reference links parsed from `### Reference` / `### References`, and the original local draft.
   - **Strict Offline Mode (Optional Toggle):** Switch ON anytime in the chat bar or Settings to keep 100% of queries strictly local with zero network traffic.
   - **Scientific & Mathematical Rendering:** Supports standard LaTeX inline (`$...$`) and block (`$$...$$`) math via **KaTeX**, plus automatic HTML superscripts (`e^(iπ)`, `e^(iθ)`, `x^2`, `10^-9`) and subscripts (`H_2O`, `CO_2`, `x_0`) outside code blocks and URLs.

2. **Calculator & Science**
   - Five deterministic offline scientific tools running independently of the language model at **15–100 significant digits**:
     - Exact & Symbolic Calculator (algebra, calculus, matrices, exact rationals)
     - Unit Conversion (temperature, mechanics, energy, pressure, data)
     - Exact Rational & High-Precision Statistics
     - Bracketed Numerical Root Finder (bisection)
     - 401-Sample Discontinuity-Aware Function Plotter (inline SVG)

3. **Local Library (BM25 + Cosine RAG)**
   - Upload `.txt`, `.md`, `.csv`, `.json`, or source code files directly in the browser.
   - Up to 5 documents can be selected concurrently to ground chat answers with exact passage citations—files never leave your device.

4. **Settings & Privacy**
   - Public shareable link card for `https://localslm.ai.studio`.
   - Strict Offline Mode toggle, local chat persistence controls, custom instructions, and explicit opt-in memory notes.
   - Configurable **ADK Auditor Server URL** (defaults to `https://asterslm-auditor.onrender.com`) with one-click **Test Server** check.

---

## Visual Design & Typography

- **3D Soft Claymorphic Workspace:** Warm blush/sand canvas (`#ECE0DA` → `#E0CCC3`), elevated creamy alabaster surfaces (`#F9F4EF` / `#FFFDFB`), pastel peach active pills (`#E5B5A1` / `#F2C6B2`), serene dusty sky blue verified accents (`#ADC1D3` / `#7FA3C4`), and deep warm charcoal typography (`#2E2930`).
- **Zero-Lag 3D Sculpted Clay Backdrop:** Soft studio-lit 3D bas-relief waves with zero pointer-tracking overhead or GPU blur lag.
- **Typography:** `Fraunces` for editorial headings, `Plus Jakarta Sans` for UI and prose, and `JetBrains Mono` for formulas, telemetry, and code.

---

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run start
```
