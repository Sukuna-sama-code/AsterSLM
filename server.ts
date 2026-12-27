import express from 'express';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI } from '@google/genai';
import {
  ASTER_SYSTEM_PROMPT,
  AUDITOR_CLEAN_STYLE_DIRECTIVE,
  cleanAsterText,
  cleanAuditReportText,
} from './src/services/textCleaner.ts';

dotenv.config();

function getServerGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'YOUR_GEMINI_API_KEY' || apiKey.length < 10) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json({ limit: '10mb' }));

const DEFAULT_AUDITOR_BRIDGE_URL = 'https://llm-auditor-bridge-819900092087.us-east1.run.app';

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    engine: 'Aster v3.0 Full-Stack Engine',
    port: PORT,
    defaultBridgeUrl: DEFAULT_AUDITOR_BRIDGE_URL,
  });
});

// Live web search helper for real-time web references
async function performLiveWebSearch(query: string): Promise<Array<{
  kind: 'web';
  title: string;
  url: string;
  snippet: string;
  evidence_type: 'search_excerpt';
  fetched_at: string;
}>> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const html = await res.text();
    const items: Array<{
      kind: 'web';
      title: string;
      url: string;
      snippet: string;
      evidence_type: 'search_excerpt';
      fetched_at: string;
    }> = [];
    const parts = html.split('<div class="result ');
    for (let i = 1; i < parts.length && items.length < 5; i++) {
      const chunk = parts[i];
      const linkMatch = chunk.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      const snipMatch = chunk.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
      if (linkMatch) {
        let rawUrl = linkMatch[1];
        if (rawUrl.includes('uddg=')) {
          const u = rawUrl.match(/uddg=([^&]+)/);
          if (u) rawUrl = decodeURIComponent(u[1]);
        }
        if (rawUrl.startsWith('//duckduckgo.com/l/?uddg=')) {
          const u = rawUrl.match(/uddg=([^&]+)/);
          if (u) rawUrl = decodeURIComponent(u[1]);
        }
        const title = linkMatch[2].replace(/<[^>]+>/g, '').trim();
        const snippet = snipMatch ? snipMatch[1].replace(/<[^>]+>/g, '').trim() : '';
        if (rawUrl && title) {
          items.push({
            kind: 'web',
            title,
            url: rawUrl,
            snippet: snippet || `Verified web source for ${query}`,
            evidence_type: 'search_excerpt',
            fetched_at: new Date().toISOString(),
          });
        }
      }
    }
    return items;
  } catch (err: any) {
    console.warn('Web search lookup failed:', err?.message || err);
    return [];
  }
}

// =========================================================================
// Vertex AI Configuration (Preview Draft + ADK LLM Auditor llm-auditor-30982)
// =========================================================================
const VERTEX_PROJECT_ID = 'project-112821b2-38f8-428e-a2a';
const VERTEX_LOCATION = 'us-east1';
const VERTEX_REASONING_ENGINE_ID = '7365486557471440896';
const VERTEX_AGENT_NAME = 'llm-auditor-30982';
const VERTEX_USER_ID = 'aster-local-user';

const VERTEX_GEMINI_DRAFT_URL = `https://${VERTEX_LOCATION}-aiplatform.googleapis.com/v1/projects/${VERTEX_PROJECT_ID}/locations/${VERTEX_LOCATION}/publishers/google/models/gemini-2.5-flash:generateContent`;
const VERTEX_QUERY_URL = `https://${VERTEX_LOCATION}-aiplatform.googleapis.com/v1/projects/${VERTEX_PROJECT_ID}/locations/${VERTEX_LOCATION}/reasoningEngines/${VERTEX_REASONING_ENGINE_ID}:query`;
const VERTEX_STREAM_QUERY_URL = `https://${VERTEX_LOCATION}-aiplatform.googleapis.com/v1/projects/${VERTEX_PROJECT_ID}/locations/${VERTEX_LOCATION}/reasoningEngines/${VERTEX_REASONING_ENGINE_ID}:streamQuery?alt=sse`;

function extractGcpAccessToken(req: express.Request): string {
  // Always read from JSON body first because Cloud Run's proxy overwrites req.headers.authorization
  // with an internal OIDC token on hosted requests.
  const bodyToken =
    typeof req.body?.gcpAccessToken === 'string'
      ? req.body.gcpAccessToken
      : typeof req.body?.accessToken === 'string'
      ? req.body.accessToken
      : '';
  const cleanedBodyToken = bodyToken.trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
  if (cleanedBodyToken) return cleanedBodyToken;
  return '';
}

// Server-side Gemini API draft route (POST /api/gemini-draft) using process.env.GEMINI_API_KEY
// via the @google/genai Interactions API when local Ollama (127.0.0.1:11434) is unreachable.
// Gracefully returns { ok: false, skipped: true } when no valid key is present so Online Verified
// Mode seamlessly proceeds directly to the Cloud Run Auditor Bridge.
app.post('/api/gemini-draft', async (req, res) => {
  try {
    const { message, history = [], systemInstruction, context } = req.body || {};
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ ok: false, error: 'Message is required' });
    }

    const ai = getServerGeminiClient();
    if (!ai) {
      return res.json({
        ok: false,
        skipped: true,
        reply: '',
        model: '',
        reason: 'GEMINI_API_KEY is not configured on this server.',
      });
    }

    const fullInstruction = [
      ASTER_SYSTEM_PROMPT,
      'Answer the user question directly, accurately, and concisely in plain English. ' +
        'For natural-language math requests, state the exact result clearly in the first sentence.',
      systemInstruction ? `Additional user instructions: ${String(systemInstruction).trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const promptSections: string[] = [];
    if (context && typeof context === 'string' && context.trim()) {
      promptSections.push(`Reference context from local documents:\n${context.trim()}`);
    }
    const recent = Array.isArray(history)
      ? (history as Array<{ role?: string; content?: string }>).slice(-8)
      : [];
    if (recent.length > 0) {
      const transcript = recent
        .filter((h) => h && typeof h.content === 'string' && h.content.trim())
        .map((h) => `${h.role === 'user' ? 'User' : 'Aster'}: ${String(h.content).trim().slice(0, 1500)}`)
        .join('\n');
      if (transcript) {
        promptSections.push(`Recent conversation:\n${transcript}`);
      }
    }
    promptSections.push(`User question: ${message.trim()}`);

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptSections.join('\n\n'),
      system_instruction: fullInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const rawText = typeof interaction.output_text === 'string' ? interaction.output_text.trim() : '';
    const cleaned = cleanAsterText(rawText);
    if (!cleaned) {
      return res.json({
        ok: false,
        skipped: true,
        reply: '',
        model: '',
        reason: 'Gemini draft returned empty text.',
      });
    }

    return res.json({
      ok: true,
      reply: cleaned,
      model: 'gemini-helium (Cloud Draft)',
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.warn('Gemini API draft skipped:', err?.message || err);
    return res.json({
      ok: false,
      skipped: true,
      reply: '',
      model: '',
      reason: err?.message || 'Gemini draft unavailable.',
    });
  }
});

// Server-side Cloud Preview Draft route using Vertex AI REST (gemini-2.5-flash:generateContent)
// with the user's temporary GCP OAuth Bearer token. Gracefully returns { ok: false, skipped: true }
// instead of 401 so Online Verified Mode always continues to llm-auditor-30982.
app.post('/api/chat', async (req, res) => {
  try {
    const { message, history = [], systemInstruction, context, webLookup = false } = req.body || {};
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ ok: false, error: 'Message is required' });
    }

    const accessToken = extractGcpAccessToken(req);
    if (!accessToken) {
      return res.json({
        ok: false,
        skipped: true,
        reply: '',
        model: '',
        webSources: [],
        reason: 'No temporary GCP OAuth token provided for Vertex AI preview draft.',
      });
    }

    const fullInstruction = [
      ASTER_SYSTEM_PROMPT,
      'Keep your answer concise, factual, and directly focused on the user question. ' +
        'For natural-language math requests, state the exact result clearly in the first sentence.',
      systemInstruction ? `Additional user instructions: ${String(systemInstruction).trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    let webSources: Array<{
      kind: 'web';
      title: string;
      url: string;
      snippet: string;
      evidence_type: 'search_excerpt';
      fetched_at: string;
    }> = [];

    if (webLookup) {
      webSources = await performLiveWebSearch(message);
    }

    const promptSections: string[] = [];
    if (context && typeof context === 'string' && context.trim()) {
      promptSections.push(`Reference context from local documents:\n${context.trim()}`);
    }
    if (webSources.length > 0) {
      const webSummary = webSources
        .map(
          (s, idx) =>
            `[Source ${idx + 1}] Title: ${s.title}\nURL: ${s.url}\nExcerpt: ${s.snippet}`
        )
        .join('\n\n');
      promptSections.push(`Retrieved web references:\n${webSummary}`);
    }

    const recent = Array.isArray(history)
      ? (history as Array<{ role: string; content: string }>).slice(-8)
      : [];
    if (recent.length > 0) {
      const transcript = recent
        .filter((h) => h && typeof h.content === 'string' && h.content.trim())
        .map((h) => `${h.role === 'user' ? 'User' : 'Aster'}: ${h.content.trim()}`)
        .join('\n');
      if (transcript) {
        promptSections.push(`Recent conversation:\n${transcript}`);
      }
    }

    promptSections.push(`User question: ${message.trim()}`);
    const combinedInput = promptSections.join('\n\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300000);
    const vertexRes = await fetch(VERTEX_GEMINI_DRAFT_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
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

    if (!vertexRes.ok) {
      const errSnippet = (await vertexRes.text().catch(() => '')).slice(0, 180);
      return res.json({
        ok: false,
        skipped: true,
        reply: '',
        model: '',
        webSources,
        reason: `Vertex AI preview draft skipped (HTTP ${vertexRes.status}): ${errSnippet || vertexRes.statusText}`,
      });
    }

    const vertexData = (await vertexRes.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const parts = vertexData?.candidates?.[0]?.content?.parts || [];
    const generatedText = parts
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text || '')
      .join('')
      .trim();

    if (!generatedText) {
      return res.json({
        ok: false,
        skipped: true,
        reply: '',
        model: '',
        webSources,
        reason: 'Vertex AI preview draft returned empty content.',
      });
    }

    const plainText = cleanAsterText(generatedText);
    const chosenModel =
      webLookup && webSources.length > 0
        ? 'gemini-2.5-flash (Vertex Preview Draft · Web)'
        : 'gemini-2.5-flash (Vertex Preview Draft)';

    return res.json({
      ok: true,
      success: true,
      reply: plainText,
      model: chosenModel,
      webSources,
    });
  } catch (error: unknown) {
    const err = error as Error;
    console.warn('Vertex preview draft skipped:', err?.message || err);
    return res.json({
      ok: false,
      skipped: true,
      reply: '',
      model: '',
      webSources: [],
      reason: err?.message || 'Vertex AI preview draft unavailable.',
    });
  }
});

function isPrivateOrRestrictedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe8') ||
      lower.startsWith('fe9') ||
      lower.startsWith('fea') ||
      lower.startsWith('feb') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:169.254.') ||
      lower.startsWith('::ffff:192.168.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function validatePublicUrl(rawUrl: string): Promise<{ safe: boolean; reason?: string }> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { safe: false, reason: 'Unsupported URL scheme' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return { safe: false, reason: 'Internal or localhost hostname blocked' };
    }
    if (net.isIP(host)) {
      if (isPrivateOrRestrictedIp(host)) {
        return { safe: false, reason: 'Private or loopback IP blocked' };
      }
      return { safe: true };
    }
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      return { safe: false, reason: 'DNS resolution returned no records' };
    }
    for (const rec of records) {
      if (isPrivateOrRestrictedIp(rec.address)) {
        return { safe: false, reason: 'Resolved to private or internal IP address' };
      }
    }
    return { safe: true };
  } catch (err: any) {
    if (err?.code === 'ENOTFOUND' || err?.code === 'EAI_NONAME') {
      return { safe: false, reason: 'Domain does not exist (DNS lookup failed)' };
    }
    return { safe: false, reason: err?.message || 'Invalid URL' };
  }
}

async function checkPublicUrl(rawUrl: string): Promise<{
  url: string;
  ok: boolean;
  status: number | null;
  title?: string;
  error?: string;
}> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 3; hop++) {
    const check = await validatePublicUrl(currentUrl);
    if (!check.safe) {
      return { url: rawUrl, ok: false, status: null, error: check.reason };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Aster-Auditor-LinkCheck/3.0',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });
      clearTimeout(timer);

      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (loc) {
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }
      }

      let title = '';
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('xhtml')) {
        const reader = resp.body?.getReader();
        let htmlSnippet = '';
        if (reader) {
          const decoder = new TextDecoder();
          let bytesRead = 0;
          while (bytesRead < 65536) {
            const { value, done } = await reader.read();
            if (done || !value) break;
            bytesRead += value.byteLength;
            htmlSnippet += decoder.decode(value, { stream: true });
            if (htmlSnippet.toLowerCase().includes('</title>')) break;
          }
          reader.cancel().catch(() => {});
        }
        const tMatch = htmlSnippet.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (tMatch) {
          title = tMatch[1]
            .replace(/\s+/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .trim()
            .slice(0, 160);
        }
      }

      return {
        url: rawUrl,
        ok: resp.status >= 200 && resp.status < 400,
        status: resp.status,
        title,
        error: resp.status >= 400 ? `HTTP ${resp.status} ${resp.statusText}` : undefined,
      };
    } catch (err: any) {
      return {
        url: rawUrl,
        ok: false,
        status: null,
        error: err?.name === 'AbortError' ? 'Request timed out (5s)' : err?.message || 'Unreachable',
      };
    }
  }
  return { url: rawUrl, ok: false, status: null, error: 'Too many redirects' };
}

app.post('/api/check-links', async (req, res) => {
  try {
    const urls = Array.isArray(req.body?.urls)
      ? req.body.urls.filter((u: unknown): u is string => typeof u === 'string').slice(0, 10)
      : [];
    const results = await Promise.all(urls.map((u: string) => checkPublicUrl(u)));
    res.json({ ok: true, results });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || 'Link check failed', results: [] });
  }
});

function parseServerAdkSse(rawSse: string) {
  const events: Array<Record<string, any>> = [];
  for (const rawLine of rawSse.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('data:')) line = line.slice(5).trim();
    if (!line || line === '[DONE]') continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') events.push(parsed);
    } catch {
      // skip non-JSON lines
    }
  }

  const criticParts: string[] = [];
  const reviserParts: string[] = [];
  const ordered: Array<{ author: string; text: string }> = [];
  const references: Array<{ title: string; url: string }> = [];
  const seenUrls = new Set<string>();

  for (const ev of events) {
    const author = String(ev.author || '').trim().toLowerCase();
    const gm = ev.grounding_metadata || ev.groundingMetadata;
    const chunks = gm?.grounding_chunks || gm?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        const uri = ch?.web?.uri;
        if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
          seenUrls.add(uri);
          references.push({ title: ch.web.title || uri, url: uri });
        }
      }
    }

    let text = '';
    if (Array.isArray(ev.content?.parts)) {
      text = ev.content.parts
        .filter((p: any) => p && typeof p.text === 'string' && !p.thought)
        .map((p: any) => p.text)
        .join('')
        .trim();
    } else {
      const candidate =
        ev.revised_answer ||
        ev.verified_answer ||
        ev.answer ||
        (typeof ev.output === 'string' ? ev.output : '') ||
        ev.text ||
        '';
      if (typeof candidate === 'string') {
        text = candidate.trim();
      }
    }
    if (!text) continue;

    ordered.push({ author, text });
    if (author.includes('critic')) criticParts.push(text);
    else if (
      author.includes('reviser') ||
      author.includes('revise') ||
      typeof ev.revised_answer === 'string' ||
      typeof ev.verified_answer === 'string'
    ) {
      reviserParts.push(text);
    }
  }

  let auditReport = criticParts.join('\n\n').trim();
  let verifiedAnswer = reviserParts.join('\n\n').trim();
  if (!auditReport && ordered.length > 0) auditReport = ordered[0].text;
  if (!verifiedAnswer && ordered.length > 0) verifiedAnswer = ordered[ordered.length - 1].text;

  const urlMatches = auditReport.match(/https?:\/\/[^\s<>'"`\]\)]+/gi) || [];
  for (const raw of urlMatches) {
    const cleaned = raw.replace(/[.,;:!?'"\)\]\}]+$/, '');
    if (cleaned && !seenUrls.has(cleaned)) {
      seenUrls.add(cleaned);
      try {
        references.push({ title: new URL(cleaned).hostname, url: cleaned });
      } catch {
        // ignore invalid URL
      }
    }
  }

  return { auditReport, verifiedAnswer, references: references.slice(0, 12) };
}

app.post('/api/vertex-audit', async (req, res) => {
  try {
    const cleanToken = extractGcpAccessToken(req);
    if (!cleanToken || cleanToken.length < 10) {
      return res.status(401).json({
        ok: false,
        error: 'Missing or invalid gcpAccessToken in JSON request body.',
      });
    }
    const authHeader = `Bearer ${cleanToken}`;

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const draft = typeof req.body?.draft === 'string' ? req.body.draft.trim() : '';
    let sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';

    if (!question) {
      return res.status(400).json({ ok: false, error: 'Question is required.' });
    }

    const rawCleanDraft = cleanAsterText(draft);
    const hasRealDraft =
      Boolean(rawCleanDraft) &&
      !/local ollama runtime|not currently running|not reachable/i.test(rawCleanDraft);
    const effectiveDraft = hasRealDraft
      ? rawCleanDraft
      : `Provide a direct, accurate, web-verified answer to: ${question}`;

    // Run live URL pre-check if not already provided
    let linkChecks = Array.isArray(req.body?.linkChecks) ? req.body.linkChecks : null;
    if (!linkChecks) {
      if (hasRealDraft) {
        const extracted = Array.from(
          new Set<string>(
            (effectiveDraft.match(/https?:\/\/[^\s<>'"`\]\)]+/gi) || []).map((u) =>
              u.replace(/[.,;:!?'"\)\]\}]+$/, '')
            )
          )
        ).slice(0, 10);
        linkChecks = await Promise.all(extracted.map((u) => checkPublicUrl(u)));
      } else {
        linkChecks = [];
      }
    }

    let structuredPrompt = `User Question: ${question}\n\nDraft LLM Answer: ${effectiveDraft}`;
    if (linkChecks.length > 0) {
      const summaryLines = ['\n\n[Automated Link Check Summary]'];
      for (const item of linkChecks) {
        if (item.ok) {
          const titlePart = item.title ? ` | Page Title: "${item.title}"` : '';
          summaryLines.push(`- ${item.url} -> REACHABLE (HTTP ${item.status}${titlePart})`);
        } else {
          const st = item.status ? `HTTP ${item.status}` : 'UNREACHABLE';
          const errPart = item.error ? ` (${item.error})` : '';
          summaryLines.push(`- ${item.url} -> BROKEN / DEAD (${st}${errPart})`);
        }
      }
      summaryLines.push(
        'Instruction: Verify all factual claims and replace any broken, 404, unreachable, or hallucinated links with verified working official URLs.'
      );
      structuredPrompt += summaryLines.join('\n');
    }
    structuredPrompt += `\n\n[${AUDITOR_CLEAN_STYLE_DIRECTIVE}]`;

    const createSession = async (): Promise<string> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300000);
      try {
        const sRes = await fetch(VERTEX_QUERY_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            class_method: 'async_create_session',
            input: { user_id: VERTEX_USER_ID },
          }),
        });
        if (!sRes.ok) {
          const txt = await sRes.text().catch(() => '');
          throw new Error(
            `Vertex AI session creation failed (HTTP ${sRes.status}): ${txt.slice(0, 200)}`
          );
        }
        const sData = await sRes.json();
        const id = String(sData?.output?.id || sData?.id || '');
        if (!id) throw new Error('Vertex AI did not return a session ID.');
        return id;
      } finally {
        clearTimeout(timer);
      }
    };

    if (!sessionId) {
      sessionId = await createSession();
    }

    const executeStream = async (sid: string): Promise<{ res: Response; rawSse: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300000);
      try {
        const resStream = await fetch(VERTEX_STREAM_QUERY_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            class_method: 'async_stream_query',
            input: {
              user_id: VERTEX_USER_ID,
              session_id: sid,
              message: structuredPrompt,
            },
          }),
        });
        const rawSse = await resStream.text().catch(() => '');
        return { res: resStream, rawSse };
      } finally {
        clearTimeout(timer);
      }
    };

    let streamAttempt = await executeStream(sessionId);
    if (streamAttempt.res.status === 400 || streamAttempt.res.status === 404) {
      sessionId = await createSession();
      streamAttempt = await executeStream(sessionId);
    }

    if (!streamAttempt.res.ok) {
      return res.status(streamAttempt.res.status).json({
        ok: false,
        error: `Vertex AI streamQuery failed (HTTP ${streamAttempt.res.status}): ${streamAttempt.rawSse.slice(0, 220)}`,
      });
    }

    const parsed = parseServerAdkSse(streamAttempt.rawSse);

    res.json({
      ok: true,
      agentName: VERTEX_AGENT_NAME,
      transport: 'preview-proxy',
      sessionId,
      originalDraft: hasRealDraft ? effectiveDraft : '',
      verifiedAnswer: cleanAsterText(parsed.verifiedAnswer || parsed.auditReport || effectiveDraft),
      auditReport: cleanAuditReportText(parsed.auditReport),
      linkChecks,
      references: parsed.references,
      auditedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(502).json({
      ok: false,
      error: err?.message || 'Vertex AI audit request failed.',
    });
  }
});

// =========================================================================
// Cloud Run Built-In Metadata Token & Automatic Public Auditor Route
// POST /api/cloud-audit — lets external visitors on the published Cloud Run
// URL use Vertex AI gemini-2.5-flash + llm-auditor-30982 with zero setup.
// =========================================================================
const CLOUD_RUN_METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

let cachedCloudMetadataToken: { token: string; expiresAt: number } | null = null;

async function fetchCloudRunMetadataToken(forceRefresh = false): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedCloudMetadataToken && now < cachedCloudMetadataToken.expiresAt) {
    return cachedCloudMetadataToken.token;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const metaRes = await fetch(CLOUD_RUN_METADATA_TOKEN_URL, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'Metadata-Flavor': 'Google',
      },
    });
    if (!metaRes.ok) {
      throw new Error(`Cloud Run metadata token request failed (HTTP ${metaRes.status}).`);
    }
    const metaJson = (await metaRes.json()) as { access_token?: string; expires_in?: number };
    const token = typeof metaJson?.access_token === 'string' ? metaJson.access_token.trim() : '';
    if (!token) {
      throw new Error('Cloud Run metadata server returned an empty access token.');
    }
    const ttlSeconds = Math.max(60, Number(metaJson.expires_in || 1800) - 60);
    cachedCloudMetadataToken = {
      token,
      expiresAt: now + ttlSeconds * 1000,
    };
    return token;
  } finally {
    clearTimeout(timer);
  }
}

// Simple in-memory per-IP rate limiter for public /api/cloud-audit requests
const cloudAuditRateWindow = new Map<string, number[]>();
const CLOUD_AUDIT_MAX_PER_MIN = 30;

function isCloudAuditRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const cutoff = now - 60000;
  const recent = (cloudAuditRateWindow.get(clientKey) || []).filter((t) => t > cutoff);
  if (recent.length >= CLOUD_AUDIT_MAX_PER_MIN) {
    cloudAuditRateWindow.set(clientKey, recent);
    return true;
  }
  recent.push(now);
  cloudAuditRateWindow.set(clientKey, recent);
  if (cloudAuditRateWindow.size > 500) {
    for (const [k, list] of cloudAuditRateWindow.entries()) {
      if (!list.some((t) => t > cutoff)) cloudAuditRateWindow.delete(k);
    }
  }
  return false;
}

app.post('/api/cloud-audit', async (req, res) => {
  try {
    const clientIp = String(
      (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
        req.socket.remoteAddress ||
        'unknown'
    );
    if (isCloudAuditRateLimited(clientIp)) {
      return res.status(429).json({
        ok: false,
        error: 'Rate limit exceeded for Cloud Audit. Please wait a moment and retry.',
      });
    }

    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 8000) : '';
    const incomingDraft =
      typeof req.body?.draft === 'string' ? req.body.draft.trim().slice(0, 16000) : '';
    const systemInstruction =
      typeof req.body?.systemInstruction === 'string'
        ? req.body.systemInstruction.trim().slice(0, 2000)
        : '';
    const context =
      typeof req.body?.context === 'string' ? req.body.context.trim().slice(0, 8000) : '';
    const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
    let sessionId =
      typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim().slice(0, 256) : '';

    if (!question) {
      return res.status(400).json({ ok: false, error: 'Question is required.' });
    }

    let metadataToken = '';
    try {
      metadataToken = await fetchCloudRunMetadataToken();
    } catch (metaErr: any) {
      return res.status(503).json({
        ok: false,
        error: `Cloud Run metadata authentication is unavailable in this environment. Use the Cloud Run Auditor Bridge (${DEFAULT_AUDITOR_BRIDGE_URL}) or paste a temporary GCP OAuth token in Settings.`,
        detail: metaErr?.message || undefined,
      });
    }

    const authHeader = `Bearer ${metadataToken}`;

    // Step 1: Use provided real draft if present; otherwise generate a concise draft
    // via Vertex AI gemini-2.5-flash:generateContent using the Cloud Run metadata token.
    const cleanedIncomingDraft = cleanAsterText(incomingDraft);
    const hasProvidedRealDraft =
      Boolean(cleanedIncomingDraft) &&
      !/local ollama runtime|not currently running|not reachable/i.test(cleanedIncomingDraft);

    let draftText = hasProvidedRealDraft ? cleanedIncomingDraft : '';
    let generatedDraftOnCloud = false;

    if (!draftText) {
      const fullInstruction = [
        ASTER_SYSTEM_PROMPT,
        'Keep your answer concise, factual, and directly focused on the user question. ' +
          'For natural-language math requests, state the exact result clearly in the first sentence.',
        systemInstruction ? `Additional user instructions: ${systemInstruction}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const promptSections: string[] = [];
      if (context) {
        promptSections.push(`Reference context from local documents:\n${context}`);
      }
      if (history.length > 0) {
        const transcript = (history as Array<{ role?: string; content?: string }>)
          .filter((h) => h && typeof h.content === 'string' && h.content.trim())
          .map((h) => `${h.role === 'user' ? 'User' : 'Aster'}: ${String(h.content).trim().slice(0, 1500)}`)
          .join('\n');
        if (transcript) {
          promptSections.push(`Recent conversation:\n${transcript}`);
        }
      }
      promptSections.push(`User question: ${question}`);

      const draftController = new AbortController();
      const draftTimer = setTimeout(() => draftController.abort(), 300000);
      try {
        const vRes = await fetch(VERTEX_GEMINI_DRAFT_URL, {
          method: 'POST',
          signal: draftController.signal,
          headers: {
            Authorization: authHeader,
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
                parts: [{ text: promptSections.join('\n\n') }],
              },
            ],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 1024,
            },
          }),
        });
        if (vRes.ok) {
          const vData = (await vRes.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
          };
          const parts = vData?.candidates?.[0]?.content?.parts || [];
          const rawDraft = parts
            .filter((p) => p && typeof p.text === 'string' && !p.thought)
            .map((p) => p.text || '')
            .join('')
            .trim();
          const cleanedGenerated = cleanAsterText(rawDraft);
          if (cleanedGenerated) {
            draftText = cleanedGenerated;
            generatedDraftOnCloud = true;
          }
        }
      } catch {
        // Non-fatal: still proceed directly to llm-auditor-30982
      } finally {
        clearTimeout(draftTimer);
      }
    }

    const hasRealDraft = Boolean(draftText);
    const effectiveDraft = hasRealDraft
      ? draftText
      : `Provide a direct, accurate, web-verified answer to: ${question}`;

    // Step 2: Automated URL pre-check on any links present in the draft
    let linkChecks: Array<{
      url: string;
      ok: boolean;
      status: number | null;
      title?: string;
      error?: string;
    }> = [];
    if (hasRealDraft) {
      const extracted = Array.from(
        new Set<string>(
          (effectiveDraft.match(/https?:\/\/[^\s<>'"`\]\)]+/gi) || []).map((u) =>
            u.replace(/[.,;:!?'"\)\]\}]+$/, '')
          )
        )
      ).slice(0, 10);
      if (extracted.length > 0) {
        linkChecks = await Promise.all(extracted.map((u) => checkPublicUrl(u)));
      }
    }

    let structuredPrompt = `User Question: ${question}\n\nDraft LLM Answer: ${effectiveDraft}`;
    if (linkChecks.length > 0) {
      const summaryLines = ['\n\n[Automated Link Check Summary]'];
      for (const item of linkChecks) {
        if (item.ok) {
          const titlePart = item.title ? ` | Page Title: "${item.title}"` : '';
          summaryLines.push(`- ${item.url} -> REACHABLE (HTTP ${item.status}${titlePart})`);
        } else {
          const st = item.status ? `HTTP ${item.status}` : 'UNREACHABLE';
          const errPart = item.error ? ` (${item.error})` : '';
          summaryLines.push(`- ${item.url} -> BROKEN / DEAD (${st}${errPart})`);
        }
      }
      summaryLines.push(
        'Instruction: Verify all factual claims and replace any broken, 404, unreachable, or hallucinated links with verified working official URLs.'
      );
      structuredPrompt += summaryLines.join('\n');
    }
    structuredPrompt += `\n\n[${AUDITOR_CLEAN_STYLE_DIRECTIVE}]`;

    // Step 3: Run llm-auditor-30982 (:query session + :streamQuery?alt=sse)
    const createSession = async (bearerHeader: string): Promise<string> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300000);
      try {
        const sRes = await fetch(VERTEX_QUERY_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: bearerHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            class_method: 'async_create_session',
            input: { user_id: VERTEX_USER_ID },
          }),
        });
        if (!sRes.ok) {
          const txt = await sRes.text().catch(() => '');
          throw new Error(
            `Vertex AI session creation failed (HTTP ${sRes.status}): ${txt.slice(0, 200)}`
          );
        }
        const sData = await sRes.json();
        const id = String(sData?.output?.id || sData?.id || '');
        if (!id) throw new Error('Vertex AI did not return a session ID.');
        return id;
      } finally {
        clearTimeout(timer);
      }
    };

    const executeStream = async (
      sid: string,
      bearerHeader: string
    ): Promise<{ res: Response; rawSse: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 300000);
      try {
        const resStream = await fetch(VERTEX_STREAM_QUERY_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: bearerHeader,
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({
            class_method: 'async_stream_query',
            input: {
              user_id: VERTEX_USER_ID,
              session_id: sid,
              message: structuredPrompt,
            },
          }),
        });
        const rawSse = await resStream.text().catch(() => '');
        return { res: resStream, rawSse };
      } finally {
        clearTimeout(timer);
      }
    };

    let activeAuthHeader = authHeader;
    if (!sessionId) {
      sessionId = await createSession(activeAuthHeader);
    }

    let streamAttempt = await executeStream(sessionId, activeAuthHeader);
    if (streamAttempt.res.status === 401 || streamAttempt.res.status === 403) {
      // Refresh metadata token once if cached token just rotated
      const freshToken = await fetchCloudRunMetadataToken(true);
      activeAuthHeader = `Bearer ${freshToken}`;
      sessionId = await createSession(activeAuthHeader);
      streamAttempt = await executeStream(sessionId, activeAuthHeader);
    } else if (streamAttempt.res.status === 400 || streamAttempt.res.status === 404) {
      sessionId = await createSession(activeAuthHeader);
      streamAttempt = await executeStream(sessionId, activeAuthHeader);
    }

    if (!streamAttempt.res.ok) {
      return res.status(streamAttempt.res.status).json({
        ok: false,
        error: `Vertex AI Cloud Audit failed (HTTP ${streamAttempt.res.status}): ${streamAttempt.rawSse.slice(0, 220)}`,
      });
    }

    const parsed = parseServerAdkSse(streamAttempt.rawSse);
    const verifiedAnswer = cleanAsterText(
      parsed.verifiedAnswer || parsed.auditReport || effectiveDraft
    );
    const auditReport = cleanAuditReportText(parsed.auditReport);
    const cleanDraftOut = hasRealDraft ? effectiveDraft : '';

    return res.json({
      ok: true,
      agentName: VERTEX_AGENT_NAME,
      transport: 'cloud-run',
      sessionId,
      draft: cleanDraftOut,
      originalDraft: cleanDraftOut,
      draftModel: generatedDraftOnCloud ? 'gemini-2.5-flash (Cloud Run Draft)' : undefined,
      verifiedAnswer,
      auditReport,
      linkChecks,
      references: parsed.references,
      auditedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return res.status(502).json({
      ok: false,
      error: err?.message || 'Cloud Run Vertex AI audit request failed.',
    });
  }
});

// Vite Middleware for development
if (process.env.NODE_ENV !== 'production') {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true, host: '0.0.0.0', port: PORT, hmr: false },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  // Serve static files in production
  app.use(express.static(path.resolve(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
  });
}

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Aster v3.0 server running on port ${PORT}`);
});
server.requestTimeout = 310000;
server.headersTimeout = 310000;
server.keepAliveTimeout = 310000;
