import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  AlertTriangle,
  SearchCheck,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { AuditClaim, AuditMetadata, AuditReference, DraftAuditResult } from '../types';
import {
  AUDITOR_CONFIG,
  extractReferencesFromCriticReport,
  isApologyOrFallbackText,
  isSafeHttpUrl,
  parseCriticReport,
  resolveDisplayAuditStatus,
  safeToString,
} from '../services/auditorService';
import { cleanAsterText, cleanAuditReportText } from '../services/textCleaner';
import { MathMessageRenderer } from './MathMessageRenderer';

interface AuditReportDrawerProps {
  audit: AuditMetadata;
  localDraft?: string;
  draftAudit?: DraftAuditResult;
  draftAuditPending?: boolean;
  draftAuditError?: string;
  verifiedAnswer?: string;
  elapsedMs?: number;
  onOpenSettings?: () => void;
  onRequestDraftDiff?: (forceRetry?: boolean) => void;
}

const DEFAULT_VERIFICATION_SUMMARY =
  'No detailed critic report text was returned by critic_agent for this turn.';

function getVerdictBadgeStyle(verdict: string): {
  classes: string;
  kind: 'positive' | 'negative' | 'neutral';
} {
  const lower = verdict.trim().toLowerCase();
  if (/\b(?:inaccurate|failed|fail|false|incorrect|refuted|contradicted)\b/.test(lower)) {
    return {
      classes: 'bg-[#F7E2DB] border-[#E5B5A1] text-[#8E3B2B]',
      kind: 'negative',
    };
  }
  if (
    /\b(?:not\s+applicable|n\/a|partially\s+accurate|disputed|unsupported|unverifiable|incomplete)\b/.test(
      lower
    )
  ) {
    return {
      classes: 'bg-[#F4EAE0] border-[#DFC7B4] text-[#7A5438]',
      kind: 'neutral',
    };
  }
  if (/\b(?:accurate|verified|supported|confirmed|correct|true)\b/.test(lower)) {
    return {
      classes: 'bg-[#DCF0E4] border-[#B2DEC4] text-[#1E6641]',
      kind: 'positive',
    };
  }
  return {
    classes: 'bg-[#EFE8E2] border-[#D8C9BE] text-[#5C545E]',
    kind: 'neutral',
  };
}

function normalizeCriticClaims(
  rawClaims: AuditMetadata['claims'],
  parsedFallbackClaims: AuditClaim[]
): Array<{ text: string; verdict: string; justification?: string }> {
  const sourceList: Array<string | AuditClaim> =
    Array.isArray(rawClaims) && rawClaims.length > 0 ? rawClaims : parsedFallbackClaims;

  const out: Array<{ text: string; verdict: string; justification?: string }> = [];
  const seen = new Set<string>();

  for (const item of sourceList) {
    if (!item) continue;
    let text = '';
    let verdict = '';
    let justification: string | undefined;

    if (typeof item === 'string') {
      text = cleanAsterText(item).trim();
    } else if (typeof item === 'object') {
      const claimObj = item as AuditClaim;
      text = cleanAsterText(safeToString(claimObj?.claim)).trim();
      verdict = cleanAsterText(safeToString(claimObj?.verdict)).trim();
      justification = cleanAsterText(safeToString(claimObj?.justification)).trim() || undefined;
    }

    if (!text || text.length < 8 || isApologyOrFallbackText(text)) continue;
    const key = text.toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      text,
      verdict: verdict || 'Extracted',
      justification,
    });
  }

  return out.slice(0, 12);
}

function collectGroundingSources(audit?: AuditMetadata | null): AuditReference[] {
  if (!audit || typeof audit !== 'object') return [];
  const trackBReportText = safeToString(audit?.trackBCriticReport);
  const reportTextForLinks = safeToString(audit?.critic_report || audit?.auditReport);
  const extractedTrackBRefs = trackBReportText
    ? extractReferencesFromCriticReport(trackBReportText)
    : [];
  const extractedReportRefs = reportTextForLinks
    ? extractReferencesFromCriticReport(reportTextForLinks)
    : [];

  const rawList: Array<unknown> = [
    ...(Array.isArray(audit?.references) ? audit.references : []),
    ...extractedTrackBRefs,
    ...extractedReportRefs,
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
  return out.slice(0, 16);
}

export const AuditReportDrawer: React.FC<AuditReportDrawerProps> = ({
  audit,
  localDraft,
  draftAudit,
  draftAuditPending,
  draftAuditError,
  elapsedMs,
  onOpenSettings,
  onRequestDraftDiff,
}) => {
  const [expanded, setExpanded] = useState(false);

  // Keep ref pointing to latest callback so useEffect always reads fresh msg/localDraft
  const onRequestDraftDiffRef = useRef(onRequestDraftDiff);
  onRequestDraftDiffRef.current = onRequestDraftDiff;

  const trackBCriticSource = safeToString(
    audit?.trackBCriticReport || audit?.critic_report || audit?.auditReport
  );
  const parsedFromTrackB = useMemo(
    () => parseCriticReport(trackBCriticSource),
    [trackBCriticSource]
  );

  // Backwards-compatible cached Track C audit (prefers explicit msg.draftAudit, falls back to legacy audit.diffPerformed)
  const resolvedDraftAudit = useMemo<DraftAuditResult | null>(() => {
    if (draftAudit) return draftAudit;
    if (audit?.diffPerformed) {
      return {
        criticReport: cleanAuditReportText(
          safeToString(audit?.critic_report || audit?.auditReport)
        ).trim(),
        claims: Array.isArray(audit?.claims)
          ? audit.claims.map((c) => (typeof c === 'string' ? { claim: c } : c))
          : [],
        overallVerdict: cleanAsterText(safeToString(audit?.draftOverallVerdict)).trim() || undefined,
        agreementCount: audit?.agreementCount,
        hasDraftCorrections: audit?.status === 'verified-corrected',
        diffSessionId: audit?.diffSessionId,
        auditedAt: audit?.auditedAt || '',
      };
    }
    return null;
  }, [draftAudit, audit]);

  const parsedFromDraftAudit = useMemo(
    () => parseCriticReport(safeToString(resolvedDraftAudit?.criticReport)),
    [resolvedDraftAudit?.criticReport]
  );

  const trackBClaimItems = useMemo(
    () =>
      normalizeCriticClaims(
        draftAudit ? audit?.claims : audit?.diffPerformed ? [] : audit?.claims,
        parsedFromTrackB.claims
      ),
    [draftAudit, audit?.diffPerformed, audit?.claims, parsedFromTrackB.claims]
  );

  const draftClaimItems = useMemo(
    () =>
      resolvedDraftAudit
        ? normalizeCriticClaims(resolvedDraftAudit.claims, parsedFromDraftAudit.claims)
        : [],
    [resolvedDraftAudit, parsedFromDraftAudit.claims]
  );

  const trackBOverallVerdict = useMemo(() => {
    const explicit = cleanAsterText(safeToString(audit?.overallVerdict)).trim();
    return explicit || parsedFromTrackB.overallVerdict || '';
  }, [audit?.overallVerdict, parsedFromTrackB.overallVerdict]);

  const draftOverallVerdict = useMemo(() => {
    const explicit = cleanAsterText(
      safeToString(resolvedDraftAudit?.overallVerdict || audit?.draftOverallVerdict)
    ).trim();
    return explicit || parsedFromDraftAudit.overallVerdict || '';
  }, [resolvedDraftAudit?.overallVerdict, audit?.draftOverallVerdict, parsedFromDraftAudit.overallVerdict]);

  const groundingSources = useMemo(() => collectGroundingSources(audit), [audit]);

  const originalDraftText = cleanAsterText(safeToString(localDraft || audit?.originalDraft));
  const hasCachedDraftAudit = Boolean(resolvedDraftAudit);
  const isDiffPending = Boolean(draftAuditPending || audit?.diffPending);
  const diffErrorText = safeToString(draftAuditError || audit?.diffError).trim();

  // Trigger Track C immediately whenever drawer is expanded, localDraft is non-empty,
  // and no cached draftAudit exists (nor pending / prior error) — regardless of Track B badge status.
  // Also auto-triggers if drawer was opened while Track A was still running and localDraft attaches later.
  useEffect(() => {
    if (
      expanded &&
      Boolean(originalDraftText) &&
      !hasCachedDraftAudit &&
      !isDiffPending &&
      !diffErrorText
    ) {
      onRequestDraftDiffRef.current?.(false);
    }
  }, [expanded, originalDraftText, hasCachedDraftAudit, isDiffPending, diffErrorText]);

  if (!audit || typeof audit !== 'object') {
    return null;
  }

  const errorReasonText = safeToString(audit?.errorReason).trim();

  if (audit?.status === 'unverified' && !originalDraftText) {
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
              Configure Auditor Server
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

  const effectiveStatus = resolveDisplayAuditStatus(audit);
  const isUnverifiedUnreachable = effectiveStatus === 'unverified';
  const isIncomplete = effectiveStatus === 'incomplete';
  const isUnverifiedNoSources = effectiveStatus === 'unverified-no-sources';
  const isUnverifiedCheckReport = effectiveStatus === 'unverified-check-report';
  const isGroundedVerdictMissing = effectiveStatus === 'grounded-verdict-missing';
  const isVerifiedCorrected = effectiveStatus === 'verified-corrected';

  const agreementCountRaw = resolvedDraftAudit?.agreementCount || audit?.agreementCount;
  const agreementCount =
    agreementCountRaw &&
    typeof agreementCountRaw.total === 'number' &&
    agreementCountRaw.total > 0
      ? agreementCountRaw
      : null;

  const linkChecks = Array.isArray(audit?.linkChecks)
    ? audit.linkChecks.filter((l) => Boolean(l && typeof l === 'object'))
    : [];
  const brokenCount = linkChecks.filter((l) => !l?.ok).length;
  const agentNameText = safeToString(audit?.agentName).trim() || AUDITOR_CONFIG.agentName;
  const sessionIdText = safeToString(audit?.sessionId).trim();

  const trackBSummaryText =
    cleanAuditReportText(
      safeToString(
        audit?.trackBCriticReport || audit?.critic_report || audit?.auditReport || audit?.summary
      )
    ).trim() || DEFAULT_VERIFICATION_SUMMARY;

  const draftAuditReportText = cleanAuditReportText(
    safeToString(resolvedDraftAudit?.criticReport)
  ).trim();

  const transportLabel =
    audit?.transport === 'local-bridge' ? 'Local ADK Server' : 'Render ADK Server';
  const headerVerdict = draftOverallVerdict || trackBOverallVerdict;
  const headerVerdictStyle = headerVerdict ? getVerdictBadgeStyle(headerVerdict) : null;
  const trackBOverallStyle = trackBOverallVerdict ? getVerdictBadgeStyle(trackBOverallVerdict) : null;
  const draftOverallStyle = draftOverallVerdict ? getVerdictBadgeStyle(draftOverallVerdict) : null;

  const handleToggleDrawer = () => {
    setExpanded((prev) => !prev);
  };

  return (
    <div className="ml-8 mt-3 rounded-[22px] clay-panel overflow-hidden">
      <button
        type="button"
        onClick={handleToggleDrawer}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:opacity-90 transition-[transform,opacity] duration-150 ease-out"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {isIncomplete || isUnverifiedUnreachable ? (
            <span className="w-6 h-6 rounded-full bg-[#FAF0E8] border border-[#E5B5A1] grid place-items-center shrink-0">
              <ShieldAlert className="w-3.5 h-3.5 text-[#A45C46]" />
            </span>
          ) : isUnverifiedNoSources || isUnverifiedCheckReport ? (
            <span className="w-6 h-6 rounded-full bg-[#FBF0DA] border border-[#E2C285] grid place-items-center shrink-0">
              <AlertTriangle className="w-3.5 h-3.5 text-[#B47A24]" />
            </span>
          ) : isGroundedVerdictMissing ? (
            <span className="w-6 h-6 rounded-full bg-[#EFE8E2] border border-[#D8C9BE] grid place-items-center shrink-0">
              <Link2 className="w-3.5 h-3.5 text-[#5A7A99]" />
            </span>
          ) : isVerifiedCorrected ? (
            <span className="w-6 h-6 rounded-full bg-[#D8F0EA] border border-[#9AD5C7] grid place-items-center shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-[#175B4E]" />
            </span>
          ) : (
            <span className="w-6 h-6 rounded-full bg-[#DCF0E4] border border-[#B2DEC4] grid place-items-center shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1E6641]" />
            </span>
          )}
          <span className="font-semibold text-[#2E2930]">
            View Claim &amp; Link Audit Report
          </span>
          {isUnverifiedUnreachable && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border font-semibold bg-[#FAF0E8] border-[#E5B5A1] text-[#8E4735]">
              Unverified (Auditor unreachable)
            </span>
          )}
          {isUnverifiedNoSources && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border font-semibold bg-[#FBF0DA] border-[#E2C285] text-[#7A531D]">
              Unverified · No Web Sources
            </span>
          )}
          {isUnverifiedCheckReport && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border font-semibold bg-[#FBF0DA] border-[#E2C285] text-[#7A531D]">
              Unverified · Check Report
            </span>
          )}
          {isGroundedVerdictMissing && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full border font-semibold bg-[#EFE8E2] border-[#D8C9BE] text-[#5C545E]">
              Grounded · Verdict Missing
            </span>
          )}
          {headerVerdict && headerVerdictStyle && (
            <span
              className={`font-mono text-[10px] px-2 py-0.5 rounded-full border font-semibold ${headerVerdictStyle.classes}`}
            >
              {draftOverallVerdict ? `Draft: ${draftOverallVerdict}` : `Overall: ${headerVerdict}`}
            </span>
          )}
          {agreementCount && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full font-semibold bg-[#E4ECEF] border border-[#C6D6DD] text-[#2F4E5E] tabular-nums">
              {agreementCount.accurate}/{agreementCount.total} draft claims matched
            </span>
          )}
          {isDiffPending && (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] px-2 py-0.5 rounded-full font-medium bg-[#EFE8E2] text-[#6B6370]">
              <Loader2 className="w-3 h-3 animate-spin shrink-0" />
              <span>Grading Aster&apos;s local draft...</span>
            </span>
          )}
          <span className="font-mono text-[10px] text-[#7E7682]">
            {agentNameText} · {transportLabel}
          </span>
          {groundingSources.length > 0 && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full font-medium bg-[#DCE8F2] text-[#2B5274]">
              {groundingSources.length} reference{groundingSources.length === 1 ? '' : 's'}
            </span>
          )}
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
          {isUnverifiedUnreachable && (
            <div className="rounded-2xl border border-[#E5B5A1]/70 bg-[#FAF0E8] px-3.5 py-2.5 text-[11px] text-[#6E4A3E] flex flex-wrap items-center justify-between gap-2">
              <span>{errorReasonText || 'Track B auditor server was unreachable for this turn.'}</span>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-semibold text-[#4D769C] hover:text-[#2E2930] hover:underline"
                >
                  Configure Auditor Server
                </button>
              )}
            </div>
          )}

          {/* 1. Track B Overall Verdict Banner (when parsed from critic_agent) */}
          {trackBOverallVerdict && trackBOverallStyle ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] px-3.5 py-2.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                Overall Verdict
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${trackBOverallStyle.classes}`}
              >
                {trackBOverallStyle.kind === 'positive' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                {trackBOverallStyle.kind === 'negative' && <XCircle className="w-3 h-3 shrink-0" />}
                {trackBOverallStyle.kind === 'neutral' && <AlertTriangle className="w-3 h-3 shrink-0" />}
                <span>{trackBOverallVerdict}</span>
              </span>
            </div>
          ) : null}

          {/* 2. Track B Critic Agent Verification Report (clickable Markdown links) */}
          {!isUnverifiedUnreachable && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                  Critic Agent Report (critic_agent)
                </span>
                {sessionIdText && (
                  <span className="font-mono text-[10px] text-[#7E7682]">
                    Session: {sessionIdText}
                  </span>
                )}
              </div>
              <div className="rounded-2xl clay-inset p-3.5 text-xs text-[#2E2930] leading-relaxed whitespace-pre-wrap max-h-[300px] overflow-y-auto clay-chat-scroll">
                <MathMessageRenderer content={trackBSummaryText} />
              </div>
            </div>
          )}

          {/* 3. Track B Extracted Claims & Individual Verdicts */}
          {trackBClaimItems.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                  Extracted Claims &amp; Verdicts ({trackBClaimItems.length})
                </span>
              </div>
              <div className="space-y-2">
                {trackBClaimItems.map((item, idx) => {
                  const badgeStyle = getVerdictBadgeStyle(item.verdict);
                  return (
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
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${badgeStyle.classes}`}
                      >
                        {badgeStyle.kind === 'positive' && (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        )}
                        {badgeStyle.kind === 'negative' && (
                          <XCircle className="w-3 h-3 shrink-0" />
                        )}
                        {badgeStyle.kind === 'neutral' && (
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                        )}
                        <span>{item.verdict}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Automated Draft URL Pre-Check Results (when present) */}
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

          {/* 5. Grounding Verification — clickable Markdown links from ### Reference / ### References */}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
              Grounding Verification
              {groundingSources.length > 0 ? ` (${groundingSources.length} references)` : ''}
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
                    <span className="max-w-[260px] truncate">{ref.title}</span>
                    <ExternalLink className="w-3 h-3 shrink-0 text-[#5D89B3]" />
                  </a>
                ))}
              </div>
            ) : (
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full bg-[#F4EAE0] border border-[#DFC7B4] px-3.5 py-1.5 text-[11px] font-medium text-[#7A5438]">
                <SearchCheck className="w-3.5 h-3.5 shrink-0 text-[#A45C46]" />
                <span>
                  No external reference URLs were cited under ### References in this critic report.
                </span>
              </div>
            )}
          </div>

          {/* 6. On-Demand Track C: Aster Local Draft Grading (directly above ORIGINAL LOCAL DRAFT) */}
          {(isDiffPending || diffErrorText || resolvedDraftAudit) && (
            <div className="space-y-3 pt-3 border-t border-[#E6DAD3]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                  Aster Local Draft Grading (Track C)
                </span>
                {resolvedDraftAudit?.diffSessionId && (
                  <span className="font-mono text-[10px] text-[#7E7682]">
                    Session: {resolvedDraftAudit.diffSessionId}
                  </span>
                )}
              </div>

              {isDiffPending ? (
                <div className="flex items-center gap-2.5 rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] px-3.5 py-3 text-xs text-[#5C545E] shadow-[4px_6px_14px_rgba(167,144,145,0.14)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#5D89B3] shrink-0" />
                  <span className="font-medium">Grading Aster&apos;s local draft...</span>
                </div>
              ) : diffErrorText && !resolvedDraftAudit ? (
                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#E5B5A1]/80 bg-[#FAF0E8] px-3.5 py-3 text-[11px] text-[#7A4B3C]">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#B86A50] shrink-0 mt-0.5" />
                    <span className="leading-relaxed">
                      Failed to grade Aster&apos;s local draft: {diffErrorText}
                    </span>
                  </div>
                  {onRequestDraftDiff && (
                    <button
                      type="button"
                      onClick={() => onRequestDraftDiffRef.current?.(true)}
                      className="inline-flex items-center gap-1 rounded-full clay-btn px-2.5 py-1 text-[10px] font-semibold text-[#4D6478] shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              ) : resolvedDraftAudit ? (
                <div className="space-y-3">
                  {/* Graded Verdict & Agreement Summary Bar */}
                  {(draftOverallVerdict && draftOverallStyle) || agreementCount ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5A7A99]">
                          Local Draft Verdict
                        </span>
                        {agreementCount && (
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#E4ECEF] border border-[#C6D6DD] text-[#2F4E5E] font-semibold tabular-nums">
                            Agreement: {agreementCount.accurate} / {agreementCount.total} claims accurate
                          </span>
                        )}
                      </div>
                      {draftOverallVerdict && draftOverallStyle && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${draftOverallStyle.classes}`}
                        >
                          {draftOverallStyle.kind === 'positive' && (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          )}
                          {draftOverallStyle.kind === 'negative' && (
                            <XCircle className="w-3 h-3 shrink-0" />
                          )}
                          {draftOverallStyle.kind === 'neutral' && (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          )}
                          <span>{draftOverallVerdict}</span>
                        </span>
                      )}
                    </div>
                  ) : null}

                  {/* Graded Claim-by-Claim Verdicts */}
                  {draftClaimItems.length > 0 && (
                    <div className="space-y-2">
                      {draftClaimItems.map((item, idx) => {
                        const badgeStyle = getVerdictBadgeStyle(item.verdict);
                        return (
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
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${badgeStyle.classes}`}
                            >
                              {badgeStyle.kind === 'positive' && (
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                              )}
                              {badgeStyle.kind === 'negative' && (
                                <XCircle className="w-3 h-3 shrink-0" />
                              )}
                              {badgeStyle.kind === 'neutral' && (
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                              )}
                              <span>{item.verdict}</span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Full Critic Comparison Report */}
                  {draftAuditReportText && (
                    <div className="rounded-2xl clay-inset p-3.5 text-xs text-[#2E2930] leading-relaxed whitespace-pre-wrap max-h-[280px] overflow-y-auto clay-chat-scroll">
                      <MathMessageRenderer content={draftAuditReportText} />
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Original Draft (Before Audit) when available */}
          {originalDraftText && (
            <div className="space-y-2 pt-2 border-t border-[#E6DAD3]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7E7682]">
                <FileText className="w-3.5 h-3.5" />
                <span>Original Local Draft (Before Audit)</span>
              </div>
              <div className="rounded-2xl bg-[#FFFDFB] border border-[#E6DAD3] p-3.5 text-xs text-[#6B6370] leading-relaxed whitespace-pre-wrap">
                <MathMessageRenderer content={originalDraftText} />
              </div>
            </div>
          )}

          {/* 7. Compact Metadata Footer Row */}
          <div className="pt-3 border-t border-[#E6DAD3] flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px] font-mono text-[#7E7682] tabular-nums">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Agent: <strong className="font-semibold text-[#2E2930]">{agentNameText}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Pipeline: <strong className="font-semibold text-[#2E2930]">critic_agent + reviser_agent</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Backend: <strong className="font-semibold text-[#2E2930]">{transportLabel}</strong>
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
