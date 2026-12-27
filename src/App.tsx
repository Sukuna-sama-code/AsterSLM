import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  MessageSquare,
  Calculator,
  BookOpen,
  Settings,
  RefreshCw,
  ArrowUp,
  Globe,
  Plus,
  Trash2,
  Download,
  Share2,
  Check,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Link2,
  Copy,
  X,
  GitCompare,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  AsterSettings,
  AuditMetadata,
  ChatMessage,
  ConversationRecord,
  DocumentRecord,
  DraftAuditResult,
  SourceItem,
  WorkspaceTab,
} from './types';
import {
  detectDirectMath,
  detectNaturalPlotOrRoot,
  searchLocalDocuments,
  synthesizeOfflineResponse,
} from './services/asterEngine';
import { ASTER_SYSTEM_PROMPT, cleanAsterText } from './services/textCleaner';
import { CalculatorPanel } from './components/CalculatorPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { PlotViewer } from './components/PlotViewer';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { AuditReportDrawer } from './components/AuditReportDrawer';
import { ClaySceneBackground } from './components/ClaySceneBackground';
import { MathMessageRenderer } from './components/MathMessageRenderer';
import asterInfinityLogo from './assets/images/aster_infinity_logo_1798362940798.jpg';
import {
  AUDITOR_CONFIG,
  BridgeHealthStatus,
  containsUrl,
  isSafeHttpUrl,
  migrateBridgeUrl,
  normalizeBridgeUrl,
  parseExplicitDraftPrompt,
  probeAuditorBridge,
  resolveDisplayAuditStatus,
  runBlindAdkVerification,
  runDraftDiffAudit,
  runLlmAuditor,
  safeToString,
  streamLocalOllamaDraft,
} from './services/auditorService';

const INITIAL_DOCUMENTS: DocumentRecord[] = [
  {
    id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    name: 'aster_v3_optimization_manual.txt',
    pages: 2,
    characters: 1380,
    chunks: 3,
    created_at: '2026-10-27T10:00:00Z',
    rawTextPages: [
      'Aster v3.0 Local Small Language Model Architecture & Optimization Guide. Aster runs pretrained Qwen3 1.7B and Qwen3 4B locally via Ollama on port 11434. To minimize laptop RAM usage, enable OLLAMA_KV_CACHE_TYPE=q8_0 (saves 48% KV cache memory) and OLLAMA_FLASH_ATTENTION=1 (reduces compute buffer overhead by 125 MB and accelerates prefill by 22%). Dynamic context sizing uses 1536 tokens for standard chat turns and expands to 4096 tokens only when document passages or web sources are supplied.',
      'Browser-Free Laptop Operation: Run python aster_cli.py (or CLI_Aster.cmd) for an interactive terminal REPL and pipe interface that consumes 0 MB of browser memory. Or run python aster_desktop.py --native-tk (or Desktop_Aster.cmd) to open a native dark-mode Python Tkinter desktop window without launching Chrome or Edge.',
    ],
  },
  {
    id: 'f0e9d8c7b6a594837261504f3e2d1c0b',
    name: 'scientific_constants_and_orbital_notes.txt',
    pages: 1,
    characters: 640,
    chunks: 1,
    created_at: '2026-10-27T10:05:00Z',
    rawTextPages: [
      'Reference Sheet: The Juniper deep-space probe uses cobalt-blue thermal telemetry labels and is scheduled for launch in 2041. Standard gravitational acceleration is 9.80665 m/s^2. Exact symbolic calculations in Aster use SymPy AST validation with 15 to 100 significant digits, while unit conversions use Pint and bracketed roots use 256-step bisection.',
    ],
  },
];

const DEFAULT_SETTINGS: AsterSettings = {
  offline_mode: false,
  save_chats: true,
  memory_enabled: false,
  memory_text: '',
  custom_instructions: '',
  response_tokens: 512,
  preferred_model: 'aster:latest',
  kv_cache_type: 'q8_0',
  flash_attention: true,
  dynamic_ctx: true,
  cpu_threads: 6,
  keep_alive: '5m',
  auditor_bridge_url: AUDITOR_CONFIG.defaultBridgeUrl,
};

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');

  // Persisted Settings with automatic startup migration from empty / 127.0.0.1 / localhost bridge URLs
  const [settings, setSettings] = useState<AsterSettings>(() => {
    try {
      const saved = localStorage.getItem('aster_v3_settings');
      const legacyBridge = localStorage.getItem('bridgeUrl');
      const parsed = saved ? JSON.parse(saved) : {};
      const merged: AsterSettings = { ...DEFAULT_SETTINGS, ...(parsed || {}) };
      const rawBridge = merged.auditor_bridge_url || legacyBridge || '';
      const migratedBridge = migrateBridgeUrl(rawBridge);
      const needsSave =
        !saved ||
        merged.auditor_bridge_url !== migratedBridge ||
        (legacyBridge !== null && migrateBridgeUrl(legacyBridge) !== legacyBridge);
      merged.auditor_bridge_url = migratedBridge;
      if (needsSave) {
        localStorage.setItem('aster_v3_settings', JSON.stringify(merged));
        if (legacyBridge !== null) {
          localStorage.setItem('bridgeUrl', migratedBridge);
        }
      }
      return merged;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [settingsForm, setSettingsForm] = useState<AsterSettings>(settings);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState('');

  // Local Document Library
  const [documents, setDocuments] = useState<DocumentRecord[]>(() => {
    try {
      const saved = localStorage.getItem('aster_v3_documents');
      return saved ? JSON.parse(saved) : INITIAL_DOCUMENTS;
    } catch {
      return INITIAL_DOCUMENTS;
    }
  });
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([
    INITIAL_DOCUMENTS[0].id,
  ]);

  // Saved Conversations
  const [conversations, setConversations] = useState<ConversationRecord[]>(() => {
    try {
      const saved = localStorage.getItem('aster_v3_conversations');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [currentConvId, setCurrentConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [webLookup, setWebLookup] = useState(true);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatusText, setChatStatusText] = useState('');
  const [chatError, setChatError] = useState('');
  const [ollamaConnected, setOllamaConnected] = useState(false);
  const [installedModels, setInstalledModels] = useState<{ name: string; size: number }[]>([
    { name: 'aster:latest', size: 1400000000 },
    { name: 'aster:4b', size: 2600000000 },
  ]);
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [expandedDraftIds, setExpandedDraftIds] = useState<Record<string, boolean>>({});

  // Render ADK LLM Auditor server health state
  const [bridgeStatus, setBridgeStatus] = useState<BridgeHealthStatus>({
    connected: false,
    authReady: false,
  });
  const [probingBridge, setProbingBridge] = useState(false);
  const inFlightDiffIdsRef = useRef<Set<string>>(new Set());

  const patchMessageById = (
    convId: string | null,
    msgId: string,
    updater: (msg: ChatMessage) => ChatMessage
  ) => {
    setMessages((prev) => prev.map((m) => (m.id === msgId ? updater(m) : m)));
    setConversations((prev) =>
      prev.map((c) => {
        const matchesConv = convId ? c.id === convId : c.messages.some((m) => m.id === msgId);
        if (!matchesConv) return c;
        return {
          ...c,
          updated_at: new Date().toISOString(),
          messages: c.messages.map((m) => (m.id === msgId ? updater(m) : m)),
        };
      })
    );
  };

  /**
   * On-demand Track C ([DRAFT_DIFF_ONLY]):
   * Runs when the user expands "View Claim & Link Audit Report" on any message with a
   * non-empty localDraft and no cached draftAudit (regardless of Track B's badge status),
   * then caches the parsed result on that message so reopening never sends a duplicate /run.
   */
  const handleRequestDraftDiff = (msg: ChatMessage, msgIdx: number, forceRetry = false) => {
    const audit = msg?.audit;
    const draftSource = safeToString(msg?.localDraft || audit?.originalDraft).trim();
    const hasCachedDraftAudit = Boolean(msg?.draftAudit || audit?.diffPerformed);
    const isCurrentlyAuditing = Boolean(
      msg?.draftAuditPending || audit?.diffPending || inFlightDiffIdsRef.current.has(msg.id)
    );
    const hasPriorError = Boolean(msg?.draftAuditError || audit?.diffError);

    if (!audit || !draftSource || hasCachedDraftAudit || isCurrentlyAuditing) {
      return;
    }
    if (!forceRetry && hasPriorError) {
      return;
    }

    let question = safeToString(audit.auditedQuestion).trim();
    if (!question) {
      for (let i = msgIdx - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user' && safeToString(messages[i]?.content).trim()) {
          question = safeToString(messages[i].content).trim();
          break;
        }
      }
    }
    if (!question) {
      question = 'Evaluate the factual accuracy of Aster’s local draft.';
    }

    const rawAnswerText = cleanAsterText(safeToString(msg.content));
    const localDraft = cleanAsterText(draftSource);
    const verifiedAnswer =
      audit.status === 'unverified' || !rawAnswerText
        ? 'No verified Track B answer available; grade Aster’s local draft directly for factual accuracy.'
        : rawAnswerText;

    const convIdForPatch = currentConvId;
    const bridgeBase = normalizeBridgeUrl(settings.auditor_bridge_url);
    inFlightDiffIdsRef.current.add(msg.id);

    patchMessageById(convIdForPatch, msg.id, (target) => ({
      ...target,
      draftAuditPending: true,
      draftAuditError: undefined,
      audit: target.audit
        ? {
            ...target.audit,
            diffPending: true,
            diffError: undefined,
          }
        : target.audit,
    }));

    void runDraftDiffAudit({
      question,
      verifiedAnswer,
      localDraft,
      bridgeUrl: bridgeBase,
    })
      .then((diffRes) => {
        patchMessageById(convIdForPatch, msg.id, (target) => {
          if (!target.audit) {
            return {
              ...target,
              draftAuditPending: false,
            };
          }
          // Strictly preserve Track B's clickable source links and original critic report
          const preservedReferences = Array.isArray(target.audit.references)
            ? target.audit.references
            : [];
          const preservedTrackBCritic =
            target.audit.trackBCriticReport || target.audit.critic_report;

          if (!diffRes.ok) {
            const errMsg =
              diffRes.errorReason || 'Track C auditor did not return a critic_agent grading report.';
            return {
              ...target,
              draftAuditPending: false,
              draftAuditError: errMsg,
              audit: {
                ...target.audit,
                diffPending: false,
                diffError: errMsg,
                references: preservedReferences,
                trackBCriticReport: preservedTrackBCritic,
              },
            };
          }

          const cachedDraftAudit: DraftAuditResult = {
            criticReport: diffRes.criticReport,
            claims: diffRes.claims,
            overallVerdict: diffRes.draftOverallVerdict || undefined,
            agreementCount: diffRes.agreementCount,
            hasDraftCorrections: diffRes.hasDraftCorrections,
            diffSessionId: diffRes.diffSessionId,
            auditedAt: new Date().toISOString(),
          };

          // Upgrade badge from Verified -> Verified & Corrected ONLY when Track B was Verified
          // and Track C flagged issues in Aster's local draft; preserve all other Track B badges.
          const currentEffectiveStatus = resolveDisplayAuditStatus(target.audit);
          const nextStatus: AuditMetadata['status'] =
            currentEffectiveStatus === 'verified' && diffRes.hasDraftCorrections
              ? 'verified-corrected'
              : target.audit.status;

          return {
            ...target,
            draftAudit: cachedDraftAudit,
            draftAuditPending: false,
            draftAuditError: undefined,
            audit: {
              ...target.audit,
              status: nextStatus,
              diffPending: false,
              diffPerformed: true,
              diffError: undefined,
              diffSessionId: diffRes.diffSessionId,
              references: preservedReferences,
              trackBCriticReport: preservedTrackBCritic,
              draftOverallVerdict: diffRes.draftOverallVerdict || undefined,
              agreementCount: diffRes.agreementCount,
            },
          };
        });
      })
      .catch((err) => {
        const errMsg =
          err instanceof Error ? err.message : 'Track C draft grading request failed unexpectedly.';
        patchMessageById(convIdForPatch, msg.id, (target) => ({
          ...target,
          draftAuditPending: false,
          draftAuditError: errMsg,
          audit: target.audit
            ? {
                ...target.audit,
                diffPending: false,
                diffError: errMsg,
              }
            : target.audit,
        }));
      })
      .finally(() => {
        inFlightDiffIdsRef.current.delete(msg.id);
      });
  };

  const generateId = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      try {
        return crypto.randomUUID();
      } catch {
        // fallback
      }
    }
    return 'id_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
  };

  const getShareableUrl = (): string => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      const origin = window.location.origin.replace(/\/+$/, '');
      const host = window.location.hostname.toLowerCase();
      const isAiStudioSandbox =
        host === 'aistudio.google.com' ||
        host.endsWith('.aistudio.google.com') ||
        /^ais-(dev|pre)-/i.test(host) ||
        (host.endsWith('.run.app') && host.includes('ais-'));
      if (!isAiStudioSandbox && /^https?:\/\//i.test(origin)) {
        return origin;
      }
    }
    return 'https://localslm.ai.studio';
  };

  const shareableUrl = getShareableUrl();

  const handleCopyShareUrl = () => {
    const url = getShareableUrl();
    navigator.clipboard.writeText(url);
    setCopiedShareUrl(true);
    setTimeout(() => setCopiedShareUrl(false), 2200);
  };

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeTab !== 'chat' || messages.length === 0) return;
    const scrollToBottom = () => {
      const container = chatScrollRef.current;
      if (container) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth',
        });
      }
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    };
    const timer = setTimeout(scrollToBottom, 40);
    return () => clearTimeout(timer);
  }, [messages.length, chatBusy, activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem('aster_v3_settings', JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem('aster_v3_documents', JSON.stringify(documents));
    } catch {
      // ignore
    }
  }, [documents]);

  useEffect(() => {
    try {
      localStorage.setItem('aster_v3_conversations', JSON.stringify(conversations));
    } catch {
      // ignore
    }
  }, [conversations]);

  const probeLocalRuntime = async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1200);
      const res = await fetch('http://127.0.0.1:11434/api/tags', {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.models) && data.models.length > 0) {
          setInstalledModels(
            data.models.map((m: { name: string; size?: number }) => ({
              name: m.name,
              size: m.size || 1400000000,
            }))
          );
        }
        setOllamaConnected(true);
        return;
      }
    } catch {
      // offline built-in engine remains ready
    }
    setOllamaConnected(false);
  };

  const checkAuditorBridge = async (overrideUrl?: string): Promise<BridgeHealthStatus> => {
    setProbingBridge(true);
    try {
      const status = await probeAuditorBridge(
        normalizeBridgeUrl(overrideUrl || settings.auditor_bridge_url)
      );
      setBridgeStatus(status);
      return status;
    } finally {
      setProbingBridge(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    // Automatic startup migration check for bridgeUrl / auditor_bridge_url
    const migratedUrl = migrateBridgeUrl(settings.auditor_bridge_url);
    if (migratedUrl !== settings.auditor_bridge_url) {
      const migratedSettings = { ...settings, auditor_bridge_url: migratedUrl };
      setSettings(migratedSettings);
      setSettingsForm(migratedSettings);
      try {
        localStorage.setItem('aster_v3_settings', JSON.stringify(migratedSettings));
        if (localStorage.getItem('bridgeUrl') !== null) {
          localStorage.setItem('bridgeUrl', migratedUrl);
        }
      } catch {
        // ignore
      }
    }

    probeLocalRuntime();
    if (!settings.offline_mode) {
      checkAuditorBridge(migratedUrl).then((status) => {
        // Auto-retry once on startup if the Render ADK server is waking from cold start
        if (!cancelled && !status.connected) {
          retryTimer = setTimeout(() => {
            if (!cancelled) {
              checkAuditorBridge(migratedUrl);
            }
          }, 3000);
        }
      });
    }

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const handleToggleOfflineMode = () => {
    const nextMode = !settings.offline_mode;
    const nextSettings = { ...settings, offline_mode: nextMode };
    setSettings(nextSettings);
    setSettingsForm(nextSettings);
    try {
      localStorage.setItem('aster_v3_settings', JSON.stringify(nextSettings));
    } catch {
      // ignore
    }
    setChatError('');
    if (!nextMode) {
      checkAuditorBridge(nextSettings.auditor_bridge_url);
    }
  };

  const handleSendChat = async (e?: React.FormEvent, overridePrompt?: string) => {
    if (e) e.preventDefault();
    if (chatBusy) return;
    const text = (overridePrompt !== undefined ? overridePrompt : chatInput).trim();
    if (!text) return;

    setChatError('');

    // If webLookup is enabled, seamlessly transition to Online mode if currently in offline mode
    let isOffline = settings.offline_mode;
    if (webLookup && isOffline) {
      isOffline = false;
      const nextSettings = { ...settings, offline_mode: false };
      setSettings(nextSettings);
      setSettingsForm(nextSettings);
      try {
        localStorage.setItem('aster_v3_settings', JSON.stringify(nextSettings));
      } catch {
        // ignore
      }
    }

    setChatBusy(true);
    setChatStatusText(
      isOffline ? 'Computing locally (Offline Mode)...' : AUDITOR_CONFIG.researchingStatusMessage
    );
    if (overridePrompt === undefined) setChatInput('');

    try {
      const userMsg: ChatMessage = {
        id: generateId(),
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };

      const updatedHistory = [...messages, userMsg];
      setMessages(updatedHistory);

      const started = performance.now();
      const activeConvId = currentConvId || generateId().replace(/-/g, '');

      let docSources: SourceItem[] = [];
      try {
        if (selectedDocIds.length > 0 && Array.isArray(documents)) {
          docSources = searchLocalDocuments(text, documents, selectedDocIds);
        }
      } catch {
        docSources = [];
      }

      let contextSnippet = '';
      if (docSources.length > 0) {
        contextSnippet = docSources
          .map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet}`)
          .join('\n\n');
      }

      const buildSystemPrompt = () =>
        [
          ASTER_SYSTEM_PROMPT,
          settings.custom_instructions?.trim()
            ? `User instructions: ${settings.custom_instructions.trim()}`
            : '',
          settings.memory_enabled && settings.memory_text?.trim()
            ? `User memory notes: ${settings.memory_text.trim()}`
            : '',
          contextSnippet ? `Reference document passages:\n${contextSnippet}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

      const persistFinalConversation = (finalMsgs: ChatMessage[]) => {
        if (!settings.save_chats) return;
        const convId = activeConvId;
        const title =
          conversations.find((c) => c.id === convId)?.title ||
          cleanAsterText(text).slice(0, 64);
        const updatedConv: ConversationRecord = {
          id: convId,
          title,
          updated_at: new Date().toISOString(),
          messages: finalMsgs,
        };
        setCurrentConvId(convId);
        setConversations((prev) => [
          updatedConv,
          ...prev.filter((c) => c.id !== convId),
        ]);
      };

      let finalAnswer = '';
      let usedTool: string | null = null;
      let usedWarning: string | null = null;
      let usedPlot: ChatMessage['plot'] = undefined;
      let finalSources = docSources;
      let usedModel = settings.preferred_model;
      let usedAudit: AuditMetadata | undefined = undefined;

      // Helper to query local Ollama on 127.0.0.1:11434 (used in Strict Offline Mode)
      const queryLocalOllama = async (): Promise<string | null> => {
        let reachable = ollamaConnected;
        if (!reachable) {
          try {
            const pController = new AbortController();
            const pTimer = setTimeout(() => pController.abort(), 1200);
            const pRes = await fetch('http://127.0.0.1:11434/api/tags', {
              signal: pController.signal,
            });
            clearTimeout(pTimer);
            if (pRes.ok) {
              reachable = true;
              setOllamaConnected(true);
            }
          } catch {
            return null;
          }
        }
        if (!reachable) return null;

        try {
          const oController = new AbortController();
          const oTimer = setTimeout(() => oController.abort(), 90000);
          const sysPrompt = buildSystemPrompt();

          const oRes = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: oController.signal,
            body: JSON.stringify({
              model: settings.preferred_model,
              think: false,
              stream: false,
              options: {
                temperature: 0.3,
                repeat_penalty: 1.08,
                num_predict: Math.max(settings.response_tokens || 512, 512),
                num_ctx: docSources.length > 0 ? 4096 : 2048,
              },
              messages: [
                { role: 'system', content: sysPrompt },
                ...updatedHistory.slice(-8).map((m) => ({ role: m.role, content: m.content })),
              ],
            }),
          });
          clearTimeout(oTimer);
          if (oRes.ok) {
            const oData = await oRes.json();
            const rawContent = typeof oData.message?.content === 'string' ? oData.message.content : '';
            const cleaned = cleanAsterText(rawContent);
            if (cleaned) {
              return cleaned;
            }
          }
        } catch {
          setOllamaConnected(false);
        }
        return null;
      };

      // 1. Check if user explicitly supplied "User Question: ... Draft LLM Answer: ..." in Online Mode
      const explicitDraft = !isOffline ? parseExplicitDraftPrompt(text) : null;

      // 2. Math / Exact calculation shortcut (always deterministic & instant)
      const mathExpr = explicitDraft ? null : detectDirectMath(text);
      const sciReq = explicitDraft ? null : detectNaturalPlotOrRoot(text);

      if (mathExpr || sciReq) {
        const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
        finalAnswer = offRes.answer;
        usedTool = offRes.tool;
        usedWarning = offRes.warning;
        usedPlot = offRes.plot;
        usedModel = 'aster-exact:sympy';
      } else if (isOffline) {
        // STRICT OFFLINE MODE: 100% local to 127.0.0.1:11434, zero external calls.
        const ollamaReply = await queryLocalOllama();
        if (ollamaReply) {
          finalAnswer = ollamaReply;
          usedModel = settings.preferred_model;
        } else if (docSources.length > 0) {
          const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
          finalAnswer = offRes.answer;
          usedTool = offRes.tool;
          usedWarning = offRes.warning;
          finalSources = offRes.sources;
        } else {
          const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
          finalAnswer = offRes.answer;
          usedTool = offRes.tool;
          usedWarning =
            offRes.warning ||
            'Local Ollama runtime (http://127.0.0.1:11434) is not running. Start ollama.exe or switch to Online Verified Mode.';
        }
      } else if (explicitDraft) {
        // Explicit user-supplied draft audit prompt
        setChatStatusText(AUDITOR_CONFIG.researchingStatusMessage);
        const draftAnswer = cleanAsterText(explicitDraft.draft);
        usedModel = `${settings.preferred_model} (supplied draft)`;
        let auditRes: Awaited<ReturnType<typeof runLlmAuditor>>;
        try {
          auditRes = await runLlmAuditor({
            question: explicitDraft.question,
            draft: draftAnswer,
            conversationId: activeConvId,
            bridgeUrl: normalizeBridgeUrl(settings.auditor_bridge_url),
          });
        } catch (auditErr) {
          auditRes = {
            verifiedAnswer: draftAnswer,
            audit: {
              status: 'unverified',
              agentName: AUDITOR_CONFIG.agentName,
              transport: 'none',
              originalDraft: draftAnswer,
              errorReason:
                auditErr instanceof Error
                  ? auditErr.message
                  : 'Auditor server failed unexpectedly. Showing supplied draft.',
              auditedAt: new Date().toISOString(),
            },
          };
        }
        usedAudit = auditRes?.audit ?? undefined;
        if (
          auditRes?.audit?.status === 'verified' ||
          auditRes?.audit?.status === 'unverified-no-sources' ||
          auditRes?.audit?.status === 'unverified-check-report' ||
          auditRes?.audit?.status === 'grounded-verdict-missing' ||
          auditRes?.audit?.status === 'incomplete'
        ) {
          const verifiedText = cleanAsterText(safeToString(auditRes?.verifiedAnswer));
          const agentLabel =
            safeToString(auditRes?.audit?.agentName).trim() || AUDITOR_CONFIG.agentName;
          finalAnswer = verifiedText || draftAnswer;
          usedModel = `${usedModel} -> ${agentLabel}`;
          setBridgeStatus({ connected: true, authReady: true, agent: agentLabel });
        } else {
          finalAnswer = draftAnswer;
        }
      } else {
        // ONLINE VERIFIED MODE: "Blind Parallel Race + On-Demand Diff" hybrid pipeline
        const assistantMsgId = generateId();
        const bridgeBase = normalizeBridgeUrl(settings.auditor_bridge_url);
        const hasUrl = containsUrl(text);
        const initialPill = hasUrl
          ? AUDITOR_CONFIG.researchingStatusMessage
          : AUDITOR_CONFIG.localDraftStatusMessage;

        const livePlaceholder: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: '',
          model: hasUrl ? AUDITOR_CONFIG.agentName : settings.preferred_model,
          streamStatus: initialPill,
          isStreaming: true,
          timestamp: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, livePlaceholder]);

        let trackBSettled = false;
        let trackADraft = '';
        let wakeUpTimer: ReturnType<typeof setTimeout> | undefined;

        // Track A (Local Speculative Draft — Ollama):
        // Skip if message contains a URL; otherwise run with a 30s timeout and NEVER abort
        // when Track B finishes first so it can quietly attach `localDraft` in the background.
        if (!hasUrl) {
          const sysPrompt = buildSystemPrompt();
          const ollamaHistory = updatedHistory
            .slice(-8)
            .map((m) => ({ role: m.role, content: m.content }));

          void streamLocalOllamaDraft({
            model: settings.preferred_model,
            systemPrompt: sysPrompt,
            history: ollamaHistory,
            responseTokens: settings.response_tokens,
            hasDocSources: docSources.length > 0,
            timeoutMs: 30000,
            onToken: (partialDraft) => {
              // Only stream live into bubble while Track B is still pending
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId && m.isStreaming
                    ? {
                        ...m,
                        content: partialDraft,
                        streamStatus: AUDITOR_CONFIG.localDraftStatusMessage,
                      }
                    : m
                )
              );
            },
          })
            .then((trackARes) => {
              const finalDraft = trackARes.draft.trim();
              if (finalDraft) {
                trackADraft = finalDraft;
                setOllamaConnected(true);

                // Functionally merge localDraft by messageId into both live messages & saved conversations
                patchMessageById(activeConvId, assistantMsgId, (m) => {
                  const nextAudit = m.audit
                    ? {
                        ...m.audit,
                        originalDraft: finalDraft,
                      }
                    : m.audit;

                  // If Track B already rendered the verified answer, merge localDraft quietly
                  if (!m.isStreaming) {
                    const shouldFallbackContent =
                      m.audit?.status === 'unverified' &&
                      safeToString(m.content).startsWith('Unable to reach local Ollama');
                    const nextModel =
                      shouldFallbackContent
                        ? settings.preferred_model
                        : m.model &&
                          !m.model.includes('->') &&
                          m.model !== settings.preferred_model
                        ? `${settings.preferred_model} -> ${m.model}`
                        : m.model;
                    return {
                      ...m,
                      content: shouldFallbackContent ? finalDraft : m.content,
                      model: nextModel,
                      warning: shouldFallbackContent ? null : m.warning,
                      localDraft: finalDraft,
                      audit: nextAudit,
                    };
                  }

                  // Track B still pending: display completed local draft while waiting for ADK
                  return {
                    ...m,
                    content: finalDraft,
                    localDraft: finalDraft,
                    streamStatus: AUDITOR_CONFIG.localDraftStatusMessage,
                    audit: nextAudit,
                  };
                });

                // If Track B is still pending a few seconds after Track A finishes, show wake-up status
                if (!trackBSettled) {
                  wakeUpTimer = setTimeout(() => {
                    if (!trackBSettled) {
                      setMessages((prev) =>
                        prev.map((m) =>
                          m.id === assistantMsgId && m.isStreaming
                            ? {
                                ...m,
                                streamStatus: AUDITOR_CONFIG.wakeUpStatusMessage,
                              }
                            : m
                        )
                      );
                    }
                  }, 3500);
                }
              } else {
                // Ollama unreachable or returned empty: silently mark unavailable (no error banner)
                if (!trackARes.reachable) {
                  setOllamaConnected(false);
                }
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === assistantMsgId && m.isStreaming
                      ? {
                          ...m,
                          streamStatus: AUDITOR_CONFIG.researchingStatusMessage,
                        }
                      : m
                  )
                );
              }
            })
            .catch(() => {
              setOllamaConnected(false);
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId && m.isStreaming
                    ? {
                        ...m,
                        streamStatus: AUDITOR_CONFIG.researchingStatusMessage,
                      }
                    : m
                )
              );
            });
        }

        // Track B (Blind Independent Verification — Render): sends ONLY raw user message
        let trackBRes: Awaited<ReturnType<typeof runBlindAdkVerification>>;
        try {
          trackBRes = await runBlindAdkVerification({
            question: text,
            conversationId: activeConvId,
            bridgeUrl: bridgeBase,
          });
        } catch (trackBErr) {
          trackBRes = {
            ok: false,
            verifiedAnswer: '',
            audit: {
              status: 'unverified',
              agentName: AUDITOR_CONFIG.agentName,
              transport: 'none',
              errorReason:
                trackBErr instanceof Error
                  ? trackBErr.message
                  : 'Auditor server failed unexpectedly.',
              auditedAt: new Date().toISOString(),
            },
          };
        }

        // Track B has finished: cancel wake-up timer, but DO NOT abort Track A!
        trackBSettled = true;
        if (wakeUpTimer) clearTimeout(wakeUpTimer);

        const trackBSucceeded =
          trackBRes.audit.status === 'verified' ||
          trackBRes.audit.status === 'unverified-no-sources' ||
          trackBRes.audit.status === 'unverified-check-report' ||
          trackBRes.audit.status === 'grounded-verdict-missing' ||
          trackBRes.audit.status === 'incomplete';
        const verifiedText = cleanAsterText(safeToString(trackBRes.verifiedAnswer));
        const agentLabel =
          safeToString(trackBRes.audit.agentName).trim() || AUDITOR_CONFIG.agentName;

        if (trackBSucceeded && verifiedText) {
          setBridgeStatus({ connected: true, authReady: true, agent: agentLabel });
        }

        const elapsedMs = Math.max(12, Math.round(performance.now() - started));

        const mergeTrackBIntoMessage = (existingMsg: ChatMessage): ChatMessage => {
          const existingDraft = cleanAsterText(
            safeToString(existingMsg.localDraft || existingMsg.audit?.originalDraft || trackADraft)
          );
          const hasExistingDraft = Boolean(existingDraft);

          let resolvedAnswer = '';
          let resolvedModel = settings.preferred_model;
          let resolvedWarning: string | null = null;
          let resolvedTool: string | null = null;
          let resolvedPlot: ChatMessage['plot'] = undefined;
          let resolvedSources = docSources;
          let resolvedAudit: AuditMetadata;

          if (trackBSucceeded && verifiedText) {
            resolvedAnswer = verifiedText;
            resolvedModel = hasExistingDraft
              ? `${settings.preferred_model} -> ${agentLabel}`
              : agentLabel;
            resolvedWarning = null;
            resolvedAudit = {
              ...trackBRes.audit,
              originalDraft: hasExistingDraft ? existingDraft : undefined,
              auditedQuestion: text,
            };
          } else if (hasExistingDraft) {
            // Track B failed: gracefully preserve Track A's completed draft with Unverified badge
            resolvedAnswer = existingDraft;
            resolvedModel = settings.preferred_model;
            resolvedAudit = {
              ...trackBRes.audit,
              status: 'unverified',
              originalDraft: existingDraft,
              auditedQuestion: text,
            };
          } else if (docSources.length > 0) {
            const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
            resolvedAnswer = offRes.answer;
            resolvedTool = offRes.tool;
            resolvedWarning = offRes.warning;
            resolvedPlot = offRes.plot;
            if (offRes.sources.length > 0) resolvedSources = offRes.sources;
            resolvedAudit = {
              ...trackBRes.audit,
              status: 'unverified',
              auditedQuestion: text,
            };
          } else {
            resolvedAnswer = `Unable to reach local Ollama (127.0.0.1:11434) or the ADK Auditor server (${bridgeBase}) to answer "${text.trim()}". The free Render instance may still be waking up — please retry in a few seconds.`;
            resolvedWarning =
              safeToString(trackBRes.audit.errorReason).trim() ||
              'ADK Auditor server and local Ollama runtime are currently unreachable.';
            resolvedAudit = {
              ...trackBRes.audit,
              status: 'unverified',
              auditedQuestion: text,
            };
          }

          const wordCount = resolvedAnswer.split(/\s+/).length;
          const tokPerSec = Number(
            ((wordCount * 1.3) / Math.max(0.15, elapsedMs / 1000)).toFixed(1)
          );

          return {
            ...existingMsg,
            content: cleanAsterText(resolvedAnswer),
            localDraft: hasExistingDraft ? existingDraft : existingMsg.localDraft,
            model: resolvedModel,
            tool: resolvedTool,
            warning: resolvedWarning ? cleanAsterText(resolvedWarning) : null,
            sources: resolvedSources,
            plot: resolvedPlot,
            audit: resolvedAudit,
            isStreaming: false,
            streamStatus: undefined,
            timestamp: new Date().toISOString(),
            elapsedMs,
            tokensPerSec: tokPerSec,
          };
        };

        // Functional update keyed by assistantMsgId so Track A's localDraft is never overwritten
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? mergeTrackBIntoMessage(m) : m))
        );

        if (settings.save_chats) {
          const convId = activeConvId;
          setCurrentConvId(convId);
          setConversations((prev) => {
            const existingConv = prev.find((c) => c.id === convId);
            const title = existingConv?.title || cleanAsterText(text).slice(0, 64);
            const existingAssistant = existingConv?.messages.find((m) => m.id === assistantMsgId);
            const mergedAssistant = mergeTrackBIntoMessage(existingAssistant || livePlaceholder);
            const nextConvMessages = existingAssistant
              ? (existingConv?.messages || []).map((m) =>
                  m.id === assistantMsgId ? mergedAssistant : m
                )
              : [...updatedHistory, mergedAssistant];
            const updatedConv: ConversationRecord = {
              id: convId,
              title,
              updated_at: new Date().toISOString(),
              messages: nextConvMessages,
            };
            return [updatedConv, ...prev.filter((c) => c.id !== convId)];
          });
        }

        return;
      }

      if (!finalAnswer || !finalAnswer.trim()) {
        throw new Error(
          'No response was returned by the model. Check that Ollama (127.0.0.1:11434) is running or retry.'
        );
      }

      const elapsedMs = Math.max(12, Math.round(performance.now() - started));
      const wordCount = finalAnswer.split(/\s+/).length;
      const tokPerSec = Number(
        ((wordCount * 1.3) / Math.max(0.15, elapsedMs / 1000)).toFixed(1)
      );

      const assistantMsg: ChatMessage = {
        id: generateId(),
        role: 'assistant',
        content: cleanAsterText(finalAnswer),
        model: usedModel,
        tool: usedTool,
        warning: usedWarning ? cleanAsterText(usedWarning) : null,
        sources: finalSources,
        plot: usedPlot,
        audit: usedAudit,
        timestamp: new Date().toISOString(),
        elapsedMs,
        tokensPerSec: tokPerSec,
      };

      const finalMessages = [...updatedHistory, assistantMsg];
      setMessages(finalMessages);
      persistFinalConversation(finalMessages);
    } catch (err) {
      setChatError(
        err instanceof Error
          ? err.message
          : 'Could not reach the local Ollama runtime (127.0.0.1:11434) or generate a response.'
      );
    } finally {
      setChatBusy(false);
      setChatStatusText('');
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  };

  const handleOpenConversation = (convId: string) => {
    if (!convId) {
      setCurrentConvId(null);
      setMessages([]);
      return;
    }
    const found = conversations.find((c) => c.id === convId);
    if (found) {
      setCurrentConvId(found.id);
      setMessages(found.messages);
      setActiveTab('chat');
    }
  };

  const handleDeleteConversation = () => {
    if (!currentConvId) return;
    setConversations((prev) => prev.filter((c) => c.id !== currentConvId));
    setCurrentConvId(null);
    setMessages([]);
  };

  const handleExportChat = () => {
    if (messages.length === 0) return;
    const exported = {
      app: 'Aster v3.0',
      format_version: 3,
      exported_at: new Date().toISOString(),
      messages,
    };
    const blob = new Blob([JSON.stringify(exported, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aster-conversation-${new Date().toISOString().slice(0, 19).replace(/[:.]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedSettings: AsterSettings = {
      ...settingsForm,
      auditor_bridge_url: normalizeBridgeUrl(settingsForm.auditor_bridge_url),
    };
    setSettingsForm(normalizedSettings);
    setSettings(normalizedSettings);
    if (normalizedSettings.offline_mode) setWebLookup(false);
    setSettingsSavedMsg('Settings saved locally.');
    setTimeout(() => setSettingsSavedMsg(''), 2500);
  };

  const toggleDocumentSelection = (id: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(id)
        ? prev.filter((item) => item !== id)
        : prev.length < 5
        ? [...prev, id]
        : prev
    );
  };

  const navItems: { id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'calculator', label: 'Calculator & Science', icon: Calculator },
    { id: 'library', label: 'Local Library (RAG)', icon: BookOpen },
    { id: 'settings', label: 'Settings & Privacy', icon: Settings },
  ];

  const activeWorkspaceLabel =
    activeTab === 'chat'
      ? 'Chat'
      : activeTab === 'calculator'
      ? 'Calculator & Science'
      : activeTab === 'library'
      ? 'Local Library (RAG)'
      : 'Settings & Privacy';

  const renderUnifiedComposer = () => (
    <div className="space-y-3 w-full">
      {chatError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E5B5A1] bg-[#FAF0E8] px-4 py-3 text-xs font-medium text-[#8E4735]"
        >
          {chatError}
        </div>
      )}

      <form
        onSubmit={(e) => handleSendChat(e)}
        className="rounded-[28px] clay-surface overflow-hidden p-2.5"
      >
        <label htmlFor="chat-input" className="sr-only">
          Message Aster
        </label>
        <textarea
          id="chat-input"
          rows={messages.length === 0 ? 3 : 2}
          maxLength={2000}
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSendChat();
            }
          }}
          placeholder="Search or ask anything..."
          className="w-full rounded-[20px] clay-inset px-4 pt-3.5 pb-2.5 text-sm text-[#2E2930] placeholder-[#948A96] focus:outline-none resize-y"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pt-2.5 pb-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (settings.offline_mode) {
                  const nextSettings = { ...settings, offline_mode: false };
                  setSettings(nextSettings);
                  setSettingsForm(nextSettings);
                  try {
                    localStorage.setItem('aster_v3_settings', JSON.stringify(nextSettings));
                  } catch {
                    // ignore
                  }
                  setWebLookup(true);
                  setChatError('');
                } else {
                  setWebLookup(!webLookup);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${
                webLookup && !settings.offline_mode
                  ? 'clay-pill-sky text-[#213B54]'
                  : 'clay-btn text-[#7E7682]'
              }`}
              title={
                settings.offline_mode
                  ? 'Click to switch to Online mode and enable Web Search Lookup'
                  : 'Toggle Google Search grounding for real-time web citations'
              }
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Web lookup</span>
              <span
                className={`text-[10px] uppercase font-mono px-1.5 py-0.5 rounded-full ${
                  webLookup && !settings.offline_mode
                    ? 'bg-[#FFFDFB] text-[#264D70]'
                    : 'bg-[#EDE3DC] text-[#7E7682]'
                }`}
              >
                {webLookup && !settings.offline_mode ? 'Live On' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleOfflineMode}
              title="Click to toggle between Online Verified Mode (Render ADK Auditor) and Strict Offline Mode"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${
                settings.offline_mode
                  ? 'clay-btn text-[#7A4B3C]'
                  : 'clay-pill-sky text-[#213B54]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  settings.offline_mode ? 'bg-[#D68D6D]' : 'bg-[#3C7FB8]'
                }`}
              />
              <span>{settings.offline_mode ? 'Offline' : 'Online Verified'}</span>
            </button>

            {!settings.offline_mode && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                title="Configure Render ADK Auditor Server URL"
                className="hidden md:inline-flex items-center gap-1.5 rounded-full clay-btn px-3 py-1.5 text-[11px] font-mono text-[#6A626F]"
              >
                <ShieldCheck
                  className={`w-3.5 h-3.5 ${
                    bridgeStatus.connected ? 'text-[#4D769C]' : 'text-[#C28162]'
                  }`}
                />
                <span>
                  {bridgeStatus.connected ? 'ADK Auditor Ready' : 'ADK Auditor (Cold Standby)'}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-[11px] text-[#7E7682]">
              Enter to send · Shift + Enter for new line
            </span>
            <button
              type="submit"
              disabled={chatBusy || !chatInput.trim()}
              aria-label="Send message"
              className="w-10 h-10 rounded-full clay-pill-peach text-[#2E2930] grid place-items-center disabled:opacity-45"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </form>
    </div>
  );

  return (
    <div className="relative h-dvh lg:h-screen w-full text-[#2E2930] overflow-hidden flex flex-col">
      {/* Static Zero-Overhead 3D Sculpted Claymorphic Studio Backdrop */}
      <ClaySceneBackground />

      <div className="relative z-10 flex-1 min-h-0 h-full grid grid-cols-1 lg:grid-cols-[296px_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] lg:grid-rows-1 gap-3 sm:gap-4 lg:gap-6 p-3 sm:p-4 lg:p-5 overflow-hidden">
        {/* Recessed Neumorphic Tray framing the Elevated Claymorphic Sidebar */}
        <div className="rounded-[28px] lg:rounded-[36px] clay-tray p-2 lg:p-2.5 flex flex-col min-h-0 max-h-[210px] lg:max-h-none lg:h-full overflow-hidden">
          <aside className="flex-1 min-h-0 rounded-[22px] lg:rounded-[28px] clay-surface flex flex-col gap-4 lg:gap-6 p-4 lg:p-5 overflow-y-auto clay-chat-scroll">
            <div className="flex items-center gap-3 px-0.5 pt-0.5">
              <div className="w-10 h-10 rounded-2xl clay-panel p-0.5 overflow-hidden shrink-0 bg-[#F9F4EF] flex items-center justify-center">
                <img
                  src={asterInfinityLogo}
                  alt="Aster infinity logo"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover rounded-[14px]"
                />
              </div>
              <span className="font-display text-3xl font-semibold tracking-tight text-[#2E2930]">
                aster
              </span>
            </div>

          {/* 4 User-Facing Workspaces */}
          <nav aria-label="Workspace navigation" className="space-y-2">
            <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7E7682]">
              Workspace
            </div>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-xs font-semibold whitespace-nowrap ${
                    active
                      ? 'clay-pill-peach text-[#2E2930]'
                      : 'text-[#6A626F] hover:text-[#2E2930] clay-interactive'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#2E2930]' : 'text-[#7FA3C4]'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Saved Conversations */}
          <section className="border-t border-[#E6DAD3] pt-5 space-y-3">
            <label
              htmlFor="conv-select"
              className="block text-xs font-semibold text-[#7E7682]"
            >
              Saved conversations ({conversations.length})
            </label>
            <select
              id="conv-select"
              value={currentConvId || ''}
              onChange={(e) => handleOpenConversation(e.target.value)}
              className="w-full rounded-2xl clay-inset px-3 py-2.5 text-xs font-medium text-[#2E2930] focus:outline-none"
            >
              <option value="">New conversation</option>
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} · {c.messages.length} msgs
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCurrentConvId(null);
                  setMessages([]);
                  setActiveTab('chat');
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl clay-btn px-2.5 py-2 text-[11px] font-semibold text-[#2E2930] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#5D89B3]" />
                New
              </button>
              <button
                type="button"
                disabled={!currentConvId}
                onClick={handleDeleteConversation}
                className="inline-flex items-center justify-center gap-1 rounded-xl clay-btn px-2.5 py-2 text-[11px] font-semibold text-[#8E4735] disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
              <button
                type="button"
                disabled={messages.length === 0}
                onClick={handleExportChat}
                className="inline-flex items-center justify-center gap-1 rounded-xl clay-btn px-2.5 py-2 text-[11px] font-semibold text-[#2E2930] disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#5D89B3]" />
                Export
              </button>
            </div>
          </section>

          {/* Runtime Model Selector Card */}
          <section className="mt-auto rounded-[24px] clay-panel p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    ollamaConnected ? 'bg-[#5D89B3]' : 'bg-[#E5B5A1]'
                  }`}
                />
                <span className="text-xs font-semibold text-[#2E2930] truncate">
                  {ollamaConnected ? 'Ollama Connected' : 'Hybrid Runtime Ready'}
                </span>
              </div>
              <button
                type="button"
                onClick={probeLocalRuntime}
                title="Refresh local runtime status"
                className="p-1.5 rounded-xl clay-btn text-[#6A626F]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div>
              <label htmlFor="model-select" className="block text-[11px] font-medium text-[#7E7682] mb-1.5">
                Active Local Model
              </label>
              <select
                id="model-select"
                value={settings.preferred_model}
                onChange={(e) => {
                  const next = { ...settings, preferred_model: e.target.value };
                  setSettings(next);
                  setSettingsForm(next);
                }}
                className="w-full rounded-xl clay-inset px-3 py-2 text-xs font-medium text-[#2E2930] focus:outline-none"
              >
                {installedModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} · {(m.size / 1e9).toFixed(1)} GB
                  </option>
                ))}
              </select>
            </div>
          </section>
          </aside>
        </div>

        {/* Recessed Neumorphic Tray framing the Main Workspace Column */}
        <div className="rounded-[28px] lg:rounded-[36px] clay-tray p-2.5 sm:p-3.5 lg:p-4 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
          <main className="flex flex-col flex-1 min-w-0 min-h-0 h-full gap-3 sm:gap-4 overflow-hidden">
            {/* Clean Minimal Top Bar */}
            <header className="shrink-0 rounded-[24px] clay-surface flex items-center justify-between gap-4 px-5 lg:px-7 py-3">
              <h1 className="font-display text-base font-medium text-[#2E2930] truncate">
                {activeWorkspaceLabel}
              </h1>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowShareModal(true)}
                title={`Share ${shareableUrl}`}
                className="inline-flex items-center gap-1.5 rounded-full clay-btn px-4 py-2 text-xs font-semibold text-[#2E2930] whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5 text-[#5D89B3]" />
                <span>Share URL</span>
              </button>
              <PWAInstallBanner onOpenSettings={() => setActiveTab('settings')} />
            </div>
          </header>

          {/* Animated Workspace Viewport */}
          <div className="w-full max-w-[1040px] mx-auto flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
                className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden"
              >
                {activeTab === 'chat' && (
                  <section className="flex flex-col flex-1 min-w-0 min-h-0 h-full gap-3 sm:gap-4 overflow-hidden">
                    {/* Chat Status Ribbon */}
                    <div className="shrink-0 rounded-[24px] clay-panel flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                      <h1 className="text-xs font-semibold text-[#2E2930] truncate">
                        {currentConvId
                          ? conversations.find((c) => c.id === currentConvId)?.title || 'Saved Conversation'
                          : 'Your verified local & web thinking space'}
                      </h1>
                      <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#7E7682]">
                        <span>Save turns · {settings.save_chats ? 'On' : 'Off'}</span>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={handleToggleOfflineMode}
                          title="Toggle between Online Verified Mode (Render ADK Auditor) and Strict Offline Mode (100% local)"
                          className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[11px] font-semibold ${
                            settings.offline_mode ? 'clay-btn text-[#7A4B3C]' : 'clay-pill-sky text-[#213B54]'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              settings.offline_mode ? 'bg-[#D68D6D]' : 'bg-[#3C7FB8] animate-pulse'
                            }`}
                          />
                          <span>
                            {settings.offline_mode ? 'Strict Offline Mode' : 'Online Verified Mode'}
                          </span>
                          <span className="text-[10px] font-mono opacity-80">
                            {settings.offline_mode ? '(Switch On)' : '· ADK Auditor'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {messages.length === 0 ? (
                      <div className="flex-1 min-h-0 overflow-y-auto clay-chat-scroll flex flex-col items-center justify-center py-6">
                        <div className="w-full max-w-3xl space-y-7">
                          <div className="text-center space-y-2.5">
                            <h2 className="font-display text-3xl sm:text-5xl font-medium tracking-tight text-[#2E2930] leading-[1.14]">
                              Quiet clarity.{' '}
                              <span className="text-[#5A82A8]">Verified knowledge.</span>
                            </h2>
                          </div>

                          {renderUnifiedComposer()}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div
                          ref={chatScrollRef}
                          className="flex-1 min-h-0 overflow-y-auto scroll-smooth clay-chat-scroll pr-1.5 sm:pr-2.5 pb-2 space-y-5"
                        >
                        {messages.map((msg, msgIdx) => {
                          const displayAuditStatus = resolveDisplayAuditStatus(msg.audit);
                          return (
                          <article key={msg.id} className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#7E7682] px-1">
                              <span
                                className={`w-7 h-7 rounded-xl grid place-items-center text-[11px] font-bold shrink-0 ${
                                  msg.role === 'user'
                                    ? 'clay-pill-peach text-[#2E2930]'
                                    : 'clay-pill-sky text-[#243B52]'
                                }`}
                              >
                                {msg.role === 'user' ? 'Y' : 'A'}
                              </span>
                              <span className="font-semibold text-[#2E2930]">
                                {msg.role === 'user' ? 'You' : 'Aster'}
                              </span>
                              {msg.isStreaming && msg.streamStatus && (
                                <span className="inline-flex items-center gap-1.5 rounded-full clay-pill-sky px-2.5 py-0.5 text-[10px] font-semibold text-[#213B54] animate-pulse">
                                  <ShieldCheck className="w-3 h-3 shrink-0" />
                                  <span>{msg.streamStatus}</span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'verified' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#DCF0E4] border border-[#B2DEC4] text-[#1E6641] px-2.5 py-0.5 text-[10px] font-semibold">
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>
                                    Verified by ADK Auditor ·{' '}
                                    {safeToString(msg.audit?.agentName).trim() ||
                                      AUDITOR_CONFIG.agentName}
                                  </span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'verified-corrected' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#D8F0EA] border border-[#9AD5C7] text-[#175B4E] px-2.5 py-0.5 text-[10px] font-semibold">
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>
                                    Verified &amp; Corrected by ADK ·{' '}
                                    {safeToString(msg.audit?.agentName).trim() ||
                                      AUDITOR_CONFIG.agentName}
                                  </span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'unverified-no-sources' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF0DA] border border-[#E2C285] px-2.5 py-0.5 text-[10px] font-semibold text-[#7A531D]">
                                  <AlertTriangle className="w-3 h-3 text-[#B47A24]" />
                                  <span>Unverified · No Web Sources</span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'unverified-check-report' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF0DA] border border-[#E2C285] px-2.5 py-0.5 text-[10px] font-semibold text-[#7A531D]">
                                  <AlertTriangle className="w-3 h-3 text-[#B47A24]" />
                                  <span>Unverified · Check Report</span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'grounded-verdict-missing' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#EFE8E2] border border-[#D8C9BE] px-2.5 py-0.5 text-[10px] font-semibold text-[#5C545E]">
                                  <Link2 className="w-3 h-3 text-[#5A7A99]" />
                                  <span>Grounded · Verdict Missing</span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'incomplete' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF0E8] border border-[#E5B5A1]/80 px-2.5 py-0.5 text-[10px] font-semibold text-[#8E4735]">
                                  <ShieldAlert className="w-3 h-3" />
                                  <span>
                                    Audit Incomplete
                                    {safeToString(msg.audit?.overallVerdict).trim()
                                      ? ` · ${safeToString(msg.audit?.overallVerdict).trim()}`
                                      : ''}
                                  </span>
                                </span>
                              )}
                              {!msg.isStreaming && displayAuditStatus === 'unverified' && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF0E8] border border-[#E5B5A1]/70 px-2.5 py-0.5 text-[10px] font-semibold text-[#8E4735]">
                                  <ShieldAlert className="w-3 h-3" />
                                  <span>Unverified</span>
                                </span>
                              )}
                              {msg?.model && msg?.role === 'assistant' && (
                                <span className="font-mono text-[11px] text-[#7E7682]">
                                  · {safeToString(msg.model)}
                                </span>
                              )}
                              {msg?.tool && (
                                <span className="font-mono text-[11px] text-[#4D769C]">
                                  · Verified by {safeToString(msg.tool)}
                                </span>
                              )}
                              {msg?.elapsedMs && (
                                <span className="font-mono text-[11px] text-[#7E7682] tabular-nums">
                                  · {safeToString(msg.elapsedMs)} ms ({safeToString(msg.tokensPerSec)} tok/s)
                                </span>
                              )}
                            </div>

                            <div
                              className={`ml-8 text-sm leading-relaxed whitespace-pre-wrap ${
                                msg.role === 'user'
                                  ? 'rounded-[24px] rounded-tl-md bg-gradient-to-br from-[#F4D5C6] to-[#EBC0AD] border border-white/75 px-5 py-3.5 text-[#2E2930] shadow-[6px_10px_22px_rgba(193,138,118,0.24),-4px_-4px_12px_rgba(255,255,255,0.75)]'
                                  : 'rounded-[26px] rounded-tl-md clay-surface px-5 py-4 text-[#2E2930]'
                              }`}
                            >
                              {msg.isStreaming && !safeToString(msg?.content).trim() ? (
                                <span className="text-sm text-[#7E7682] italic">
                                  {msg.streamStatus || AUDITOR_CONFIG.researchingStatusMessage}
                                </span>
                              ) : (
                                <MathMessageRenderer content={safeToString(msg?.content)} />
                              )}
                            </div>

                            {msg?.warning && (
                              <p className="ml-8 rounded-2xl border border-[#E5B5A1]/70 bg-[#FAF0E8] px-4 py-2.5 text-xs text-[#7A4B3C]">
                                {safeToString(msg.warning)}
                              </p>
                            )}

                            {(() => {
                              const resolvedLocalDraft = safeToString(
                                msg?.localDraft || msg?.audit?.originalDraft
                              ).trim();
                              if (
                                msg.isStreaming ||
                                !resolvedLocalDraft ||
                                !(
                                  displayAuditStatus === 'verified' ||
                                  displayAuditStatus === 'verified-corrected' ||
                                  displayAuditStatus === 'unverified-no-sources' ||
                                  displayAuditStatus === 'unverified-check-report' ||
                                  displayAuditStatus === 'grounded-verdict-missing'
                                )
                              ) {
                                return null;
                              }
                              return (
                                <div className="ml-8 mt-2 space-y-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedDraftIds((prev) => ({
                                        ...prev,
                                        [msg.id]: !prev[msg.id],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-full clay-btn px-3 py-1.5 text-[11px] font-semibold text-[#4D6478]"
                                  >
                                    <GitCompare className="w-3.5 h-3.5 text-[#5D89B3]" />
                                    <span>Compare with Aster&apos;s local draft</span>
                                    {expandedDraftIds[msg.id] ? (
                                      <ChevronUp className="w-3.5 h-3.5 text-[#7E7682]" />
                                    ) : (
                                      <ChevronDown className="w-3.5 h-3.5 text-[#7E7682]" />
                                    )}
                                  </button>
                                  {expandedDraftIds[msg.id] && (
                                    <div className="rounded-[20px] clay-panel p-4 space-y-2">
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                        <span className="font-semibold uppercase tracking-wider text-[#7E7682]">
                                          Aster&apos;s Local Draft ({settings.preferred_model})
                                        </span>
                                        {msg.audit?.agreementCount &&
                                          msg.audit.agreementCount.total > 0 && (
                                            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-[#E4ECEF] border border-[#C6D6DD] text-[#2F4E5E] font-semibold tabular-nums">
                                              {msg.audit.agreementCount.accurate}/
                                              {msg.audit.agreementCount.total} claims matched
                                            </span>
                                          )}
                                      </div>
                                      <div className="rounded-2xl clay-inset p-3.5 text-xs text-[#5C545E] leading-relaxed whitespace-pre-wrap">
                                        <MathMessageRenderer content={resolvedLocalDraft} />
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {!msg.isStreaming && msg?.audit && (
                              <AuditReportDrawer
                                audit={msg.audit}
                                localDraft={
                                  safeToString(msg?.localDraft || msg?.audit?.originalDraft).trim() ||
                                  undefined
                                }
                                draftAudit={msg?.draftAudit}
                                draftAuditPending={Boolean(
                                  msg?.draftAuditPending || msg?.audit?.diffPending
                                )}
                                draftAuditError={
                                  safeToString(
                                    msg?.draftAuditError || msg?.audit?.diffError
                                  ).trim() || undefined
                                }
                                verifiedAnswer={safeToString(msg?.content)}
                                elapsedMs={msg?.elapsedMs}
                                onOpenSettings={() => setActiveTab('settings')}
                                onRequestDraftDiff={(forceRetry) =>
                                  handleRequestDraftDiff(msg, msgIdx, forceRetry)
                                }
                              />
                            )}

                            {msg?.plot && (
                              <div className="ml-8">
                                <PlotViewer plot={msg.plot} />
                              </div>
                            )}

                            {Array.isArray(msg?.sources) && msg.sources.length > 0 && (
                              <div className="ml-8 pt-2 space-y-2.5">
                                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7E7682]">
                                  Retrieved Sources &amp; Evidence ({msg.sources.length})
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  {msg.sources.map((src, idx) => {
                                    const srcTitle = safeToString(src?.title);
                                    const srcUrl = safeToString(src?.url).trim();
                                    const srcSnippet = safeToString(src?.snippet);
                                    const srcPage = safeToString(src?.page).trim() || '1';
                                    return (
                                      <div
                                        key={idx}
                                        className="rounded-2xl clay-panel p-3.5 space-y-1.5"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <div
                                            className="text-xs font-semibold text-[#2E2930] truncate"
                                            title={srcTitle}
                                          >
                                            [{idx + 1}] {srcTitle}
                                          </div>
                                          {srcUrl && isSafeHttpUrl(srcUrl) && (
                                            <a
                                              href={srcUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#4D769C] hover:underline shrink-0"
                                            >
                                              <span>Visit</span>
                                              <ExternalLink className="w-2.5 h-2.5" />
                                            </a>
                                          )}
                                        </div>
                                        <div className="text-[11px] font-mono text-[#5A7FA3]">
                                          {src?.kind === 'web' || isSafeHttpUrl(srcUrl)
                                            ? 'Live Web Citation'
                                            : `Local Document · Page ${srcPage}`}
                                        </div>
                                        <p className="text-xs text-[#7E7682] line-clamp-2">
                                          {srcSnippet}
                                        </p>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </article>
                          );
                        })}
                        {chatBusy && !messages.some((m) => m.isStreaming) && (
                          <article className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#7E7682] px-1">
                              <span className="w-7 h-7 rounded-xl clay-pill-sky grid place-items-center text-[11px] font-bold text-[#243B52]">
                                A
                              </span>
                              <span className="font-semibold text-[#2E2930]">Aster</span>
                              {chatStatusText.toLowerCase().includes('auditor') ? (
                                <span className="inline-flex items-center gap-1.5 rounded-full clay-pill-sky px-3 py-1 text-[11px] font-semibold animate-pulse">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{chatStatusText}</span>
                                </span>
                              ) : (
                                <span className="font-mono text-[11px] text-[#5A7FA3] animate-pulse">
                                  · {chatStatusText || 'Thinking...'}
                                </span>
                              )}
                            </div>
                            <div className="ml-8 rounded-[24px] clay-panel px-5 py-3.5 text-sm text-[#7E7682] italic">
                              {chatStatusText.toLowerCase().includes('auditor')
                                ? 'Checking factual claims, citations, and references via Render ADK (critic_agent + reviser_agent)...'
                                : 'Formulating response...'}
                            </div>
                          </article>
                        )}
                        <div ref={chatEndRef} className="h-1" />
                        </div>

                        <div className="shrink-0 pt-1">
                          {renderUnifiedComposer()}
                        </div>
                      </>
                    )}
                  </section>
                )}

                {activeTab === 'calculator' && (
                  <div className="flex-1 min-h-0 overflow-y-auto clay-chat-scroll pr-1.5 pb-4">
                    <CalculatorPanel />
                  </div>
                )}

                {activeTab === 'library' && (
                  <div className="flex-1 min-h-0 overflow-y-auto clay-chat-scroll pr-1.5 pb-4">
                    <LibraryPanel
                      documents={documents}
                      selectedIds={selectedDocIds}
                      onToggleSelect={toggleDocumentSelection}
                      onAddDocument={(doc) => {
                        setDocuments((prev) => [doc, ...prev]);
                        if (selectedDocIds.length < 5) {
                          setSelectedDocIds((prev) => [...prev, doc.id]);
                        }
                      }}
                      onDeleteDocument={(id) => {
                        setDocuments((prev) => prev.filter((d) => d.id !== id));
                        setSelectedDocIds((prev) => prev.filter((item) => item !== id));
                      }}
                      onUseInChat={() => setActiveTab('chat')}
                    />
                  </div>
                )}

                {activeTab === 'settings' && (
                  <div className="flex-1 min-h-0 overflow-y-auto clay-chat-scroll pr-1.5 pb-6 space-y-6">
                    <div className="rounded-[28px] clay-surface p-6 md:p-7">
                      <p className="text-xs font-semibold uppercase tracking-wider text-[#5A7FA3]">
                        Local Privacy, Sharing &amp; Auditor Controls
                      </p>
                      <h2 className="mt-1.5 font-display text-2xl md:text-3xl font-medium text-[#2E2930]">
                        Your space. Your choices.
                      </h2>
                      <p className="mt-2 max-w-2xl text-sm text-[#7E7682] leading-relaxed">
                        Settings, conversations, and library documents stay on your machine. Toggle Strict Offline Mode anytime or verify claims via your deployed Google ADK Auditor backend on Render.
                      </p>
                    </div>

                    {/* Public Shareable Link Box */}
                    <div className="rounded-[28px] clay-surface p-6 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#2E2930]">
                          <Share2 className="w-4 h-4 text-[#5D89B3]" />
                          <span>Public Shareable Link</span>
                        </div>
                        <span className="rounded-full clay-pill-sky px-3 py-0.5 text-[10px] font-mono font-semibold">
                          Live Web Workspace
                        </span>
                      </div>
                      <p className="text-xs text-[#7E7682]">
                        Share Aster v3.0 with anyone directly — Online Verified Mode connects automatically via the Render ADK Auditor server.
                      </p>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <input
                          type="text"
                          readOnly
                          value={shareableUrl}
                          aria-label="Public Shareable URL"
                          className="flex-1 min-w-[220px] rounded-2xl clay-inset px-4 py-2.5 font-mono text-xs text-[#2E2930] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleCopyShareUrl}
                          className="inline-flex items-center gap-1.5 rounded-full clay-pill-peach px-4 py-2.5 text-xs font-semibold whitespace-nowrap"
                        >
                          {copiedShareUrl ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Link</span>
                            </>
                          )}
                        </button>
                        <a
                          href={shareableUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-full clay-btn px-4 py-2.5 text-xs font-semibold text-[#2E2930] whitespace-nowrap"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#5D89B3]" />
                        </a>
                      </div>
                    </div>

                    <form onSubmit={handleSaveSettings} className="space-y-5">
                      <div className="rounded-[28px] clay-surface p-6 space-y-5">
                        <label className="flex items-start gap-3.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsForm.offline_mode}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                offline_mode: e.target.checked,
                              })
                            }
                            className="mt-1 h-4 w-4 accent-[#7FA3C4]"
                          />
                          <div>
                            <strong className="block text-xs font-semibold text-[#2E2930]">
                              Strict Offline Mode
                            </strong>
                            <span className="block text-xs text-[#7E7682] mt-0.5 leading-relaxed">
                              Off by default. Enable to keep all requests 100% local with zero network traffic. Leave OFF for Online Verified Mode powered by your Render ADK Auditor (<code className="font-mono text-[#4D769C]">https://asterslm-auditor.onrender.com</code>).
                            </span>
                          </div>
                        </label>

                        <label className="flex items-start gap-3.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsForm.save_chats}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                save_chats: e.target.checked,
                              })
                            }
                            className="mt-1 h-4 w-4 accent-[#7FA3C4]"
                          />
                          <div>
                            <strong className="block text-xs font-semibold text-[#2E2930]">
                              Save future chat turns locally
                            </strong>
                            <span className="block text-xs text-[#7E7682] mt-0.5">
                              When disabled, new turns are not written to local storage.
                            </span>
                          </div>
                        </label>

                        <div className="pt-2">
                          <label className="block text-xs font-semibold text-[#2E2930] mb-2">
                            Response token limit (<code className="font-mono text-[#4D769C]">num_predict</code>)
                          </label>
                          <select
                            value={settingsForm.response_tokens}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                response_tokens: Number(e.target.value) as 256 | 512 | 1024,
                              })
                            }
                            className="w-full max-w-xs rounded-2xl clay-inset px-4 py-2.5 text-xs font-medium text-[#2E2930] focus:outline-none"
                          >
                            <option value={256}>256 tokens · Concise &amp; fast</option>
                            <option value={512}>512 tokens · Balanced default</option>
                            <option value={1024}>1024 tokens · Detailed explanations</option>
                          </select>
                        </div>
                      </div>

                      {/* Render ADK LLM Auditor Configuration Card */}
                      <div className="rounded-[28px] clay-surface p-6 space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E6DAD3] pb-4">
                          <div>
                            <div className="flex items-center gap-2 text-xs font-semibold text-[#2E2930]">
                              <span className="w-6 h-6 rounded-full clay-pill-sky grid place-items-center">
                                <ShieldCheck className="w-3.5 h-3.5 text-[#243B52]" />
                              </span>
                              <span>Google ADK LLM Auditor Server (Render)</span>
                            </div>
                            <p className="mt-1.5 text-xs text-[#7E7682] leading-relaxed">
                              When Offline Mode is OFF, Aster sends local Ollama drafts to your ADK <code className="font-mono text-[#4D769C]">/run</code> API server for <code className="font-mono text-[#4D769C]">critic_agent</code> &amp; <code className="font-mono text-[#4D769C]">reviser_agent</code> verification with a 90-second wake-up timeout.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => checkAuditorBridge(settingsForm.auditor_bridge_url)}
                            disabled={probingBridge}
                            className="inline-flex items-center gap-1.5 rounded-full clay-btn px-4 py-2 text-xs font-semibold text-[#2E2930] disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 text-[#5D89B3] ${probingBridge ? 'animate-spin' : ''}`} />
                            <span>{probingBridge ? 'Checking...' : 'Test Server'}</span>
                          </button>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-[#2E2930] mb-2">
                            ADK Auditor Server URL
                          </label>
                          <input
                            type="text"
                            value={settingsForm.auditor_bridge_url || AUDITOR_CONFIG.defaultBridgeUrl}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                auditor_bridge_url: e.target.value,
                              })
                            }
                            placeholder="https://asterslm-auditor.onrender.com"
                            className="w-full rounded-2xl clay-inset px-4 py-2.5 font-mono text-xs text-[#2E2930] focus:outline-none"
                          />
                          <p className="mt-2 text-[11px] text-[#7E7682]">
                            Server status:{' '}
                            <span
                              className={
                                bridgeStatus.connected
                                  ? 'text-[#326B9A] font-semibold'
                                  : 'text-[#A45C46] font-medium'
                              }
                            >
                              {bridgeStatus.connected
                                ? 'Connected & Ready (ADK /run)'
                                : 'Cold standby — first request wakes Render (~60s)'}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="rounded-[28px] clay-surface p-6 space-y-5">
                        <div>
                          <label className="block text-xs font-semibold text-[#2E2930] mb-2">
                            Custom instructions
                          </label>
                          <textarea
                            rows={3}
                            maxLength={1000}
                            value={settingsForm.custom_instructions}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                custom_instructions: e.target.value,
                              })
                            }
                            placeholder="e.g. Keep explanations concise, show formulas explicitly, and state assumptions."
                            className="w-full rounded-2xl clay-inset p-3.5 text-xs text-[#2E2930] placeholder-[#948A96] focus:outline-none"
                          />
                        </div>

                        <label className="flex items-start gap-3.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsForm.memory_enabled}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                memory_enabled: e.target.checked,
                              })
                            }
                            className="mt-1 h-4 w-4 accent-[#7FA3C4]"
                          />
                          <div>
                            <strong className="block text-xs font-semibold text-[#2E2930]">
                              Use explicit opt-in memory notes
                            </strong>
                            <span className="block text-xs text-[#7E7682] mt-0.5">
                              Includes your notes below in future prompts only while enabled.
                            </span>
                          </div>
                        </label>

                        <div>
                          <label className="block text-xs font-semibold text-[#2E2930] mb-2">
                            Your memory notes
                          </label>
                          <textarea
                            rows={3}
                            maxLength={1000}
                            value={settingsForm.memory_text}
                            onChange={(e) =>
                              setSettingsForm({
                                ...settingsForm,
                                memory_text: e.target.value,
                              })
                            }
                            placeholder="Optional context or project notes you want Aster to remember."
                            className="w-full rounded-2xl clay-inset p-3.5 text-xs text-[#2E2930] placeholder-[#948A96] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-4">
                        <button
                          type="submit"
                          className="rounded-full clay-pill-peach px-6 py-3 text-xs font-semibold"
                        >
                          Save settings
                        </button>
                        {settingsSavedMsg && (
                          <span className="text-xs font-semibold text-[#3B6D96]">{settingsSavedMsg}</span>
                        )}
                      </div>
                    </form>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          </main>
        </div>
      </div>

      {/* Share URL Modal */}
      <AnimatePresence>
        {showShareModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowShareModal(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E2930]/35 p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[30px] clay-surface p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl clay-panel p-0.5 overflow-hidden shrink-0 bg-[#F9F4EF] flex items-center justify-center">
                    <img
                      src={asterInfinityLogo}
                      alt="Aster infinity logo"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover rounded-[10px]"
                    />
                  </div>
                  <div>
                    <h3 className="font-display text-lg font-medium text-[#2E2930]">
                      Share aster
                    </h3>
                    <p className="text-[11px] text-[#7E7682]">
                      Live web workspace with Google ADK LLM Auditor
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShareModal(false)}
                  aria-label="Close share dialog"
                  className="p-2 rounded-full clay-btn text-[#7E7682]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl clay-inset px-4 py-3 font-mono text-xs text-[#2E2930] break-all">
                {shareableUrl}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyShareUrl}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-full clay-pill-peach py-2.5 text-xs font-semibold"
                >
                  {copiedShareUrl ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Copied Share Link!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy Public URL</span>
                    </>
                  )}
                </button>
                <a
                  href={shareableUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-full clay-btn px-4 py-2.5 text-xs font-semibold text-[#2E2930]"
                >
                  <span>Visit</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[#5D89B3]" />
                </a>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default App;
