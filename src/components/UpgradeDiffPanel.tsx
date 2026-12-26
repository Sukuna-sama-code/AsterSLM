import React, { useState } from 'react';
import { Download, Copy, Check, FileCode, AlertTriangle, CheckCircle2 } from 'lucide-react';
import {
  OptimizerConfig,
  downloadAsterV3Zip,
  getUpgradedFiles,
} from '../services/upgradedCodebase';

interface UpgradeDiffPanelProps {
  optimizerConfig: OptimizerConfig;
}

export const UpgradeDiffPanel: React.FC<UpgradeDiffPanelProps> = ({ optimizerConfig }) => {
  const files = getUpgradedFiles(optimizerConfig);
  const [selectedFilename, setSelectedFilename] = useState<string>(files[0].filename);
  const [copied, setCopied] = useState(false);

  const activeFile = files.find((f) => f.filename === selectedFilename) || files[0];

  const copyFileContent = () => {
    navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const downloadSingle = () => {
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#2a3733] pb-6">
        <div>
          <p className="text-xs font-medium text-[#9fbaa9] tracking-wide">
            03. Audit &amp; Upgraded v3.0 Codebase
          </p>
          <h2 className="mt-1 font-display text-2xl md:text-3xl font-normal text-[#ecf1ec]">
            What broke in v2.0 &amp; how we upgraded it to v3.0.
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-[#a2b0a8] leading-relaxed">
            We audited all 23 files and the screenshot you submitted. Below is the root-cause fix for the chat blocker on <code className="text-[#b3dec6]">127.0.0.1:7860</code> plus all upgraded v3.0 files ready for your local runtime.
          </p>
        </div>
        <button
          type="button"
          onClick={() => downloadAsterV3Zip(optimizerConfig)}
          className="inline-flex items-center gap-2 rounded-lg bg-[#b3dec6] px-4 py-2.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
          Download Full Aster v3.0 Bundle (.zip)
        </button>
      </div>

      {/* Diagnostic Audit Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[#65453c] bg-[#2b211e]/60 p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#f2b6aa]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Root Cause of Your Screenshot Error (127.0.0.1:7860)</span>
          </div>
          <p className="mt-2 text-xs text-[#ecf1ec] leading-relaxed">
            In your screenshot, the runtime showed <code className="text-[#b3dec6]">Local runtime ready · aster:latest · 1.4 GB</code>, yet sending a message triggered:
          </p>
          <p className="mt-2 rounded bg-[#101716]/80 p-2.5 font-mono text-[11px] text-[#f2b6aa]">
            &quot;Chat needs loaded settings and an available local model. Check the notices and refresh if needed. Your draft is preserved.&quot;
          </p>
          <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
            <strong>Why it happened:</strong> At line 807 of <code className="text-[#ecf1ec]">index.html</code>, only <code className="text-[#ecf1ec]">refreshStatus()</code> was called on startup. <code className="text-[#ecf1ec]">loadSettings()</code>, <code className="text-[#ecf1ec]">refreshConversations()</code>, and <code className="text-[#ecf1ec]">refreshDocuments()</code> were never invoked! As a result, <code className="text-[#ecf1ec]">state.settingsReady</code> remained <code className="text-[#ecf1ec]">false</code> forever.
          </p>
        </div>

        <div className="rounded-xl border border-[#2c4336] bg-[#161f1d] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#b3dec6]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Second Bug Fixed: Unwired Scientific Calculator Selector</span>
          </div>
          <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
            Your backend <code className="text-[#ecf1ec]">science.py</code> had full unit-tested implementations for Unit Conversion, Exact Rational Statistics, Bracketed Bisection Roots, and 401-Sample Function Plotting, and <code className="text-[#ecf1ec]">index.html</code> had the form fields (<code className="text-[#ecf1ec]">#conversion-fields</code>, <code className="text-[#ecf1ec]">#statistics-fields</code>, <code className="text-[#ecf1ec]">#function-fields</code>).
          </p>
          <p className="mt-2 text-xs text-[#a2b0a8] leading-relaxed">
            <strong>What was missing:</strong> <code className="text-[#ecf1ec]">#science-tool</code> had no <code className="text-[#ecf1ec]">change</code> event listener in <code className="text-[#ecf1ec]">index.html</code>, and <code className="text-[#ecf1ec]">calculator-form</code> only posted to <code className="text-[#ecf1ec]">/api/calculate</code>. Both are now wired and active in the Calculator tab and in the downloadable v3.0 <code className="text-[#ecf1ec]">index.html</code>.
          </p>
        </div>
      </div>

      {/* File Browser & Code Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 rounded-xl border border-[#2a3733] bg-[#161f1d] p-3 space-y-1.5">
          <div className="px-3 py-2 text-xs font-semibold text-[#a2b0a8]">
            Upgraded &amp; New Files ({files.length})
          </div>
          {files.map((file) => {
            const active = file.filename === activeFile.filename;
            return (
              <button
                key={file.filename}
                type="button"
                onClick={() => setSelectedFilename(file.filename)}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left text-xs transition-colors ${
                  active
                    ? 'bg-[#1b2b24] text-[#b3dec6] border border-[#2c4336]'
                    : 'text-[#a2b0a8] hover:bg-[#1c2825] hover:text-[#ecf1ec] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2 font-mono truncate">
                  <FileCode className="w-4 h-4 shrink-0" />
                  <span className="truncate">{file.filename}</span>
                </span>
                <span className="text-[10px] font-mono text-[#7e9186] uppercase shrink-0">
                  {file.status}
                </span>
              </button>
            );
          })}
        </div>

        <div className="lg:col-span-8 rounded-xl border border-[#2a3733] bg-[#161f1d] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2a3733] pb-4">
            <div>
              <h3 className="font-mono text-sm font-semibold text-[#ecf1ec]">
                {activeFile.filename}
              </h3>
              <p className="text-[11px] font-mono text-[#7e9186] mt-0.5">
                Target path: {activeFile.targetPath}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyFileContent}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#38473f] bg-[#101716] px-3 py-1.5 text-xs text-[#ecf1ec] hover:bg-[#1c2825] whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#b3dec6]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Code
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={downloadSingle}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#b3dec6] px-3 py-1.5 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download {activeFile.filename}
              </button>
            </div>
          </div>

          <p className="text-xs text-[#a2b0a8] leading-relaxed">{activeFile.summary}</p>

          <ul className="space-y-1.5 text-xs text-[#ecf1ec]">
            {activeFile.changes.map((change, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-[#b3dec6] font-mono">·</span>
                <span>{change}</span>
              </li>
            ))}
          </ul>

          <pre className="overflow-x-auto rounded-lg border border-[#2a3733] bg-[#0c1211] p-4 text-xs font-mono leading-relaxed text-[#ecf1ec] max-h-[380px]">
            {activeFile.content}
          </pre>
        </div>
      </div>
    </div>
  );
};
