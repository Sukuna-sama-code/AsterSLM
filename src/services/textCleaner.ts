/**
 * Shared Clean Text Policy Sanitizer for Aster v3.0
 *
 * Enforces strictly clean natural-language English prose PLUS legitimate
 * mathematical and scientific symbols/notation and valid URLs.
 *
 * Removes:
 *  - Qwen3 / reasoning <think>...</think> blocks (closed or truncated)
 *  - Replacement/mojibake characters (\uFFFD), stray control characters, zero-width clutter
 *  - Decorative emojis and pictographs
 *  - Raw unrendered Markdown syntax (###, ####, **, __, ---, backticks, markdown links/tables)
 *
 * Preserves:
 *  - Letters, numbers, standard English punctuation, and clean http(s):// URLs
 *  - Mathematical & scientific notation (+, -, ×, ÷, =, ≠, ≈, ≤, ≥, ±, √, ∫, ∑, ∏, ∂, ∇, ∞,
 *    π, θ, Δ, Ω, μ, α-ω, Α-Ω, °, ′, ″, superscripts, subscripts, arrows, set/logic operators,
 *    matrices, vectors, and standard physics/chemistry formulas)
 */

export const ASTER_SYSTEM_PROMPT =
  'You are Aster, a direct and knowledgeable assistant. Answer every user question substantively and accurately across all topics, including general knowledge, science, mathematics, history, engineering, coding, and pop culture. ' +
  'Never output self-introductions, disclaimers, or lists of your capabilities unless the user explicitly asks who you are or what you can do. ' +
  'STRICT FORMATTING RULE: Write strictly in clean, natural-language English prose along with standard Unicode mathematical and scientific symbols, formulas, units, and notation where appropriate (such as +, -, ×, ÷, =, ≠, ≈, ≤, ≥, ±, √, ∫, ∑, ∂, ∞, π, θ, Δ, Ω, μ, °, superscripts, subscripts, and standard physics/chemistry notation). ' +
  'Never use decorative emojis, garbled symbols, <think> tags, raw LaTeX delimiters ($...$, $$...$$, \\pi, \\sqrt{}), or raw Markdown formatting such as ### headers, ** bold asterisks, __ underscores, --- horizontal rules, or backticks. Include clean https:// URLs when links are requested.';

export const AUDITOR_CLEAN_STYLE_DIRECTIVE =
  'Formatting requirement for both critic_agent and reviser_agent: Write strictly in clean natural English prose plus legitimate Unicode mathematical and scientific symbols/notation and plain https:// URLs where relevant. Do NOT use decorative emojis, control characters, <think> tags, raw LaTeX ($...$, $$...$$, \\pi, \\sqrt{}), or raw Markdown clutter such as ### headers, ** asterisks, __ underscores, --- dividers, or backticks.';

// Matches valid http(s) URLs so they can be shielded from markdown stripping
const URL_PROTECT_REGEX = /https?:\/\/[^\s<>'"`\]\)]+/gi;

// Decorative emojis & pictographs (excludes mathematical/scientific Unicode blocks)
const EMOJI_AND_PICTOGRAPH_REGEX =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}\uFE0E\uFE0F\u200D]/gu;

/**
 * Strip Qwen3 <think>...</think> reasoning blocks (including unclosed blocks).
 */
export function stripThinkBlocks(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
  // Handle truncated/unclosed <think> block cleanly
  text = text.replace(/<think\b[^>]*>[\s\S]*$/gi, '');
  text = text.replace(/<\/?think\b[^>]*>/gi, '');
  return text.trim();
}

/**
 * Normalize common mojibake sequences and remove invalid control/replacement characters.
 */
function stripMojibakeAndControls(input: string): string {
  return input
    // Repair common UTF-8-as-Latin1 mojibake artifacts if encountered
    .replace(/\u00E2\u20AC\u201D/g, '—')
    .replace(/\u00E2\u20AC\u201C/g, '–')
    .replace(/\u00E2\u20AC\u2122/g, "'")
    .replace(/\u00E2\u20AC\u0153/g, '"')
    .replace(/\u00E2\u20AC\u009D/g, '"')
    .replace(/\u00C2\u00B0/g, '°')
    .replace(/\u00C2\u00B1/g, '±')
    .replace(/\u00C3\u0097/g, '×')
    .replace(/\u00C3\u00B7/g, '÷')
    // Remove Unicode replacement char and non-printable control chars (keep \n and \t)
    .replace(/\uFFFD/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    // Remove decorative emojis/pictographs/variation selectors while leaving math blocks intact
    .replace(EMOJI_AND_PICTOGRAPH_REGEX, '');
}

/**
 * Convert raw Markdown tables into clean, readable plain-text lines.
 */
function flattenMarkdownTables(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let headers: string[] | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Detect table separator line like | --- | :---: | --- |
    if (/^\|?[\s:]*-{3,}[\s:]*(\|[\s:]*-{3,}[\s:]*)+\|?$/.test(trimmed)) {
      continue;
    }

    // Detect table row: starts or ends with | and has at least 2 pipes
    if (trimmed.includes('|') && (trimmed.startsWith('|') || trimmed.endsWith('|'))) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim())
        .filter((c) => c.length > 0);

      if (cells.length === 0) continue;

      // Peek next line to see if this row is the header row
      const nextTrimmed = (lines[i + 1] || '').trim();
      if (/^\|?[\s:]*-{3,}[\s:]*(\|[\s:]*-{3,}[\s:]*)+\|?$/.test(nextTrimmed)) {
        headers = cells;
        continue;
      }

      if (headers && headers.length === cells.length) {
        const pairs = cells.map((cell, idx) => `${headers![idx]}: ${cell}`);
        out.push(`- ${pairs.join(' | ')}`);
      } else {
        out.push(`- ${cells.join(' | ')}`);
      }
      continue;
    }

    headers = null;
    out.push(line);
  }

  return out.join('\n');
}

const LATEX_COMMAND_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  // Greek lowercase
  [/\\alpha\b/g, 'α'],
  [/\\beta\b/g, 'β'],
  [/\\gamma\b/g, 'γ'],
  [/\\delta\b/g, 'δ'],
  [/\\varepsilon\b|\\epsilon\b/g, 'ε'],
  [/\\zeta\b/g, 'ζ'],
  [/\\eta\b/g, 'η'],
  [/\\vartheta\b|\\theta\b/g, 'θ'],
  [/\\iota\b/g, 'ι'],
  [/\\kappa\b/g, 'κ'],
  [/\\lambda\b/g, 'λ'],
  [/\\mu\b/g, 'μ'],
  [/\\nu\b/g, 'ν'],
  [/\\xi\b/g, 'ξ'],
  [/\\varpi\b|\\pi\b/g, 'π'],
  [/\\varrho\b|\\rho\b/g, 'ρ'],
  [/\\varsigma\b|\\sigma\b/g, 'σ'],
  [/\\tau\b/g, 'τ'],
  [/\\upsilon\b/g, 'υ'],
  [/\\varphi\b|\\phi\b/g, 'φ'],
  [/\\chi\b/g, 'χ'],
  [/\\psi\b/g, 'ψ'],
  [/\\omega\b/g, 'ω'],
  // Greek uppercase
  [/\\Gamma\b/g, 'Γ'],
  [/\\Delta\b/g, 'Δ'],
  [/\\Theta\b/g, 'Θ'],
  [/\\Lambda\b/g, 'Λ'],
  [/\\Xi\b/g, 'Ξ'],
  [/\\Pi\b/g, 'Π'],
  [/\\Sigma\b/g, 'Σ'],
  [/\\Phi\b/g, 'Φ'],
  [/\\Psi\b/g, 'Ψ'],
  [/\\Omega\b/g, 'Ω'],
  // Operators, relations, calculus, sets, arrows
  [/\\times\b/g, '×'],
  [/\\div\b/g, '÷'],
  [/\\cdot\b/g, '·'],
  [/\\pm\b/g, '±'],
  [/\\mp\b/g, '∓'],
  [/\\infty\b/g, '∞'],
  [/\\approx\b/g, '≈'],
  [/\\neq\b|\\ne\b/g, '≠'],
  [/\\leq\b|\\le\b/g, '≤'],
  [/\\geq\b|\\ge\b/g, '≥'],
  [/\\equiv\b/g, '≡'],
  [/\\sim\b/g, '∼'],
  [/\\propto\b/g, '∝'],
  [/\\partial\b/g, '∂'],
  [/\\nabla\b/g, '∇'],
  [/\\oint\b/g, '∮'],
  [/\\iint\b/g, '∬'],
  [/\\int\b/g, '∫'],
  [/\\sum\b/g, '∑'],
  [/\\prod\b/g, '∏'],
  [/\^\s*\{\s*\\circ\s*\}|\^\s*\\circ\b|\\degree\b|\\circ\b/g, '°'],
  [/\\angle\b/g, '∠'],
  [/\\perp\b/g, '⊥'],
  [/\\parallel\b/g, '∥'],
  [/\\Rightarrow\b|\\implies\b/g, '⇒'],
  [/\\Leftrightarrow\b|\\iff\b/g, '⇔'],
  [/\\rightarrow\b|\\to\b/g, '→'],
  [/\\leftarrow\b/g, '←'],
  [/\\leftrightarrow\b/g, '↔'],
  [/\\forall\b/g, '∀'],
  [/\\exists\b/g, '∃'],
  [/\\notin\b/g, '∉'],
  [/\\in\b/g, '∈'],
  [/\\subseteq\b/g, '⊆'],
  [/\\subset\b/g, '⊂'],
  [/\\cup\b/g, '∪'],
  [/\\cap\b/g, '∩'],
  [/\\emptyset\b|\\varnothing\b/g, '∅'],
  [/\\hbar\b/g, 'ħ'],
  [/\\ell\b/g, 'ℓ'],
  [/\\cdots\b|\\ldots\b|\\dots\b/g, '…'],
  // Standard functions (strip leading backslash)
  [
    /\\(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|det|mod|deg|arg|gcd|lcm)\b/g,
    '$1',
  ],
];

/**
 * Convert raw LaTeX delimiters ($$...$$, $...$, \[...\], \(...\)) and LaTeX math
 * commands (\pi, \theta, \sqrt{...}, \frac{a}{b}, \times, \pm, ^{x}, etc.) into
 * clean Unicode mathematical notation while preserving normal currency like "$5".
 */
export function convertLatexToUnicodeMath(input: string): string {
  if (!input) return '';
  let text = input;

  // Strip display & bracket LaTeX delimiters
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_m, inner: string) => inner.trim());
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => inner.trim());
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => inner.trim());

  // Strip inline $ ... $ math delimiters without disturbing currency like "$10 and $20"
  text = text.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (full, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return '';
    // Keep currency spans such as "$5 and $10" (starts with number followed by plain words)
    if (/^\d[\d,.]*\s+[a-zA-Z]{2,}/.test(trimmed) && !/[\\^_=<>±×÷≈≠≤≥√∫∑πθΔΩ]/.test(trimmed)) {
      return full;
    }
    return trimmed;
  });

  // Unwrap \left / \right sizing prefixes
  text = text.replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*([()[\]|.]|\\[{}])/g, (_m, delim: string) => {
    if (delim === '.') return '';
    if (delim === '\\{') return '{';
    if (delim === '\\}') return '}';
    return delim;
  });

  // Blackboard bold sets
  text = text
    .replace(/\\mathbb\{R\}/g, 'ℝ')
    .replace(/\\mathbb\{Z\}/g, 'ℤ')
    .replace(/\\mathbb\{N\}/g, 'ℕ')
    .replace(/\\mathbb\{Q\}/g, 'ℚ')
    .replace(/\\mathbb\{C\}/g, 'ℂ');

  // Iteratively expand nested ^{...}, _{...}, \frac, \sqrt, \text, \mathrm, etc.
  for (let pass = 0; pass < 4; pass++) {
    text = text.replace(/\^\{([^{}]+)\}/g, '^($1)');
    text = text.replace(/_\{([^{}]+)\}/g, '_($1)');
    text = text.replace(
      /\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g,
      (_m, num: string, den: string) => {
        const n = num.trim();
        const d = den.trim();
        const nWrap = /[+\-\s]/.test(n) ? `(${n})` : n;
        const dWrap = /[+\-\s]/.test(d) ? `(${d})` : d;
        return `${nWrap}/${dWrap}`;
      }
    );
    text = text.replace(/\\sqrt\s*\[([^\]]+)\]\s*\{([^{}]+)\}/g, (_m, root: string, body: string) => {
      return `${root.trim()}√(${body.trim()})`;
    });
    text = text.replace(/\\sqrt\s*\{([^{}]+)\}/g, (_m, body: string) => `√(${body.trim()})`);
    text = text.replace(
      /\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|operatorname|overline|bar|hat|vec|tilde)\s*\{([^{}]+)\}/g,
      '$1'
    );
  }
  // Bare \sqrt followed by a token
  text = text.replace(/\\sqrt\s+([a-zA-Z0-9]+)/g, '√($1)');

  // Replace LaTeX symbol and function commands
  for (const [pattern, replacement] of LATEX_COMMAND_MAP) {
    text = text.replace(pattern, replacement);
  }

  // Final pass for any remaining ^{...} / _{...} revealed after symbol replacement
  text = text.replace(/\^\{([^{}]+)\}/g, '^($1)');
  text = text.replace(/_\{([^{}]+)\}/g, '_($1)');

  // Clean LaTeX spacing escapes and escaped symbols (\, \; \: \! \quad \qquad \% \{ \})
  text = text
    .replace(/\\(?:quad|qquad)\b/g, ' ')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/\\%/g, '%')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\\$/g, '$');

  // Remove any stray unmatched $$ left behind
  text = text.replace(/\$\$/g, '');

  return text;
}

/**
 * Clean any Aster or LLM Auditor output strictly to natural English prose +
 * legitimate mathematical/scientific symbols and clean URLs.
 */
export function cleanAsterText(
  raw: string,
  options?: { preserveMarkdownLinks?: boolean }
): string {
  if (!raw || typeof raw !== 'string') return '';

  let text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = stripThinkBlocks(text);
  text = stripMojibakeAndControls(text);

  const mdLinkPlaceholders: string[] = [];
  if (options?.preserveMarkdownLinks) {
    // Shield valid Markdown links [label](https://...) so MathMessageRenderer renders them clickable
    text = text.replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi,
      (_m, label: string, url: string) => {
        const cleanLabel = label.replace(/[*_`]+/g, '').trim();
        const cleanUrl = url.trim();
        const idx = mdLinkPlaceholders.length;
        const formatted = cleanLabel ? `[${cleanLabel}](${cleanUrl})` : cleanUrl;
        mdLinkPlaceholders.push(formatted);
        return `ASTERMDLINKTOKEN${idx}ENDTOKEN`;
      }
    );
  } else {
    // Convert markdown links [label](https://...) -> label (https://...) before shielding URLs
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_m, label: string, url: string) => {
      const cleanLabel = label.trim();
      const cleanUrl = url.trim();
      if (!cleanLabel || cleanLabel === cleanUrl) return cleanUrl;
      return `${cleanLabel} (${cleanUrl})`;
    });
  }

  // Shield valid URLs so underscores, hyphens, or query params are untouched
  const urlPlaceholders: string[] = [];
  text = text.replace(URL_PROTECT_REGEX, (match) => {
    const idx = urlPlaceholders.length;
    urlPlaceholders.push(match);
    return `ASTERURLTOKEN${idx}ENDTOKEN`;
  });

  // Convert raw LaTeX delimiters and commands to clean Unicode math notation
  text = convertLatexToUnicodeMath(text);

  // Flatten markdown tables cleanly
  text = flattenMarkdownTables(text);

  // Strip fenced code block markers (keep inner code/formulas intact)
  text = text.replace(/```[a-zA-Z0-9_-]*\n?/g, '');
  // Strip inline backticks
  text = text.replace(/`([^`\n]+)`/g, '$1').replace(/`/g, '');

  // Strip Markdown heading hashes (### Heading -> Heading)
  text = text.replace(/^\s*#{1,6}\s+/gm, '');

  // Strip Markdown horizontal rules (---, ***, ___)
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, '');

  // Strip blockquote leading > markers
  text = text.replace(/^\s*>\s?/gm, '');

  // Strip Markdown bold (**text** and __text__)
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
  text = text.replace(/__([^_\n]+?)__/g, '$1');

  // Strip Markdown italic (*text*) only when wrapping words (preserve math like 2 * x or x*y)
  text = text.replace(/(^|[\s([{"'])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=[\s.,;:!?)\]}"']|$)/g, '$1$2');
  // Strip Markdown italic (_text_) only when wrapping words (preserve snake_case & subscripts like x_1)
  text = text.replace(/(^|[\s([{"'])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=[\s.,;:!?)\]}"']|$)/g, '$1$2');

  // Strip Markdown strikethrough ~~text~~
  text = text.replace(/~~([^~\n]+?)~~/g, '$1');

  // Convert Markdown bullet prefixes (* item) to clean hyphen bullets (- item)
  text = text.replace(/^(\s*)\*\s+/gm, '$1- ');
  // Remove stray leftover double-asterisks or double-underscores
  text = text.replace(/\*\*/g, '').replace(/__/g, '');

  // Restore shielded URLs and Markdown links
  text = text.replace(/ASTERURLTOKEN(\d+)ENDTOKEN/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    return urlPlaceholders[idx] ?? '';
  });
  text = text.replace(/ASTERMDLINKTOKEN(\d+)ENDTOKEN/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    return mdLinkPlaceholders[idx] ?? '';
  });

  // Collapse excessive blank lines and trailing spaces on each line
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/[ \t]{2,}/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

/**
 * Clean and format Critic Agent Verification Reports so sections, verdicts,
 * summaries, and clickable Markdown reference links read cleanly.
 */
export function cleanAuditReportText(raw: string): string {
  return cleanAsterText(raw, { preserveMarkdownLinks: true });
}
