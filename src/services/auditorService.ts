import { AuditClaim, AuditMetadata, AuditReference, LinkCheckResult } from '../types';
import {
  ASTER_SYSTEM_PROMPT,
  AUDITOR_CLEAN_STYLE_DIRECTIVE,
  cleanAsterText,
  cleanAuditReportText,
} from './textCleaner';

export const VERTEX_AUDITOR_CONFIG = {
  agentName: 'llm-auditor-30982',
  projectId: 'project-112821b2-38f8-428e-a2a',
  location: 'us-east1',
  reasoningEngineId: '7365486557471440896',
  userId: 'aster-local-user',
  geminiDraftEndpoint:
    'https://us-east1-aiplatform.googleapis.com/v1/projects/project-112821b2-38f8-428e-a2a/locations/us-east1/publishers/google/models/gemini-2.5-flash:generateContent',
  queryEndpoint:
    'https://us-east1-aiplatform.googleapis.com/v1/projects/project-112821b2-38f8-428e-a2a/locations/us-east1/reasoningEngines/7365486557471440896:query',
  streamQueryEndpoint:
    'https://us-east1-aiplatform.googleapis.com/v1/projects/project-112821b2-38f8-428e-a2a/locations/us-east1/reasoningEngines/7365486557471440896:streamQuery?alt=sse',
  defaultBridgeUrl: 'https://llm-auditor-bridge-819900092087.us-east1.run.app',
} as const;

/**
 * Safely convert any unknown API or JSON value into a renderable string so no raw
 * JavaScript object is ever passed directly as a React child.
 */
export function safeToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => safeToString(item))
      .filter((s) => s.trim().length > 0)
      .join('\n');
  }
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/**
 * Normalize an Auditor Bridge URL by trimming whitespace and stripping trailing slashes,
 * falling back to VERTEX_AUDITOR_CONFIG.defaultBridgeUrl when empty.
 */
export function normalizeBridgeUrl(rawUrl?: unknown): string {
  const cleaned = safeToString(rawUrl).trim().replace(/\/+$/, '');
  return cleaned || VERTEX_AUDITOR_CONFIG.defaultBridgeUrl;
}

/**
 * Startup migration helper: if a saved bridge URL is empty or points to 127.0.0.1 / localhost,
 * automatically migrate it to the hosted Cloud Run Auditor Bridge URL.
 */
export function migrateBridgeUrl(rawUrl?: unknown): string {
  const cleaned = safeToString(rawUrl).trim().replace(/\/+$/, '');
  if (!cleaned || /127\.0\.0\.1|localhost/i.test(cleaned)) {
    return VERTEX_AUDITOR_CONFIG.defaultBridgeUrl;
  }
  return cleaned;
}

function pickFirstNonEmptyText(...values: unknown[]): string {
  for (const val of values) {
    if (val === null || val === undefined) continue;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    } else if (typeof val === 'object' && !Array.isArray(val)) {
      const nested = val as Record<string, unknown>;
      const nestedText = pickFirstNonEmptyText(
        nested?.revised_answer,
        nested?.revisedAnswer,
        nested?.verified_answer,
        nested?.verifiedAnswer,
        nested?.answer,
        nested?.output,
        nested?.text
      );
      if (nestedText) return nestedText;
    }
  }
  return '';
}

/**
 * Extract the verified assistant answer from any Cloud Run Auditor Bridge or Vertex AI
 * payload shape: revised_answer || verified_answer || answer || output || text.
 */
export function extractVerifiedAnswerFromPayload(data: Record<string, unknown> | null): string {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '';
  return pickFirstNonEmptyText(
    data?.revised_answer,
    data?.revisedAnswer,
    data?.verified_answer,
    data?.verifiedAnswer,
    data?.answer,
    data?.output,
    data?.text
  );
}

function sanitizeLinkChecks(raw: unknown): LinkCheckResult[] {
  if (!Array.isArray(raw)) return [];
  const results: LinkCheckResult[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url = safeToString(obj?.url).trim();
    if (!url) continue;
    const rawStatus = obj?.status;
    const status =
      typeof rawStatus === 'number' && Number.isFinite(rawStatus)
        ? rawStatus
        : typeof rawStatus === 'string' && /^\d+$/.test(rawStatus.trim())
        ? Number(rawStatus.trim())
        : null;
    results.push({
      url,
      ok: Boolean(obj?.ok),
      status,
      title: safeToString(obj?.title).trim(),
      error: obj?.error ? safeToString(obj.error).trim() : undefined,
    });
  }
  return results;
}

function sanitizeReferences(raw: unknown): AuditReference[] {
  if (!Array.isArray(raw)) return [];
  const results: AuditReference[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item) continue;
    let url = '';
    let title = '';
    if (typeof item === 'string') {
      url = item.trim();
      title = url;
    } else if (typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      url = safeToString(obj?.url ?? obj?.uri ?? obj?.href).trim();
      title = safeToString(obj?.title ?? obj?.label ?? obj?.name).trim() || url;
    }
    if (url && isSafeHttpUrl(url) && !seen.has(url)) {
      seen.add(url);
      results.push({ title: title || url, url });
    }
  }
  return results.slice(0, 16);
}

function sanitizeClaims(raw: unknown): Array<string | AuditClaim> {
  if (!Array.isArray(raw)) return [];
  const results: Array<string | AuditClaim> = [];
  for (const item of raw) {
    if (!item) continue;
    if (typeof item === 'string') {
      const cleaned = item.trim();
      if (cleaned) results.push(cleaned);
    } else if (typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const claimText = safeToString(
        obj?.claim ?? obj?.statement ?? obj?.text ?? obj?.fact ?? ''
      ).trim();
      if (!claimText) continue;
      const verdict = safeToString(obj?.verdict ?? obj?.status ?? '').trim() || undefined;
      const justification =
        safeToString(obj?.justification ?? obj?.reason ?? obj?.evidence ?? '').trim() || undefined;
      results.push({ claim: claimText, verdict, justification });
    }
  }
  return results.slice(0, 12);
}

/**
 * Strictly sanitize a pasted GCP OAuth2 access token without touching its characters
 * via textCleaner: removes optional "Bearer " prefix and all whitespace / line wraps.
 */
export function sanitizeGcpToken(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .replace(/\s+/g, '');
}

// Per-conversation Vertex AI session ID cache (in memory)
const conversationSessionCache = new Map<string, string>();

const URL_REGEX = /https?:\/\/[^\s<>'"`\]\)]+/gi;

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(URL_REGEX) || [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?'"\)\]\}]+$/, '');
    if (cleaned && isSafeHttpUrl(cleaned) && !seen.has(cleaned)) {
      seen.add(cleaned);
      results.push(cleaned);
    }
  }
  return results.slice(0, 10);
}

/**
 * Detect if the user explicitly supplied a pre-written draft prompt like:
 * "User Question: ... Draft LLM Answer: ..." (as tested in the Vertex AI Playground)
 */
export function parseExplicitDraftPrompt(
  input: string
): { question: string; draft: string } | null {
  const match = input.match(
    /User\s+Question:\s*([\s\S]+?)\s*Draft\s+LLM\s+Answer:\s*([\s\S]+)/i
  );
  if (!match) return null;
  const question = match[1].trim();
  const draft = match[2].trim();
  if (!question || !draft) return null;
  return { question, draft };
}

const AUDITOR_TIMEOUT_MS = 300000;
const OLLAMA_UNAVAILABLE_REGEX = /local ollama runtime|not currently running|not reachable/i;

export function normalizeAuditDraft(
  question: string,
  rawDraft: string
): { effectiveDraft: string; hasRealDraft: boolean } {
  const cleaned = cleanAsterText(rawDraft || '');
  if (!cleaned || OLLAMA_UNAVAILABLE_REGEX.test(cleaned)) {
    return {
      effectiveDraft: `Provide a direct, accurate, web-verified answer to: ${question.trim()}`,
      hasRealDraft: false,
    };
  }
  return { effectiveDraft: cleaned, hasRealDraft: true };
}

export function buildStructuredAuditPrompt(
  question: string,
  draft: string,
  linkChecks: LinkCheckResult[]
): string {
  const { effectiveDraft } = normalizeAuditDraft(question, draft);
  let prompt = `User Question: ${question.trim()}\n\nDraft LLM Answer: ${effectiveDraft}`;
  if (linkChecks.length > 0) {
    const lines = ['\n\n[Automated Link Check Summary]'];
    for (const item of linkChecks) {
      if (item.ok) {
        const titleNote = item.title ? ` | Page Title: "${item.title}"` : '';
        lines.push(`- ${item.url} -> REACHABLE (HTTP ${item.status}${titleNote})`);
      } else {
        const statusStr = item.status ? `HTTP ${item.status}` : 'UNREACHABLE';
        const errNote = item.error ? ` (${item.error})` : '';
        lines.push(`- ${item.url} -> BROKEN / DEAD (${statusStr}${errNote})`);
      }
    }
    lines.push(
      'Instruction: Verify all factual claims and replace any broken, 404, unreachable, or hallucinated links with verified working official URLs.'
    );
    prompt += lines.join('\n');
  }
  prompt += `\n\n[${AUDITOR_CLEAN_STYLE_DIRECTIVE}]`;
  return prompt;
}

export function parseAdkSseStream(rawSse: string): {
  auditReport: string;
  verifiedAnswer: string;
  references: AuditReference[];
} {
  const events: Array<Record<string, unknown>> = [];
  for (const rawLine of rawSse.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('data:')) {
      line = line.slice(5).trim();
    }
    if (!line || line === '[DONE]') continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') {
        events.push(parsed as Record<string, unknown>);
      }
    } catch {
      // ignore non-JSON SSE control lines
    }
  }

  const criticParts: string[] = [];
  const reviserParts: string[] = [];
  const orderedTexts: Array<{ author: string; text: string }> = [];
  const references: AuditReference[] = [];
  const seenUrls = new Set<string>();

  for (const ev of events) {
    const author = String(ev.author || '').trim().toLowerCase();

    // Extract grounding metadata web chunks if present
    const gm = (ev.grounding_metadata || ev.groundingMetadata) as
      | Record<string, unknown>
      | undefined;
    if (gm && typeof gm === 'object') {
      const chunks = (gm.grounding_chunks || gm.groundingChunks) as
        | Array<Record<string, unknown>>
        | undefined;
      if (Array.isArray(chunks)) {
        for (const ch of chunks) {
          const web = ch?.web as { uri?: string; title?: string } | undefined;
          if (web?.uri && isSafeHttpUrl(web.uri) && !seenUrls.has(web.uri)) {
            seenUrls.add(web.uri);
            references.push({
              title: web.title || web.uri,
              url: web.uri,
            });
          }
        }
      }
    }

    // Extract text parts (excluding model internal thoughts) or top-level answer fields
    let text = '';
    const content = ev.content as
      | { parts?: Array<{ text?: string; thought?: boolean }> }
      | undefined;
    if (content && Array.isArray(content.parts)) {
      text = content.parts
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text || '')
        .join('')
        .trim();
    } else {
      text = extractVerifiedAnswerFromPayload(ev);
    }

    if (!text) continue;
    orderedTexts.push({ author, text });
    if (author.includes('critic')) {
      criticParts.push(text);
    } else if (
      author.includes('reviser') ||
      author.includes('revise') ||
      Boolean(
        pickFirstNonEmptyText(
          ev?.revised_answer,
          ev?.revisedAnswer,
          ev?.verified_answer,
          ev?.verifiedAnswer
        )
      )
    ) {
      reviserParts.push(text);
    }
  }

  let auditReport = criticParts.join('\n\n').trim();
  let verifiedAnswer = reviserParts.join('\n\n').trim();

  if (!auditReport && orderedTexts.length > 0) {
    auditReport = orderedTexts[0].text;
  }
  if (!verifiedAnswer && orderedTexts.length > 0) {
    verifiedAnswer = orderedTexts[orderedTexts.length - 1].text;
  }

  // Also collect any verified links mentioned in the critic report
  for (const url of extractUrlsFromText(auditReport)) {
    if (!seenUrls.has(url)) {
      seenUrls.add(url);
      let label = url;
      try {
        label = new URL(url).hostname;
      } catch {
        // fallback to url
      }
      references.push({ title: label, url });
    }
  }

  return {
    auditReport: cleanAuditReportText(auditReport),
    verifiedAnswer: cleanAsterText(verifiedAnswer),
    references: references.slice(0, 12),
  };
}

export interface BridgeHealthStatus {
  connected: boolean;
  authReady: boolean;
  agent?: string;
  authError?: string | null;
}

export async function probeAuditorBridge(
  bridgeUrl: string = VERTEX_AUDITOR_CONFIG.defaultBridgeUrl
): Promise<BridgeHealthStatus> {
  const base = normalizeBridgeUrl(bridgeUrl);
  const timeoutMs = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(base) ? 1400 : 15000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { connected: false, authReady: false };
    }
    const rawText = await res.text().catch(() => '');
    let data: Record<string, unknown> = {};
    try {
      const parsed = rawText ? JSON.parse(rawText) : {};
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      return { connected: false, authReady: false };
    }
    return {
      connected: true,
      authReady: Boolean(data?.authReady ?? data?.ok ?? true),
      agent: safeToString(data?.agent).trim() || VERTEX_AUDITOR_CONFIG.agentName,
      authError: data?.authError ? safeToString(data.authError).trim() : null,
    };
  } catch {
    return { connected: false, authReady: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runLinkPreChecksViaServer(draft: string): Promise<LinkCheckResult[]> {
  const urls = extractUrlsFromText(draft);
  if (urls.length === 0) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch('/api/check-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({ urls }),
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results)) {
        return data.results;
      }
    }
  } catch {
    // Non-fatal; auditor will still verify links via search
  }
  return [];
}

class VertexHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'VertexHttpError';
    this.status = status;
  }
}

function formatVertexErrorBody(rawBody: string, status: number): string {
  try {
    const parsed = JSON.parse(rawBody);
    const msg = parsed?.error?.message || parsed?.message;
    if (typeof msg === 'string' && msg.trim()) {
      return `HTTP ${status}: ${msg.trim()}`;
    }
  } catch {
    // plain text fallback
  }
  const compact = rawBody.replace(/\s+/g, ' ').trim().slice(0, 220);
  return compact ? `HTTP ${status}: ${compact}` : `HTTP ${status}`;
}

/**
 * Direct browser fetch() check against Vertex AI :query (async_create_session)
 * to confirm the pasted GCP OAuth2 token is valid and reachable.
 */
export async function verifyGcpAccessToken(rawToken: string): Promise<{
  ok: boolean;
  sessionId?: string;
  status?: number;
  message: string;
}> {
  const cleanToken = sanitizeGcpToken(rawToken);
  if (!cleanToken) {
    return { ok: false, message: 'Paste a token from `gcloud auth print-access-token` first.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
    const res = await fetch(VERTEX_AUDITOR_CONFIG.queryEndpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        class_method: 'async_create_session',
        input: { user_id: VERTEX_AUDITOR_CONFIG.userId },
      }),
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        message: formatVertexErrorBody(errBody, res.status),
      };
    }

    const json = await res.json();
    const sessionId = String(json?.output?.id || json?.id || '');
    return {
      ok: true,
      sessionId: sessionId || undefined,
      message: 'Token Valid & Connected',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Direct browser request to Vertex AI failed.';
    return {
      ok: false,
      message: `Browser fetch error: ${msg}`,
    };
  }
}

/**
 * Generate a Cloud Preview draft directly from the browser via Vertex AI REST
 * (gemini-2.5-flash:generateContent) using the user's temporary GCP OAuth2 token.
 * Bypasses server.ts completely so Cloud Run never overwrites the Authorization header.
 */
export async function generateVertexPreviewDraftDirect(params: {
  message: string;
  accessToken: string;
  history?: Array<{ role: string; content: string }>;
  systemInstruction?: string;
  context?: string;
}): Promise<{ reply: string; model: string } | null> {
  const cleanToken = sanitizeGcpToken(params.accessToken);
  if (!cleanToken) return null;

  const fullInstruction = [
    ASTER_SYSTEM_PROMPT,
    'Keep your answer concise, factual, and directly focused on the user question. ' +
      'For natural-language math requests, state the exact result clearly in the first sentence.',
    params.systemInstruction ? `Additional user instructions: ${params.systemInstruction.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const promptSections: string[] = [];
  if (params.context && params.context.trim()) {
    promptSections.push(`Reference context from local documents:\n${params.context.trim()}`);
  }
  const recent = Array.isArray(params.history) ? params.history.slice(-8) : [];
  if (recent.length > 0) {
    const transcript = recent
      .filter((h) => h && typeof h.content === 'string' && h.content.trim())
      .map((h) => `${h.role === 'user' ? 'User' : 'Aster'}: ${h.content.trim()}`)
      .join('\n');
    if (transcript) {
      promptSections.push(`Recent conversation:\n${transcript}`);
    }
  }
  promptSections.push(`User question: ${params.message.trim()}`);
  const combinedInput = promptSections.join('\n\n');

  // 1. Direct browser fetch() to Vertex AI gemini-2.5-flash:generateContent
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
    const vertexRes = await fetch(VERTEX_AUDITOR_CONFIG.geminiDraftEndpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        systemInstruction: {
          role: 'system',
          parts: [{ text: fullInstruction }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: combinedInput }],
          },
        ],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1024,
        },
      }),
    });
    clearTimeout(timer);

    if (vertexRes.ok) {
      const data = await vertexRes.json();
      const parts = (data?.candidates?.[0]?.content?.parts || []) as Array<{
        text?: string;
        thought?: boolean;
      }>;
      const rawText = parts
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text || '')
        .join('')
        .trim();
      const cleaned = cleanAsterText(rawText);
      if (cleaned) {
        return {
          reply: cleaned,
          model: 'gemini-2.5-flash (Vertex Direct Draft)',
        };
      }
      return null;
    }

    // Vertex AI returned an explicit HTTP response directly — do NOT route through server.ts
    return null;
  } catch {
    // 2. Only if browser CORS blocked direct fetch, fall back to /api/chat with token in JSON body
    // (NEVER in the Authorization header to server.ts!)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
      const fallbackRes = await fetch('/api/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: params.message,
          history: params.history || [],
          systemInstruction: params.systemInstruction,
          context: params.context,
          gcpAccessToken: cleanToken,
        }),
      });
      clearTimeout(timer);
      if (fallbackRes.ok) {
        const data = await fallbackRes.json();
        if (data.ok && typeof data.reply === 'string') {
          const cleaned = cleanAsterText(data.reply);
          if (cleaned) {
            return {
              reply: cleaned,
              model: data.model || 'gemini-2.5-flash (Vertex Preview Draft)',
            };
          }
        }
      }
    } catch {
      // Gracefully skip preview draft — Online Verified Mode still proceeds to llm-auditor-30982
    }
    return null;
  }
}

/**
 * Request an initial draft from the server-side Gemini API route (/api/gemini-draft)
 * using process.env.GEMINI_API_KEY when local Ollama (127.0.0.1:11434) is unreachable.
 * Returns null cleanly if skipped/unavailable so Online Verified Mode proceeds directly
 * to the Cloud Run Auditor Bridge.
 */
export async function generateGeminiDraftViaServer(params: {
  message: string;
  history?: Array<{ role: string; content: string }>;
  systemInstruction?: string;
  context?: string;
}): Promise<{ reply: string; model: string } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 45000);
    const res = await fetch('/api/gemini-draft', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: params.message,
        history: params.history || [],
        systemInstruction: params.systemInstruction,
        context: params.context,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!data || !data.ok) return null;
    const cleaned = cleanAsterText(safeToString(data.reply));
    if (!cleaned) return null;
    return {
      reply: cleaned,
      model: safeToString(data.model).trim() || 'gemini-helium (Cloud Draft)',
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callVertexDirectlyFromBrowser(params: {
  question: string;
  draft: string;
  conversationId: string;
  accessToken: string;
  linkChecks: LinkCheckResult[];
}): Promise<{
  sessionId: string;
  verifiedAnswer: string;
  auditReport: string;
  references: AuditReference[];
}> {
  const { question, draft, conversationId, accessToken, linkChecks } = params;
  const cleanToken = sanitizeGcpToken(accessToken);
  const authHeaders = {
    Authorization: `Bearer ${cleanToken}`,
    'Content-Type': 'application/json',
  };

  const createSession = async (): Promise<string> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
    try {
      const sessionRes = await fetch(VERTEX_AUDITOR_CONFIG.queryEndpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: authHeaders,
        body: JSON.stringify({
          class_method: 'async_create_session',
          input: { user_id: VERTEX_AUDITOR_CONFIG.userId },
        }),
      });
      if (!sessionRes.ok) {
        const errBody = await sessionRes.text().catch(() => '');
        throw new VertexHttpError(
          sessionRes.status,
          `Vertex AI session creation failed (${formatVertexErrorBody(errBody, sessionRes.status)})`
        );
      }
      const sessionJson = await sessionRes.json();
      const sid = String(sessionJson?.output?.id || sessionJson?.id || '');
      if (!sid) {
        throw new VertexHttpError(502, 'Vertex AI session response did not include a session ID.');
      }
      conversationSessionCache.set(conversationId, sid);
      return sid;
    } finally {
      clearTimeout(timer);
    }
  };

  // 1. Create or reuse Vertex AI ADK session
  let sessionId = conversationSessionCache.get(conversationId) || '';
  if (!sessionId) {
    sessionId = await createSession();
  }

  // 2. Stream audit via async_stream_query (300s timeout for multi-claim web audits)
  const structuredPrompt = buildStructuredAuditPrompt(question, draft, linkChecks);
  const executeStream = async (sid: string): Promise<{ res: Response; rawSse: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
    try {
      const res = await fetch(VERTEX_AUDITOR_CONFIG.streamQueryEndpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          ...authHeaders,
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          class_method: 'async_stream_query',
          input: {
            user_id: VERTEX_AUDITOR_CONFIG.userId,
            session_id: sid,
            message: structuredPrompt,
          },
        }),
      });
      const rawSse = await res.text().catch(() => '');
      return { res, rawSse };
    } finally {
      clearTimeout(timer);
    }
  };

  let streamAttempt = await executeStream(sessionId);
  if (streamAttempt.res.status === 400 || streamAttempt.res.status === 404) {
    conversationSessionCache.delete(conversationId);
    sessionId = await createSession();
    streamAttempt = await executeStream(sessionId);
  }

  if (!streamAttempt.res.ok) {
    throw new VertexHttpError(
      streamAttempt.res.status,
      `Vertex AI streamQuery failed (${formatVertexErrorBody(streamAttempt.rawSse, streamAttempt.res.status)})`
    );
  }

  const parsed = parseAdkSseStream(streamAttempt.rawSse);

  return {
    sessionId,
    verifiedAnswer: parsed.verifiedAnswer || parsed.auditReport || draft,
    auditReport: parsed.auditReport,
    references: parsed.references,
  };
}

export interface RunAuditorInput {
  question: string;
  draft: string;
  conversationId: string;
  bridgeUrl?: string;
  gcpAccessToken?: string;
  history?: Array<{ role: string; content: string }>;
  systemInstruction?: string;
  context?: string;
}

export interface RunAuditorOutput {
  verifiedAnswer: string;
  audit: AuditMetadata;
}

/**
 * Full verification pipeline for Aster v3.0 Online Verified Mode:
 *   1. Try Auditor Bridge (default: https://llm-auditor-bridge-819900092087.us-east1.run.app/audit) if reachable.
 *   2. If unreachable and a temporary GCP OAuth Access Token is configured,
 *      call Vertex AI :query and :streamQuery?alt=sse directly from browser
 *      (falling back seamlessly to /api/vertex-audit proxy if browser CORS blocks).
 *   3. If both bridge is unreachable and no manual token is pasted,
 *      automatically call POST /api/cloud-audit (Cloud Run metadata token + Vertex AI).
 *   4. Otherwise return graceful unverified metadata preserving the local draft.
 */
export async function runLlmAuditor(input: RunAuditorInput): Promise<RunAuditorOutput> {
  const { question, draft, conversationId, gcpAccessToken, history, systemInstruction, context } = input;
  const { effectiveDraft, hasRealDraft } = normalizeAuditDraft(question, draft);
  const originalDraftForUi = hasRealDraft ? effectiveDraft : '';
  const bridgeBase = normalizeBridgeUrl(input.bridgeUrl);
  const isRemoteHttpsBridge = /^https:\/\//i.test(bridgeBase);
  const cachedSessionId = conversationSessionCache.get(conversationId);

  // 1. Probe & call Auditor Bridge (defaults to https://llm-auditor-bridge-819900092087.us-east1.run.app)
  let bridgeErrorReason = '';
  const bridgeHealth = await probeAuditorBridge(bridgeBase);
  if (bridgeHealth.connected || isRemoteHttpsBridge) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
      const res = await fetch(`${bridgeBase}/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          question,
          draft: effectiveDraft,
          conversation_id: conversationId,
          session_id: cachedSessionId,
        }),
      });
      const rawBody = await res.text().catch(() => '');

      if (res.ok) {
        let parsedJson: unknown = null;
        try {
          parsedJson = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          parsedJson = null;
        }

        if (parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)) {
          const data = parsedJson as Record<string, unknown>;
          const rawVerified = extractVerifiedAnswerFromPayload(data);
          const rawReport = pickFirstNonEmptyText(
            data?.critic_report,
            data?.criticReport,
            data?.auditReport,
            data?.audit_report,
            data?.report
          );
          const rawSummary = pickFirstNonEmptyText(
            data?.summary,
            data?.verification_summary,
            data?.verificationSummary
          );
          const parsedClaims = sanitizeClaims(data?.claims ?? data?.verified_claims);
          const mergedReferences = sanitizeReferences([
            ...(Array.isArray(data?.references) ? data.references : []),
            ...(Array.isArray(data?.sources) ? data.sources : []),
            ...(Array.isArray(data?.links) ? data.links : []),
            ...(Array.isArray(data?.urls) ? data.urls : []),
          ]);
          const okFlag = data?.ok === undefined ? Boolean(rawVerified || rawReport || rawSummary) : Boolean(data.ok);

          if (okFlag && (rawVerified || rawReport || rawSummary)) {
            const sid = safeToString(data?.sessionId ?? data?.session_id).trim();
            if (sid) {
              conversationSessionCache.set(conversationId, sid);
            }
            const cleanedVerified = cleanAsterText(rawVerified || rawReport || rawSummary);
            return {
              verifiedAnswer: cleanedVerified || originalDraftForUi,
              audit: {
                status: 'verified',
                agentName:
                  safeToString(data?.agentName ?? data?.agent_name).trim() ||
                  VERTEX_AUDITOR_CONFIG.agentName,
                transport: isRemoteHttpsBridge ? 'cloud-run' : 'local-bridge',
                sessionId: sid || undefined,
                originalDraft: originalDraftForUi,
                auditReport: cleanAuditReportText(rawReport),
                critic_report: cleanAuditReportText(rawReport),
                summary: cleanAuditReportText(rawSummary),
                claims: parsedClaims,
                linkChecks: sanitizeLinkChecks(data?.linkChecks ?? data?.link_checks),
                references: mergedReferences,
                region:
                  safeToString(data?.region ?? data?.location).trim() ||
                  VERTEX_AUDITOR_CONFIG.location,
                auditedAt:
                  safeToString(data?.auditedAt ?? data?.audited_at).trim() ||
                  new Date().toISOString(),
              },
            };
          }
        } else if (rawBody.trim() && !rawBody.trim().startsWith('<')) {
          // Handle plain-text or SSE bridge responses cleanly
          const sseParsed = parseAdkSseStream(rawBody);
          const textCandidate = cleanAsterText(
            sseParsed.verifiedAnswer || sseParsed.auditReport || rawBody
          );
          if (textCandidate) {
            return {
              verifiedAnswer: textCandidate,
              audit: {
                status: 'verified',
                agentName: VERTEX_AUDITOR_CONFIG.agentName,
                transport: 'local-bridge',
                originalDraft: originalDraftForUi,
                auditReport: sseParsed.auditReport,
                linkChecks: [],
                references: sseParsed.references,
                auditedAt: new Date().toISOString(),
              },
            };
          }
        }

        const errFromObj =
          parsedJson && typeof parsedJson === 'object' && !Array.isArray(parsedJson)
            ? safeToString((parsedJson as Record<string, unknown>)?.error).trim()
            : '';
        bridgeErrorReason =
          errFromObj ||
          'Auditor Bridge returned an unexpected response format.';
      } else {
        let errMessage = '';
        try {
          const errParsed = rawBody ? JSON.parse(rawBody) : null;
          if (errParsed && typeof errParsed === 'object' && !Array.isArray(errParsed)) {
            const errObj = errParsed as Record<string, unknown>;
            errMessage = safeToString(errObj?.error ?? errObj?.message).trim();
          }
        } catch {
          // Non-JSON HTML error page (e.g., 502/504 gateway response)
        }
        bridgeErrorReason =
          errMessage || `Auditor Bridge returned HTTP ${res.status}.`;
      }
    } catch (err) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
      bridgeErrorReason = isAbort
        ? 'Auditor Bridge request timed out.'
        : err instanceof Error
        ? err.message
        : 'Auditor Bridge request failed.';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // 2. Cloud Preview Direct Browser Call with temporary GCP OAuth2 Access Token
  const cleanToken = sanitizeGcpToken(gcpAccessToken || '');
  if (cleanToken) {
    const linkChecks = hasRealDraft ? await runLinkPreChecksViaServer(effectiveDraft) : [];

    // 2a. Call Vertex AI :query and :streamQuery?alt=sse DIRECTLY from the browser
    // (bypasses server.ts so Cloud Run never strips/overwrites the Authorization header)
    try {
      const directRes = await callVertexDirectlyFromBrowser({
        question,
        draft: effectiveDraft,
        conversationId,
        accessToken: cleanToken,
        linkChecks,
      });
      return {
        verifiedAnswer: cleanAsterText(directRes.verifiedAnswer),
        audit: {
          status: 'verified',
          agentName: VERTEX_AUDITOR_CONFIG.agentName,
          transport: 'direct-vertex',
          sessionId: directRes.sessionId,
          originalDraft: originalDraftForUi,
          auditReport: cleanAuditReportText(directRes.auditReport),
          linkChecks,
          references: directRes.references,
          auditedAt: new Date().toISOString(),
        },
      };
    } catch (directErr) {
      // If Vertex AI itself returned an HTTP error (e.g. 401 expired token, 403 IAM), report it directly
      if (directErr instanceof VertexHttpError) {
        return {
          verifiedAnswer: originalDraftForUi,
          audit: {
            status: 'unverified',
            agentName: VERTEX_AUDITOR_CONFIG.agentName,
            transport: 'direct-vertex',
            originalDraft: originalDraftForUi,
            linkChecks,
            errorReason: directErr.message,
            auditedAt: new Date().toISOString(),
          },
        };
      }

      // 2b. Only if browser CORS/network blocked direct fetch, fall back to /api/vertex-audit
      // passing gcpAccessToken strictly in the JSON POST body (NEVER in Authorization header to server.ts!)
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
        const proxyRes = await fetch('/api/vertex-audit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
          body: JSON.stringify({
            question,
            draft: effectiveDraft,
            conversationId,
            sessionId: conversationSessionCache.get(conversationId),
            linkChecks,
            gcpAccessToken: cleanToken,
          }),
        });
        clearTimeout(timer);

        if (proxyRes.ok) {
          const proxyText = await proxyRes.text().catch(() => '');
          let proxyData: Record<string, unknown> | null = null;
          try {
            const parsed = proxyText ? JSON.parse(proxyText) : null;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              proxyData = parsed as Record<string, unknown>;
            }
          } catch {
            proxyData = null;
          }
          const rawVerified = extractVerifiedAnswerFromPayload(proxyData);
          const rawReport = pickFirstNonEmptyText(
            proxyData?.auditReport,
            proxyData?.audit_report,
            proxyData?.report
          );
          if ((proxyData?.ok === undefined ? Boolean(rawVerified || rawReport) : Boolean(proxyData.ok)) && (rawVerified || rawReport)) {
            const sid = safeToString(proxyData?.sessionId).trim();
            if (sid) {
              conversationSessionCache.set(conversationId, sid);
            }
            return {
              verifiedAnswer: cleanAsterText(rawVerified || rawReport),
              audit: {
                status: 'verified',
                agentName:
                  safeToString(proxyData?.agentName).trim() || VERTEX_AUDITOR_CONFIG.agentName,
                transport: 'preview-proxy',
                sessionId: sid || undefined,
                originalDraft: originalDraftForUi,
                auditReport: cleanAuditReportText(rawReport),
                linkChecks: Array.isArray(proxyData?.linkChecks)
                  ? sanitizeLinkChecks(proxyData.linkChecks)
                  : linkChecks,
                references: sanitizeReferences(proxyData?.references),
                auditedAt: safeToString(proxyData?.auditedAt).trim() || new Date().toISOString(),
              },
            };
          }
        } else {
          const errJson = await proxyRes.json().catch(() => ({}));
          return {
            verifiedAnswer: originalDraftForUi,
            audit: {
              status: 'unverified',
              agentName: VERTEX_AUDITOR_CONFIG.agentName,
              transport: 'preview-proxy',
              originalDraft: originalDraftForUi,
              linkChecks,
              errorReason:
                safeToString(errJson?.error).trim() ||
                (directErr instanceof Error
                  ? directErr.message
                  : `Vertex AI Auditor returned HTTP ${proxyRes.status}.`),
              auditedAt: new Date().toISOString(),
            },
          };
        }
      } catch (proxyErr) {
        return {
          verifiedAnswer: originalDraftForUi,
          audit: {
            status: 'unverified',
            agentName: VERTEX_AUDITOR_CONFIG.agentName,
            transport: 'none',
            originalDraft: originalDraftForUi,
            linkChecks,
            errorReason:
              proxyErr instanceof Error
                ? proxyErr.message
                : directErr instanceof Error
                ? directErr.message
                : 'Unable to reach Vertex AI Auditor.',
            auditedAt: new Date().toISOString(),
          },
        };
      }
    }
  }

  // 3. Automatic Cloud Run Server-Side Fallback (POST /api/cloud-audit):
  // When both the bridge is unreachable and no manual token is pasted,
  // use Cloud Run's built-in metadata server token on server.ts to generate
  // a Vertex AI gemini-2.5-flash draft (if Ollama was unreachable) and verify via llm-auditor-30982.
  let cloudTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    cloudTimer = setTimeout(() => controller.abort(), AUDITOR_TIMEOUT_MS);
    const cloudRes = await fetch('/api/cloud-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        question,
        draft: originalDraftForUi,
        conversationId,
        sessionId: cachedSessionId,
        history: Array.isArray(history) ? history.slice(-8) : [],
        systemInstruction,
        context,
      }),
    });

    if (cloudRes.ok) {
      const cloudText = await cloudRes.text().catch(() => '');
      let cloudData: Record<string, unknown> | null = null;
      try {
        const parsed = cloudText ? JSON.parse(cloudText) : null;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          cloudData = parsed as Record<string, unknown>;
        }
      } catch {
        cloudData = null;
      }
      const rawVerified = extractVerifiedAnswerFromPayload(cloudData);
      const rawReport = pickFirstNonEmptyText(
        cloudData?.auditReport,
        cloudData?.audit_report,
        cloudData?.report
      );
      if ((cloudData?.ok === undefined ? Boolean(rawVerified || rawReport) : Boolean(cloudData.ok)) && (rawVerified || rawReport)) {
        const sid = safeToString(cloudData?.sessionId ?? cloudData?.session_id).trim();
        if (sid) {
          conversationSessionCache.set(conversationId, sid);
        }
        const returnedDraft = cleanAsterText(
          safeToString(cloudData?.draft ?? cloudData?.originalDraft).trim() || originalDraftForUi
        );
        return {
          verifiedAnswer: cleanAsterText(rawVerified || rawReport),
          audit: {
            status: 'verified',
            agentName:
              safeToString(cloudData?.agentName ?? cloudData?.agent_name).trim() ||
              VERTEX_AUDITOR_CONFIG.agentName,
            transport: 'cloud-run',
            sessionId: sid || undefined,
            originalDraft: returnedDraft,
            auditReport: cleanAuditReportText(rawReport),
            linkChecks: sanitizeLinkChecks(cloudData?.linkChecks ?? cloudData?.link_checks),
            references: sanitizeReferences(
              cloudData?.references ?? cloudData?.sources ?? cloudData?.links
            ),
            auditedAt:
              safeToString(cloudData?.auditedAt ?? cloudData?.audited_at).trim() ||
              new Date().toISOString(),
          },
        };
      }
    } else {
      const errJson = await cloudRes.json().catch(() => ({}));
      return {
        verifiedAnswer: originalDraftForUi,
        audit: {
          status: 'unverified',
          agentName: VERTEX_AUDITOR_CONFIG.agentName,
          transport: bridgeErrorReason ? 'local-bridge' : 'none',
          originalDraft: originalDraftForUi,
          errorReason:
            bridgeErrorReason ||
            safeToString(errJson?.error).trim() ||
            `Auditor Bridge (${bridgeBase}) is unreachable and Cloud Run auto-audit is unavailable.`,
          auditedAt: new Date().toISOString(),
        },
      };
    }
  } catch {
    // Fall through to graceful unverified metadata
  } finally {
    if (cloudTimer) clearTimeout(cloudTimer);
  }

  // 4. Unreachable & no temporary GCP token configured: gracefully keep draft
  return {
    verifiedAnswer: originalDraftForUi,
    audit: {
      status: 'unverified',
      agentName: VERTEX_AUDITOR_CONFIG.agentName,
      transport: bridgeErrorReason ? 'local-bridge' : 'none',
      originalDraft: originalDraftForUi,
      errorReason:
        bridgeErrorReason ||
        `Auditor Bridge (${bridgeBase}) is unreachable, Cloud Run auto-audit is unavailable, and no temporary GCP OAuth Access Token is configured in Settings.`,
      auditedAt: new Date().toISOString(),
    },
  };
}
