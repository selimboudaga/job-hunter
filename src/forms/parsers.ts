/**
 * Form parsers: ATS JSON / apply-page HTML -> FormField[]. Pure (no network), tested with fixtures.
 */
import { load, type CheerioAPI } from 'cheerio';
import { decodeEntities, htmlToText } from '../lib/text.js';
import type { FormField, FormKind } from './types.js';

const MAX_DESCRIPTION = 300;

/** "Full name ✱" / "Email *" -> "Full name" / "Email". */
export function cleanLabel(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s*[✱*]+\s*$/u, '')
    .replace(/\s*\((required|obligatoire)\)\s*$/i, '')
    .trim();
}

function shortText(html: string | null | undefined): string | undefined {
  if (!html) return undefined;
  const t = htmlToText(decodeEntities(decodeEntities(html))).replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  return t.length > MAX_DESCRIPTION ? `${t.slice(0, MAX_DESCRIPTION - 1)}…` : t;
}

const LINK_LABEL = /linkedin|github|gitlab|website|portfolio|\burl\b|site web|personal site|blog|profile link/i;

function textKind(label: string): FormKind {
  return LINK_LABEL.test(label) && !/username|handle/i.test(label) ? 'link' : 'text';
}

/** "VeteranStatus" -> "Veteran status". */
function humanize(label: string): string {
  if (!/^[A-Za-z]+$/.test(label) || !/[a-z][A-Z]/.test(label)) return label;
  const spaced = label.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// ---------------------------------------------------------------- Greenhouse (boards-api …/jobs/<id>?questions=true)

interface GhField {
  name?: string;
  type?: string;
  values?: Array<{ label?: string; value?: unknown }>;
}
interface GhQuestion {
  label?: string;
  required?: boolean;
  description?: string | null;
  fields?: GhField[];
}
interface GhDemographic {
  label?: string;
  required?: boolean;
  type?: string;
  answer_options?: Array<{ label?: string }>;
}
export interface GhJob {
  title?: string;
  content?: string;
  absolute_url?: string;
  questions?: GhQuestion[];
  location_questions?: GhQuestion[];
  compliance?: Array<{ type?: string; questions?: GhQuestion[] }> | null;
  demographic_questions?: { questions?: GhDemographic[] } | null;
}

function ghField(q: GhQuestion, personal = false): FormField | undefined {
  const label = cleanLabel(personal ? humanize(q.label ?? '') : (q.label ?? ''));
  const fields = (q.fields ?? []).filter((f) => f.type !== 'input_hidden');
  if (!label || fields.length === 0) return undefined;
  const base = { label, required: !!q.required, ...(shortText(q.description) ? { description: shortText(q.description) } : {}) };
  if (fields.some((f) => f.type === 'input_file')) return { ...base, kind: 'file' };
  const f = fields[0]!;
  const options = (f.values ?? []).map((v) => String(v.label ?? '').trim()).filter(Boolean);
  const out: FormField =
    f.type === 'textarea'
      ? { ...base, kind: 'long' }
      : f.type === 'multi_value_single_select' || f.type === 'multi_value_multi_select'
        ? { ...base, kind: 'choice', options, ...(f.type === 'multi_value_multi_select' ? { multi: true } : {}) }
        : { ...base, kind: textKind(label) };
  return personal ? { ...out, personal: true } : out;
}

export function parseGreenhouse(job: GhJob): FormField[] {
  const out: FormField[] = [];
  for (const q of [...(job.questions ?? []), ...(job.location_questions ?? [])]) {
    const f = ghField(q);
    if (f) out.push(f);
  }
  for (const block of job.compliance ?? []) {
    for (const q of block.questions ?? []) {
      const f = ghField(q, true);
      if (f) out.push(f);
    }
  }
  for (const q of job.demographic_questions?.questions ?? []) {
    const label = cleanLabel(q.label ?? '');
    if (!label) continue;
    const options = (q.answer_options ?? []).map((o) => String(o.label ?? '').trim()).filter(Boolean);
    out.push({ label, kind: options.length ? 'choice' : 'text', required: !!q.required, ...(options.length ? { options } : {}), ...(q.type?.includes('multi') ? { multi: true } : {}), personal: true });
  }
  return out;
}

// ---------------------------------------------------------------- Workable (apply.workable.com/api/v1/jobs/<shortcode>/form)

interface WkField {
  id?: string;
  label?: string;
  required?: boolean;
  type?: string;
  helper?: string;
  maxLength?: number;
  singleOption?: boolean;
  options?: Array<{ name?: string; value?: string }>;
  fields?: WkField[];
}
export type WkForm = Array<{ name?: string; fields?: WkField[] }>;

export function parseWorkable(form: WkForm): FormField[] {
  const out: FormField[] = [];
  for (const section of Array.isArray(form) ? form : []) {
    for (const f of section.fields ?? []) {
      const required = !!f.required;
      const desc = shortText(f.helper);
      const extra = { ...(desc ? { description: desc } : {}), ...(f.maxLength ? { maxLength: f.maxLength } : {}) };
      if (f.id === 'gdpr' && !f.label) {
        out.push({ label: 'I have read and accept the privacy policy (GDPR)', kind: 'choice', required, options: ['Yes'] });
        continue;
      }
      const label = cleanLabel(f.label ?? '');
      if (!label) continue;
      switch (f.type) {
        case 'file':
          out.push({ label, kind: 'file', required, ...extra });
          break;
        case 'paragraph':
          out.push({ label, kind: 'long', required, ...extra });
          break;
        case 'boolean':
          out.push({ label, kind: 'choice', required, options: ['Yes', 'No'], ...extra });
          break;
        case 'multiple':
        case 'dropdown': {
          const options = (f.options ?? []).map((o) => String(o.value ?? '').trim()).filter(Boolean);
          out.push({ label, kind: 'choice', required, options, ...(f.singleOption === false ? { multi: true } : {}), ...extra });
          break;
        }
        case 'date':
          out.push({ label, kind: 'date', required, ...extra });
          break;
        case 'number':
        case 'numeric':
          out.push({ label, kind: 'number', required, ...extra });
          break;
        default:
          // text, email, phone, url… ; a group of sub-fields (education, experience) is answered as one block
          out.push({ label, kind: f.fields?.length ? 'long' : textKind(label), required, ...extra });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- HTML forms (Lever apply page, any other page)

type Control = { kind: FormKind; options: string[]; multi: boolean; required: boolean };

function optionTexts($: CheerioAPI, select: Parameters<CheerioAPI>[0]): string[] {
  return $(select)
    .find('option')
    .map((_, o) => $(o).text().replace(/\s+/g, ' ').trim())
    .get()
    .filter((t) => t && !/^(select|choose|sélectionner|choisir|--|please select)/i.test(t));
}

/** Lever: jobs.lever.co/<company>/<id>/apply. */
export function parseLever(html: string): FormField[] {
  const $ = load(html);
  const out: FormField[] = [];
  $('li.application-question').each((_, el) => {
    const q = $(el);
    const rawLabel = (q.find('.application-label').first().text() || q.find('label').first().text()).replace(/\s+/g, ' ').trim();
    const label = cleanLabel(rawLabel);
    if (!label) return;
    const required = /✱/.test(rawLabel) || q.find('.required').length > 0 || q.find('[required]').length > 0;
    const inputs = q.find('input, textarea, select').filter((_, x) => !['hidden', 'submit', 'button'].includes(($(x).attr('type') ?? '').toLowerCase()));
    if (!inputs.length) return;
    const first = inputs.first();
    const tag = first.prop('tagName')?.toLowerCase();
    const type = (first.attr('type') ?? '').toLowerCase();
    let field: FormField;
    if (type === 'file') field = { label, kind: 'file', required };
    else if (tag === 'textarea') field = { label, kind: 'long', required };
    else if (tag === 'select') field = { label, kind: 'choice', required, options: optionTexts($, first[0]!) };
    else if (type === 'radio' || type === 'checkbox') {
      const options = inputs.map((_, x) => String($(x).attr('value') ?? '').trim()).get().filter(Boolean);
      field = { label, kind: 'choice', required, options, ...(type === 'checkbox' ? { multi: true } : {}) };
    } else field = { label, kind: textKind(label), required };
    out.push(field);
  });
  return out;
}

/**
 * Any page: the best <form> that looks like an application (a file input, or an email input with 3+ fields).
 * Returns 'login' when the page only has a login form (account needed), undefined when there is no usable form.
 */
export function parseHtmlForm(html: string): FormField[] | 'login' | undefined {
  const $ = load(html);
  let best: FormField[] | undefined;
  let sawLogin = false;
  $('form').each((_, formEl) => {
    const form = $(formEl);
    if ((form.attr('role') ?? '').toLowerCase() === 'search') return;
    if (form.find('input[type="password" i]').length) {
      sawLogin = true;
      return;
    }
    const controls = new Map<string, Control & { label: string }>();
    let hasFile = false;
    let hasEmail = false;
    form.find('input, textarea, select').each((i, el) => {
      const x = $(el);
      const tag = (x.prop('tagName') ?? '').toLowerCase();
      const type = (x.attr('type') ?? (tag === 'input' ? 'text' : '')).toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset', 'search'].includes(type)) return;
      const name = x.attr('name') ?? x.attr('id') ?? `field${i}`;
      const id = x.attr('id');
      const labelEl = id ? form.find(`label[for="${id}"]`).first() : undefined;
      const rawLabel = (
        (labelEl && labelEl.length ? labelEl.text() : '') ||
        x.closest('label').text() ||
        x.attr('aria-label') ||
        x.attr('placeholder') ||
        ''
      ).replace(/\s+/g, ' ').trim();
      const required = x.is('[required]') || x.attr('aria-required') === 'true' || /[*✱]\s*$/u.test(rawLabel);
      if (type === 'file') hasFile = true;
      if (type === 'email' || /e-?mail/i.test(name)) hasEmail = true;
      if (type === 'radio' || type === 'checkbox') {
        const group = controls.get(name);
        const optLabel = (x.closest('label').text() || (id ? form.find(`label[for="${id}"]`).text() : '') || x.attr('value') || '').replace(/\s+/g, ' ').trim();
        if (group) {
          if (optLabel) group.options.push(optLabel);
          group.required ||= required;
          return;
        }
        // the question text of a radio group usually sits in a <legend> or a preceding label
        const legend = x.closest('fieldset').find('legend').first().text().replace(/\s+/g, ' ').trim();
        controls.set(name, { label: cleanLabel(legend || name), kind: 'choice', options: optLabel ? [optLabel] : [], multi: type === 'checkbox', required });
        return;
      }
      const label = cleanLabel(rawLabel || name);
      const kind: FormKind =
        type === 'file' ? 'file' : tag === 'textarea' ? 'long' : tag === 'select' ? 'choice' : type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'url' ? 'link' : textKind(label);
      controls.set(name, { label, kind, options: tag === 'select' ? optionTexts($, el) : [], multi: x.is('[multiple]'), required });
    });
    const fields: FormField[] = [...controls.values()].map((c) => ({
      label: c.label,
      kind: c.kind,
      required: c.required,
      ...(c.kind === 'choice' ? { options: c.options } : {}),
      ...(c.multi && c.kind === 'choice' ? { multi: true } : {}),
    }));
    const looksLikeApplication = hasFile || (hasEmail && fields.length >= 3);
    if (looksLikeApplication && (!best || fields.length > best.length)) best = fields;
  });
  if (best) return best;
  return sawLogin ? 'login' : undefined;
}
