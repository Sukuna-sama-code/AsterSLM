import React, { useState } from 'react';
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
} from 'lucide-react';
import { AuditMetadata } from '../types';
import { isSafeHttpUrl, safeToString } from '../services/auditorService';
import { cleanAsterText, cleanAuditReportText } from '../services/textCleaner';

interface AuditReportDrawerProps {
  audit: AuditMetadata;
  onOpenSettings?: () => void;
}

export const AuditReportDrawer: React.FC<AuditReportDrawerProps> = ({
  audit,
  onOpenSettings,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (!audit || typeof audit !== 'object') {
    return null;
  }

  const errorReasonText = safeToString(audit?.errorReason).trim();

  if (audit?.status === 'unverified') {
    return (
      <div className="ml-8 mt-2 rounded-lg border border-[#494231] bg-[#242219] px-3.5 py-2.5 text-xs text-[#e6c48d] space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#e6c48d]" />
            <span>Unverified (Auditor unreachable)</span>
          </div>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-[11px] font-medium text-[#b3dec6] hover:underline"
            >
              Configure Bridge / GCP Token
            </button>
          )}
        </div>
        {errorReasonText && (
          <p className="text-[11px] text-[#c7b38a] leading-relaxed">
            {errorReasonText}
          </p>
        )}
      </div>
    );
  }

  const linkChecks = Array.isArray(audit?.linkChecks)
    ? audit.linkChecks.filter((l) => Boolean(l && typeof l === 'object'))
    : [];
  const references = (Array.isArray(audit?.references) ? audit.references : []).filter(
    (r) => r && typeof r === 'object' && isSafeHttpUrl(safeToString(r?.url).trim())
  );
  const brokenCount = linkChecks.filter((l) => !l?.ok).length;
  const agentNameText = safeToString(audit?.agentName).trim() || 'llm-auditor-30982';
  const sessionIdText = safeToString(audit?.sessionId).trim();
  const auditReportText = cleanAuditReportText(safeToString(audit?.auditReport));
  const originalDraftText = cleanAsterText(safeToString(audit?.originalDraft));
  const transportLabel =
    audit?.transport === 'local-bridge'
      ? 'Auditor Bridge'
      : audit?.transport === 'direct-vertex'
      ? 'Direct Vertex AI ADK'
      : audit?.transport === 'cloud-run'
      ? 'Cloud Run Auto-Auditor'
      : 'Vertex AI ADK (Preview Proxy)';

  return (
    <div className="ml-8 mt-2.5 rounded-xl border border-[#2c4336] bg-[#131d19] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-[#192721] transition-colors"
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <ShieldCheck className="w-4 h-4 text-[#86e2b1] shrink-0" />
          <span className="font-semibold text-[#86e2b1]">
            View Claim &amp; Link Audit Report
          </span>
          <span className="font-mono text-[10px] text-[#7e9186]">
            {agentNameText} · {transportLabel}
          </span>
          {linkChecks.length > 0 && (
            <span
              className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                brokenCount > 0
                  ? 'bg-[#3b251f] text-[#f2b6aa]'
                  : 'bg-[#1c3427] text-[#86e2b1]'
              }`}
            >
              {linkChecks.length} link{linkChecks.length === 1 ? '' : 's'} checked
              {brokenCount > 0 ? ` (${brokenCount} broken replaced)` : ' (all live)'}
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-[#a2b0a8] shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-[#a2b0a8] shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-[#2a3733] p-4 space-y-4 text-xs bg-[#0f1714]">
          {/* Automated URL Pre-Check Results */}
          {linkChecks.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9fbaa9]">
                <Link2 className="w-3.5 h-3.5" />
                <span>Automated Draft URL Pre-Check</span>
              </div>
              <div className="space-y-1.5">
                {linkChecks.map((lc, idx) => {
                  const lcUrl = safeToString(lc?.url);
                  const lcTitle = safeToString(lc?.title).trim();
                  const lcError = safeToString(lc?.error).trim();
                  const lcStatus =
                    lc?.status !== null && lc?.status !== undefined && safeToString(lc?.status).trim()
                      ? `HTTP ${safeToString(lc?.status).trim()}`
                      : 'UNREACHABLE';
                  return (
                    <div
                      key={idx}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#24322d] bg-[#141e1a] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {lc?.ok ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#86e2b1] shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-[#f2b6aa] shrink-0" />
                          )}
                          <span className="font-mono text-[11px] text-[#ecf1ec] break-all">
                            {lcUrl}
                          </span>
                        </div>
                        {lcTitle && (
                          <div className="pl-5 text-[11px] text-[#a2b0a8]">
                            Title: {lcTitle}
                          </div>
                        )}
                        {lcError && (
                          <div className="pl-5 text-[11px] text-[#f2b6aa]">
                            {lcError}
                          </div>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[10px] px-2 py-0.5 rounded shrink-0 ${
                          lc?.ok
                            ? 'bg-[#1c3427] text-[#86e2b1]'
                            : 'bg-[#3b251f] text-[#f2b6aa]'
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

          {/* Critic Agent Audit Report */}
          {auditReportText && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9fbaa9]">
                  Critic Agent Verification Report (Verdicts &amp; Justifications)
                </span>
                {sessionIdText && (
                  <span className="font-mono text-[10px] text-[#7e9186]">
                    Session: {sessionIdText}
                  </span>
                )}
              </div>
              <div className="rounded-lg border border-[#24322d] bg-[#141e1a] p-3.5 text-xs text-[#dce5df] leading-relaxed whitespace-pre-wrap max-h-[340px] overflow-y-auto">
                {auditReportText}
              </div>
            </div>
          )}

          {/* Verified Web References */}
          {references.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9fbaa9]">
                Verified Auditor References ({references.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {references.map((ref, idx) => {
                  const refUrl = safeToString(ref?.url).trim();
                  const refTitle = safeToString(ref?.title).trim() || refUrl;
                  return (
                    <a
                      key={idx}
                      href={refUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a3733] bg-[#161f1d] px-2.5 py-1.5 text-[11px] text-[#b3dec6] hover:border-[#86e2b1] hover:bg-[#1c2a24] transition-colors"
                    >
                      <span className="max-w-[240px] truncate">{refTitle}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {/* Original Local SLM Draft */}
          {originalDraftText && (
            <div className="space-y-2 pt-2 border-t border-[#24322d]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7e9186]">
                <FileText className="w-3.5 h-3.5" />
                <span>Original Local SLM Draft (Before Audit)</span>
              </div>
              <div className="rounded-lg border border-[#24322d] bg-[#101716] p-3 text-xs text-[#a2b0a8] leading-relaxed whitespace-pre-wrap">
                {originalDraftText}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
