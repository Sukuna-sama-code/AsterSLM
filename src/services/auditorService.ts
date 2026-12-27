import { AuditAgreementCount, AuditClaim, AuditMetadata, AuditReference } from '../types';
import { cleanAsterText, cleanAuditReportText } from './textCleaner';

export const AUDITOR_CONFIG = {
  agentName: 'llm-auditor',
  appName: 'app',
  userId: 'aster_user',
  defaultBridgeUrl: 'https://asterslm-auditor.onrender.com',
  timeoutMs: 90000,
  wakeUpStatusMessage: 'Local draft ready · Waking up ADK auditor (~60s)...',
  localDraftStatusMessage: 'Local draft · Verifying with ADK...',
  researchingStatusMessage: 'Researching & verifying...',
  noDraftFallbackAnswer:
    'None provided. Please use web_search to research and answer the question directly, include the key verified facts and exact clickable [Title](URL) links under ### References, and have reviser_agent write the final answer.',
} as const;

export function containsUrl(text: string): boolean {
  return /https?:\/\//i.test(text || '');
}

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
 * Normalize an Auditor Server URL by trimming whitespace and stripping trailing slashes,
 * falling back to AUDITOR_CONFIG.defaultBridgeUrl when empty.
 */
export function normalizeBridgeUrl(rawUrl?: unknown): string {
  const cleaned = safeToString(rawUrl).trim().replace(/\/+$/, '');
  return cleaned || AUDITOR_CONFIG.defaultBridgeUrl;
}

/**
 * Startup migration helper: if a saved auditor URL is empty, points to localhost/127.0.0.1,
 * or points to the legacy Cloud Run bridge, automatically migrate it to Render ADK.
 */
export function migrateBridgeUrl(rawUrl?: unknown): string {
  const cleaned = safeToString(rawUrl).trim().replace(/\/+$/, '');
  if (
    !cleaned ||
    /127\.0\.0\.1|localhost/i.test(cleaned) ||
    /us-east1\.run\.app/i.test(cleaned) ||
    /llm-auditor-bridge/i.test(cleaned)
  ) {
    return AUDITOR_CONFIG.defaultBridgeUrl;
  }
  return cleaned;
}

const URL_REGEX = /https?:\/\/[^\s<>'"`\]\)]+/gi;
const MARKDOWN_LINK_REGEX = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi;
const OLLAMA_UNAVAILABLE_REGEX = /local ollama runtime|not currently running|not reachable/i;

const APOLOGY_OR_FALLBACK_REGEX =
  /^(?:i(?:'m| am) sorry|sorry\b|i apologize|apologies\b|i cannot|i can't|i am unable|unable to|no (?:draft )?answer was provided|there is no (?:substantive )?answer|the provided answer is|please provide (?:an? )?(?:draft|answer|response)|cannot (?:verify|audit))/i;

const NEGATIVE_OR_INCOMPLETE_VERDICT_REGEX =
  /\b(?:inaccurate|partially\s+accurate|unverified|failed|fail|not\s+applicable|n\/a|unverifiable|unsupported|disputed|false|incorrect|incomplete|refuted|contradicted|rejected|invalid)\b/i;

const POSITIVE_VERDICT_REGEX =
  /\b(?:accurate|verified|supported|correct|true|confirmed|mostly\s+accurate)\b/i;

const SEARCH_TIMEOUT_OR_FALLBACK_REGEX =
  /\b(?:(?:web[_\s-]*search|google\s+search|search(?:\s+(?:tool|engine|query|queries|request|lookup|api|service))?|lookup)\s+(?:has\s+|had\s+|was\s+|were\s+)?(?:timed?\s*out|timeout|failed|unavailable|unreachable|offline|blocked|disabled|errored|returned\s+(?:no|0|empty|an?\s+error)|did\s+not\s+return)|timed?\s*out\s+(?:while|during|when)?\s*(?:searching|fetching|querying|looking\s+up|retrieving|verifying)|search\s+time-?out|timeout\s+(?:error|occurred|while\s+searching|during\s+search)|(?:fall(?:ing|s)?\s+back|fell\s+back|fallback|rely(?:ing)?|relied|answering|answered|responding|responded|based\s+(?:solely|only|purely)?)\s+(?:on|to|from)\s+(?:my\s+|its\s+|the\s+model'?s\s+)?(?:internal|prior|general|parametric|pre-?trained|training|existing|built-?in)\s+knowledge|internal\s+knowledge\s+(?:only|fallback|instead)|without\s+(?:live\s+)?(?:web\s+search|external\s+verification|web\s+grounding|internet\s+access))\b/i;

export function isExplicitPositiveOverallVerdict(verdict?: string): boolean {
  const cleaned = cleanAsterText(verdict || '').trim();
  if (!cleaned) return false;
  if (NEGATIVE_OR_INCOMPLETE_VERDICT_REGEX.test(cleaned)) return false;
  return POSITIVE_VERDICT_REGEX.test(cleaned);
}

export function criticReportIndicatesMissingGrounding(rawCriticReport?: string): boolean {
  const text = safeToString(rawCriticReport).trim();
  if (!text) return false;
  return SEARCH_TIMEOUT_OR_FALLBACK_REGEX.test(text);
}

export type GroundingVerificationStatus =
  | 'verified'
  | 'unverified-no-sources'
  | 'unverified-check-report'
  | 'grounded-verdict-missing';

/**
 * Classify web-grounding verification status using the exact 4-case rule:
 * 1. 0 clickable reference URLs OR search timeout/failure/internal-knowledge fallback -> 'unverified-no-sources'
 * 2. 1+ clickable reference URLs AND positive OVERALL VERDICT (Accurate/Verified) -> 'verified'
 * 3. 1+ clickable reference URLs AND negative/non-positive OVERALL VERDICT (Inaccurate/Unverified/etc.) -> 'unverified-check-report'
 * 4. 1+ clickable reference URLs AND no OVERALL VERDICT found (no search error) -> 'grounded-verdict-missing'
 */
export function classifyGroundingAuditStatus(params: {
  references: AuditReference[];
  rawCriticReport?: string;
  overallVerdict?: string;
}): GroundingVerificationStatus {
  const { references, rawCriticReport, overallVerdict } = params;
  const validRefs = Array.isArray(references)
    ? references.filter((r) => Boolean(r && typeof r.url === 'string' && isSafeHttpUrl(r.url)))
    : [];

  if (validRefs.length === 0 || criticReportIndicatesMissingGrounding(rawCriticReport)) {
    return 'unverified-no-sources';
  }

  const cleanedVerdict = cleanAsterText(overallVerdict || '').trim();
  if (!cleanedVerdict) {
    return 'grounded-verdict-missing';
  }

  if (isExplicitPositiveOverallVerdict(cleanedVerdict)) {
    return 'verified';
  }

  return 'unverified-check-report';
}

export function hasStrictWebGroundingVerification(params: {
  references: AuditReference[];
  rawCriticReport?: string;
  overallVerdict?: string;
}): boolean {
  return classifyGroundingAuditStatus(params) === 'verified';
}

/**
 * Resolve the effective display status for any AuditMetadata (including saved history),
 * applying the exact 4-case verification badge rule so "No Web Sources" never displays
 * when clickable reference URLs exist (unless critic_agent reported a search error/fallback).
 */
export function resolveDisplayAuditStatus(
  audit?: AuditMetadata | null
): AuditMetadata['status'] | null {
  if (!audit || typeof audit !== 'object') return null;
  if (audit.status === 'unverified' || audit.status === 'incomplete') {
    return audit.status;
  }

  const trackBReportText = safeToString(audit.trackBCriticReport);
  const currentReportText = safeToString(audit.critic_report || audit.auditReport);
  const groundingReportText = trackBReportText || currentReportText;

  // Collect all clickable reference URLs (matching AuditReportDrawer's Grounding Verification list)
  const collectedRefs: AuditReference[] = [];
  const seenUrls = new Set<string>();
  const pushRef = (urlRaw: unknown) => {
    const url = safeToString(urlRaw).trim();
    if (!url || !isSafeHttpUrl(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    collectedRefs.push({ title: url, url });
  };

  if (Array.isArray(audit.references)) {
    for (const r of audit.references) pushRef(typeof r === 'string' ? r : r?.url);
  }
  for (const r of extractReferencesFromCriticReport(trackBReportText)) pushRef(r.url);
  for (const r of extractReferencesFromCriticReport(currentReportText)) pushRef(r.url);
  if (Array.isArray(audit.sources)) {
    for (const r of audit.sources) pushRef(typeof r === 'string' ? r : r?.url);
  }
  if (Array.isArray(audit.links)) {
    for (const r of audit.links) pushRef(typeof r === 'string' ? r : r?.url);
  }
  if (Array.isArray(audit.urls)) {
    for (const u of audit.urls) pushRef(u);
  }
  if (Array.isArray(audit.linkChecks)) {
    for (const lc of audit.linkChecks) {
      if (lc?.ok && lc.url) pushRef(lc.url);
    }
  }

  const explicitTrackBVerdict = cleanAsterText(safeToString(audit.overallVerdict)).trim();
  const parsedTrackBVerdict =
    explicitTrackBVerdict ||
    (trackBReportText
      ? parseCriticReport(trackBReportText).overallVerdict
      : !audit.diffPerformed
      ? parseCriticReport(currentReportText).overallVerdict
      : '');

  const classified = classifyGroundingAuditStatus({
    references: collectedRefs,
    rawCriticReport: groundingReportText,
    overallVerdict: parsedTrackBVerdict,
  });

  if (classified === 'verified') {
    return audit.status === 'verified-corrected' ? 'verified-corrected' : 'verified';
  }
  return classified;
}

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
  return results.slice(0, 16);
}

function deriveHostTitle(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export function isApologyOrFallbackText(text: string): boolean {
  const normalized = cleanAsterText(text || '').trim();
  if (!normalized || normalized.length < 16) return true;
  if (APOLOGY_OR_FALLBACK_REGEX.test(normalized)) return true;
  if (
    /\b(?:meta-instruction|not a factual answer|no factual claims to verify|no draft answer provided|cannot verify this response)\b/i.test(
      normalized
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Parse clickable Markdown links `[label](https://...)` and bare URLs from a
 * critic_agent report, prioritizing both `### Reference` and `### References`
 * headings as well as any inline links elsewhere in the report.
 */
export function extractReferencesFromCriticReport(rawReport: string): AuditReference[] {
  if (!rawReport || typeof rawReport !== 'string') return [];

  const refs: AuditReference[] = [];
  const seenUrls = new Set<string>();

  const pushRef = (rawTitle: string, rawUrl: string) => {
    const cleanedUrl = rawUrl.trim().replace(/[.,;:!?'"\)\]\}]+$/, '');
    if (!cleanedUrl || !isSafeHttpUrl(cleanedUrl) || seenUrls.has(cleanedUrl)) return;
    seenUrls.add(cleanedUrl);
    const cleanedTitle = rawTitle.replace(/[*_`]+/g, '').trim() || deriveHostTitle(cleanedUrl);
    refs.push({ title: cleanedTitle, url: cleanedUrl });
  };

  // 1. Prioritize links under `### Reference` and `### References` headings
  const referenceSectionRegex =
    /(?:^|\n)#{1,6}\s*References?\b[^\n]*\n([\s\S]*?)(?=\n#{1,6}\s+\S|$)/gi;
  let sectionMatch: RegExpExecArray | null;
  while ((sectionMatch = referenceSectionRegex.exec(rawReport)) !== null) {
    const sectionBody = sectionMatch[1] || '';
    let mdMatch: RegExpExecArray | null;
    const mdRe = new RegExp(MARKDOWN_LINK_REGEX.source, 'gi');
    while ((mdMatch = mdRe.exec(sectionBody)) !== null) {
      pushRef(mdMatch[1], mdMatch[2]);
    }
    for (const bareUrl of extractUrlsFromText(sectionBody)) {
      pushRef(deriveHostTitle(bareUrl), bareUrl);
    }
  }

  // 2. Also collect any Markdown links or bare URLs appearing anywhere else in the report
  let globalMd: RegExpExecArray | null;
  const globalMdRe = new RegExp(MARKDOWN_LINK_REGEX.source, 'gi');
  while ((globalMd = globalMdRe.exec(rawReport)) !== null) {
    pushRef(globalMd[1], globalMd[2]);
  }
  for (const bareUrl of extractUrlsFromText(rawReport)) {
    pushRef(deriveHostTitle(bareUrl), bareUrl);
  }

  return refs.slice(0, 16);
}

function normalizeVerdictLabel(raw: string): string {
  const cleaned = cleanAsterText(raw || '')
    .replace(/^[\s:–—-]+/, '')
    .replace(/[\s.]+$/, '')
    .trim();
  if (!cleaned) return '';

  const lower = cleaned.toLowerCase();
  if (/\bnot\s+applicable\b|\bn\/a\b/.test(lower)) return 'Not Applicable';
  if (/\bpartially\s+accurate\b/.test(lower)) return 'Partially Accurate';
  if (/\binaccurate\b/.test(lower)) return 'Inaccurate';
  if (/\bunverified\b/.test(lower)) return 'Unverified';
  if (/\bfailed\b|\bfail\b/.test(lower)) return 'Failed';
  if (/\bdisputed\b/.test(lower)) return 'Disputed';
  if (/\bunsupported\b|\bunverifiable\b/.test(lower)) return 'Unsupported';
  if (/\brefuted\b|\bcontradicted\b|\bincorrect\b|\bfalse\b/.test(lower)) return 'Inaccurate';
  if (/\baccurate\b/.test(lower)) return 'Accurate';
  if (/\bverified\b|\bsupported\b|\bconfirmed\b|\bcorrect\b|\btrue\b/.test(lower)) return 'Accurate';
  // Keep short custom verdict phrase (first clause up to 36 chars)
  const firstClause = cleaned.split(/[.;\n]/)[0]?.trim() || cleaned;
  return firstClause.length > 36 ? `${firstClause.slice(0, 33).trim()}...` : firstClause;
}

export interface ParsedCriticReport {
  overallVerdict: string;
  claims: AuditClaim[];
  references: AuditReference[];
}

/**
 * Parse extracted claims, individual claim verdicts (Accurate, Inaccurate,
 * Not Applicable, Disputed, Unsupported, etc.), justifications, and OVERALL VERDICT
 * directly from critic_agent's report text.
 */
export function parseCriticReport(rawReport: string): ParsedCriticReport {
  const references = extractReferencesFromCriticReport(rawReport);
  if (!rawReport || typeof rawReport !== 'string') {
    return { overallVerdict: '', claims: [], references };
  }

  const normalized = rawReport.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // 1. Extract OVERALL VERDICT (handles inline `OVERALL VERDICT: Accurate`, `**Overall Verdict:** ...`,
  //    or heading `### Overall Verdict\nAccurate`)
  let overallVerdict = '';
  const overallInlineMatch = normalized.match(
    /(?:^|\n)(?:[-*•]\s*)?(?:#{1,6}\s*)?(?:\*{1,2})?(?:overall\s+(?:verdict|assessment|status)|final\s+verdict)(?:\*{1,2})?\s*[:\-–—]\s*([^\n]+)/i
  );
  if (overallInlineMatch && overallInlineMatch[1]) {
    overallVerdict = normalizeVerdictLabel(overallInlineMatch[1]);
  } else {
    const overallHeadingMatch = normalized.match(
      /(?:^|\n)#{1,6}\s*(?:overall\s+(?:verdict|assessment|status)|final\s+verdict)\b[^\n]*\n+([^\n]+)/i
    );
    if (overallHeadingMatch && overallHeadingMatch[1]) {
      overallVerdict = normalizeVerdictLabel(overallHeadingMatch[1]);
    }
  }

  // Strip the Reference(s) and Overall Verdict sections before scanning claim blocks
  const bodyForClaims = normalized
    .replace(/(?:^|\n)#{1,6}\s*References?\b[\s\S]*$/i, '')
    .replace(
      /(?:^|\n)(?:#{1,6}\s*|\*{1,2})?(?:overall\s+(?:verdict|assessment|status)|final\s+verdict)[\s\S]*$/i,
      ''
    );

  const claims: AuditClaim[] = [];
  const seenClaims = new Set<string>();

  const pushClaim = (claimRaw: string, verdictRaw: string, justificationRaw?: string) => {
    const claimText = cleanAsterText(claimRaw)
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();
    if (!claimText || claimText.length < 8) return;
    if (isApologyOrFallbackText(claimText)) return;
    const key = claimText.toLowerCase().slice(0, 80);
    if (seenClaims.has(key)) return;
    seenClaims.add(key);

    const verdict = normalizeVerdictLabel(verdictRaw);
    const justification = justificationRaw ? cleanAsterText(justificationRaw).trim() : undefined;
    claims.push({
      claim: claimText,
      verdict: verdict || undefined,
      justification: justification || undefined,
    });
  };

  // 2. Parse structured claim blocks (`Claim 1: ...`, `### Claim 1`, `- **Claim:** ...`, `1. **Claim:** ...`)
  const claimHeaderRegex =
    /(?:^|\n)(?:[-*•]\s*|\d+[.)]\s*|#{1,6}\s*)?(?:\*{1,2})?(?:claim|statement|fact)(?:\s*#?\d+)?(?:\*{1,2})?\s*[:\-–—]\s*/gi;
  const headerMatches: Array<{ start: number; contentStart: number }> = [];
  let hm: RegExpExecArray | null;
  while ((hm = claimHeaderRegex.exec(bodyForClaims)) !== null) {
    headerMatches.push({
      start: hm.index,
      contentStart: hm.index + hm[0].length,
    });
  }

  for (let i = 0; i < headerMatches.length; i++) {
    const start = headerMatches[i].contentStart;
    const end = i + 1 < headerMatches.length ? headerMatches[i + 1].start : bodyForClaims.length;
    const block = bodyForClaims.slice(start, end).trim();
    if (!block) continue;

    // Extract Verdict line/field inside this claim block
    const verdictMatch = block.match(
      /(?:^|\n|[|;])\s*(?:[-*•]\s*)?(?:\*{1,2})?(?:verdict|status|assessment|accuracy|result)(?:\*{1,2})?\s*[:\-–—]\s*([^\n|]+)/i
    );
    // Extract Justification / Explanation / Reasoning / Evidence inside this block
    const justMatch = block.match(
      /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*{1,2})?(?:justification|reasoning|explanation|evidence|details|findings|notes?)(?:\*{1,2})?\s*[:\-–—]\s*([\s\S]+?)(?=\n\s*(?:[-*•]\s*)?(?:\*{1,2})?(?:verdict|status|assessment|part|claim|statement|reference)|$)/i
    );

    // Claim text is everything before Verdict/Justification fields
    let claimPart = block;
    const cutIndices = [verdictMatch?.index, justMatch?.index].filter(
      (idx): idx is number => typeof idx === 'number' && idx >= 0
    );
    if (cutIndices.length > 0) {
      claimPart = block.slice(0, Math.min(...cutIndices)).trim();
    } else {
      claimPart = block.split('\n')[0]?.trim() || block;
    }

    // Handle inline trailing verdict like `"..." (Accurate)` or `... - Inaccurate`
    let inlineVerdict = verdictMatch?.[1] || '';
    if (!inlineVerdict) {
      const trailingParen = claimPart.match(
        /\s*[\(\[]\s*(Accurate|Inaccurate|Partially Accurate|Not Applicable|Disputed|Unsupported|Unverifiable|Verified|Failed)\s*[\)\]]\.?$/i
      );
      if (trailingParen) {
        inlineVerdict = trailingParen[1];
        claimPart = claimPart.slice(0, trailingParen.index).trim();
      }
    }

    pushClaim(claimPart, inlineVerdict, justMatch?.[1]);
  }

  // 3. Fallback pattern: numbered/bulleted items with explicit verdict tags (e.g., `- **Part 1:** ... Verdict: Accurate` or `1. Earth is flat — Inaccurate`)
  if (claims.length === 0) {
    const lines = bodyForClaims.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const inlineTagged = line.match(
        /^(?:[-*•]|\d+[.)])\s+(.+?)\s*(?:—|--|->|\||:)\s*(?:\*{1,2})?(?:verdict\s*:\s*)?(Accurate|Inaccurate|Partially Accurate|Not Applicable|Disputed|Unsupported|Unverifiable|Verified|Failed)(?:\*{1,2})?(?:\s*[:\-–—.]\s*(.*))?$/i
      );
      if (inlineTagged) {
        pushClaim(inlineTagged[1], inlineTagged[2], inlineTagged[3]);
        continue;
      }
      const parenTagged = line.match(
        /^(?:[-*•]|\d+[.)])\s+(.+?)\s*[\(\[]\s*(Accurate|Inaccurate|Partially Accurate|Not Applicable|Disputed|Unsupported|Unverifiable|Verified|Failed)\s*[\)\]]\.?\s*(.*)$/i
      );
      if (parenTagged) {
        pushClaim(parenTagged[1], parenTagged[2], parenTagged[3]);
      }
    }
  }

  return {
    overallVerdict,
    claims: claims.slice(0, 12),
    references,
  };
}

/**
 * Determine whether the audit should display as Verified vs Audit Incomplete:
 * Only returns `'verified'` when `reviser_agent` returned a substantive answer
 * AND `critic_agent` did NOT return an Inaccurate/Failed or Not Applicable verdict.
 */
export function evaluateAuditStatus(params: {
  verifiedAnswer: string;
  rawCriticReport: string;
  overallVerdict: string;
  claims: AuditClaim[];
  references?: AuditReference[];
}): GroundingVerificationStatus | 'incomplete' {
  const { verifiedAnswer, rawCriticReport, overallVerdict, claims, references = [] } = params;

  // 1. reviser_agent must return a substantive, non-apology answer
  if (isApologyOrFallbackText(verifiedAnswer)) {
    return 'incomplete';
  }

  // 2. Apply the 4-case grounding classification
  const groundingStatus = classifyGroundingAuditStatus({
    references,
    rawCriticReport,
    overallVerdict,
  });
  if (groundingStatus !== 'verified') {
    return groundingStatus;
  }

  // 3. Check parsed claim verdicts when present
  if (claims.length > 0) {
    const hasNegativeClaim = claims.some(
      (c) => c.verdict && NEGATIVE_OR_INCOMPLETE_VERDICT_REGEX.test(c.verdict)
    );
    const hasPositiveClaim = claims.some(
      (c) => c.verdict && POSITIVE_VERDICT_REGEX.test(c.verdict)
    );
    if (hasNegativeClaim && !hasPositiveClaim) {
      return 'unverified-check-report';
    }
    if (
      claims.some(
        (c) => c.verdict && /\b(?:inaccurate|failed|fail|not\s+applicable)\b/i.test(c.verdict)
      )
    ) {
      return 'unverified-check-report';
    }
  }

  return 'verified';
}

/**
 * Detect if the user explicitly supplied a pre-written draft prompt like:
 * "User Question: ... Draft LLM Answer: ..." or "Question: ... Answer: ..."
 */
export function parseExplicitDraftPrompt(
  input: string
): { question: string; draft: string } | null {
  const match =
    input.match(/User\s+Question:\s*([\s\S]+?)\s*Draft\s+LLM\s+Answer:\s*([\s\S]+)/i) ||
    input.match(/^Question:\s*([\s\S]+?)\n+Answer:\s*([\s\S]+)/i);
  if (!match) return null;
  const question = match[1].trim();
  const draft = match[2].trim();
  if (!question || !draft) return null;
  return { question, draft };
}

export function normalizeAuditDraft(
  _question: string,
  rawDraft: string
): { effectiveDraft: string; hasRealDraft: boolean } {
  const cleaned = cleanAsterText(rawDraft || '');
  if (!cleaned || OLLAMA_UNAVAILABLE_REGEX.test(cleaned)) {
    return {
      effectiveDraft: AUDITOR_CONFIG.noDraftFallbackAnswer,
      hasRealDraft: false,
    };
  }
  return { effectiveDraft: cleaned, hasRealDraft: true };
}

interface AdkEventPart {
  text?: unknown;
  thought?: unknown;
}

interface AdkEventObject {
  author?: unknown;
  content?: {
    role?: unknown;
    parts?: AdkEventPart[];
  };
  grounding_metadata?: {
    grounding_chunks?: Array<{ web?: { uri?: string; title?: string } }>;
  };
  groundingMetadata?: {
    groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
  };
}

function joinNonEmptyEventText(ev: AdkEventObject): string {
  const parts = ev?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter(
      (part): part is AdkEventPart & { text: string } =>
        Boolean(part) &&
        typeof part.text === 'string' &&
        part.text.trim().length > 0 &&
        part.thought !== true
    )
    .map((part) => part.text)
    .join('\n')
    .trim();
}

/**
 * Parse Google ADK api_server `/run` JSON event array:
 * - Final verified answer: join all non-empty `part.text` strings from the LAST event
 *   where `author === "reviser_agent"`.
 * - Audit report, claims, overall verdict & links: join all non-empty `part.text` strings
 *   from the LAST event where `author === "critic_agent"`, parse extracted claims + verdicts +
 *   OVERALL VERDICT, and extract clickable Markdown links under `### Reference` / `### References`.
 */
export function parseAdkRunEvents(events: unknown): {
  verifiedAnswer: string;
  auditReport: string;
  rawCriticReport: string;
  overallVerdict: string;
  claims: AuditClaim[];
  references: AuditReference[];
  auditStatus: GroundingVerificationStatus | 'incomplete';
} {
  if (!Array.isArray(events)) {
    return {
      verifiedAnswer: '',
      auditReport: '',
      rawCriticReport: '',
      overallVerdict: '',
      claims: [],
      references: [],
      auditStatus: 'incomplete',
    };
  }

  let lastReviserText = '';
  let lastCriticText = '';
  let lastModelText = '';
  const groundingRefs: AuditReference[] = [];
  const seenGrounding = new Set<string>();

  for (const rawEv of events) {
    if (!rawEv || typeof rawEv !== 'object') continue;
    const ev = rawEv as AdkEventObject;
    const author = typeof ev.author === 'string' ? ev.author.trim() : '';

    // Collect any ADK grounding metadata web chunks if present
    const gm = ev.grounding_metadata || ev.groundingMetadata;
    const chunks =
      (gm && 'grounding_chunks' in gm ? gm.grounding_chunks : undefined) ||
      (gm && 'groundingChunks' in gm ? gm.groundingChunks : undefined);
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        const uri = typeof ch?.web?.uri === 'string' ? ch.web.uri.trim() : '';
        if (uri && isSafeHttpUrl(uri) && !seenGrounding.has(uri)) {
          seenGrounding.add(uri);
          groundingRefs.push({
            title:
              (typeof ch?.web?.title === 'string' && ch.web.title.trim()) || deriveHostTitle(uri),
            url: uri,
          });
        }
      }
    }

    const text = joinNonEmptyEventText(ev);
    if (!text) continue;

    if (author === 'reviser_agent') {
      lastReviserText = text;
    } else if (author === 'critic_agent') {
      lastCriticText = text;
    }

    if (ev?.content?.role !== 'user') {
      lastModelText = text;
    }
  }

  const rawVerified = lastReviserText || lastModelText || lastCriticText;
  const rawCritic = lastCriticText;
  const parsedCritic = parseCriticReport(rawCritic);

  // Merge references from critic_agent markdown links (including ### Reference / ### References) + grounding chunks
  const mergedRefs: AuditReference[] = [];
  const seenUrls = new Set<string>();
  for (const ref of [...parsedCritic.references, ...groundingRefs]) {
    if (!ref.url || seenUrls.has(ref.url)) continue;
    seenUrls.add(ref.url);
    mergedRefs.push(ref);
  }

  const finalRefs = mergedRefs.slice(0, 16);
  const cleanedVerified = cleanAsterText(rawVerified);
  const auditStatus = evaluateAuditStatus({
    verifiedAnswer: lastReviserText ? cleanAsterText(lastReviserText) : cleanedVerified,
    rawCriticReport: rawCritic,
    overallVerdict: parsedCritic.overallVerdict,
    claims: parsedCritic.claims,
    references: finalRefs,
  });

  return {
    verifiedAnswer: cleanedVerified,
    auditReport: cleanAuditReportText(rawCritic),
    rawCriticReport: rawCritic,
    overallVerdict: parsedCritic.overallVerdict,
    claims: parsedCritic.claims,
    references: finalRefs,
    auditStatus,
  };
}

export interface BridgeHealthStatus {
  connected: boolean;
  authReady: boolean;
  agent?: string;
  authError?: string | null;
}

/**
 * Probe the Google ADK api_server on Render via GET /list-apps (with /health fallback).
 */
export async function probeAuditorBridge(
  bridgeUrl: string = AUDITOR_CONFIG.defaultBridgeUrl
): Promise<BridgeHealthStatus> {
  const base = normalizeBridgeUrl(bridgeUrl);
  const timeoutMs = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(base) ? 2000 : 20000;

  const tryEndpoint = async (path: string): Promise<BridgeHealthStatus | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(`${base}${path}`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) {
        return null;
      }
      return {
        connected: true,
        authReady: true,
        agent: AUDITOR_CONFIG.agentName,
        authError: null,
      };
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  const listAppsStatus = await tryEndpoint('/list-apps');
  if (listAppsStatus) return listAppsStatus;

  const healthStatus = await tryEndpoint('/health');
  if (healthStatus) return healthStatus;

  return { connected: false, authReady: false };
}

function generateRandomUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // fallback
    }
  }
  return `${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

function generateSessionId(conversationId?: string): string {
  const cleaned = safeToString(conversationId)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned) return cleaned;
  return `sess_${generateRandomUuid()}`;
}

/**
 * Strip both completed `<think>...</think>` blocks and any in-progress `<think>...`
 * tag while tokens are actively streaming from Ollama.
 */
export function cleanStreamingDraftText(raw: string): string {
  if (!raw) return '';
  const withoutOpenThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '');
  return cleanAsterText(withoutOpenThink);
}

export interface StreamLocalOllamaInput {
  model: string;
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  responseTokens?: number;
  hasDocSources?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  onToken?: (partialDraft: string) => void;
}

export interface StreamLocalOllamaResult {
  completed: boolean;
  aborted: boolean;
  timedOut: boolean;
  reachable: boolean;
  draft: string;
}

function extractOllamaChunkText(parsed: unknown): string {
  if (!parsed || typeof parsed !== 'object') return '';
  const obj = parsed as { message?: { content?: unknown }; response?: unknown };
  if (typeof obj.message?.content === 'string') return obj.message.content;
  if (typeof obj.response === 'string') return obj.response;
  return '';
}

/**
 * Track A (Local Speculative Draft — Ollama):
 * Streams response tokens from `http://127.0.0.1:11434/api/chat` (`stream: true`),
 * buffering incomplete NDJSON lines across chunks and accumulating every `message.content`
 * (or `response`) chunk. Enforces a 30-second timeout by default and returns any partial
 * draft already streamed if the timeout triggers.
 */
export async function streamLocalOllamaDraft(
  input: StreamLocalOllamaInput
): Promise<StreamLocalOllamaResult> {
  const {
    model,
    systemPrompt,
    history,
    responseTokens,
    hasDocSources,
    timeoutMs = 30000,
    signal: externalSignal,
    onToken,
  } = input;

  let accumulatedRaw = '';
  let buffer = '';
  let timedOut = false;
  let reachedServer = false;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return { completed: false, aborted: true, timedOut: false, reachable: false, draft: '' };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const processNdjsonLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line) return false;
    try {
      const parsed = JSON.parse(line) as {
        message?: { content?: unknown };
        response?: unknown;
        done?: boolean;
      };
      const chunkText = extractOllamaChunkText(parsed);
      if (chunkText.length > 0) {
        accumulatedRaw += chunkText;
        const cleanedPartial = cleanStreamingDraftText(accumulatedRaw);
        if (cleanedPartial) {
          onToken?.(cleanedPartial);
        }
      }
      return parsed?.done === true;
    } catch {
      return false;
    }
  };

  try {
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        think: false,
        stream: true,
        options: {
          temperature: 0.3,
          repeat_penalty: 1.08,
          num_predict: Math.max(responseTokens || 512, 512),
          num_ctx: hasDocSources ? 4096 : 2048,
        },
        messages: [
          { role: 'system', content: systemPrompt },
          ...history.slice(-8),
        ],
      }),
    });

    if (!res.ok) {
      return { completed: false, aborted: false, timedOut: false, reachable: false, draft: '' };
    }
    reachedServer = true;

    // Handle non-streaming fallback or readable NDJSON stream
    if (!res.body || typeof res.body.getReader !== 'function') {
      const data = await res.json().catch(() => null);
      const rawContent = extractOllamaChunkText(data);
      const cleaned = cleanStreamingDraftText(rawContent);
      if (cleaned) {
        onToken?.(cleaned);
        return {
          completed: true,
          aborted: false,
          timedOut: false,
          reachable: true,
          draft: cleaned,
        };
      }
      return {
        completed: false,
        aborted: controller.signal.aborted,
        timedOut,
        reachable: true,
        draft: cleaned,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let doneFlag = false;

    try {
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        if (value) {
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            if (processNdjsonLine(rawLine)) {
              doneFlag = true;
            }
          }
        }
      }
    } catch (readErr) {
      if (!timedOut && !controller.signal.aborted) {
        throw readErr;
      }
    } finally {
      if (controller.signal.aborted) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
      }
    }

    // Flush any remaining complete NDJSON line in buffer (even after 30s timeout)
    if (buffer.trim()) {
      for (const remainingLine of buffer.split(/\r?\n/)) {
        if (processNdjsonLine(remainingLine)) {
          doneFlag = true;
        }
      }
    }

    const finalDraft = cleanStreamingDraftText(accumulatedRaw);
    if (finalDraft) {
      onToken?.(finalDraft);
    }

    if (timedOut) {
      return {
        completed: Boolean(finalDraft),
        aborted: true,
        timedOut: true,
        reachable: true,
        draft: finalDraft,
      };
    }

    if (controller.signal.aborted) {
      return {
        completed: Boolean(finalDraft),
        aborted: true,
        timedOut: false,
        reachable: true,
        draft: finalDraft,
      };
    }

    return {
      completed: Boolean(finalDraft) && (doneFlag || accumulatedRaw.length > 0),
      aborted: false,
      timedOut: false,
      reachable: true,
      draft: finalDraft,
    };
  } catch (err) {
    // Flush any complete JSON line that arrived before abort/error
    if (buffer.trim()) {
      for (const remainingLine of buffer.split(/\r?\n/)) {
        processNdjsonLine(remainingLine);
      }
    }
    const partialDraft = cleanStreamingDraftText(accumulatedRaw);
    const isAbort =
      timedOut ||
      controller.signal.aborted ||
      (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message)));
    return {
      completed: timedOut && Boolean(partialDraft),
      aborted: isAbort,
      timedOut,
      reachable: reachedServer || (isAbort && Boolean(partialDraft)),
      draft: partialDraft,
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

interface AdkRunTransportResult {
  ok: boolean;
  events?: unknown[];
  errorReason?: string;
}

/**
 * Shared Google ADK api_server `/run` transport with HTTP 404 session-creation fallback
 * (`POST /apps/app/users/aster_user/sessions/<sessionId>` with `{}`) and 90-second timeout.
 */
async function executeAdkRunRequest(params: {
  bridgeBase: string;
  sessionId: string;
  messageText: string;
  timeoutMs?: number;
}): Promise<AdkRunTransportResult> {
  const { bridgeBase, sessionId, messageText, timeoutMs = AUDITOR_CONFIG.timeoutMs } = params;

  const runPayload = {
    appName: AUDITOR_CONFIG.appName,
    userId: AUDITOR_CONFIG.userId,
    sessionId,
    newMessage: {
      role: 'user',
      parts: [{ text: messageText }],
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const postRun = () =>
      fetch(`${bridgeBase}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(runPayload),
      });

    let res = await postRun();

    // If /run returns HTTP 404 (session not found), create the session first and retry /run
    if (res.status === 404) {
      const sessionUrl = `${bridgeBase}/apps/${AUDITOR_CONFIG.appName}/users/${AUDITOR_CONFIG.userId}/sessions/${encodeURIComponent(
        sessionId
      )}`;
      const createRes = await fetch(sessionUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({}),
      });

      if (!createRes.ok && createRes.status !== 409) {
        const errSnippet = (await createRes.text().catch(() => '')).slice(0, 220).trim();
        return {
          ok: false,
          errorReason: `ADK session creation failed (HTTP ${createRes.status})${
            errSnippet ? `: ${errSnippet}` : '.'
          }`,
        };
      }

      res = await postRun();
    }

    const rawBody = await res.text().catch(() => '');

    if (!res.ok) {
      let detail = '';
      try {
        const parsedErr = rawBody ? JSON.parse(rawBody) : null;
        if (parsedErr && typeof parsedErr === 'object') {
          const obj = parsedErr as Record<string, unknown>;
          detail = safeToString(obj?.detail ?? obj?.error ?? obj?.message).trim();
        }
      } catch {
        detail = rawBody.replace(/\s+/g, ' ').trim().slice(0, 200);
      }
      return {
        ok: false,
        errorReason: `Auditor server returned HTTP ${res.status}${detail ? `: ${detail}` : '.'}`,
      };
    }

    let parsedJson: unknown = null;
    try {
      parsedJson = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsedJson = null;
    }

    if (!Array.isArray(parsedJson)) {
      return {
        ok: false,
        errorReason: 'Auditor server returned an empty or unexpected ADK event response.',
      };
    }

    return { ok: true, events: parsedJson };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
    return {
      ok: false,
      errorReason: isAbort
        ? 'Auditor server request timed out after 90s while waking up. Please retry once the server is warm.'
        : err instanceof Error
        ? err.message
        : `Could not reach auditor server at ${bridgeBase}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluate Track B's own blind verification outcome:
 * - 'incomplete': Track B failed to produce a substantive answer.
 * - 'unverified-no-sources': 0 clickable reference URLs OR search timeout/failure/internal-knowledge fallback.
 * - 'verified': 1+ clickable reference URLs AND positive OVERALL VERDICT (Accurate/Verified).
 * - 'unverified-check-report': 1+ clickable reference URLs AND negative OVERALL VERDICT (Inaccurate/Unverified/etc.).
 * - 'grounded-verdict-missing': 1+ clickable reference URLs AND no OVERALL VERDICT found (no search error).
 */
export function evaluateTrackBStatus(params: {
  verifiedAnswer: string;
  overallVerdict: string;
  rawCriticReport?: string;
  references?: AuditReference[];
}): GroundingVerificationStatus | 'incomplete' {
  const { verifiedAnswer, overallVerdict, rawCriticReport = '', references = [] } = params;
  const cleaned = cleanAsterText(verifiedAnswer || '').trim();
  if (!cleaned || isApologyOrFallbackText(cleaned)) {
    return 'incomplete';
  }
  const classified = classifyGroundingAuditStatus({
    references,
    rawCriticReport,
    overallVerdict,
  });
  if (classified === 'verified' && /^\s*(?:\*{0,2})?unverified(?:\*{0,2})?\b/i.test(cleaned)) {
    return 'unverified-check-report';
  }
  return classified;
}

export interface BlindAdkVerificationInput {
  question: string;
  conversationId: string;
  bridgeUrl?: string;
}

export interface BlindAdkVerificationOutput {
  ok: boolean;
  verifiedAnswer: string;
  audit: AuditMetadata;
}

/**
 * Track B (Blind Independent Verification — Render):
 * Sends ONLY the user's raw message in `newMessage.parts[0].text` (no Ollama draft,
 * no "Answer:" or web_search wrapper) so verification is completely unbiased.
 * Extracts the final answer from the last non-empty `reviser_agent` event and preserves
 * clickable Markdown links from `critic_agent`'s `### Reference` / `### References` section.
 */
export async function runBlindAdkVerification(
  input: BlindAdkVerificationInput
): Promise<BlindAdkVerificationOutput> {
  const { question, conversationId } = input;
  const bridgeBase = normalizeBridgeUrl(input.bridgeUrl);
  const sessionId = generateSessionId(conversationId);
  const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(bridgeBase);

  const transportRes = await executeAdkRunRequest({
    bridgeBase,
    sessionId,
    messageText: question.trim(),
  });

  if (!transportRes.ok || !Array.isArray(transportRes.events)) {
    return {
      ok: false,
      verifiedAnswer: '',
      audit: {
        status: 'unverified',
        agentName: AUDITOR_CONFIG.agentName,
        transport: isLocalHost ? 'local-bridge' : 'render-adk',
        sessionId,
        errorReason:
          transportRes.errorReason ||
          'Auditor server returned an empty or unexpected ADK event response.',
        auditedAt: new Date().toISOString(),
      },
    };
  }

  const parsed = parseAdkRunEvents(transportRes.events);
  const finalVerified = parsed.verifiedAnswer || parsed.auditReport;
  if (!finalVerified) {
    return {
      ok: false,
      verifiedAnswer: '',
      audit: {
        status: 'unverified',
        agentName: AUDITOR_CONFIG.agentName,
        transport: isLocalHost ? 'local-bridge' : 'render-adk',
        sessionId,
        errorReason: 'Auditor server returned an empty response with no reviser_agent answer.',
        auditedAt: new Date().toISOString(),
      },
    };
  }

  const trackBStatus = evaluateTrackBStatus({
    verifiedAnswer: finalVerified,
    overallVerdict: parsed.overallVerdict,
    rawCriticReport: parsed.rawCriticReport,
    references: parsed.references,
  });

  return {
    ok: trackBStatus === 'verified',
    verifiedAnswer: finalVerified,
    audit: {
      status: trackBStatus,
      agentName: AUDITOR_CONFIG.agentName,
      transport: isLocalHost ? 'local-bridge' : 'render-adk',
      sessionId,
      auditReport: parsed.auditReport,
      critic_report: parsed.auditReport,
      trackBCriticReport: parsed.auditReport,
      overallVerdict: parsed.overallVerdict || undefined,
      claims: parsed.claims,
      references: parsed.references,
      auditedAt: new Date().toISOString(),
    },
  };
}

const DRAFT_CORRECTION_VERDICT_REGEX =
  /\b(?:inaccurate|partially\s+accurate|failed|fail|false|incorrect|refuted|contradicted)\b/i;

const DRAFT_ACCURATE_VERDICT_REGEX =
  /^(?:accurate|verified|supported|confirmed|correct|true)$/i;

export interface ParsedDraftDiffResult {
  ok: boolean;
  criticReport: string;
  rawCriticReport: string;
  claims: AuditClaim[];
  draftOverallVerdict: string;
  agreementCount?: AuditAgreementCount;
  hasDraftCorrections: boolean;
}

/**
 * Parse Track C (`[DRAFT_DIFF_ONLY]`) ADK events:
 * Reads ONLY `critic_agent` (explicitly ignores `reviser_agent`) to extract
 * Aster's claim-by-claim verdicts, agreement count, and draft OVERALL VERDICT.
 */
export function parseDraftDiffCriticEvents(events: unknown): ParsedDraftDiffResult {
  if (!Array.isArray(events)) {
    return {
      ok: false,
      criticReport: '',
      rawCriticReport: '',
      claims: [],
      draftOverallVerdict: '',
      hasDraftCorrections: false,
    };
  }

  let lastCriticText = '';
  for (const rawEv of events) {
    if (!rawEv || typeof rawEv !== 'object') continue;
    const ev = rawEv as AdkEventObject;
    const author = typeof ev.author === 'string' ? ev.author.trim() : '';
    // Explicitly parse ONLY critic_agent; ignore reviser_agent on Track C
    if (author !== 'critic_agent') continue;
    const text = joinNonEmptyEventText(ev);
    if (text) {
      lastCriticText = text;
    }
  }

  if (!lastCriticText) {
    return {
      ok: false,
      criticReport: '',
      rawCriticReport: '',
      claims: [],
      draftOverallVerdict: '',
      hasDraftCorrections: false,
    };
  }

  const parsed = parseCriticReport(lastCriticText);
  const claims = parsed.claims;
  const draftOverallVerdict = parsed.overallVerdict;

  // Compute agreement count across evaluated claims (or fall back to explicit ratio in critic text)
  let agreementCount: AuditAgreementCount | undefined;
  if (claims.length > 0) {
    const accurate = claims.filter(
      (c) =>
        Boolean(c.verdict) &&
        !DRAFT_CORRECTION_VERDICT_REGEX.test(c.verdict || '') &&
        DRAFT_ACCURATE_VERDICT_REGEX.test((c.verdict || '').trim())
    ).length;
    agreementCount = { accurate, total: claims.length };
  } else {
    const ratioMatch = lastCriticText.match(
      /\b(?:agreement|matched|accurate(?:\s+claims)?)\s*[:\-–—]?\s*(\d+)\s*(?:\/|out\s+of)\s*(\d+)\b/i
    );
    if (ratioMatch) {
      const accurate = Number(ratioMatch[1]);
      const total = Number(ratioMatch[2]);
      if (Number.isFinite(accurate) && Number.isFinite(total) && total > 0 && accurate <= total) {
        agreementCount = { accurate, total };
      }
    }
  }

  // Flag draft corrections if ANY claim is Inaccurate / Partially Accurate (or draft OVERALL VERDICT is)
  const hasFlaggedClaim = claims.some(
    (c) => Boolean(c.verdict) && DRAFT_CORRECTION_VERDICT_REGEX.test(c.verdict || '')
  );
  const hasFlaggedOverall = Boolean(
    draftOverallVerdict && DRAFT_CORRECTION_VERDICT_REGEX.test(draftOverallVerdict)
  );
  const hasExplicitLineFlag =
    claims.length === 0 &&
    /(?:verdict|assessment|status)\s*[:\-–—]\s*(?:\*{1,2})?(?:inaccurate|partially\s+accurate|failed|incorrect)/i.test(
      lastCriticText
    );

  const hasDraftCorrections = hasFlaggedClaim || hasFlaggedOverall || hasExplicitLineFlag;

  return {
    ok: true,
    criticReport: cleanAuditReportText(lastCriticText),
    rawCriticReport: lastCriticText,
    claims,
    draftOverallVerdict,
    agreementCount,
    hasDraftCorrections,
  };
}

export interface RunDraftDiffAuditInput {
  question: string;
  verifiedAnswer: string;
  localDraft: string;
  bridgeUrl?: string;
}

export interface RunDraftDiffAuditOutput extends ParsedDraftDiffResult {
  diffSessionId: string;
  errorReason?: string;
}

/**
 * Track C (Background Draft Audit — Render):
 * Fires one background POST `/run` on an isolated `diff-<uuid>` sessionId so it never
 * pollutes main chat history, comparing Aster's completed local draft against Track B's
 * verified ground truth and parsing ONLY `critic_agent`.
 */
export async function runDraftDiffAudit(
  input: RunDraftDiffAuditInput
): Promise<RunDraftDiffAuditOutput> {
  const { question, verifiedAnswer, localDraft } = input;
  const bridgeBase = normalizeBridgeUrl(input.bridgeUrl);
  const diffSessionId = `diff-${generateRandomUuid()}`;

  const diffPrompt = [
    '[DRAFT_DIFF_ONLY]',
    `Question: ${question.trim()}`,
    `Verified Ground Truth: ${verifiedAnswer.trim()}`,
    `Local Draft (Aster): ${localDraft.trim()}`,
  ].join('\n');

  const transportRes = await executeAdkRunRequest({
    bridgeBase,
    sessionId: diffSessionId,
    messageText: diffPrompt,
  });

  if (!transportRes.ok || !Array.isArray(transportRes.events)) {
    return {
      ok: false,
      diffSessionId,
      criticReport: '',
      rawCriticReport: '',
      claims: [],
      draftOverallVerdict: '',
      hasDraftCorrections: false,
      errorReason: transportRes.errorReason || 'Draft diff audit did not return ADK events.',
    };
  }

  const parsed = parseDraftDiffCriticEvents(transportRes.events);
  return {
    ...parsed,
    diffSessionId,
  };
}

export interface RunAuditorInput {
  question: string;
  draft: string;
  conversationId: string;
  bridgeUrl?: string;
}

export interface RunAuditorOutput {
  verifiedAnswer: string;
  audit: AuditMetadata;
}

/**
 * Legacy / explicit-draft ADK `/run` helper (used when the user explicitly pastes a
 * `"User Question: ... Draft LLM Answer: ..."` prompt to audit).
 */
export async function runLlmAuditor(input: RunAuditorInput): Promise<RunAuditorOutput> {
  const { question, draft, conversationId } = input;
  const { effectiveDraft, hasRealDraft } = normalizeAuditDraft(question, draft);
  const originalDraftForUi = hasRealDraft ? effectiveDraft : '';
  const bridgeBase = normalizeBridgeUrl(input.bridgeUrl);
  const sessionId = generateSessionId(conversationId);
  const isLocalHost = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(bridgeBase);

  const transportRes = await executeAdkRunRequest({
    bridgeBase,
    sessionId,
    messageText: `Question: ${question.trim()}\nAnswer: ${effectiveDraft}`,
  });

  if (!transportRes.ok || !Array.isArray(transportRes.events)) {
    return {
      verifiedAnswer: originalDraftForUi,
      audit: {
        status: 'unverified',
        agentName: AUDITOR_CONFIG.agentName,
        transport: isLocalHost ? 'local-bridge' : 'render-adk',
        sessionId,
        originalDraft: originalDraftForUi,
        errorReason:
          transportRes.errorReason ||
          'Auditor server returned an empty or unexpected ADK event response.',
        auditedAt: new Date().toISOString(),
      },
    };
  }

  const parsed = parseAdkRunEvents(transportRes.events);
  const finalVerified = parsed.verifiedAnswer || parsed.auditReport;
  if (finalVerified) {
    return {
      verifiedAnswer: finalVerified,
      audit: {
        status: parsed.auditStatus,
        agentName: AUDITOR_CONFIG.agentName,
        transport: isLocalHost ? 'local-bridge' : 'render-adk',
        sessionId,
        originalDraft: originalDraftForUi,
        auditReport: parsed.auditReport,
        critic_report: parsed.auditReport,
        overallVerdict: parsed.overallVerdict || undefined,
        claims: parsed.claims,
        references: parsed.references,
        auditedAt: new Date().toISOString(),
      },
    };
  }

  return {
    verifiedAnswer: originalDraftForUi,
    audit: {
      status: 'unverified',
      agentName: AUDITOR_CONFIG.agentName,
      transport: isLocalHost ? 'local-bridge' : 'render-adk',
      sessionId,
      originalDraft: originalDraftForUi,
      errorReason: 'Auditor server returned an empty or unexpected ADK event response.',
      auditedAt: new Date().toISOString(),
    },
  };
}
