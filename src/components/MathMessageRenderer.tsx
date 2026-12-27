import React, { useMemo } from 'react';
import katex from 'katex';

interface MathMessageRendererProps {
  content: string;
  className?: string;
}

type TopSegment =
  | { type: 'codeblock'; lang: string; value: string }
  | { type: 'inlinecode'; value: string }
  | { type: 'text'; value: string };

type MathSegment =
  | { type: 'block-latex'; value: string }
  | { type: 'inline-latex'; value: string }
  | { type: 'plain'; value: string };

/**
 * Split raw text into fenced code blocks, inline code spans, and regular prose
 * so code is never altered by LaTeX or super/subscript math parsing.
 */
function splitCodeSegments(input: string): TopSegment[] {
  const out: TopSegment[] = [];
  const codeRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```|`([^`\n]+)`/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      out.push({
        type: 'codeblock',
        lang: match[1] || '',
        value: match[2].replace(/\n$/, ''),
      });
    } else if (match[3] !== undefined) {
      out.push({ type: 'inlinecode', value: match[3] });
    }
    lastIndex = codeRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    out.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return out;
}

/**
 * Extract block LaTeX ($$...$$, \[...\]) and inline LaTeX ($...$, \(...\))
 * while preserving normal currency expressions like "$5 and $10".
 */
function splitLatexSegments(input: string): MathSegment[] {
  const out: MathSegment[] = [];
  const latexRegex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$([^$\n]+?)(?<!\\)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = latexRegex.exec(input)) !== null) {
    // Guard against plain currency like "$5 and $10"
    if (match[4] !== undefined) {
      const inner = match[4].trim();
      const looksLikeCurrency =
        !inner ||
        (/^\d[\d,.]*\s+[a-zA-Z]{2,}/.test(inner) &&
          !/[\\^_=<>±×÷≈≠≤≥√∫∑πθΔΩ]/.test(inner));
      if (looksLikeCurrency) {
        continue;
      }
    }

    if (match.index > lastIndex) {
      out.push({ type: 'plain', value: input.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined || match[2] !== undefined) {
      out.push({
        type: 'block-latex',
        value: (match[1] ?? match[2] ?? '').trim(),
      });
    } else {
      out.push({
        type: 'inline-latex',
        value: (match[3] ?? match[4] ?? '').trim(),
      });
    }
    lastIndex = latexRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    out.push({ type: 'plain', value: input.slice(lastIndex) });
  }
  return out;
}

/**
 * Render plain prose while:
 * 1. Rendering Markdown links `[label](https://...)` and bare `http(s)://` URLs as clickable links
 *    with `target="_blank" rel="noopener noreferrer"` (never mutating underscores in URLs)
 * 2. Converting plain-text caret exponents (e^(iπ), e^(iθ), x^2, 10^-9, (a+b)^(n+1)) into <sup>
 * 3. Converting plain-text scientific subscripts (H_2O, CO_2, x_0, a_(n-1), k_B) into <sub>
 *    without altering snake_case identifiers like offline_mode or aster_v3_manual.txt
 */
function renderPlainWithMathScripts(text: string, keyPrefix: string): React.ReactNode[] {
  const linkOrUrlRegex = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>'"`\]\)]+)/gi;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let chunkIdx = 0;

  while ((match = linkOrUrlRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        ...renderScriptsInChunk(text.slice(lastIndex, match.index), `${keyPrefix}-c${chunkIdx++}`)
      );
    }

    if (match[1] !== undefined && match[2] !== undefined) {
      const label = match[1].trim();
      const href = match[2].trim();
      parts.push(
        <a
          key={`${keyPrefix}-md${chunkIdx++}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#4E769C] underline decoration-[#ADC1D3] underline-offset-2 hover:text-[#2E2930] hover:decoration-[#7FA3C4] transition-colors break-words"
        >
          {label || href}
        </a>
      );
    } else if (match[3] !== undefined) {
      let rawUrl = match[3];
      let trailing = '';
      while (/[.,;:!?)]$/.test(rawUrl)) {
        if (
          rawUrl.endsWith(')') &&
          (rawUrl.match(/\(/g)?.length ?? 0) >= (rawUrl.match(/\)/g)?.length ?? 0)
        ) {
          break;
        }
        trailing = rawUrl.slice(-1) + trailing;
        rawUrl = rawUrl.slice(0, -1);
      }

      parts.push(
        <a
          key={`${keyPrefix}-u${chunkIdx++}`}
          href={rawUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#4E769C] underline decoration-[#ADC1D3] underline-offset-2 hover:text-[#2E2930] hover:decoration-[#7FA3C4] transition-colors break-all"
        >
          {rawUrl}
        </a>
      );
      if (trailing) {
        parts.push(trailing);
      }
    }

    lastIndex = linkOrUrlRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(...renderScriptsInChunk(text.slice(lastIndex), `${keyPrefix}-c${chunkIdx++}`));
  }

  return parts;
}

function renderScriptsInChunk(chunk: string, keyPrefix: string): React.ReactNode[] {
  if (!chunk.includes('^') && !chunk.includes('_')) {
    return [chunk];
  }

  // Matches:
  // 1) Superscript: base^(expr), base^{expr}, base^-9, base^2, base^n, base^π
  // 2) Subscript (parenthesized/braced): base_(expr), base_{expr}
  // 3) Subscript (numeric/chemical): H_2O, CO_2, x_0, x_12
  // 4) Subscript (single symbol): x_i, k_B, a_n (isolated single base char, not snake_case)
  const tokenRegex =
    /([A-Za-z0-9\u0370-\u03FF)\]])\^(?:\(([^()]+)\)|\{([^{}]+)\}|([+-]?\d+(?:\.\d+)?|[a-zA-Z\u0370-\u03FF]))|([A-Za-z0-9\u0370-\u03FF)\]])_(?:\(([^()]+)\)|\{([^{}]+)\})|([A-Za-z\u0370-\u03FF])_(\d+)(?=$|[^a-z0-9_]|[A-Z])|(?<![A-Za-z0-9_])([A-Za-z\u0370-\u03FF])_([A-Za-z\u0370-\u03FF])(?![A-Za-z0-9_])/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRegex.exec(chunk)) !== null) {
    if (m.index > lastIndex) {
      nodes.push(chunk.slice(lastIndex, m.index));
    }

    if (m[1] !== undefined) {
      const base = m[1];
      const supVal = m[2] ?? m[3] ?? m[4] ?? '';
      nodes.push(
        <React.Fragment key={`${keyPrefix}-sup-${idx++}`}>
          {base}
          <sup className="text-[0.76em] leading-none font-medium align-super">{supVal}</sup>
        </React.Fragment>
      );
    } else if (m[5] !== undefined) {
      const base = m[5];
      const subVal = m[6] ?? m[7] ?? '';
      nodes.push(
        <React.Fragment key={`${keyPrefix}-subp-${idx++}`}>
          {base}
          <sub className="text-[0.76em] leading-none font-medium align-sub">{subVal}</sub>
        </React.Fragment>
      );
    } else if (m[8] !== undefined) {
      const base = m[8];
      const subVal = m[9] ?? '';
      nodes.push(
        <React.Fragment key={`${keyPrefix}-subn-${idx++}`}>
          {base}
          <sub className="text-[0.76em] leading-none font-medium align-sub">{subVal}</sub>
        </React.Fragment>
      );
    } else if (m[10] !== undefined) {
      const base = m[10];
      const subVal = m[11] ?? '';
      nodes.push(
        <React.Fragment key={`${keyPrefix}-subs-${idx++}`}>
          {base}
          <sub className="text-[0.76em] leading-none font-medium align-sub">{subVal}</sub>
        </React.Fragment>
      );
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < chunk.length) {
    nodes.push(chunk.slice(lastIndex));
  }

  return nodes;
}

function renderKatexHtml(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return expr;
  }
}

export const MathMessageRenderer: React.FC<MathMessageRendererProps> = ({
  content,
  className = '',
}) => {
  const rendered = useMemo(() => {
    const safeText = typeof content === 'string' ? content : String(content ?? '');
    const topSegments = splitCodeSegments(safeText);

    return topSegments.map((seg, topIdx) => {
      if (seg.type === 'codeblock') {
        return (
          <pre
            key={`cb-${topIdx}`}
            className="my-2.5 overflow-x-auto rounded-2xl clay-inset px-4 py-3 font-mono text-xs text-[#2E2930] leading-relaxed whitespace-pre"
          >
            <code>{seg.value}</code>
          </pre>
        );
      }

      if (seg.type === 'inlinecode') {
        return (
          <code
            key={`ic-${topIdx}`}
            className="mx-0.5 rounded-lg bg-[#EFE4DC] px-1.5 py-0.5 font-mono text-[0.88em] text-[#2E2930]"
          >
            {seg.value}
          </code>
        );
      }

      const mathSegments = splitLatexSegments(seg.value);
      return (
        <React.Fragment key={`txt-${topIdx}`}>
          {mathSegments.map((mSeg, mIdx) => {
            if (mSeg.type === 'block-latex') {
              const html = renderKatexHtml(mSeg.value, true);
              return (
                <div
                  key={`bl-${topIdx}-${mIdx}`}
                  className="my-2 overflow-x-auto"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              );
            }
            if (mSeg.type === 'inline-latex') {
              const html = renderKatexHtml(mSeg.value, false);
              return (
                <span
                  key={`il-${topIdx}-${mIdx}`}
                  className="inline-block align-baseline mx-0.5"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              );
            }
            return (
              <React.Fragment key={`pl-${topIdx}-${mIdx}`}>
                {renderPlainWithMathScripts(mSeg.value, `p-${topIdx}-${mIdx}`)}
              </React.Fragment>
            );
          })}
        </React.Fragment>
      );
    });
  }, [content]);

  return <div className={className}>{rendered}</div>;
};
