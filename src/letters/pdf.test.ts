import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserLaunchError, createPdfRenderer, injectBase, pdfPageCount, TEMPLATES_BASE_URL } from './pdf.js';

const TEMPLATE = fileURLToPath(new URL('cover_letter.html', TEMPLATES_BASE_URL));

const latin1 = (pdf: Uint8Array) => Buffer.from(pdf).toString('latin1');

/** Crude fill of the FINAL template (the real builder lives in build.ts). */
function sampleLetterHtml(): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const vars: Record<string, string> = {
    lang: 'en',
    company: 'Northwind Software',
    headline: 'Full-Stack Software Engineer',
    location: 'Sousse, Tunisia',
    phone: '+216 93 390 222',
    email: 'selim8boudaga@gmail.com',
    linkedin_url: 'linkedin.com/in/your-handle',
    subject_line: 'Application for the Junior Full-Stack Engineer position',
  };
  const paras = [
    'Dear Hiring Manager,',
    'I am pleased to submit my application for the Junior Full-Stack Engineer position at Northwind Software, published on LinkedIn. I am a software engineer, graduated from ISSAT Sousse in 2026, with hands-on experience in TypeScript, Node.js, NestJS and React.',
    'During my final-year internship at Celestial Wave Digital, I developed WinouRent, a multi-tenant SaaS platform for car-rental agencies, from its backend architecture to its deployment in production. At Proxym IT, I also contributed to an AI tool that generates React projects from a text description, where I developed the chat interface, the authentication and a Node.js processing service.',
    'These experiences have prepared me to contribute effectively to your team, particularly to the development of TypeScript services in production. I am available immediately and would welcome the opportunity to discuss my application with you.',
    'Thank you for your time and consideration.',
    'Kind regards,',
  ];
  return readFileSync(TEMPLATE, 'utf8')
    .replace('{{{body_html}}}', paras.map((p) => `<p>${esc(p)}</p>`).join(''))
    .replace(/\{\{(\w+)\}\}/g, (_, k: string) => esc(vars[k] ?? `MISSING_${k}`));
}

test('pdfPageCount counts /Page objects, not /Pages', () => {
  const fake = new TextEncoder().encode(
    '%PDF-1.4\n1 0 obj <</Type /Pages /Count 2>>\n2 0 obj <</Type /Page>>\n3 0 obj <</Type/Page /Parent 1 0 R>>\n',
  );
  assert.equal(pdfPageCount(fake), 2);
});

test('injectBase puts <base> right after <head>, escaped', () => {
  assert.equal(injectBase('<html><head><meta charset="utf-8">', 'file:///a"b/'), '<html><head><base href="file:///a&quot;b/"><meta charset="utf-8">');
  assert.equal(injectBase('<p>x</p>', 'file:///t/'), '<base href="file:///t/"><p>x</p>');
});

test('Puppeteer renderer (real headless Chrome)', { timeout: 60_000 }, async (t) => {
  const renderer = createPdfRenderer();
  after(() => renderer.close());

  const small = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "Schibsted Grotesk"; font-weight: 500; src: url("fonts/schibsted-grotesk-latin-500-normal.woff2") format("woff2"); }
    @font-face { font-family: "Source Serif 4"; font-weight: 400; src: url("fonts/source-serif-4-latin-400-normal.woff2") format("woff2"); }
    @page { size: A4; margin: 0; }
    body { font-family: "Source Serif 4"; } h1 { font-family: "Schibsted Grotesk"; font-weight: 500; }
  </style></head><body><h1>Hello</h1><p>Bundled fonts, résumé, lettre de motivation.</p></body></html>`;

  let smallPdf: Uint8Array;
  try {
    smallPdf = await renderer.render(small);
  } catch (err) {
    if (err instanceof BrowserLaunchError) {
      t.skip(err.message);
      return;
    }
    throw err;
  }

  await t.test('small page with bundled fonts', () => {
    const s = latin1(smallPdf);
    assert.ok(s.startsWith('%PDF-'));
    assert.equal(pdfPageCount(smallPdf), 1);
    assert.match(s, /SchibstedGrotesk/);
    assert.match(s, /SourceSerif/);
  });

  await t.test('real cover_letter.html: 1 A4 page, fonts embedded', async () => {
    const pdf = await renderer.render(sampleLetterHtml());
    const s = latin1(pdf);
    assert.equal(pdfPageCount(pdf), 1);
    assert.ok(pdf.byteLength > 5 * 1024, `size ${pdf.byteLength}`);
    // All five bundled faces used by the design are embedded (subset prefix + PostScript name).
    for (const face of [
      'SourceSerif4-Regular',
      'SourceSerif4-SemiBold',
      'SourceSerif4-Italic',
      'SchibstedGrotesk-Regular',
      'SchibstedGrotesk-Medium',
    ]) {
      assert.match(s, new RegExp(`/FontName /[A-Z]{6}\\+${face}`), face);
    }
    assert.match(s, /\/MediaBox\s*\[\s*0 0 59[45]\.\d+ 841\.\d+\s*\]/); // A4 = 595 x 842 pt
    const out = join(tmpdir(), 'jobhunter-cover-letter-sample.pdf');
    writeFileSync(out, pdf);
    t.diagnostic(`sample PDF: ${out} (${pdf.byteLength} bytes, ${pdfPageCount(pdf)} page)`);
  });

  await t.test('browser is reused and can be closed then relaunched', async () => {
    await renderer.close();
    const pdf = await renderer.render(small);
    assert.equal(pdfPageCount(pdf), 1);
  });
});
