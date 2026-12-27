import React, { useRef, useState } from 'react';
import { BookOpen, Upload, Trash2, Check, FileText } from 'lucide-react';
import { DocumentRecord } from '../types';

interface LibraryPanelProps {
  documents: DocumentRecord[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onAddDocument: (doc: DocumentRecord) => void;
  onDeleteDocument: (id: string) => void;
  onUseInChat: () => void;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  documents,
  selectedIds,
  onToggleSelect,
  onAddDocument,
  onDeleteDocument,
  onUseInChat,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setStatus(`Indexing ${file.name}...`);

    try {
      const text = await file.text();
      if (!text.trim()) {
        throw new Error('The uploaded file contains no readable text.');
      }

      const pages = text
        .split(/\f|\n{3,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      const newDoc: DocumentRecord = {
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().replace(/-/g, '')
            : 'doc_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36),
        name: file.name,
        pages: Math.max(1, pages.length),
        characters: text.length,
        chunks: Math.max(1, Math.ceil(text.length / 800)),
        created_at: new Date().toISOString(),
        rawTextPages: pages.length > 0 ? pages : [text],
      };

      onAddDocument(newDoc);
      setStatus(`Added ${file.name} (${newDoc.chunks} indexed BM25 chunks).`);
      if (fileRef.current) fileRef.current.value = '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
      setStatus('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-[28px] clay-surface p-6 md:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#5A7FA3]">
            Private Local BM25 + Cosine RAG Library
          </p>
          <h2 className="mt-1.5 font-display text-2xl md:text-3xl font-medium text-[#2E2930]">
            Your reading, within reach.
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-[#7E7682] leading-relaxed">
            Upload local text, Markdown, code, or notes. Selected documents stay in your browser and ground chat answers with exact passage citations.
          </p>
        </div>
        <span className="rounded-full clay-pill-sky px-3.5 py-1.5 text-xs font-mono font-medium whitespace-nowrap shrink-0 self-start sm:self-center">
          {selectedIds.length}/5 selected
        </span>
      </div>

      <div className="rounded-[28px] clay-surface p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-[#2E2930]">Add a local document</h3>
          <p className="text-xs text-[#7E7682]">
            Accepts .txt, .md, .csv, .json, .py, .js, .ts — indexed instantaneously in your browser.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.csv,.json,.py,.js,.ts,.log"
            onChange={handleFileUpload}
            className="hidden"
            id="doc-upload-input"
          />
          <label
            htmlFor="doc-upload-input"
            className="cursor-pointer inline-flex items-center gap-2 rounded-full clay-btn px-4 py-2.5 text-xs font-semibold text-[#2E2930] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#4D769C]" />
            Upload File
          </label>
          <button
            type="button"
            onClick={onUseInChat}
            className="inline-flex items-center gap-2 rounded-full clay-pill-peach px-5 py-2.5 text-xs font-semibold whitespace-nowrap"
          >
            Use in Chat
          </button>
        </div>
      </div>

      {status && (
        <div className="rounded-2xl bg-[#E4EFF8] border border-white/80 px-4 py-3 text-xs font-medium text-[#2A5072]">
          {status}
        </div>
      )}
      {error && (
        <div className="rounded-2xl bg-[#FAF0E8] border border-[#E5B5A1] px-4 py-3 text-xs font-medium text-[#8E4735]">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {documents.length === 0 ? (
          <div className="rounded-[28px] clay-surface p-10 text-center space-y-2">
            <BookOpen className="w-8 h-8 text-[#7FA3C4] mx-auto" />
            <p className="text-sm font-semibold text-[#2E2930]">No documents yet</p>
            <p className="text-xs text-[#7E7682]">
              Upload a local text or Markdown file to test grounded citations.
            </p>
          </div>
        ) : (
          documents.map((doc) => {
            const isSelected = selectedIds.includes(doc.id);
            return (
              <div
                key={doc.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-[24px] p-5 clay-interactive ${
                  isSelected
                    ? 'clay-surface ring-2 ring-[#ADC1D3]/80'
                    : 'clay-panel'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onToggleSelect(doc.id)}
                    aria-label={isSelected ? `Deselect ${doc.name}` : `Select ${doc.name}`}
                    className={`mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-[transform,opacity] duration-150 ease-out ${
                      isSelected
                        ? 'clay-pill-sky text-[#243B52]'
                        : 'clay-inset text-transparent'
                    }`}
                  >
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <FileText className="w-4 h-4 text-[#7FA3C4] shrink-0" />
                      <h4 className="text-sm font-semibold text-[#2E2930] truncate">{doc.name}</h4>
                      {isSelected && (
                        <span className="rounded-full bg-[#DCE8F2] px-2.5 py-0.5 text-[10px] font-semibold text-[#2B5274]">
                          Active in Chat
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-mono text-[#7E7682] tabular-nums">
                      {doc.pages} page{doc.pages === 1 ? '' : 's'} · {doc.chunks} chunks ·{' '}
                      {doc.characters.toLocaleString()} chars
                    </p>
                    <p className="mt-2 text-xs text-[#6B6370] line-clamp-2 leading-relaxed">
                      {doc.rawTextPages[0]?.slice(0, 220)}…
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onDeleteDocument(doc.id)}
                  className="self-end sm:self-center inline-flex items-center gap-1.5 rounded-full clay-btn px-3.5 py-2 text-xs font-medium text-[#8E4735] shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
