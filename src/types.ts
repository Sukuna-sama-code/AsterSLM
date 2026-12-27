export type WorkspaceTab =
  | 'chat'
  | 'calculator'
  | 'library'
  | 'optimizer'
  | 'desktop-cli'
  | 'upgrade-diff'
  | 'settings';

export interface SourceItem {
  kind: 'document' | 'web';
  document_id?: string;
  page?: number;
  title: string;
  url: string;
  snippet: string;
  evidence_type: 'document' | 'full_page' | 'search_excerpt';
  fetched_at?: string;
  fetch_error?: string;
}

export interface PlotData {
  x: number[];
  y: (number | null)[];
  label: string;
}

export interface LinkCheckResult {
  url: string;
  ok: boolean;
  status: number | null;
  title?: string;
  error?: string;
}

export interface AuditReference {
  title: string;
  url: string;
}

export interface AuditClaim {
  claim: string;
  verdict?: string;
  justification?: string;
}

export interface AuditAgreementCount {
  accurate: number;
  total: number;
}

export interface AuditMetadata {
  status:
    | 'verified'
    | 'verified-corrected'
    | 'unverified-no-sources'
    | 'unverified-check-report'
    | 'grounded-verdict-missing'
    | 'incomplete'
    | 'unverified';
  agentName: string;
  transport?: 'render-adk' | 'local-bridge' | 'none';
  sessionId?: string;
  diffSessionId?: string;
  originalDraft?: string;
  auditReport?: string;
  critic_report?: string;
  trackBCriticReport?: string;
  overallVerdict?: string;
  draftOverallVerdict?: string;
  agreementCount?: AuditAgreementCount;
  diffPending?: boolean;
  diffPerformed?: boolean;
  diffError?: string;
  auditedQuestion?: string;
  summary?: string;
  claims?: Array<string | AuditClaim>;
  linkChecks?: LinkCheckResult[];
  references?: AuditReference[];
  sources?: AuditReference[];
  links?: AuditReference[];
  urls?: string[];
  region?: string;
  errorReason?: string;
  auditedAt?: string;
}

export interface DraftAuditResult {
  criticReport: string;
  claims: AuditClaim[];
  overallVerdict?: string;
  agreementCount?: AuditAgreementCount;
  hasDraftCorrections: boolean;
  diffSessionId?: string;
  auditedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  tool?: string | null;
  warning?: string | null;
  sources?: SourceItem[];
  plot?: PlotData;
  audit?: AuditMetadata;
  localDraft?: string;
  draftAudit?: DraftAuditResult;
  draftAuditPending?: boolean;
  draftAuditError?: string;
  streamStatus?: string;
  isStreaming?: boolean;
  timestamp: string;
  tokensPerSec?: number;
  elapsedMs?: number;
}

export interface ConversationRecord {
  id: string;
  title: string;
  updated_at: string;
  messages: ChatMessage[];
}

export interface DocumentChunk {
  id: number;
  document_id: string;
  page: number;
  text: string;
}

export interface DocumentRecord {
  id: string;
  name: string;
  pages: number;
  characters: number;
  chunks: number;
  created_at: string;
  rawTextPages: string[];
}

export interface AsterSettings {
  offline_mode: boolean;
  save_chats: boolean;
  memory_enabled: boolean;
  memory_text: string;
  custom_instructions: string;
  response_tokens: 256 | 512 | 1024;
  preferred_model: string;
  // v3.0 performance & memory settings
  kv_cache_type: 'f16' | 'q8_0' | 'q4_0';
  flash_attention: boolean;
  dynamic_ctx: boolean;
  cpu_threads: number;
  keep_alive: string;
  // v3.0 LLM Auditor bridge endpoint
  auditor_bridge_url?: string;
}

export interface CalculationResult {
  exact: string;
  numeric: string;
  precision: number;
  elapsed_ms: number;
  warning?: string | null;
  plot?: PlotData;
}

export interface UpgradedFileSpec {
  filename: string;
  targetPath: string;
  category: 'core' | 'desktop-cli' | 'launcher' | 'model';
  status: 'fixed' | 'upgraded' | 'new';
  summary: string;
  changes: string[];
  content: string;
}
