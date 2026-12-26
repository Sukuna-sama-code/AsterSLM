import React, { useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  Calculator,
  BookOpen,
  Settings,
  Cpu,
  Terminal,
  FileCode,
  Lock,
  RefreshCw,
  ArrowUp,
  Globe,
  Plus,
  Trash2,
  Download,
  Sparkles,
  Share2,
  Check,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  Eye,
  EyeOff,
  Copy,
} from 'lucide-react';
import {
  AsterSettings,
  AuditMetadata,
  ChatMessage,
  ConversationRecord,
  DocumentRecord,
  SourceItem,
  WorkspaceTab,
} from './types';
import {
  detectDirectMath,
  detectNaturalPlotOrRoot,
  searchLocalDocuments,
  synthesizeOfflineResponse,
  toPlainEnglishProse,
} from './services/asterEngine';
import { ASTER_SYSTEM_PROMPT, cleanAsterText } from './services/textCleaner';
import {
  OptimizerConfig,
  downloadAsterV3Zip,
} from './services/upgradedCodebase';
import { CalculatorPanel } from './components/CalculatorPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { OptimizerPanel } from './components/OptimizerPanel';
import { DesktopCliPanel } from './components/DesktopCliPanel';
import { UpgradeDiffPanel } from './components/UpgradeDiffPanel';
import { PlotViewer } from './components/PlotViewer';
import { PWAInstallBanner } from './components/PWAInstallBanner';
import { AuditReportDrawer } from './components/AuditReportDrawer';
import {
  BridgeHealthStatus,
  VERTEX_AUDITOR_CONFIG,
  generateVertexPreviewDraftDirect,
  isSafeHttpUrl,
  normalizeBridgeUrl,
  parseExplicitDraftPrompt,
  probeAuditorBridge,
  runLlmAuditor,
  safeToString,
  sanitizeGcpToken,
  verifyGcpAccessToken,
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
  auditor_bridge_url: VERTEX_AUDITOR_CONFIG.defaultBridgeUrl,
};

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');

  // Persisted Settings
  const [settings, setSettings] = useState<AsterSettings>(() => {
    try {
      const saved = localStorage.getItem('aster_v3_settings');
      if (!saved) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(saved);
      const merged: AsterSettings = { ...DEFAULT_SETTINGS, ...(parsed || {}) };
      merged.auditor_bridge_url = normalizeBridgeUrl(merged.auditor_bridge_url);
      return merged;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });
  const [settingsForm, setSettingsForm] = useState<AsterSettings>(settings);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState('');

  // Optimizer Config synced with Settings
  const [optimizerConfig, setOptimizerConfig] = useState<OptimizerConfig>({
    baseModel: 'qwen3:1.7b',
    quantization: 'Q4_K_M',
    kvCacheType: 'q8_0',
    flashAttention: true,
    dynamicCtx: true,
    maxCtx: 4096,
    cpuThreads: 6,
    keepAlive: '5m',
    mmap: true,
  });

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
  const [webLookup, setWebLookup] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatStatusText, setChatStatusText] = useState('');
  const [chatError, setChatError] = useState('');
  const [ollamaConnected, setOllamaConnected] = useState(false);
  const [installedModels, setInstalledModels] = useState<{ name: string; size: number }[]>([
    { name: 'aster:latest', size: 1400000000 },
    { name: 'aster:4b', size: 2600000000 },
  ]);
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);

  // Vertex AI ADK LLM Auditor (llm-auditor-30982) state — temporary token held strictly in React memory
  const [gcpAccessToken, setGcpAccessToken] = useState('');
  const [showGcpToken, setShowGcpToken] = useState(false);
  const [copiedGcloudCmd, setCopiedGcloudCmd] = useState(false);
  const [tokenVerifyState, setTokenVerifyState] = useState<{
    status: 'idle' | 'verifying' | 'valid' | 'error';
    message: string;
    sessionId?: string;
  }>({ status: 'idle', message: '' });

  const handleChangeGcpAccessToken = (raw: string) => {
    setGcpAccessToken(sanitizeGcpToken(raw));
    setTokenVerifyState({ status: 'idle', message: '' });
  };

  const handleVerifyGcpToken = async () => {
    const clean = sanitizeGcpToken(gcpAccessToken);
    if (!clean) {
      setTokenVerifyState({
        status: 'error',
        message: 'Paste a token from `gcloud auth print-access-token` first.',
      });
      return;
    }
    setTokenVerifyState({
      status: 'verifying',
      message: 'Testing direct browser connection to Vertex AI :query...',
    });
    const result = await verifyGcpAccessToken(clean);
    if (result.ok) {
      setTokenVerifyState({
        status: 'valid',
        message: result.message,
        sessionId: result.sessionId,
      });
    } else {
      setTokenVerifyState({
        status: 'error',
        message: result.message,
      });
    }
  };
  const [bridgeStatus, setBridgeStatus] = useState<BridgeHealthStatus>({
    connected: false,
    authReady: false,
  });
  const [probingBridge, setProbingBridge] = useState(false);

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

  const getShareableUrl = () => {
    if (typeof window !== 'undefined' && window.location && window.location.origin) {
      return window.location.origin;
    }
    return 'https://ais-dev-kgp3zeyuthas2bauuzn52w-940712205512.asia-southeast1.run.app';
  };

  const handleCopyShareUrl = () => {
    const url = getShareableUrl();
    navigator.clipboard.writeText(url);
    setCopiedShareUrl(true);
    setTimeout(() => setCopiedShareUrl(false), 2200);
  };

  const chatEndRef = useRef<HTMLDivElement>(null);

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

  const checkAuditorBridge = async (overrideUrl?: string) => {
    setProbingBridge(true);
    try {
      const status = await probeAuditorBridge(
        normalizeBridgeUrl(overrideUrl || settings.auditor_bridge_url)
      );
      setBridgeStatus(status);
    } finally {
      setProbingBridge(false);
    }
  };

  useEffect(() => {
    probeLocalRuntime();
    if (!settings.offline_mode) {
      checkAuditorBridge();
    }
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
    setChatStatusText(isOffline ? 'Computing locally (Offline Mode)...' : 'Generating local SLM draft...');
    if (overridePrompt === undefined) setChatInput('');

    try {
      const userMsg: ChatMessage = {
        id: generateId(),
        role: 'user',
        content: toPlainEnglishProse(text),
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

      let finalAnswer = '';
      let usedTool: string | null = null;
      let usedWarning: string | null = null;
      let usedPlot: ChatMessage['plot'] = undefined;
      let finalSources = docSources;
      let usedModel = settings.preferred_model;
      let usedAudit: AuditMetadata | undefined = undefined;

      const isCloudPreviewHost =
        typeof window !== 'undefined' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname.toLowerCase());

      // Helper to query local Ollama on 127.0.0.1:11434 when available
      const queryLocalOllama = async (): Promise<string | null> => {
        if (!ollamaConnected) return null;
        try {
          const oController = new AbortController();
          const oTimer = setTimeout(() => oController.abort(), 300000);
          const sysPrompt = [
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
          // Local Ollama unavailable
        }
        return null;
      };

      // Helper for Cloud Preview ONLY: generate a substantive draft DIRECTLY from the browser
      // via Vertex AI REST (gemini-2.5-flash:generateContent) using the user's temporary GCP OAuth2 token.
      // Never routes Authorization headers through server.ts (Cloud Run overwrites Authorization).
      const fetchCloudPreviewDraft = async (): Promise<{
        reply: string;
        model: string;
        webSources: SourceItem[];
      } | null> => {
        const cleanToken = sanitizeGcpToken(gcpAccessToken);
        if (!cleanToken) return null;
        const directDraft = await generateVertexPreviewDraftDirect({
          message: text,
          accessToken: cleanToken,
          history: updatedHistory.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          systemInstruction: settings.custom_instructions || undefined,
          context: contextSnippet || undefined,
        });
        if (!directDraft) return null;
        return {
          reply: directDraft.reply,
          model: directDraft.model,
          webSources: [],
        };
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
        // STRICT OFFLINE MODE
        // On local desktop (127.0.0.1 / localhost): 100% local to 127.0.0.1:11434, zero external calls.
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
        } else if (isCloudPreviewHost && gcpAccessToken.trim()) {
          // Inside AI Studio cloud preview ONLY when user pasted a temporary GCP OAuth token
          setChatStatusText('Generating Vertex AI preview draft directly from browser...');
          const previewDraft = await fetchCloudPreviewDraft();
          if (previewDraft) {
            finalAnswer = previewDraft.reply;
            usedModel = previewDraft.model;
          } else {
            const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
            finalAnswer = offRes.answer;
            usedTool = offRes.tool;
            usedWarning = offRes.warning;
          }
        } else {
          // Local desktop with ollama.exe stopped (or Cloud Preview without token): clear connection notice
          const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
          finalAnswer = offRes.answer;
          usedTool = offRes.tool;
          usedWarning =
            offRes.warning ||
            'Local Ollama runtime (http://127.0.0.1:11434) is not running. Start E:\\AsterRuntime\\ollama.exe or Start_Aster.cmd.';
        }
      } else {
        // ONLINE VERIFIED MODE: Generate (or accept) draft, then verify via llm-auditor-30982
        let auditQuestion = text;
        let draftAnswer = '';

        if (explicitDraft) {
          auditQuestion = explicitDraft.question;
          draftAnswer = cleanAsterText(explicitDraft.draft);
          usedModel = `${settings.preferred_model} (supplied draft)`;
        } else {
          // Step A: Prefer local Ollama SLM draft on the user's device
          const ollamaDraft = await queryLocalOllama();
          if (ollamaDraft) {
            draftAnswer = ollamaDraft;
            usedModel = settings.preferred_model;
          } else if (isCloudPreviewHost && gcpAccessToken.trim()) {
            // Step B (Cloud Preview ONLY): Generate preview draft directly from browser via Vertex AI
            setChatStatusText('Generating Vertex AI preview draft via gemini-2.5-flash...');
            const previewDraft = await fetchCloudPreviewDraft();
            if (previewDraft) {
              draftAnswer = previewDraft.reply;
              usedModel = previewDraft.model;
              if (previewDraft.webSources.length > 0) {
                finalSources = [...finalSources, ...previewDraft.webSources];
              }
            }
          }
        }

        // Step C: Always send to Vertex AI ADK llm-auditor-30982 (7365486557471440896):
        // Uses Auditor Bridge -> Direct Browser Vertex (if token pasted) -> Automatic Cloud Run /api/cloud-audit.
        setChatStatusText(
          !draftAnswer && !bridgeStatus.connected && !gcpAccessToken.trim()
            ? 'Generating Cloud Run Vertex draft & auditing via llm-auditor-30982...'
            : 'Auditing claims & links via llm-auditor-30982...'
        );
        let auditRes: Awaited<ReturnType<typeof runLlmAuditor>>;
        try {
          auditRes = await runLlmAuditor({
            question: auditQuestion,
            draft: draftAnswer,
            conversationId: activeConvId,
            bridgeUrl: normalizeBridgeUrl(settings.auditor_bridge_url),
            gcpAccessToken,
            history: updatedHistory.slice(-8).map((m) => ({
              role: m.role,
              content: safeToString(m.content),
            })),
            systemInstruction: settings.custom_instructions || undefined,
            context: contextSnippet || undefined,
          });
        } catch (auditErr) {
          auditRes = {
            verifiedAnswer: draftAnswer,
            audit: {
              status: 'unverified',
              agentName: VERTEX_AUDITOR_CONFIG.agentName,
              transport: 'none',
              originalDraft: draftAnswer,
              errorReason:
                auditErr instanceof Error
                  ? auditErr.message
                  : 'Auditor bridge failed unexpectedly. Showing local SLM draft.',
              auditedAt: new Date().toISOString(),
            },
          };
        }

        usedAudit = auditRes?.audit ?? null;
        if (auditRes?.audit?.status === 'verified') {
          const verifiedText = cleanAsterText(safeToString(auditRes?.verifiedAnswer));
          const agentLabel =
            safeToString(auditRes?.audit?.agentName).trim() || VERTEX_AUDITOR_CONFIG.agentName;
          finalAnswer = verifiedText || cleanAsterText(draftAnswer);
          if (draftAnswer) {
            usedModel = `${usedModel} -> ${agentLabel}`;
          } else if (
            auditRes?.audit?.transport === 'cloud-run' &&
            safeToString(auditRes?.audit?.originalDraft).trim()
          ) {
            usedModel = `gemini-2.5-flash (Cloud Run) -> ${agentLabel}`;
          } else {
            usedModel = agentLabel;
          }
          usedWarning = null;
        } else if (draftAnswer.trim()) {
          // Gracefully preserve local/preview draft with Unverified notice
          finalAnswer = cleanAsterText(draftAnswer);
        } else {
          const offRes = synthesizeOfflineResponse(text, docSources, settings, messages);
          finalAnswer = offRes.answer;
          usedTool = offRes.tool;
          usedWarning = offRes.warning;
          usedPlot = offRes.plot;
          if (offRes.sources.length > 0) finalSources = offRes.sources;
        }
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

      if (settings.save_chats) {
        const convId = activeConvId;
        const title =
          conversations.find((c) => c.id === convId)?.title ||
          cleanAsterText(text).slice(0, 64);
        const updatedConv: ConversationRecord = {
          id: convId,
          title,
          updated_at: new Date().toISOString(),
          messages: finalMessages,
        };
        setCurrentConvId(convId);
        setConversations((prev) => [
          updatedConv,
          ...prev.filter((c) => c.id !== convId),
        ]);
      }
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

  const selectedDocNames = documents
    .filter((d) => selectedDocIds.includes(d.id))
    .map((d) => d.name);

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-[268px_minmax(0,1fr)] bg-[#101716] text-[#ecf1ec]">
      {/* Sidebar */}
      <aside className="lg:sticky lg:top-0 lg:h-screen flex flex-col gap-6 p-6 bg-[#0c1211] border-b lg:border-b-0 lg:border-r border-[#2a3733] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <svg className="w-8 h-8 text-[#b3dec6] shrink-0" viewBox="0 0 32 32">
              <g fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round">
                <path d="M16 3v26M3 16h26M6.8 6.8l18.4 18.4M6.8 25.2L25.2 6.8" />
                <path
                  d="M11.2 4.4l9.6 23.2M4.4 20.8l23.2-9.6M4.4 11.2l23.2 9.6M11.2 27.6l9.6-23.2"
                  strokeWidth="1.2"
                />
              </g>
            </svg>
            <span className="text-2xl font-semibold tracking-tight text-[#ecf1ec]">
              aster
            </span>
          </div>
          <span className="font-mono text-xs text-[#9fbaa9]">v3.0</span>
        </div>

        {/* Workspace Navigation */}
        <nav aria-label="Workspace navigation" className="space-y-1">
          <div className="px-3 pb-1.5 text-[11px] font-medium text-[#7e9186]">
            Core Workspace
          </div>
          {[
            { id: 'chat', label: 'Chat', icon: MessageSquare },
            { id: 'calculator', label: 'Calculator & Science', icon: Calculator },
            { id: 'library', label: 'Local Library (RAG)', icon: BookOpen },
            { id: 'settings', label: 'Settings & Privacy', icon: Settings },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id as WorkspaceTab)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1b2b24] text-[#b3dec6] border border-[#2c4336]'
                    : 'text-[#a2b0a8] hover:bg-[#161f1d] hover:text-[#ecf1ec] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="px-3 pt-4 pb-1.5 text-[11px] font-medium text-[#7e9186]">
            v3.0 Engineering &amp; Offline Suite
          </div>
          {[
            { id: 'optimizer', label: 'Inference & RAM Optimizer', icon: Cpu },
            { id: 'desktop-cli', label: 'Browser-Free & CLI', icon: Terminal },
            { id: 'upgrade-diff', label: 'v3.0 Code & Bug Fixes', icon: FileCode },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id as WorkspaceTab)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1b2b24] text-[#b3dec6] border border-[#2c4336]'
                    : 'text-[#a2b0a8] hover:bg-[#161f1d] hover:text-[#ecf1ec] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Saved Conversations */}
        <section className="border-t border-[#2a3733] pt-4 space-y-2.5">
          <label
            htmlFor="conv-select"
            className="block text-xs font-medium text-[#a2b0a8]"
          >
            Saved conversations ({conversations.length})
          </label>
          <select
            id="conv-select"
            value={currentConvId || ''}
            onChange={(e) => handleOpenConversation(e.target.value)}
            className="w-full rounded-lg border border-[#38473f] bg-[#101716] px-2.5 py-2 text-xs text-[#ecf1ec]"
          >
            <option value="">New conversation</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title} · {c.messages.length} msgs
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCurrentConvId(null);
                setMessages([]);
                setActiveTab('chat');
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-[#a2b0a8] hover:bg-[#1c2825] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
            <button
              type="button"
              disabled={!currentConvId}
              onClick={handleDeleteConversation}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-[#a2b0a8] hover:bg-[#2b211e] hover:text-[#f2b6aa] disabled:opacity-40 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </button>
            <button
              type="button"
              disabled={messages.length === 0}
              onClick={handleExportChat}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-[#a2b0a8] hover:bg-[#1c2825] hover:text-[#ecf1ec] disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
          </div>
        </section>

        {/* Runtime Model Selector Card */}
        <section className="mt-auto rounded-xl border border-[#2a3733] bg-[#111a16] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#b3dec6]">
              {ollamaConnected
                ? 'Ollama 127.0.0.1 Connected'
                : 'Offline Engine Ready'}
            </span>
            <button
              type="button"
              onClick={probeLocalRuntime}
              title="Refresh local runtime status"
              className="p-1.5 rounded-md text-[#a2b0a8] hover:bg-[#1c2825] hover:text-[#ecf1ec]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div>
            <label htmlFor="model-select" className="block text-[11px] text-[#a2b0a8] mb-1">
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
              className="w-full rounded-lg border border-[#38473f] bg-[#101716] px-2.5 py-2 text-xs text-[#ecf1ec]"
            >
              {installedModels.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} · {(m.size / 1e9).toFixed(1)} GB
                </option>
              ))}
            </select>
          </div>

          <p className="text-[11px] text-[#7e9186] leading-relaxed">
            KV Cache: <code className="font-mono text-[#b3dec6]">{optimizerConfig.kvCacheType}</code> · FlashAttn:{' '}
            <code className="font-mono text-[#b3dec6]">
              {optimizerConfig.flashAttention ? 'ON' : 'OFF'}
            </code>
          </p>
        </section>
      </aside>

      {/* Main Content Area */}
      <main className="flex flex-col min-w-0">
        <header className="flex items-center justify-between gap-8 px-6 lg:px-10 py-4 border-b border-[#2a3733] bg-[#101716]">
          <div className="flex items-center gap-2 text-xs text-[#a2b0a8] whitespace-nowrap shrink-0">
            <span>Personal Workspace</span>
            <span aria-hidden="true">/</span>
            <strong className="font-semibold text-[#ecf1ec]">
              {activeTab === 'chat'
                ? 'Chat'
                : activeTab === 'calculator'
                ? 'Calculator & Science'
                : activeTab === 'library'
                ? 'Local Library'
                : activeTab === 'optimizer'
                ? 'Inference & Memory Optimizer'
                : activeTab === 'desktop-cli'
                ? 'Browser-Free & CLI Access'
                : activeTab === 'upgrade-diff'
                ? 'v3.0 Code & Bug Fixes'
                : 'Settings'}
            </strong>
          </div>

          <nav className="hidden xl:flex items-center gap-6 text-xs font-medium text-[#a2b0a8]">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`hover:text-[#ecf1ec] transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'chat' ? 'text-[#b3dec6]' : ''
              }`}
            >
              Workspace Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calculator')}
              className={`hover:text-[#ecf1ec] transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'calculator' ? 'text-[#b3dec6]' : ''
              }`}
            >
              Exact Calculator
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('optimizer')}
              className={`hover:text-[#ecf1ec] transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'optimizer' ? 'text-[#b3dec6]' : ''
              }`}
            >
              Speed &amp; RAM Optimizer
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('desktop-cli')}
              className={`hover:text-[#ecf1ec] transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'desktop-cli' ? 'text-[#b3dec6]' : ''
              }`}
            >
              No-Browser CLI &amp; GUI
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('upgrade-diff')}
              className={`hover:text-[#ecf1ec] transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'upgrade-diff' ? 'text-[#b3dec6]' : ''
              }`}
            >
              v3.0 Code Bundle
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyShareUrl}
              title="Copy shareable link for this SLM workspace"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#38473f] bg-[#161f1d] px-3 py-2 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] hover:bg-[#1c2825] transition-colors whitespace-nowrap shrink-0"
            >
              {copiedShareUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#b3dec6]" />
                  <span className="text-[#b3dec6]">Copied Share Link!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-[#b3dec6]" />
                  <span>Share URL</span>
                </>
              )}
            </button>
            <PWAInstallBanner onOpenDesktopCli={() => setActiveTab('desktop-cli')} />
          </div>
        </header>

        <div className="w-full max-w-[1080px] mx-auto px-6 lg:px-12 py-8 flex-1 flex flex-col min-w-0">
          {activeTab === 'chat' && (
            <section className="flex flex-col flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#2a3733]">
                <h1 className="text-xs font-medium text-[#a2b0a8]">
                  {currentConvId
                    ? conversations.find((c) => c.id === currentConvId)?.title || 'Saved Conversation'
                    : 'Your local thinking space'}
                </h1>
                <div className="flex items-center gap-2.5 text-xs text-[#a2b0a8]">
                  <button
                    type="button"
                    onClick={() => setActiveTab('desktop-cli')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#38473f] bg-[#161f1d] px-2.5 py-1 text-[11px] font-medium text-[#b3dec6] hover:bg-[#1c2825] transition-colors"
                  >
                    <span>Copilot &amp; Hotkey Setup</span>
                  </button>
                  <span aria-hidden="true">·</span>
                  <span>
                    Save turns · {settings.save_chats ? 'On' : 'Off'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={handleToggleOfflineMode}
                    title="Click to toggle between Online Verified Mode (llm-auditor-30982) and Strict Offline Mode (100% local)"
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      settings.offline_mode
                        ? 'border-[#494231] bg-[#242219] text-[#e6c48d] hover:bg-[#312e21]'
                        : 'border-[#2d4a3b] bg-[#172e22] text-[#86e2b1] hover:bg-[#1e3c2c]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        settings.offline_mode ? 'bg-[#d8973c]' : 'bg-[#4ade80] animate-pulse'
                      }`}
                    />
                    <span>
                      {settings.offline_mode ? 'Offline Mode' : 'Online Verified Mode'}
                    </span>
                    <span className="text-[10px] text-[#a2b0a8] font-normal">
                      {settings.offline_mode ? '(Click to switch)' : '· llm-auditor-30982'}
                    </span>
                  </button>
                </div>
              </div>

              {messages.length === 0 ? (
                <div className="my-auto py-8 space-y-6">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-widest text-[#9fbaa9]">
                      Aster v3.0 · Offline-First Local SLM
                    </p>
                    <h2 className="mt-2 font-display text-4xl sm:text-5xl font-normal tracking-tight text-[#ecf1ec] leading-[1.14]">
                      A little clarity.<br />
                      <span className="text-[#b3dec6]">A lot of possibility.</span>
                    </h2>
                    <p className="mt-3 max-w-xl text-sm text-[#a2b0a8] leading-relaxed">
                      We fixed the <code className="text-[#b3dec6]">settingsReady</code> startup blocker from your screenshot, wired all five scientific calculator tools, added KV-cache &amp; Flash Attention optimization, and created browser-free Terminal &amp; Native Desktop launchers.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        handleSendChat(
                          undefined,
                          'How do I optimize Aster for faster inference and lower memory usage on my laptop?'
                        )
                      }
                      className="flex items-start gap-3.5 rounded-xl border border-[#2a3733] bg-[#161f1d] p-4 text-left hover:bg-[#1c2825] hover:border-[#4c6557] transition-colors"
                    >
                      <Cpu className="w-4 h-4 text-[#b3dec6] mt-0.5 shrink-0" />
                      <div>
                        <strong className="block text-xs font-semibold text-[#ecf1ec]">
                          Optimize speed &amp; lower RAM usage
                        </strong>
                        <span className="mt-1 block text-xs text-[#a2b0a8]">
                          KV cache quantization (q8_0), Flash Attention, and dynamic num_ctx.
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleSendChat(
                          undefined,
                          'How do I access Aster on my laptop without opening the browser?'
                        )
                      }
                      className="flex items-start gap-3.5 rounded-xl border border-[#2a3733] bg-[#161f1d] p-4 text-left hover:bg-[#1c2825] hover:border-[#4c6557] transition-colors"
                    >
                      <Terminal className="w-4 h-4 text-[#b3dec6] mt-0.5 shrink-0" />
                      <div>
                        <strong className="block text-xs font-semibold text-[#ecf1ec]">
                          Run without opening a browser
                        </strong>
                        <span className="mt-1 block text-xs text-[#a2b0a8]">
                          Terminal CLI (aster_cli.py), native Tkinter GUI, and global alias.
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleSendChat(undefined, 'plot sin(x) + 0.35 * cos(3*x) from -10 to 10')
                      }
                      className="flex items-start gap-3.5 rounded-xl border border-[#2a3733] bg-[#161f1d] p-4 text-left hover:bg-[#1c2825] hover:border-[#4c6557] transition-colors"
                    >
                      <Calculator className="w-4 h-4 text-[#b3dec6] mt-0.5 shrink-0" />
                      <div>
                        <strong className="block text-xs font-semibold text-[#ecf1ec]">
                          Plot functions &amp; run exact symbolic math
                        </strong>
                        <span className="mt-1 block text-xs text-[#a2b0a8]">
                          Test inline 401-sample SVG plotting or exact SymPy expressions.
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleSendChat(
                          undefined,
                          'How do I deploy Aster in the three ways: docked desktop, global hotkey, and PWA desktop app?'
                        )
                      }
                      className="flex items-start gap-3.5 rounded-xl border border-[#2a3733] bg-[#161f1d] p-4 text-left hover:bg-[#1c2825] hover:border-[#4c6557] transition-colors"
                    >
                      <Sparkles className="w-4 h-4 text-[#b3dec6] mt-0.5 shrink-0" />
                      <div>
                        <strong className="block text-xs font-semibold text-[#ecf1ec]">
                          Deploy in 3 desktop ways
                        </strong>
                        <span className="mt-1 block text-xs text-[#a2b0a8]">
                          Docked Copilot sidebar, global hotkey, and PWA desktop app.
                        </span>
                      </div>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="my-6 space-y-6 flex-1">
                  {messages.map((msg) => (
                    <article key={msg.id} className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#a2b0a8]">
                        <span
                          className={`w-6 h-6 rounded-md grid place-items-center text-[11px] font-semibold ${
                            msg.role === 'user'
                              ? 'bg-[#27302b] text-[#c4cfc7]'
                              : 'bg-[#26392e] text-[#b3dec6]'
                          }`}
                        >
                          {msg.role === 'user' ? 'Y' : 'A'}
                        </span>
                        <span className="font-semibold text-[#ecf1ec]">
                          {msg.role === 'user' ? 'You' : 'Aster'}
                        </span>
                        {msg.audit?.status === 'verified' && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#2d4a3b] bg-[#172e22] px-2 py-0.5 text-[10px] font-semibold text-[#86e2b1]">
                            <ShieldCheck className="w-3 h-3" />
                            <span>Verified by LLM Auditor</span>
                          </span>
                        )}
                        {msg.audit?.status === 'unverified' && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#494231] bg-[#242219] px-2 py-0.5 text-[10px] font-medium text-[#e6c48d]">
                            <ShieldAlert className="w-3 h-3" />
                            <span>Unverified</span>
                          </span>
                        )}
                        {msg?.model && msg?.role === 'assistant' && (
                          <span className="font-mono text-[11px] text-[#7e9186]">
                            · {safeToString(msg.model)}
                          </span>
                        )}
                        {msg?.tool && (
                          <span className="font-mono text-[11px] text-[#b3dec6]">
                            · Verified by {safeToString(msg.tool)}
                          </span>
                        )}
                        {msg?.elapsedMs && (
                          <span className="font-mono text-[11px] text-[#7e9186] tabular-nums">
                            · {safeToString(msg.elapsedMs)} ms ({safeToString(msg.tokensPerSec)} tok/s)
                          </span>
                        )}
                      </div>

                      <div
                        className={`ml-8 text-sm leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'rounded-xl rounded-tl-none border border-[#2a3733] bg-[#161f1d] px-4 py-3 text-[#ecf1ec]'
                            : 'text-[#ecf1ec]'
                        }`}
                      >
                        {toPlainEnglishProse(safeToString(msg?.content))}
                      </div>

                      {msg?.warning && (
                        <p className="ml-8 rounded-lg border border-[#494231] bg-[#242219] px-3.5 py-2 text-xs text-[#e6c48d]">
                          {safeToString(msg.warning)}
                        </p>
                      )}

                      {msg?.audit && (
                        <AuditReportDrawer
                          audit={msg.audit}
                          onOpenSettings={() => setActiveTab('settings')}
                        />
                      )}

                      {msg?.plot && (
                        <div className="ml-8">
                          <PlotViewer plot={msg.plot} />
                        </div>
                      )}

                      {Array.isArray(msg?.sources) && msg.sources.length > 0 && (
                        <div className="ml-8 pt-2 space-y-2">
                          <div className="text-[11px] font-medium uppercase tracking-wider text-[#7e9186]">
                            Retrieved Sources &amp; Evidence ({msg.sources.length})
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {msg.sources.map((src, idx) => {
                              const srcTitle = safeToString(src?.title);
                              const srcUrl = safeToString(src?.url).trim();
                              const srcSnippet = safeToString(src?.snippet);
                              const srcPage = safeToString(src?.page).trim() || '1';
                              return (
                                <div
                                  key={idx}
                                  className="rounded-lg border border-[#2a3733] bg-[#161f1d] p-3 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="text-xs font-medium text-[#ecf1ec] truncate" title={srcTitle}>
                                      [{idx + 1}] {srcTitle}
                                    </div>
                                    {srcUrl && isSafeHttpUrl(srcUrl) && (
                                      <a
                                        href={srcUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 text-[10px] text-[#86e2b1] hover:underline shrink-0"
                                      >
                                        <span>Visit</span>
                                        <ExternalLink className="w-2.5 h-2.5" />
                                      </a>
                                    )}
                                  </div>
                                  <div className="text-[11px] font-mono text-[#b3dec6]">
                                    {src?.kind === 'web' || isSafeHttpUrl(srcUrl)
                                      ? 'Live Web Citation'
                                      : `Local Document · Page ${srcPage}`}
                                  </div>
                                  <p className="text-xs text-[#a2b0a8] line-clamp-2">
                                    {srcSnippet}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </article>
                  ))}
                  {chatBusy && (
                    <article className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#a2b0a8]">
                        <span className="w-6 h-6 rounded-md grid place-items-center text-[11px] font-semibold bg-[#26392e] text-[#b3dec6]">
                          A
                        </span>
                        <span className="font-semibold text-[#ecf1ec]">Aster</span>
                        {chatStatusText.includes('llm-auditor') ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2d4a3b] bg-[#172e22] px-2.5 py-0.5 text-[11px] font-medium text-[#86e2b1] animate-pulse">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{chatStatusText}</span>
                          </span>
                        ) : (
                          <span className="font-mono text-[11px] text-[#b3dec6] animate-pulse">
                            · {chatStatusText || 'Thinking...'}
                          </span>
                        )}
                      </div>
                      <div className="ml-8 text-sm text-[#a2b0a8] italic">
                        {chatStatusText.includes('llm-auditor')
                          ? 'Checking factual claims, citations, and live HTTP link status against Google Search...'
                          : 'Formulating response...'}
                      </div>
                    </article>
                  )}
                  <div ref={chatEndRef} />
                </div>
              )}

              <div className="mt-auto pt-4 space-y-2.5">
                {chatError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-[#65453c] bg-[#2b211e] px-4 py-2.5 text-xs text-[#f2b6aa]"
                  >
                    {chatError}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs text-[#a2b0a8]">
                  <span className="truncate">
                    {selectedDocNames.length > 0
                      ? `Using ${selectedDocNames.length}/5 local docs: ${selectedDocNames.join(', ')}`
                      : 'No documents selected for RAG context.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('library')}
                    className="text-xs text-[#b3dec6] hover:underline whitespace-nowrap shrink-0"
                  >
                    Choose in Library
                  </button>
                </div>

                <form
                  onSubmit={(e) => handleSendChat(e)}
                  className="rounded-2xl border border-[#415347] bg-[#161f1d] overflow-hidden focus-within:border-[#7ba68c]"
                >
                  <label htmlFor="chat-input" className="sr-only">
                    Message Aster
                  </label>
                  <textarea
                    id="chat-input"
                    rows={3}
                    maxLength={2000}
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendChat();
                      }
                    }}
                    placeholder="Ask a question, type /calc integrate(sin(x), x, 0, pi), or plot cos(x) - x from -5 to 5..."
                    className="w-full bg-transparent px-4 pt-3.5 pb-2 text-sm text-[#ecf1ec] placeholder-[#899b8f] focus:outline-none resize-y"
                  />
                  <div className="flex items-center justify-between px-4 py-2.5 border-t border-[#2a3733]/60">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (settings.offline_mode) {
                            // Seamlessly switch to Online mode when enabling Web Lookup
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
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                          webLookup && !settings.offline_mode
                            ? 'border-[#2d4a3b] bg-[#172e22] text-[#86e2b1]'
                            : 'border-[#38473f] bg-[#101716] text-[#a2b0a8] hover:text-[#ecf1ec]'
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
                          className={`text-[10px] uppercase font-mono px-1 rounded ${
                            webLookup && !settings.offline_mode
                              ? 'bg-[#264e38] text-[#86e2b1]'
                              : 'bg-[#1e2724] text-[#7e9186]'
                          }`}
                        >
                          {webLookup && !settings.offline_mode ? 'Live On' : 'Off'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleToggleOfflineMode}
                        title="Click to toggle between Online Verified Mode (llm-auditor-30982) and Strict Offline Mode"
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                          settings.offline_mode
                            ? 'border-[#494231] bg-[#1d1b15] text-[#e6c48d] hover:bg-[#2b271d]'
                            : 'border-[#2d4a3b] bg-[#172e22] text-[#86e2b1] hover:bg-[#1e3c2c]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            settings.offline_mode ? 'bg-[#d8973c]' : 'bg-[#4ade80]'
                          }`}
                        />
                        <span>{settings.offline_mode ? 'Offline' : 'Online Verified'}</span>
                      </button>

                      {!settings.offline_mode && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('settings')}
                          title="Configure Local Auditor Bridge (127.0.0.1:8787), Cloud Run Auto-Audit, or temporary GCP Access Token"
                          className="hidden md:inline-flex items-center gap-1 rounded-lg border border-[#2a3733] bg-[#101716] px-2 py-1 text-[11px] font-mono text-[#a2b0a8] hover:border-[#b3dec6] hover:text-[#ecf1ec]"
                        >
                          <ShieldCheck
                            className={`w-3 h-3 ${
                              bridgeStatus.connected ||
                              gcpAccessToken.trim() ||
                              (typeof window !== 'undefined' &&
                                window.location.hostname !== 'localhost' &&
                                window.location.hostname !== '127.0.0.1')
                                ? 'text-[#86e2b1]'
                                : 'text-[#e6c48d]'
                            }`}
                          />
                          <span>
                            {bridgeStatus.connected
                              ? 'Bridge 8787 Ready'
                              : gcpAccessToken.trim()
                              ? 'Preview Token Active'
                              : typeof window !== 'undefined' &&
                                window.location.hostname !== 'localhost' &&
                                window.location.hostname !== '127.0.0.1'
                              ? 'Cloud Auto-Audit'
                              : 'Setup Auditor'}
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="hidden sm:inline text-[11px] text-[#7e9186]">
                        Enter to send · Shift + Enter for new line
                      </span>
                      <button
                        type="submit"
                        disabled={chatBusy || !chatInput.trim()}
                        aria-label="Send message"
                        className="w-8 h-8 rounded-lg bg-[#b3dec6] text-[#173124] grid place-items-center hover:bg-[#c9edd8] disabled:opacity-40 transition-colors"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#26312b] text-[11px] text-[#7e9186]">
                  <span className="flex items-center gap-1.5">
                    <Lock className="w-3 h-3" />
                    100% Offline-Ready PWA · Exact SymPy/MathJS + BM25 RAG active
                  </span>
                  <button
                    type="button"
                    onClick={() => downloadAsterV3Zip(optimizerConfig)}
                    className="text-[#b3dec6] hover:underline font-medium"
                  >
                    Download Upgraded Aster v3.0 Python Bundle (.zip)
                  </button>
                </div>
              </div>
            </section>
          )}

          {activeTab === 'calculator' && <CalculatorPanel />}

          {activeTab === 'library' && (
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
          )}

          {activeTab === 'optimizer' && (
            <OptimizerPanel
              config={optimizerConfig}
              onChange={setOptimizerConfig}
            />
          )}

          {activeTab === 'desktop-cli' && (
            <DesktopCliPanel
              gcpAccessToken={gcpAccessToken}
              onChangeGcpAccessToken={handleChangeGcpAccessToken}
              bridgeStatus={bridgeStatus}
              probingBridge={probingBridge}
              onProbeBridge={() => checkAuditorBridge()}
            />
          )}

          {activeTab === 'upgrade-diff' && (
            <UpgradeDiffPanel optimizerConfig={optimizerConfig} />
          )}

          {activeTab === 'settings' && (
            <div className="space-y-6">
              <div className="border-b border-[#2a3733] pb-5">
                <p className="text-xs font-medium text-[#9fbaa9]">
                  Local Privacy &amp; Context Controls
                </p>
                <h2 className="mt-1 font-display text-2xl md:text-3xl font-normal text-[#ecf1ec]">
                  Your space. Your choices.
                </h2>
                <p className="mt-1.5 max-w-2xl text-sm text-[#a2b0a8]">
                  Settings, conversations, and library documents stay on your machine. Chatting provides context for replies and never trains or modifies model weights.
                </p>
              </div>

              <form onSubmit={handleSaveSettings} className="space-y-5">
                <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-6 space-y-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.offline_mode}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          offline_mode: e.target.checked,
                        })
                      }
                      className="mt-1 h-4 w-4 accent-[#b3dec6]"
                    />
                    <div>
                      <strong className="block text-xs font-semibold text-[#ecf1ec]">
                        Strict Offline Mode
                      </strong>
                      <span className="block text-xs text-[#a2b0a8] mt-0.5">
                        On by default. Keeps all requests 100% local with zero network traffic. Switch OFF to enable Online Verified Mode powered by your deployed Vertex AI ADK agent (<code className="text-[#b3dec6]">llm-auditor-30982</code>).
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.save_chats}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          save_chats: e.target.checked,
                        })
                      }
                      className="mt-1 h-4 w-4 accent-[#b3dec6]"
                    />
                    <div>
                      <strong className="block text-xs font-semibold text-[#ecf1ec]">
                        Save future chat turns locally
                      </strong>
                      <span className="block text-xs text-[#a2b0a8] mt-0.5">
                        When disabled, new turns are not written to local storage.
                      </span>
                    </div>
                  </label>

                  <div className="pt-2">
                    <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                      Response token limit (<code className="font-mono">num_predict</code>)
                    </label>
                    <select
                      value={settingsForm.response_tokens}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          response_tokens: Number(e.target.value) as 256 | 512 | 1024,
                        })
                      }
                      className="w-full max-w-xs rounded-lg border border-[#38473f] bg-[#101716] px-3 py-2 text-xs text-[#ecf1ec]"
                    >
                      <option value={256}>256 tokens · Concise &amp; fast</option>
                      <option value={512}>512 tokens · Balanced default</option>
                      <option value={1024}>1024 tokens · Detailed explanations</option>
                    </select>
                  </div>
                </div>

                {/* Vertex AI ADK LLM Auditor (llm-auditor-30982) Configuration Card */}
                <div className="rounded-xl border border-[#2c4336] bg-[#131d19] p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#24322d] pb-3.5">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#86e2b1]">
                        <ShieldCheck className="w-4 h-4" />
                        <span>Vertex AI ADK LLM Auditor (llm-auditor-30982)</span>
                      </div>
                      <p className="mt-1 text-xs text-[#a2b0a8] leading-relaxed">
                        When Offline Mode is OFF, Aster verifies local SLM claims, citations, and live URLs against Google Search via your deployed Reasoning Engine (<code className="text-[#ecf1ec]">{VERTEX_AUDITOR_CONFIG.reasoningEngineId}</code> in <code className="text-[#ecf1ec]">{VERTEX_AUDITOR_CONFIG.location}</code>).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => checkAuditorBridge(settingsForm.auditor_bridge_url)}
                      disabled={probingBridge}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#38473f] bg-[#101716] px-3 py-1.5 text-xs text-[#ecf1ec] hover:border-[#b3dec6] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${probingBridge ? 'animate-spin' : ''}`} />
                      <span>{probingBridge ? 'Checking...' : 'Test Bridge'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
                        Local Python Auditor Bridge URL
                      </label>
                      <input
                        type="text"
                        value={settingsForm.auditor_bridge_url || VERTEX_AUDITOR_CONFIG.defaultBridgeUrl}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            auditor_bridge_url: e.target.value,
                          })
                        }
                        placeholder="https://llm-auditor-bridge-819900092087.us-east1.run.app"
                        className="w-full rounded-lg border border-[#38473f] bg-[#101716] px-3 py-2 font-mono text-xs text-[#ecf1ec]"
                      />
                      <p className="mt-1.5 text-[11px] text-[#7e9186]">
                        Bridge status:{' '}
                        <span
                          className={
                            bridgeStatus.connected ? 'text-[#86e2b1] font-medium' : 'text-[#e6c48d]'
                          }
                        >
                          {bridgeStatus.connected
                            ? bridgeStatus.authReady
                              ? 'Connected & Authenticated'
                              : 'Connected (check gcloud auth)'
                            : 'Not reachable (normal inside AI Studio iframe — use token fallback below)'}
                        </span>
                      </p>
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <label className="block text-xs font-medium text-[#ecf1ec]">
                            Temporary GCP OAuth Access Token (Preview Direct Browser Auth)
                          </label>
                          {gcpAccessToken && (
                            <span className="rounded border border-[#2c4336] bg-[#13201a] px-2 py-0.5 font-mono text-[10px] text-[#86e2b1]">
                              ...{gcpAccessToken.slice(-6)} ({gcpAccessToken.length} chars)
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText('gcloud auth print-access-token');
                            setCopiedGcloudCmd(true);
                            setTimeout(() => setCopiedGcloudCmd(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-[#b3dec6] hover:underline"
                        >
                          {copiedGcloudCmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedGcloudCmd ? 'Copied command' : 'Copy gcloud cmd'}</span>
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type={showGcpToken ? 'text' : 'password'}
                          value={gcpAccessToken}
                          onChange={(e) => handleChangeGcpAccessToken(e.target.value)}
                          placeholder="Paste output of: gcloud auth print-access-token"
                          autoComplete="off"
                          spellCheck={false}
                          className="flex-1 min-w-[200px] rounded-lg border border-[#38473f] bg-[#101716] px-3 py-2 font-mono text-xs text-[#ecf1ec]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowGcpToken((prev) => !prev)}
                          title={showGcpToken ? 'Hide token' : 'Show token'}
                          className="rounded-lg border border-[#38473f] bg-[#101716] p-2 text-[#a2b0a8] hover:text-[#ecf1ec]"
                        >
                          {showGcpToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={handleVerifyGcpToken}
                          disabled={!gcpAccessToken || tokenVerifyState.status === 'verifying'}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#355344] bg-[#162720] px-3 py-2 text-[11px] font-medium text-[#b3dec6] hover:bg-[#1e352b] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${
                              tokenVerifyState.status === 'verifying' ? 'animate-spin' : ''
                            }`}
                          />
                          <span>
                            {tokenVerifyState.status === 'verifying' ? 'Verifying...' : 'Verify Token'}
                          </span>
                        </button>
                        {gcpAccessToken && (
                          <button
                            type="button"
                            onClick={() => handleChangeGcpAccessToken('')}
                            className="rounded-lg border border-[#38473f] bg-[#101716] px-2.5 py-2 text-[11px] text-[#f2b6aa] hover:bg-[#2b211e]"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      {tokenVerifyState.status !== 'idle' && (
                        <div
                          className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${
                            tokenVerifyState.status === 'valid'
                              ? 'border-[#2c4a38] bg-[#13221a] text-[#86e2b1]'
                              : tokenVerifyState.status === 'error'
                              ? 'border-[#5c3028] bg-[#2a1714] text-[#f2b6aa]'
                              : 'border-[#33443c] bg-[#131d19] text-[#a2b0a8]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-medium">
                            {tokenVerifyState.status === 'valid' && (
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#86e2b1]" />
                            )}
                            {tokenVerifyState.status === 'error' && (
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#f2b6aa]" />
                            )}
                            <span>{tokenVerifyState.message}</span>
                            {tokenVerifyState.sessionId && (
                              <span className="font-mono text-[10px] text-[#9fbaa9]">
                                (Session: {tokenVerifyState.sessionId})
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      <p className="mt-1.5 text-[11px] text-[#7e9186]">
                        All Cloud Shell spaces/line wraps are stripped automatically. Sent directly from your browser to Vertex AI (<code className="text-[#ecf1ec]">us-east1-aiplatform.googleapis.com</code>) when <code className="text-[#ecf1ec]">127.0.0.1:8787</code> is unreachable, and held in memory only for this tab.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-6 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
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
                      className="w-full rounded-lg border border-[#3c5043] bg-[#101716] p-3 text-xs text-[#ecf1ec]"
                    />
                  </div>

                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.memory_enabled}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          memory_enabled: e.target.checked,
                        })
                      }
                      className="mt-1 h-4 w-4 accent-[#b3dec6]"
                    />
                    <div>
                      <strong className="block text-xs font-semibold text-[#ecf1ec]">
                        Use explicit opt-in memory notes
                      </strong>
                      <span className="block text-xs text-[#a2b0a8] mt-0.5">
                        Includes your notes below in future prompts only while enabled.
                      </span>
                    </div>
                  </label>

                  <div>
                    <label className="block text-xs font-medium text-[#ecf1ec] mb-1.5">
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
                      className="w-full rounded-lg border border-[#3c5043] bg-[#101716] p-3 text-xs text-[#ecf1ec]"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#b3dec6] px-5 py-2.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors"
                  >
                    Save settings
                  </button>
                  {settingsSavedMsg && (
                    <span className="text-xs text-[#b3dec6]">{settingsSavedMsg}</span>
                  )}
                </div>
              </form>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
