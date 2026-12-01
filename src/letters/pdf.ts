/**
 * A4 PDF renderer (Puppeteer) for templates/cover_letter.html.
 *
 * Same flow as the approved scripts/render_preview.py:
 *   inject <base href="file:///…/templates/"> after <head> (so the relative font URLs "fonts/*.woff2" resolve),
 *   write the page to a temp .html file, open it by file:// URL, wait for the fonts, page.pdf(A4, backgrounds, CSS page size).
 * Opening a real file:// URL (not setContent on about:blank) is what lets Chrome load the bundled file:// fonts.
 *
 * One headless browser per run: launched lazily on the first render, reused, closed by close().
 */
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer, { type Browser } from 'puppeteer';
import type { PdfRenderer } from './types.js';

/** file:// URL of the repo's templates/ folder (trailing slash), resolved from this file. */
export const TEMPLATES_BASE_URL = new URL('../../templates/', import.meta.url).href;

/** Thrown when Chrome cannot be launched (not installed, missing system libs…), as opposed to a rendering error. */
export class BrowserLaunchError extends Error {
  constructor(cause: unknown) {
    super(`Cannot launch headless Chrome: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'BrowserLaunchError';
  }
}

export interface PdfRendererOptions {
  /** Base URL for relative assets (default: the repo's templates/ folder). */
  baseUrl?: string;
  /** Per-step timeout (launch, navigation, fonts, pdf). Default 30 s. */
  timeoutMs?: number;
}

const LAUNCH_ARGS = [
  '--no-sandbox', // GitHub ubuntu-latest (AppArmor blocks the user-namespace sandbox); harmless on Windows
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage', // small /dev/shm on CI containers
  '--font-render-hinting=none', // stable glyph metrics between Windows and Linux
];

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Insert <base href> right after the opening <head> tag (or at the very top if the page has none). */
export function injectBase(html: string, baseUrl: string): string {
  const tag = `<base href="${escapeAttr(baseUrl)}">`;
  let done = false;
  const out = html.replace(/<head(\s[^>]*)?>/i, (m) => {
    done = true;
    return m + tag;
  });
  return done ? out : tag + html;
}

export function createPdfRenderer(opts: PdfRendererOptions = {}): PdfRenderer {
  const baseUrl = opts.baseUrl ?? TEMPLATES_BASE_URL;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  let browserPromise: Promise<Browser> | null = null;

  function getBrowser(): Promise<Browser> {
    if (!browserPromise) {
      const p = puppeteer
        .launch({ headless: true, args: LAUNCH_ARGS, timeout: timeoutMs })
        .then((b) => {
          // A crashed browser is relaunched on the next render.
          b.on('disconnected', () => {
            if (browserPromise === p) browserPromise = null;
          });
          return b;
        })
        .catch((err: unknown) => {
          browserPromise = null;
          throw new BrowserLaunchError(err);
        });
      browserPromise = p;
    }
    return browserPromise;
  }

  return {
    async render(html: string): Promise<Uint8Array> {
      const browser = await getBrowser();
      const file = join(tmpdir(), `jobhunter-letter-${randomUUID()}.html`);
      await writeFile(file, injectBase(html, baseUrl), 'utf8');
      const page = await browser.newPage();
      try {
        page.setDefaultTimeout(timeoutMs);
        await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
        // Wait for every font the layout uses; fail loudly rather than ship a letter in fallback fonts.
        const failed = await page.evaluate(async () => {
          await document.fonts.ready;
          const bad: string[] = [];
          document.fonts.forEach((f) => {
            if (f.status === 'error') bad.push(`${f.family} ${f.weight} ${f.style}`);
          });
          return bad;
        });
        if (failed.length) throw new Error(`Fonts failed to load (base ${baseUrl}): ${failed.join(', ')}`);
        return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
      } finally {
        await page.close().catch(() => {});
        await unlink(file).catch(() => {});
      }
    },

    async close(): Promise<void> {
      const p = browserPromise;
      browserPromise = null;
      if (!p) return;
      const browser = await p.catch(() => null);
      await browser?.close().catch(() => {});
    },
  };
}

/** Number of pages in a PDF: counts "/Type /Page" objects (not "/Pages" tree nodes). */
export function pdfPageCount(pdf: Uint8Array): number {
  const text = Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).toString('latin1');
  return text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
}
