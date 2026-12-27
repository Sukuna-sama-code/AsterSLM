import express from 'express';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json({ limit: '10mb' }));

const DEFAULT_AUDITOR_URL = 'https://asterslm-auditor.onrender.com';

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    engine: 'Aster v3.0 Full-Stack Engine',
    port: PORT,
    defaultAuditorUrl: DEFAULT_AUDITOR_URL,
  });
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
  } catch (err: unknown) {
    const e = err as { code?: string; message?: string };
    if (e?.code === 'ENOTFOUND' || e?.code === 'EAI_NONAME') {
      return { safe: false, reason: 'Domain does not exist (DNS lookup failed)' };
    }
    return { safe: false, reason: e?.message || 'Invalid URL' };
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
    } catch (err: unknown) {
      const e = err as { name?: string; message?: string };
      return {
        url: rawUrl,
        ok: false,
        status: null,
        error: e?.name === 'AbortError' ? 'Request timed out (5s)' : e?.message || 'Unreachable',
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
  } catch (err: unknown) {
    const e = err as { message?: string };
    res.status(500).json({ ok: false, error: e?.message || 'Link check failed', results: [] });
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
server.requestTimeout = 120000;
server.headersTimeout = 120000;
server.keepAliveTimeout = 120000;
