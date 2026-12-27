# Aster v3.0 — Hybrid Local SLM & Vertex AI Audited Workspace

**Live Web App:** [https://localslm.ai.studio](https://localslm.ai.studio)

Aster v3.0 is a calm, 3D soft-claymorphic AI workspace combining a private local Small Language Model (**Ollama `aster:latest`**), an exact offline scientific calculator & function plotter, a private browser-side BM25 document RAG library, and live web-search claim & link verification powered by **Google Cloud Vertex AI ADK (`llm-auditor-30982`)**.

---

## Architecture Overview

```
┌────────────────────────────────────────────────────────────────────────────┐
│  Aster v3.0 Web & PWA Workspace  (https://localslm.ai.studio)              │
│  React 19 · TypeScript · Tailwind CSS · Three.js 3D Clay · Motion · KaTeX │
└──────────────┬─────────────────────────┬───────────────────────────────────┘
               │                         │
   (Local-First Draft)          (Online Verified Mode — Default ON)
               │                         │
               ▼                         ▼
┌──────────────────────────┐  ┌──────────────────────────────────────────────┐
│  Local Ollama Runtime    │  │  Cloud Run Auditor Bridge                    │
│  http://127.0.0.1:11434  │  │  https://llm-auditor-bridge-819900092087     │
│  Model: aster:latest     │  │          .us-east1.run.app                   │
│  (q8_0 KV Cache + Flash) │  │  GET /health (15s timeout + startup retry)   │
└──────────────────────────┘  │  POST /audit (300s timeout)                  │
                              └──────────────────────┬───────────────────────┘
                                                     │
                                                     ▼
                              ┌──────────────────────────────────────────────┐
                              │  Google Cloud Vertex AI ADK Reasoning Engine │
                              │  Agent: llm-auditor-30982                    │
                              │  Engine ID: 7365486557471440896 (us-east1)   │
                              │  Critic + Reviser + Live Google Search Audit │
                              └──────────────────────────────────────────────┘
```

---

## Core Workspaces

1. **Chat (Hybrid Local SLM + Live LLM Auditor)**
   - **Online Verified Mode (Default ON):** Generates a local draft via Ollama (`http://127.0.0.1:11434`, `aster:latest`) when running locally, or delegates cleanly through the Cloud Run Auditor Bridge (`https://llm-auditor-bridge-819900092087.us-east1.run.app`) for public web visitors.
   - **Claim & Link Audit Drawer:** Expand **View Claim & Link Audit Report** under verified assistant replies to inspect automated URL pre-checks, Critic Agent verdicts & justifications, verified web references, and the original local draft.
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
   - Configurable **Auditor Bridge URL** (defaults to `https://llm-auditor-bridge-819900092087.us-east1.run.app`), one-click **Test Bridge** health probe, and optional in-memory GCP OAuth token fallback for direct browser testing.

---

## Visual Design & Typography

- **3D Soft Claymorphic Workspace:** Warm blush/sand canvas (`#ECE0DA` → `#E0CCC3`), elevated creamy alabaster surfaces (`#F9F4EF` / `#FFFDFB`), pastel peach active pills (`#E5B5A1` / `#F2C6B2`), serene dusty sky blue verified accents (`#ADC1D3` / `#7FA3C4`), and deep warm charcoal typography (`#2E2930`).
- **Interactive 3D Background:** Performant Three.js WebGL scene with soft-shaded floating clay spheres, ceramic torus rings, and a gently undulating pastel wave with subtle pointer parallax and `prefers-reduced-motion` support.
- **Typography:** `Fraunces` for editorial headings, `Plus Jakarta Sans` for UI and prose, and `JetBrains Mono` for formulas, telemetry, and code.
- **Cosmic Owl Brand Emblem:** Embedded SVG data-URI favicon, refreshed PNG/ICO PWA icons, and matching sidebar emblem.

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
