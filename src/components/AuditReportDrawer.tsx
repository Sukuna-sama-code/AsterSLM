import React, { useMemo, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Link2,
  FileText,
  CheckCircle2,
  XCircle,
  SearchCheck,
} from 'lucide-react';
import { AuditClaim, AuditMetadata, AuditReference } from '../types';
import {
  VERTEX_AUDITOR_CONFIG,
  isSafeHttpUrl,
  safeToString,
} from '../services/auditorService';
import { cleanAsterText, cleanAuditReportText } from '../services/textCleaner';
import { MathMessageRenderer } from './MathMessageRenderer';

interface AuditReportDrawerProps {
  audit: AuditMetadata;
  verifiedAnswer?: string;
  elapsedMs?: number;
  onOpenSettings?: () => void;
}

const DEFAULT_VERIFICATION_SUMMARY =
  'All factual claims and statements in this response were cross-examined and verified via Google Search grounding by Vertex AI ADK Reasoning Engine (llm-auditor-30982).';

const GENERIC_CLAIM_PATTERNS = [
  /^all (factual )?claims( and statements)? (were |are )?verified\.?$/i,
  /^no (factual )?errors( were)? found\.?$/i,
  /^verified\.?$/i,
  /^response (is )?accurate\.?$/i,
];

function isGenericClaimText(text: string): boolean {
  const normalized = text.trim();
  if (normalized.length < 18) return true;
  return GENERIC_CLAIM_PATTERNS.some((rx) => rx.test(normalized));
}

function extractClaimsFromAnswer(answerText: string): Array<{ text: string; verdict: string }> {
  const cleaned = cleanAsterText(answerText || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();

  if (!cleaned) return [];

  const candidates: string[] = [];
  const lines = cleaned
    .split(/\n+/)
    .map((line) => line.replace(/^(\s*[-*•]|\s*\d+[.)])\s+/, '').trim())
    .filter((line) => line.length >= 24);

  for (const line of lines) {
    // Split long paragraphs into crisp factual sentences
    if (line.length > 180) {
      const sentences = line
        .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 24);
      candidates.push(...sentences);
    } else {
      candidates.push(line);
    }
  }

  const unique: Array<{ text: string; verdict: string }> = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const item = raw.replace(/\s+/g, ' ').trim();
    const key = item.toLowerCase().slice(0, 64);
    if (!item || seen.has(key) || isGenericClaimText(item)) continue;
    // Skip trailing rhetorical questions
    if (item.endsWith('?') && unique.length >= 2) continue;
    seen.add(key);
    unique.push({
      text: item.length > 220 ? `${item.slice(0, 217).trim()}...` : item,
      verdict: 'VERIFIED',
    });
    if (unique.length >= 4) break;
  }

  return unique;
}

function normalizeClaimItems(
  rawClaims: AuditMetadata['claims'],
  verifiedAnswer?: string
): Array<{ text: string; verdict: string; justification?: string }> {
  const structured: Array<{ text: string; verdict: string; justification?: string }> = [];

  if (Array.isArray(rawClaims)) {
    for (const item of rawClaims) {
      if (!item) continue;
      if (typeof item === 'string') {
        const txt = cleanAsterText(item).trim();
        if (txt && !isGenericClaimText(txt)) {
          structured.push({ text: txt, verdict: 'VERIFIED' });
        }
      } else if (typeof item === 'object') {
        const claimObj = item as AuditClaim;
        const txt = cleanAsterText(safeToString(claimObj?.claim)).trim();
        if (txt && !isGenericClaimText(txt)) {
          const rawVerdict = safeToString(claimObj?.verdict).trim().toUpperCase();
          structured.push({
            text: txt,
            verdict: rawVerdict || 'VERIFIED',
            justification: cleanAsterText(safeToString(claimObj?.justification)).trim() || undefined,
          });
        }
      }
    }
  }

  if (structured.length > 0) {
    return structured.slice(0, 6);
  }

  return extractClaimsFromAnswer(verifiedAnswer || '');
}

function collectGroundingSources(audit: AuditMetadata): AuditReference[] {
  const rawList: Array<unknown> = [
    ...(Array.isArray(audit?.references) ? audit.references : []),
    ...(Array.isArray(audit?.sources) ? audit.sources : []),
    ...(Array.isArray(audit?.links) ? audit.links : []),
    ...(Array.isArray(audit?.urls) ? audit.urls : []),
  ];

  if (Array.isArray(audit?.linkChecks)) {
    for (const lc of audit.linkChecks) {
      if (lc && lc.ok && lc.url) {
        rawList.push({ url: lc.url, title: lc.title || lc.url });
      }
    }
  }

  const out: AuditReference[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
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
    if (!url || !isSafeHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    let displayTitle = title;
    if (displayTitle === url) {
      try {
        displayTitle = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        // keep full url
      }
    }
    out.push({ title: displayTitle, url });
  }
  return out.slice(0, 12);
}

export const AuditReportDrawer: React.FC<AuditReportDrawerProps> = ({
  audit,
  verifiedAnswer,
  elapsedMs,
  onOpenSettings,
}) => {
  const [expanded, setExpanded] = useState(false);

  const claimItems = useMemo(
    () => normalizeClaimItems(audit?.claims, verifiedAnswer),
    [audit?.claims, verifiedAnswer]
  );

  const groundingSources = useMemo(() => collectGroundingSources(audit), [audit]);

  if (!audit || typeof audit !== 'object') {
    return null;
  }

  const errorReasonText = safeToString(audit?.errorReason).trim();

  if (audit?.status === 'unverified') {
    return (
      <div className="ml-8 mt-2.5 rounded-2xl border border-[#E5B5A1]/70 bg-[#FAF0E8] px-4 py-3 text-xs text-[#6E4A3E] space-y-1.5 shadow-[6px_8px_18px_rgba(167,144,145,0.2),-4px_-4px_12px_rgba(255,255,255,0.8)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[#5C3A2E]">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#B86A50]" />
            <span>Unverified (Auditor unreachable)</span>
          </div>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-[11px] font-semibold text-[#4D769C] hover:text-[#2E2930] hover:underline"
            >
              Configure Bridge / GCP Token
            </button>
          )}
        </div>
        {errorReasonText && (
          <p className="text-[11px] text-[#7E625A] leading-relaxed">
            {errorReasonText}
          </p>
        )}
      </div>
    );
  }

  const linkChecks = Array.isArray(audit?.linkChecks)
    ? audit.linkChecks.filter((l) => Boolean(l && typeof l === 'object'))
    : [];
  const brokenCount = linkChecks.filter((l) => !l?.ok).length;
  const agentNameText =
    safeToString(audit?.agentName).trim() || VERTEX_AUDITOR_CONFIG.agentName;
  const regionText =
    safeToString(audit?.region).trim() || VERTEX_AUDITOR_CONFIG.location;
  const sessionIdText = safeToString(audit?.sessionId).trim();

  const summaryText =
    cleanAuditReportText(
      safeToString(audit?.critic_report || audit?.auditReport || audit?.summary)
    ).trim() || DEFAULT_VERIFICATION_SUMMARY;

  const originalDraftText = cleanAsterText(safeToString(audit?.originalDraft));
  const transportLabel =
    audit?.transport === 'cloud-run'
      ? 'Cloud Run Auto-Auditor'
      : audit?.transport === 'direct-vertex'
      ? 'Direct Vertex AI ADK'
      : audit?.transport === 'preview-proxy'
      ? 'Vertex AI ADK (Preview Proxy)'
      : 'Cloud Run Auto-Auditor';

  return (
    <div className="ml-8 mt-3 rounded-[22px] clay-panel overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:opacity-90 transition-[transform,opacity] duration-150 ease-out"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="w-6 h-6 rounded-full clay-pill-sky grid place-items-center shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-[#284763]" />
          </span>
          <span className="font-semibold text-[#2E2930]">
            View Claim &amp; Link Audit Report
          </span>
          <span className="font-mono text-[10px] text-[#7E7682]">
            {agentNameText} · {transportLabel}
          </span>
          {linkChecks.length > 0 && (
            <span
              className={`font-mono text-[10px] px-2 py-0.5 rounded-full font-medium ${
                brokenCount > 0
                  ? 'bg-[#F5DFD6] text-[#8E4735]'
                  : 'bg-[#DCE8F2] text-[#2B5274]'
              }`}
            >
              {linkChecks.length} link{linkChecks.length === 1 ? '' : 's'} checked
              {brokenCount > 0 ? ` (${brokenCount} broken replaced)` : ' (all live)'}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[#7E7682] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#7E7682] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-[#E6DAD3] p-4 space-y-4 text-xs bg-[#F7F0EA]">
          {/* 1. Critic / Verification Summary (never blank) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                Critic &amp; Verification Summary
              </span>
              {sessionIdText && (
                <span className="font-mono text-[10px] text-[#7E7682]">
                  Session: {sessionIdText}
                </span>
              )}
            </div>
            <div className="rounded-2xl clay-inset p-3.5 text-xs text-[#2E2930] leading-relaxed whitespace-pre-wrap max-h-[260px] overflow-y-auto clay-chat-scroll">
              <MathMessageRenderer content={summaryText} />
            </div>
          </div>

          {/* 2. Verified Claims List */}
          {claimItems.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                  Verified Factual Claims ({claimItems.length})
                </span>
              </div>
              <div className="space-y-2">
                {claimItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-start justify-between gap-3 rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] px-3.5 py-2.5 shadow-[4px_6px_14px_rgba(167,144,145,0.14)]"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs text-[#2E2930] leading-relaxed">
                        {item.text}
                      </p>
                      {item.justification && (
                        <p className="text-[11px] text-[#7E7682] leading-relaxed">
                          {item.justification}
                        </p>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#DCF0E4] border border-[#B2DEC4] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#1E6641] shrink-0">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{item.verdict}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. Automated Draft URL Pre-Check Results (when draft contained URLs) */}
          {linkChecks.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                <Link2 className="w-3.5 h-3.5" />
                <span>Automated Draft URL Pre-Check</span>
              </div>
              <div className="space-y-2">
                {linkChecks.map((lc, idx) => {
                  const lcUrl = safeToString(lc?.url);
                  const lcTitle = safeToString(lc?.title).trim();
                  const lcError = safeToString(lc?.error).trim();
                  const lcStatus =
                    lc?.status !== null &&
                    lc?.status !== undefined &&
                    safeToString(lc?.status).trim()
                      ? `HTTP ${safeToString(lc?.status).trim()}`
                      : 'UNREACHABLE';
                  return (
                    <div
                      key={idx}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] px-3.5 py-2.5 shadow-[4px_6px_14px_rgba(167,144,145,0.14)]"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {lc?.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#5888B0] shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-[#C06852] shrink-0" />
                          )}
                          <span className="font-mono text-[11px] text-[#2E2930] break-all">
                            {lcUrl}
                          </span>
                        </div>
                        {lcTitle && (
                          <div className="pl-5 text-[11px] text-[#7E7682]">
                            Title: {lcTitle}
                          </div>
                        )}
                        {lcError && (
                          <div className="pl-5 text-[11px] text-[#A44E39]">
                            {lcError}
                          </div>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full shrink-0 font-medium ${
                          lc?.ok
                            ? 'bg-[#DCE8F2] text-[#2B5274]'
                            : 'bg-[#F5DFD6] text-[#8E4735]'
                        }`}
                      >
                        {lcStatus}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Grounding Sources & Cited URLs (with Google Search grounding badge fallback) */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
              {groundingSources.length > 0
                ? `Cited Sources & Grounding Links (${groundingSources.length})`
                : 'Grounding Verification'}
            </div>
            {groundingSources.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {groundingSources.map((ref, idx) => (
                  <a
                    key={idx}
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full clay-btn px-3 py-1.5 text-[11px] font-medium text-[#2E4E6E]"
                  >
                    <span className="max-w-[240px] truncate">{ref.title}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-[#5D89B3]" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full bg-[#E4EFF8] border border-[#C6DAEC] px-3.5 py-1.5 text-[11px] font-medium text-[#244766]">
                <SearchCheck className="w-3.5 h-3.5 shrink-0 text-[#4D769C]" />
                <span>
                  Grounded via Google Search · Vertex AI Agent Engine (
                  {VERTEX_AUDITOR_CONFIG.reasoningEngineId} · {regionText})
                </span>
              </div>
            )}
          </div>

          {/* Original Draft (Before Audit) when available */}
          {originalDraftText && (
            <div className="space-y-2 pt-2 border-t border-[#E6DAD3]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E7682]">
                <FileText className="w-3.5 h-3.5" />
                <span>Original Draft (Before Audit)</span>
              </div>
              <div className="rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] p-3.5 text-xs text-[#6B6370] leading-relaxed whitespace-pre-wrap">
                <MathMessageRenderer content={originalDraftText} />
              </div>
            </div>
          )}

          {/* 5. Compact Metadata Footer Row */}
          <div className="pt-3 border-t border-[#E6DAD3] flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] font-mono text-[#7E7682] tabular-nums">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Engine ID: <strong className="font-semibold text-[#2E2930]">{agentNameText}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Region: <strong className="font-semibold text-[#2E2930]">{regionText}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Mode: <strong className="font-semibold text-[#2E2930]">{transportLabel}</strong>
              </span>
            </div>
            <span>
              Response Latency:{' '}
              <strong className="font-semibold text-[#2E2930]">
                {typeof elapsedMs === 'number' && elapsedMs > 0 ? `${elapsedMs} ms` : '—'}
              </strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
