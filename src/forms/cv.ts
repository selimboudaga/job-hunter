/**
 * The CV as plain text (cv/cv_source.tex, the single source of both CV versions), so form answers are written from
 * exactly what the CV says. \tr{English}{Français} picks the language; layout commands are dropped.
 */
import { readFileSync } from 'node:fs';
import type { Lang } from './types.js';

const CV_URL = new URL('../../cv/cv_source.tex', import.meta.url);

/** Reads a {...} group starting at s[i] === '{'. Returns [inner text, index after the closing brace]. */
function group(s: string, i: number): [string, number] {
  if (s[i] !== '{') return ['', i];
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '\\') {
      k++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return [s.slice(i + 1, k), k + 1];
    }
  }
  return [s.slice(i + 1), s.length];
}

/** Skips whitespace between a command and its arguments (LaTeX allows a line break there). */
const skipSpaces = (s: string, i: number): number => {
  while (i < s.length && /\s/.test(s[i]!)) i++;
  return i;
};

/** Skips an optional [...] argument. */
function optional(s: string, i: number): number {
  const j = skipSpaces(s, i);
  if (s[j] !== '[') return i;
  const end = s.indexOf(']', j);
  return end === -1 ? i : end + 1;
}

const TEXT_CMDS = new Set(['textbf', 'textit', 'semibold', 'emph', 'underline', 'textsc', 'mbox', 'text']);
const DROP_WITH_ARG = new Set(['vspace', 'hspace', 'pagestyle', 'color', 'titlespacing', 'setlength', 'input', 'label']);
const DROP = new Set([
  'hfill', 'newpage', 'centering', 'small', 'footnotesize', 'normalsize', 'large', 'Large', 'LARGE', 'bfseries',
  'noindent', 'raggedright', 'par', 'linebreak', 'clearpage',
]);

/** LaTeX body -> plain text in `lang`. Exported for tests. */
export function latexToText(src: string, lang: Lang): string {
  return convert(src, lang)
    .replace(/---?/g, '-')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function convert(src: string, lang: Lang): string {
  let out = '';
  let i = 0;
  const s = src;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '%') {
      const nl = s.indexOf('\n', i);
      i = nl === -1 ? s.length : nl;
      continue;
    }
    if (c === '{' || c === '}') {
      i++;
      continue;
    }
    if (c === '~') {
      out += ' ';
      i++;
      continue;
    }
    if (c === '&') {
      out += ': ';
      i++;
      continue;
    }
    if (c !== '\\') {
      out += c;
      i++;
      continue;
    }
    // command
    const next = s[i + 1] ?? '';
    if (next === '\\') {
      out += '\n';
      i = optional(s, i + 2);
      continue;
    }
    if (!/[A-Za-z]/.test(next)) {
      out += next === ' ' ? ' ' : next; // \% \& \_ \# \$ "\ "
      i += 2;
      continue;
    }
    let j = i + 1;
    while (j < s.length && /[A-Za-z]/.test(s[j]!)) j++;
    const name = s.slice(i + 1, j);
    if (s[j] === '*') j++;
    if (name === 'tr') {
      const [en, a] = group(s, skipSpaces(s, j));
      const [fr, b] = group(s, skipSpaces(s, a));
      out += convert(lang === 'fr' ? fr : en, lang);
      i = b;
    } else if (name === 'href') {
      const [, a] = group(s, skipSpaces(s, j));
      const [text, b] = group(s, skipSpaces(s, a));
      out += convert(text, lang);
      i = b;
    } else if (name === 'textcolor') {
      const [, a] = group(s, skipSpaces(s, j));
      const [text, b] = group(s, skipSpaces(s, a));
      out += convert(text, lang);
      i = b;
    } else if (name === 'section') {
      const [title, a] = group(s, skipSpaces(s, j));
      out += `\n\n## ${latexToText(title, lang).trim()}\n`;
      i = a;
    } else if (name === 'item') {
      out += '\n- ';
      i = j;
    } else if (name === 'begin') {
      const [env, a] = group(s, skipSpaces(s, j));
      i = a;
      if (env === 'jobshort' || env === 'projectshort') {
        const [what, b] = group(s, skipSpaces(s, i));
        const [when, d] = group(s, skipSpaces(s, b));
        out += `\n\n### ${latexToText(what, lang).trim()} (${latexToText(when, lang).trim()})\n`;
        i = d;
      } else if (env === 'tabularx') {
        const [, b] = group(s, skipSpaces(s, i));
        const [, d] = group(s, skipSpaces(s, b));
        i = d;
      } else {
        i = optional(s, i);
      }
    } else if (name === 'end') {
      const [, a] = group(s, skipSpaces(s, j));
      out += '\n';
      i = a;
    } else if (DROP_WITH_ARG.has(name)) {
      let k = optional(s, j);
      k = skipSpaces(s, k);
      if (s[k] === '{') k = group(s, k)[1];
      i = k;
    } else if (DROP.has(name)) {
      i = j;
    } else if (TEXT_CMDS.has(name)) {
      const k = skipSpaces(s, j);
      if (s[k] === '{') {
        const [inner, a] = group(s, k);
        out += convert(inner, lang);
        i = a;
      } else i = j;
    } else {
      i = j; // unknown command: drop the name, keep what follows
    }
  }
  return out;
}

const cache = new Map<Lang, string>();
let rawCache: string | undefined;

function rawCv(): string {
  rawCache ??= readFileSync(CV_URL, 'utf8').replace(/\r\n?/g, '\n');
  return rawCache;
}

/** The CV text (sections About → end) in `lang`. Cached. */
export function cvText(lang: Lang): string {
  let t = cache.get(lang);
  if (!t) {
    const raw = rawCv();
    const start = raw.indexOf('\\begin{document}');
    const end = raw.indexOf('\\end{document}');
    let body = raw.slice(start === -1 ? 0 : start + '\\begin{document}'.length, end === -1 ? raw.length : end);
    const firstSection = body.indexOf('\\section');
    if (firstSection !== -1) body = body.slice(firstSection); // header (links, phone) comes from the config
    t = latexToText(body, lang);
    cache.set(lang, t);
  }
  return t;
}

/** Profile links written in the CV header (full URLs). */
export function cvLinks(): { github: string; linkedin: string; portfolio: string } {
  const raw = rawCv();
  const find = (re: RegExp) => re.exec(raw)?.[1] ?? '';
  return {
    github: find(/\\href\{(https:\/\/github\.com\/[^}/]+)\/?\}/),
    linkedin: find(/\\href\{(https:\/\/(?:www\.)?linkedin\.com\/in\/[^}]+)\}/),
    portfolio: find(/\\href\{([^}]+)\}\{Portfolio\}/),
  };
}
