import React, { useState } from 'react';
import { Upload, Trash2, BookOpen, ArrowRight } from 'lucide-react';
import { DocumentRecord } from '../types';
import { chunkDocumentPages } from '../services/asterEngine';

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
  const [uploadStatus, setUploadStatus] = useState('');
  const [error, setError] = useState('');

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploadStatus('Reading and indexing locally…');

    if (file.size > 10 * 1024 * 1024 || file.size === 0) {
      setError('Choose a nonempty PDF or TXT file no larger than 10 MiB.');
      setUploadStatus('');
      return;
    }

    try {
      const rawText = await file.text();
      // Split by form-feed or ~2200 char pages
      let pages = rawText.split('\f').map((p) => p.trim()).filter(Boolean);
      if (pages.length === 1 && pages[0].length > 2400) {
        const longText = pages[0];
        pages = [];
        for (let i = 0; i < longText.length; i += 2200) {
          pages.push(longText.slice(i, i + 2200));
        }
      }
      if (pages.length === 0) {
        throw new Error('The file contains no extractable text.');
      }

      const chunks = chunkDocumentPages(pages);
      const newDoc: DocumentRecord = {
        id: crypto.randomUUID().replace(/-/g, ''),
        name: file.name,
        pages: pages.length,
        characters: pages.reduce((acc, p) => acc + p.length, 0),
        chunks: chunks.length,
        created_at: new Date().toISOString(),
        rawTextPages: pages,
      };
      onAddDocument(newDoc);
      setUploadStatus(`Uploaded ${newDoc.name} (${newDoc.chunks} searchable chunks).`);
      e.target.value = '';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read document.');
      setUploadStatus('');
    }
  };

  return (
    <div className="space-y-7">
      <div className="flex items-center justify-between border-b border-[#2a3733] pb-5">
        <div>
          <p className="text-xs font-medium text-[#9fbaa9] tracking-wide">
            Local FTS5 &amp; BM25 Document Retrieval
          </p>
          <h2 className="mt-1 font-display text-2xl md:text-3xl font-normal text-[#ecf1ec]">
            A little context, from your files.
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#a2b0a8]">
            Select up to 5 documents to ground your next Chat question. Passages are retrieved locally by BM25 keyword ranking and cited with <code className="text-[#b3dec6]">[1]</code>, <code className="text-[#b3dec6]">[2]</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={onUseInChat}
          className="inline-flex items-center gap-2 rounded-lg bg-[#b3dec6] px-4 py-2 text-xs font-semibold text-[#173124] hover:bg-[#c9edd8] transition-colors whitespace-nowrap shrink-0"
        >
          <span>Use Selected in Chat ({selectedIds.length}/5)</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Upload Box */}
      <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-5 space-y-3">
        <label className="block text-xs font-medium text-[#ecf1ec]">
          Add a local TXT or searchable PDF file to your offline library
        </label>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <label className="inline-flex items-center gap-2 rounded-lg border border-[#3c5043] bg-[#101716] px-4 py-2.5 text-xs font-medium text-[#ecf1ec] hover:border-[#b3dec6] cursor-pointer transition-colors w-fit">
            <Upload className="w-4 h-4 text-[#b3dec6]" />
            <span>Choose local file (.txt, .md, .pdf)</span>
            <input
              type="file"
              accept=".txt,.md,.pdf"
              onChange={handleFileUpload}
              className="sr-only"
            />
          </label>
          <span className="text-xs text-[#7e9186]">
            700-character overlapping chunks · 100% local indexing · Zero cloud uploads
          </span>
        </div>
        {uploadStatus && <p className="text-xs text-[#b3dec6]">{uploadStatus}</p>}
        {error && <p className="text-xs text-[#f2b6aa]">{error}</p>}
      </div>

      {/* Document List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs text-[#a2b0a8]">
          <span>{selectedIds.length} of 5 documents selected for Chat RAG context</span>
          <span>{documents.length} total documents stored locally</span>
        </div>

        {documents.length === 0 ? (
          <div className="rounded-xl border border-[#2a3733] bg-[#161f1d] p-8 text-center">
            <BookOpen className="w-6 h-6 text-[#7e9186] mx-auto mb-2" />
            <p className="text-xs text-[#a2b0a8]">
              Your local library is empty. Upload a text or PDF document above to get started.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {documents.map((doc) => {
              const checked = selectedIds.includes(doc.id);
              return (
                <div
                  key={doc.id}
                  className={`flex items-start justify-between gap-4 rounded-xl border p-4 transition-colors ${
                    checked
                      ? 'border-[#3b5544] bg-[#182620]'
                      : 'border-[#2a3733] bg-[#161f1d] hover:bg-[#1c2825]'
                  }`}
                >
                  <label className="flex items-start gap-3.5 flex-1 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleSelect(doc.id)}
                      disabled={!checked && selectedIds.length >= 5}
                      className="mt-1 h-4 w-4 accent-[#b3dec6] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#ecf1ec] truncate">
                        {doc.name}
                      </div>
                      <div className="mt-0.5 text-xs text-[#a2b0a8] font-mono tabular-nums">
                        {doc.pages} {doc.pages === 1 ? 'page' : 'pages'} ·{' '}
                        {doc.characters.toLocaleString()} characters · {doc.chunks} searchable chunks
                      </div>
                      <p className="mt-2 text-xs text-[#7e9186] line-clamp-2">
                        {doc.rawTextPages[0]?.slice(0, 220)}
                      </p>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => onDeleteDocument(doc.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-[#a2b0a8] hover:bg-[#2b211e] hover:text-[#f2b6aa] transition-colors shrink-0"
                    aria-label={`Delete ${doc.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
