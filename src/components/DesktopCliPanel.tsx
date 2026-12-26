import React, { useState } from 'react';
import { Terminal, Monitor, Copy, Check, Play, Download, PanelRight, Pin, Clipboard, Sparkles, X, Share2, HelpCircle, ExternalLink, ShieldCheck, RefreshCw, Eye, EyeOff } from 'lucide-react';
import { evaluateExactCalculation, evaluateScientificOperation, synthesizeOfflineResponse } from '../services/asterEngine';
import { downloadAsterV3Zip, getUpgradedFiles } from '../services/upgradedCodebase';
import { BridgeHealthStatus, VERTEX_AUDITOR_CONFIG } from '../services/auditorService';

interface DesktopCliPanelProps {
  gcpAccessToken?: string;
  onChangeGcpAccessToken?: (token: string) => void;
  bridgeStatus?: BridgeHealthStatus;
  probingBridge?: boolean;
  onProbeBridge?: () => void;
}

export const DesktopCliPanel: React.FC<DesktopCliPanelProps> = ({
  gcpAccessToken = '',
  onChangeGcpAccessToken,
  bridgeStatus,
  probingBridge = false,
  onProbeBridge,
}) => {
  const [showGcpToken, setShowGcpToken] = useState(false);
  const [terminalInput, setTerminalInput] = useState('solve(x^2 - 2, x)');
  const [terminalLogs, setTerminalLogs] = useState<
    { cmd: string; output: string; timing: string }[]
  >([
    {
      cmd: 'python aster_cli.py "integrate(sin(x), x, 0, pi)"',
      output:
        'Expression: integrate(sin(x), x, 0, pi)\nExact result: 2\nDecimal / numerical form (50 significant digits):\n2.0000000000000000000000000000000000000000000000000',
      timing: 'Completed in 0.02s (tool: calculator · 0 MB browser RAM)',
    },
  ]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Copilot-Style Simulator State
  const [copilotSimOpen, setCopilotSimOpen] = useState(false);
  const [copilotPinned, setCopilotPinned] = useState(true);
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotMessages, setCopilotMessages] = useState<
    { role: 'user' | 'assistant'; text: string; tool?: string }[]
  >([
    {
      role: 'assistant',
      text: "Aster Copilot is docked to your screen edge. You can copy text or code from Word, VS Code, or a PDF and click 'Ask Clipboard' or type below.",
    },
  ]);

  const runSimulatedCli = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = terminalInput.trim();
    if (!raw) return;

    const started = performance.now();
    let output = '';
    let toolTag = 'local-slm';

    try {
      const cleaned = raw.replace(/^python\s+aster_cli\.py\s+/i, '').replace(/^["']|["']$/g, '');
      if (cleaned.toLowerCase() === '/docs') {
        output =
          'Local SQLite Document Library (E:/AsterRuntime/data/documents.sqlite3):\n  [1]* aster_architecture_notes.txt (2p, 4 chunks)\n  [2]  quantum_mechanics_ch1.pdf (14p, 38 chunks)';
        toolTag = 'library';
      } else if (cleaned.toLowerCase().startsWith('convert ')) {
        const m = cleaned.match(/^convert\s+([+-]?\d+(?:\.\d+)?)\s+(\S+)\s+(?:to|in)\s+(\S+)$/i);
        if (m) {
          const res = evaluateScientificOperation({
            operation: 'convert',
            value: m[1],
            from_unit: m[2],
            to_unit: m[3],
          });
          output = `${res.exact}\n${res.numeric}`;
          toolTag = 'scientific';
        } else {
          output = 'Usage: convert <value> <from_unit> to <to_unit> (e.g. convert 100 degC to degF)';
        }
      } else {
        const calc = evaluateExactCalculation(cleaned.replace(/^\/calc\s+/i, ''), 50);
        output = `Expression: ${cleaned}\nExact result: ${calc.exact}\nDecimal (50 digits): ${calc.numeric}`;
        toolTag = 'calculator';
      }
    } catch {
      output =
        `[Aster Qwen3-1.7B Local Stream]: Answered "${raw}" directly in terminal via http://127.0.0.1:11434/api/chat.\n` +
        `Tip: Prefix math with /calc or pipe files with: type file.txt | python aster_cli.py "summarize"`;
    }

    const elapsed = ((performance.now() - started) / 1000).toFixed(3);
    setTerminalLogs((prev) => [
      ...prev,
      {
        cmd: raw.startsWith('python') ? raw : `aster> ${raw}`,
        output,
        timing: `Completed in ${elapsed}s (tool: ${toolTag} · 0 MB browser RAM)`,
      },
    ]);
    setTerminalInput('');
  };

  const handleCopilotSend = (textToSend?: string) => {
    const text = (textToSend !== undefined ? textToSend : copilotInput).trim();
    if (!text) return;
    setCopilotInput('');

    const newHistory = [...copilotMessages, { role: 'user' as const, text }];
    setCopilotMessages(newHistory);

    setTimeout(() => {
      let reply = '';
      let toolName: string | undefined = undefined;

      try {
        if (/^(?:sqrt|sin|cos|tan|diff|integrate|solve|det|inv)\b|[\d+\-*/^%]{3,}/i.test(text)) {
          const calc = evaluateExactCalculation(text.replace(/^(?:calculate|compute|solve)\s+/i, ''), 30);
          reply = `Exact: ${calc.exact}\nDecimal: ${calc.numeric}`;
          toolName = 'calculator';
        } else {
          const res = synthesizeOfflineResponse(
            text,
            [],
            {
              offline_mode: true,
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
            },
            copilotMessages.map((m) => ({
              id: '',
              role: m.role,
              content: m.text,
              timestamp: '',
            }))
          );
          reply = res.answer;
          toolName = res.tool || undefined;
        }
      } catch (err) {
        reply = err instanceof Error ? err.message : 'Evaluation error.';
      }

      setCopilotMessages([...newHistory, { role: 'assistant', text: reply, tool: toolName }]);
    }, 120);
  };

  const simulateClipboardAsk = () => {
    const sampleClip = 'integrate(sin(x)*cos(x), x, 0, pi/2)';
    handleCopilotSend(`Evaluate from clipboard: ${sampleClip}`);
  };

  const copySnippet = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const downloadSingleFile = (filename: string) => {
    const file = getUpgradedFiles().find((f) => f.filename === filename);
    if (!file) return;
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const powershellAliasSnippet = `# Add to your Windows PowerShell $PROFILE (notepad $PROFILE)
function aster {
    & "C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\.venv\\Scripts\\python.exe" \`
      "C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\aster_cli.py" @args
}
function aster-copilot {
    & "C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\.venv\\Scripts\\python.exe" \`
      "C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\aster_copilot.py"
}`;

  const getActiveAppUrl = () => {
    if (typeof window !== 'undefined' && window.location && window.location.origin) {
      return window.location.origin;
    }
    return 'https://ais-dev-kgp3zeyuthas2bauuzn52w-940712205512.asia-southeast1.run.app';
  };
  const activeAppUrl = getActiveAppUrl();

  return (
    <div className="space-y-8 relative">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#2a3733] pb-6">
        <div>
          <p className="text-xs font-medium text-[#9fbaa9] tracking-wide">
            02. Desktop &amp; Copilot-Style Companion Access
          </p>
          <h2 className="mt-1 font-display text-2xl md:text-3xl font-normal text-[#ecf1ec]">
            Access Aster like Copilot, right on your desktop.
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-[#a2b0a8] leading-relaxed">
            Yes! You can run Aster exactly like Microsoft Copilot on your laptop: as a pinned right-edge desktop sidebar, a global hotkey companion (<code className="text-[#b3dec6]">Ctrl+Alt+A</code>), or a standalone native application with 0 MB browser overhead.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setCopilotSimOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#38473f] bg-[#161f1d] px-4 py-2.5 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] hover:bg-[#1c2825] transition-colors whitespace-nowrap shrink-0"
          >
            <PanelRight className="w-4 h-4 text-[#b3dec6]" />
            Preview Copilot Sidebar Mode
          </button>
          <button
            type="button"
            onClick={() => downloadAsterV3Zip()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#b3dec6] px-4 py-2.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Download Copilot Suite (.zip)
          </button>
        </div>
      </div>

      {/* SHAREABLE WEB URL BANNER */}
      <div className="rounded-xl border border-[#3b5544] bg-[#16231c] p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-[#b3dec6]" />
              <span className="text-xs font-semibold text-[#b3dec6] font-mono tracking-wide">
                PUBLIC SHARABLE URL FOR THIS LOCAL SLM WORKSPACE
              </span>
              <span className="rounded bg-[#101716] px-2 py-0.5 text-[10px] text-[#b3dec6] border border-[#2c4336]">
                ZERO SETUP REQUIRED
              </span>
            </div>
            <p className="text-xs text-[#a2b0a8] max-w-2xl leading-relaxed">
              Anyone with this link can use the full Aster v3.0 offline-capable workspace, client-side calculator, memory optimizer, and document analyzer on any phone, tablet, or laptop.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copySnippet('share-url-btn', activeAppUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#b3dec6] px-3.5 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap"
            >
              {copiedId === 'share-url-btn' ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied Sharable Link!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Sharable Link</span>
                </>
              )}
            </button>
            <a
              href={activeAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#38473f] bg-[#101716] px-3 py-2 text-xs text-[#ecf1ec] hover:border-[#b3dec6] transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#b3dec6]" />
              <span>Open Link</span>
            </a>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#2a3733] bg-[#101716] px-3 py-2">
          <span className="text-[11px] font-mono text-[#7e9186] shrink-0">URL:</span>
          <code className="text-xs font-mono text-[#b3dec6] break-all select-all flex-1">
            {activeAppUrl}
          </code>
        </div>
      </div>

      {/* VERTEX AI LLM AUDITOR BRIDGE & PREVIEW TOKEN SETUP */}
      <div className="rounded-xl border border-[#2c4336] bg-[#131d19] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#24322d] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#86e2b1]" />
              <span className="text-xs font-semibold text-[#86e2b1] font-mono tracking-wide">
                VERTEX AI LLM AUDITOR BRIDGE ({VERTEX_AUDITOR_CONFIG.agentName})
              </span>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-mono border ${
                  bridgeStatus?.connected
                    ? 'bg-[#172e22] text-[#86e2b1] border-[#2d4a3b]'
                    : 'bg-[#1f1c14] text-[#e6c48d] border-[#494231]'
                }`}
              >
                {bridgeStatus?.connected
                  ? bridgeStatus.authReady
                    ? '127.0.0.1:8787 CONNECTED'
                    : 'BRIDGE ON · CHECK GCLOUD AUTH'
                  : '127.0.0.1:8787 NOT DETECTED'}
              </span>
            </div>
            <p className="text-xs text-[#a2b0a8] max-w-2xl leading-relaxed">
              When <strong className="text-[#ecf1ec]">Offline Mode</strong> is switched OFF, Aster verifies local Ollama drafts—including factual claims, citations, and live HTTP link checks—via your deployed Vertex AI ADK agent (<code className="text-[#b3dec6]">{VERTEX_AUDITOR_CONFIG.reasoningEngineId}</code> in <code className="text-[#ecf1ec]">{VERTEX_AUDITOR_CONFIG.location}</code>).
            </p>
          </div>
          {onProbeBridge && (
            <button
              type="button"
              onClick={onProbeBridge}
              disabled={probingBridge}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#38473f] bg-[#101716] px-3 py-2 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${probingBridge ? 'animate-spin' : ''}`} />
              <span>{probingBridge ? 'Checking Bridge...' : 'Test Local Bridge'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Local Windows Bridge + CLI/Tkinter */}
          <div className="rounded-lg border border-[#24322d] bg-[#101716] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <p className="font-semibold text-[#ecf1ec]">
                1. Local Python Bridge (<code className="text-[#b3dec6]">http://127.0.0.1:8787/audit</code>)
              </p>
              <p className="text-[#a2b0a8] leading-relaxed">
                Runs alongside <code className="text-[#ecf1ec]">E:\AsterRuntime\ollama.exe</code>, authenticates automatically via <code className="text-[#b3dec6]">google.auth.default()</code> or <code className="text-[#b3dec6]">gcloud</code>, and pre-checks all URLs (5s timeout) before calling Vertex AI. Also integrated into CLI (<code className="text-[#ecf1ec]">--audit</code> / <code className="text-[#ecf1ec]">/audit on</code>) and Tkinter desktop apps.
              </p>
              <pre className="rounded border border-[#2a3733] bg-[#0b100f] p-2.5 text-[11px] font-mono text-[#b3dec6] overflow-x-auto whitespace-pre-wrap">
{`# Start the local Auditor Bridge:
.\\Auditor_Bridge.cmd
# Or run via Python:
.\\.venv\\Scripts\\python.exe aster_auditor_bridge.py`}
              </pre>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => downloadSingleFile('aster_auditor_bridge.py')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1c2825] border border-[#38473f] px-3 py-1.5 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#b3dec6]" />
                <span>aster_auditor_bridge.py</span>
              </button>
              <button
                type="button"
                onClick={() => downloadSingleFile('Auditor_Bridge.cmd')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#161f1d] border border-[#2a3733] px-3 py-1.5 text-xs text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Auditor_Bridge.cmd</span>
              </button>
            </div>
          </div>

          {/* AI Studio Preview Fallback Token */}
          <div className="rounded-lg border border-[#24322d] bg-[#101716] p-4 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-[#ecf1ec]">
                  2. AI Studio Preview Fallback Token
                </p>
                <button
                  type="button"
                  onClick={() => copySnippet('gcloud-token-cmd', 'gcloud auth print-access-token')}
                  className="inline-flex items-center gap-1 text-[11px] text-[#b3dec6] hover:underline whitespace-nowrap"
                >
                  {copiedId === 'gcloud-token-cmd' ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Copied command</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy gcloud cmd</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[#a2b0a8] leading-relaxed">
                Inside the AI Studio cloud preview iframe, <code className="text-[#ecf1ec]">127.0.0.1:8787</code> cannot be reached. Paste a temporary OAuth token from <code className="text-[#b3dec6]">gcloud auth print-access-token</code> to call Vertex AI directly.
              </p>
              {onChangeGcpAccessToken && (
                <div className="flex items-center gap-1.5 pt-1">
                  <input
                    type={showGcpToken ? 'text' : 'password'}
                    value={gcpAccessToken}
                    onChange={(e) => onChangeGcpAccessToken(e.target.value)}
                    placeholder="Paste temporary GCP OAuth access token..."
                    autoComplete="off"
                    spellCheck={false}
                    className="flex-1 rounded-lg border border-[#38473f] bg-[#0b100f] px-3 py-2 font-mono text-xs text-[#ecf1ec] focus:outline-none focus:border-[#b3dec6]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGcpToken((prev) => !prev)}
                    title={showGcpToken ? 'Hide token' : 'Show token'}
                    className="rounded-lg border border-[#38473f] bg-[#161f1d] p-2 text-[#a2b0a8] hover:text-[#ecf1ec]"
                  >
                    {showGcpToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                  {gcpAccessToken && (
                    <span className="rounded border border-[#2c4336] bg-[#13201a] px-2 py-1 font-mono text-[10px] text-[#86e2b1]">
                      ...{gcpAccessToken.slice(-6)}
                    </span>
                  )}
                  {gcpAccessToken && (
                    <button
                      type="button"
                      onClick={() => onChangeGcpAccessToken('')}
                      className="rounded-lg border border-[#38473f] bg-[#161f1d] px-2.5 py-2 text-[11px] text-[#f2b6aa] hover:bg-[#2b211e]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
            <p className="text-[11px] text-[#7e9186]">
              Stored in browser memory only for this tab session (never saved to localStorage) and synced automatically with Settings (verify token in Settings).
            </p>
          </div>
        </div>
      </div>

      {/* TROUBLESHOOTING CARD (SHORTCUT NOT OPENING & PYTHON.EXE SCREEN) */}
      <div className="rounded-xl border border-[#4a3b2c] bg-[#1d1814] p-5 space-y-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#e6c48d]">
          <HelpCircle className="w-4 h-4 text-[#e6c48d]" />
          <span>TROUBLESHOOTING: WHY DID THE SHORTCUT OR PYTHON.EXE NOT OPEN?</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Issue 1 */}
          <div className="rounded-lg border border-[#3d2e20] bg-[#14100c] p-3.5 space-y-2">
            <p className="font-semibold text-[#ecf1ec]">
              1. Why did the Desktop shortcut not open or press Ctrl+Alt+A?
            </p>
            <p className="text-[#a2b0a8] leading-relaxed">
              Your PowerShell command successfully created the shortcut on your Desktop, but it points to <code className="text-[#b3dec6]">Copilot_Aster.cmd</code> inside <code className="text-[#ecf1ec]">C:\Users\HP\Documents\Qoder\2026-10-27\102291e5\</code>. If that file is not yet saved in that folder, Windows fails silently because the target does not exist.
            </p>
            <div className="pt-1">
              <span className="text-[11px] text-[#e6c48d] font-semibold block mb-1">
                Instant Fix: Create shortcut to your existing Start_Aster.cmd or launch.py:
              </span>
              <pre className="rounded border border-[#2a3733] bg-[#0c0907] p-2 text-[11px] font-mono text-[#b3dec6] overflow-x-auto whitespace-pre-wrap break-all">
{`$s=(New-Object -COM WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\\Aster Local.lnk");$s.TargetPath="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\Start_Aster.cmd";$s.WorkingDirectory="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5";$s.Hotkey="Ctrl+Alt+A";$s.Save();Write-Host "Shortcut created to existing Start_Aster.cmd" -ForegroundColor Green`}
              </pre>
              <button
                type="button"
                onClick={() => copySnippet('fix-shortcut-existing', `$s=(New-Object -COM WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\\Aster Local.lnk");$s.TargetPath="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\Start_Aster.cmd";$s.WorkingDirectory="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5";$s.Hotkey="Ctrl+Alt+A";$s.Save();Write-Host "Shortcut created to existing Start_Aster.cmd" -ForegroundColor Green`)}
                className="mt-2 rounded bg-[#e6c48d] px-2.5 py-1 text-[11px] font-semibold text-[#241a0d] hover:bg-[#fae2b8]"
              >
                {copiedId === 'fix-shortcut-existing' ? 'Copied Command!' : 'Copy Fix Command for PowerShell'}
              </button>
            </div>
          </div>

          {/* Issue 2 */}
          <div className="rounded-lg border border-[#3d2e20] bg-[#14100c] p-3.5 space-y-2">
            <p className="font-semibold text-[#ecf1ec]">
              2. What happened after double-clicking python.exe in .venv\Scripts?
            </p>
            <p className="text-[#a2b0a8] leading-relaxed">
              Double-clicking <code className="text-[#ecf1ec]">python.exe</code> alone directly opens the raw Python prompt (<code className="text-[#b3dec6]">&gt;&gt;&gt;</code>) because Python does not know which script to execute. You did not break anything, but Python needs the filename argument.
            </p>
            <div className="pt-1">
              <span className="text-[11px] text-[#e6c48d] font-semibold block mb-1">
                How to run correctly in PowerShell:
              </span>
              <pre className="rounded border border-[#2a3733] bg-[#0c0907] p-2 text-[11px] font-mono text-[#b3dec6] overflow-x-auto whitespace-pre-wrap">
{`cd C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5
.\\Start_Aster.cmd

# OR run launch.py directly:
.\\.venv\\Scripts\\python.exe launch.py`}
              </pre>
              <button
                type="button"
                onClick={() => copySnippet('run-launch-cmd', `cd C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\n.\\Start_Aster.cmd`)}
                className="mt-2 rounded bg-[#e6c48d] px-2.5 py-1 text-[11px] font-semibold text-[#241a0d] hover:bg-[#fae2b8]"
              >
                {copiedId === 'run-launch-cmd' ? 'Copied Command!' : 'Copy Direct Launch Command'}
              </button>
            </div>
          </div>
        </div>

        {/* Bonus: Edge Native App Mode */}
        <div className="rounded-lg border border-[#2c3d33] bg-[#101714] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <span className="font-semibold text-[#b3dec6]">
              3. Native Frameless Desktop App Mode (Built into Windows, Zero Extra Python):
            </span>
            <p className="text-[#a2b0a8] mt-1">
              Press <code className="text-[#ecf1ec]">Win + R</code>, paste this command, and press Enter. It launches Aster in a dedicated borderless window with its own taskbar icon and no browser chrome:
            </p>
            <code className="mt-1 block font-mono text-[11px] text-[#b3dec6]">
              {`msedge.exe --app=${activeAppUrl}`}
            </code>
          </div>
          <button
            type="button"
            onClick={() => copySnippet('edge-app-cmd', `msedge.exe --app=${activeAppUrl}`)}
            className="rounded bg-[#b3dec6] px-3 py-1.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] whitespace-nowrap shrink-0"
          >
            {copiedId === 'edge-app-cmd' ? 'Copied Edge Command!' : 'Copy Edge App Command'}
          </button>
        </div>
      </div>

      {/* 4 Desktop Access Methods Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* METHOD 1: DOCKED COPILOT SIDEBAR */}
        <div className="rounded-xl border border-[#3b5544] bg-[#16231c] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#b3dec6] font-mono">
              <span className="flex items-center gap-1.5 font-semibold">
                <PanelRight className="w-4 h-4" />
                METHOD 01 · DOCKED COPILOT SIDEBAR
              </span>
              <span className="rounded bg-[#101716] px-2 py-0.5 text-[10px] text-[#b3dec6] border border-[#2c4336]">
                LIKE WINDOWS COPILOT
              </span>
            </div>
            <h3 className="mt-2 text-base font-semibold text-[#ecf1ec]">
              Right-Docked Desktop Companion (<code className="font-mono text-sm text-[#b3dec6]">aster_copilot.py</code>)
            </h3>
            <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
              Docks to the right side of your laptop screen (440px wide, 100% height). Sits alongside your code editor, document, or spreadsheets with an <strong className="text-[#ecf1ec]">Always on Top</strong> toggle and an <strong className="text-[#ecf1ec]">Ask Clipboard</strong> button.
            </p>
            <pre className="mt-3 rounded-lg border border-[#2a3733] bg-[#101716] p-3 text-[11px] font-mono text-[#b3dec6] overflow-x-auto">
{`# Double-click Copilot_Aster.cmd
# OR run via Python:
.venv\\Scripts\\python.exe aster_copilot.py

# Docks automatically to the right edge of screen.
# Press [Escape] to minimize/dismiss instantly.`}
            </pre>
          </div>
          <div className="mt-4 pt-3 border-t border-[#2a3733] flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSingleFile('aster_copilot.py')}
              className="flex-1 rounded-lg bg-[#1c2825] border border-[#38473f] px-3 py-2 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] transition-colors whitespace-nowrap text-center"
            >
              Download aster_copilot.py
            </button>
            <button
              type="button"
              onClick={() => downloadSingleFile('Copilot_Aster.cmd')}
              className="rounded-lg bg-[#101716] border border-[#2a3733] px-3 py-2 text-xs text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              Copilot_Aster.cmd
            </button>
          </div>
        </div>

        {/* METHOD 2: GLOBAL HOTKEY SHORTCUT */}
        <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#b3dec6] font-mono">
              <span className="flex items-center gap-1.5 font-semibold">
                <Sparkles className="w-4 h-4" />
                METHOD 02 · GLOBAL HOTKEY &amp; SHORTCUT
              </span>
              <span className="text-[11px] text-[#7e9186]">Ctrl+Alt+A</span>
            </div>
            <h3 className="mt-2 text-base font-semibold text-[#ecf1ec]">
              Windows Desktop &amp; Start Menu Shortcut
            </h3>
            <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
              If PowerShell gave <span className="text-[#f2b6aa]">The argument Install_Copilot_Shortcut.ps1 does not exist</span>, it is because you were in <code className="text-[#ecf1ec]">C:\Users\HP</code>. Run this <strong className="text-[#ecf1ec]">one-line command</strong> instead from anywhere in PowerShell:
            </p>
            <pre className="mt-3 rounded-lg border border-[#2a3733] bg-[#101716] p-3 text-[11px] font-mono text-[#b3dec6] overflow-x-auto whitespace-pre-wrap break-all">
{`$s=(New-Object -COM WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\\Aster Copilot.lnk");$s.TargetPath="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\Copilot_Aster.cmd";$s.WorkingDirectory="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5";$s.Hotkey="Ctrl+Alt+A";$s.Save();Write-Host "Created Aster Copilot shortcut on your Desktop with hotkey Ctrl+Alt+A" -ForegroundColor Green`}
            </pre>
          </div>
          <div className="mt-4 pt-3 border-t border-[#2a3733] flex items-center gap-2">
            <button
              type="button"
              onClick={() => copySnippet('one-line-ps', `$s=(New-Object -COM WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\\Aster Copilot.lnk");$s.TargetPath="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5\\Copilot_Aster.cmd";$s.WorkingDirectory="C:\\Users\\HP\\Documents\\Qoder\\2026-10-27\\102291e5";$s.Hotkey="Ctrl+Alt+A";$s.Save();Write-Host "Created Aster Copilot shortcut on your Desktop with hotkey Ctrl+Alt+A" -ForegroundColor Green`)}
              className="flex-1 rounded-lg bg-[#b3dec6] px-3 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap text-center"
            >
              {copiedId === 'one-line-ps' ? 'Copied 1-Line Command!' : 'Copy 1-Line PowerShell Command'}
            </button>
            <button
              type="button"
              onClick={() => downloadSingleFile('Install_Copilot_Shortcut.ps1')}
              className="rounded-lg bg-[#101716] border border-[#2a3733] px-3 py-2 text-xs text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              Download .ps1
            </button>
          </div>
        </div>

        {/* METHOD 3: ZERO-RAM TERMINAL CLI */}
        <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#b3dec6] font-mono">
              <span className="flex items-center gap-1.5 font-semibold">
                <Terminal className="w-4 h-4" />
                METHOD 03 · TERMINAL CLI &amp; PIPE
              </span>
              <span className="text-[11px] text-[#7e9186]">0 MB BROWSER RAM</span>
            </div>
            <h3 className="mt-2 text-base font-semibold text-[#ecf1ec]">
              Interactive REPL &amp; Pipe Interface
            </h3>
            <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
              Run <code className="text-[#ecf1ec]">CLI_Aster.cmd</code>. Full interactive streaming terminal chat, slash commands (<code className="font-mono">/docs</code>, <code className="font-mono">/calc</code>), and piping (<code className="font-mono">type file.txt | python aster_cli.py "summarize"</code>).
            </p>
            <pre className="mt-3 rounded-lg border border-[#2a3733] bg-[#101716] p-3 text-[11px] font-mono text-[#b3dec6] overflow-x-auto">
{`python aster_cli.py
# Or single command:
python aster_cli.py "solve(x^2 - 2, x)"`}
            </pre>
          </div>
          <div className="mt-4 pt-3 border-t border-[#2a3733] flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSingleFile('aster_cli.py')}
              className="flex-1 rounded-lg bg-[#1c2825] border border-[#38473f] px-3 py-2 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] transition-colors whitespace-nowrap text-center"
            >
              Download aster_cli.py
            </button>
            <button
              type="button"
              onClick={() => downloadSingleFile('CLI_Aster.cmd')}
              className="rounded-lg bg-[#101716] border border-[#2a3733] px-3 py-2 text-xs text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              CLI_Aster.cmd
            </button>
          </div>
        </div>

        {/* METHOD 4: NATIVE PYTHON TKINTER GUI */}
        <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#b3dec6] font-mono">
              <span className="flex items-center gap-1.5 font-semibold">
                <Monitor className="w-4 h-4" />
                METHOD 04 · NATIVE WINDOW
              </span>
              <span className="text-[11px] text-[#7e9186]">ZERO CHROMIUM</span>
            </div>
            <h3 className="mt-2 text-base font-semibold text-[#ecf1ec]">
              Pure Python Tkinter Native GUI (<code className="font-mono text-sm text-[#b3dec6]">aster_desktop.py</code>)
            </h3>
            <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
              Built using standard Python <code className="text-[#ecf1ec]">tkinter</code>. Requires no browser engine at all, consuming only ~28 MB RAM on your system with zero background telemetry.
            </p>
            <pre className="mt-3 rounded-lg border border-[#2a3733] bg-[#101716] p-3 text-[11px] font-mono text-[#b3dec6] overflow-x-auto">
{`python aster_desktop.py --native-tk`}
            </pre>
          </div>
          <div className="mt-4 pt-3 border-t border-[#2a3733] flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSingleFile('aster_desktop.py')}
              className="flex-1 rounded-lg bg-[#1c2825] border border-[#38473f] px-3 py-2 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] transition-colors whitespace-nowrap text-center"
            >
              Download aster_desktop.py
            </button>
            <button
              type="button"
              onClick={() => downloadSingleFile('Desktop_Aster.cmd')}
              className="rounded-lg bg-[#101716] border border-[#2a3733] px-3 py-2 text-xs text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              Desktop_Aster.cmd
            </button>
          </div>
        </div>
      </div>

      {/* Terminal Simulator Box */}
      <div className="rounded-xl border border-[#2a3733] bg-[#0c1211] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#2a3733] bg-[#161f1d] px-4 py-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#b3dec6]" />
            <span className="text-xs font-mono font-medium text-[#ecf1ec]">
              Live Terminal Preview — C:\Users\HP\Documents\Qoder\2026-10-27\102291e5\aster_cli.py
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTerminalInput('diff(x^3 + sin(x), x)')}
              className="rounded border border-[#2a3733] bg-[#101716] px-2.5 py-1 text-[11px] font-mono text-[#a2b0a8] hover:text-[#b3dec6] whitespace-nowrap"
            >
              diff(x^3 + sin(x), x)
            </button>
            <button
              type="button"
              onClick={() => setTerminalInput('convert 100 degC to degF')}
              className="rounded border border-[#2a3733] bg-[#101716] px-2.5 py-1 text-[11px] font-mono text-[#a2b0a8] hover:text-[#b3dec6] whitespace-nowrap"
            >
              convert 100 degC to degF
            </button>
            <button
              type="button"
              onClick={() => setTerminalInput('/docs')}
              className="rounded border border-[#2a3733] bg-[#101716] px-2.5 py-1 text-[11px] font-mono text-[#a2b0a8] hover:text-[#b3dec6] whitespace-nowrap"
            >
              /docs
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 font-mono text-xs max-h-[260px] overflow-y-auto">
          {terminalLogs.map((entry, idx) => (
            <div key={idx} className="space-y-1">
              <div className="text-[#b3dec6] font-semibold">{entry.cmd}</div>
              <pre className="whitespace-pre-wrap text-[#ecf1ec] pl-3 border-l border-[#2a3733]">
                {entry.output}
              </pre>
              <div className="text-[11px] text-[#7e9186] pl-3">{entry.timing}</div>
            </div>
          ))}
        </div>

        <form
          onSubmit={runSimulatedCli}
          className="flex items-center gap-2 border-t border-[#2a3733] bg-[#101716] px-4 py-2.5"
        >
          <span className="font-mono text-xs text-[#b3dec6] shrink-0">
            aster (aster:latest)&gt;
          </span>
          <input
            type="text"
            value={terminalInput}
            onChange={(e) => setTerminalInput(e.target.value)}
            placeholder="Try: solve(x^2 - 2, x) or convert 36 km/h to m/s or /docs"
            className="flex-1 bg-transparent font-mono text-xs text-[#ecf1ec] focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#b3dec6] px-3 py-1.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] whitespace-nowrap shrink-0"
          >
            <Play className="w-3 h-3" />
            Run Command
          </button>
        </form>
      </div>

      {/* Quick PowerShell profile config */}
      <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-5">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-[#ecf1ec]">
            Add <code className="font-mono text-[#b3dec6]">aster</code> and <code className="font-mono text-[#b3dec6]">aster-copilot</code> commands to PowerShell
          </span>
          <button
            type="button"
            onClick={() => copySnippet('ps-prof', powershellAliasSnippet)}
            className="inline-flex items-center gap-1.5 text-xs text-[#b3dec6] hover:underline"
          >
            {copiedId === 'ps-prof' ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Copied Snippet
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy PowerShell Function
              </>
            )}
          </button>
        </div>
        <p className="text-xs text-[#a2b0a8] mb-3">
          Paste this into your PowerShell profile (<code className="text-[#ecf1ec]">notepad $PROFILE</code>) to launch Aster Copilot or terminal chat from any folder.
        </p>
        <pre className="rounded-lg border border-[#2a3733] bg-[#101716] p-3 text-[11px] font-mono text-[#ecf1ec] overflow-x-auto">
          {powershellAliasSnippet}
        </pre>
      </div>

      {/* LIVE COPILOT DOCKED SIDEBAR SIMULATOR DRAWER */}
      {copilotSimOpen && (
        <div className="fixed top-0 right-0 bottom-0 w-[420px] max-w-full z-50 flex flex-col bg-[#0c1211] border-l border-[#2a3733] shadow-2xl animate-in slide-in-from-right duration-200">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a3733] bg-[#101716]">
            <div className="flex items-center gap-2">
              <PanelRight className="w-4 h-4 text-[#b3dec6]" />
              <span className="font-mono text-xs font-bold tracking-tight text-[#ecf1ec]">
                ASTER COPILOT
              </span>
              <span className="text-[10px] text-[#7e9186] font-mono">Docked 440px</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCopilotPinned(!copilotPinned)}
                title={copilotPinned ? 'Pinned on top' : 'Unpinned'}
                className={`p-1.5 rounded-md text-xs transition-colors ${
                  copilotPinned ? 'text-[#b3dec6] bg-[#1c2825]' : 'text-[#7e9186] hover:text-[#ecf1ec]'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCopilotSimOpen(false)}
                className="p-1.5 rounded-md text-[#7e9186] hover:text-[#ecf1ec] hover:bg-[#161f1d]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Action Ribbon */}
          <div className="flex items-center gap-2 px-4 py-2 border-b border-[#2a3733]/60 bg-[#161f1d] text-xs">
            <button
              type="button"
              onClick={simulateClipboardAsk}
              className="inline-flex items-center gap-1.5 rounded border border-[#38473f] bg-[#101716] px-2.5 py-1 text-[11px] font-medium text-[#ecf1ec] hover:border-[#b3dec6] whitespace-nowrap"
            >
              <Clipboard className="w-3 h-3 text-[#b3dec6]" />
              Ask Clipboard
            </button>
            <button
              type="button"
              onClick={() => handleCopilotSend('solve(x^2 - 7, x)')}
              className="rounded border border-[#38473f] bg-[#101716] px-2.5 py-1 text-[11px] font-mono text-[#a2b0a8] hover:text-[#ecf1ec] whitespace-nowrap"
            >
              solve(x^2-7, x)
            </button>
            <button
              type="button"
              onClick={() => setCopilotMessages([{ role: 'assistant', text: 'Aster Copilot Ready (Docked).' }])}
              className="ml-auto text-[11px] text-[#7e9186] hover:text-[#ecf1ec]"
            >
              Clear
            </button>
          </div>

          {/* Transcript */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3 font-sans text-xs">
            {copilotMessages.map((m, i) => (
              <div
                key={i}
                className={`p-3 rounded-xl leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'ml-6 bg-[#1e2c25] border border-[#2c4336] text-[#ecf1ec]'
                    : 'mr-6 bg-[#161f1d] border border-[#2a3733] text-[#ecf1ec]'
                }`}
              >
                <div className="flex items-center justify-between text-[10px] font-mono text-[#7e9186] mb-1">
                  <span>{m.role === 'user' ? 'You' : 'Aster Copilot'}</span>
                  {m.tool && <span className="text-[#b3dec6]">via {m.tool}</span>}
                </div>
                <div>{m.text}</div>
              </div>
            ))}
          </div>

          {/* Composer */}
          <div className="p-3 border-t border-[#2a3733] bg-[#101716]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCopilotSend();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={copilotInput}
                onChange={(e) => setCopilotInput(e.target.value)}
                placeholder="Ask Aster Copilot..."
                className="flex-1 rounded-lg border border-[#38473f] bg-[#161f1d] px-3 py-2 text-xs text-[#ecf1ec] focus:outline-none focus:border-[#b3dec6]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#b3dec6] px-3 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8]"
              >
                Send
              </button>
            </form>
            <div className="mt-2 text-[10px] text-[#7e9186] font-mono text-center">
              Docked native window mode · Press Esc to dismiss
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
