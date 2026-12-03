/**
 * Deterministic application-email finder: "Envoyez votre CV à rh@acme.tn", "share your resume at hr@x.com".
 * Used by validate.ts as a check on (and fallback for) the AI's hr_email / apply_method: the AI sees only the first
 * 3,500 characters of a posting and often misses the address; this reads the whole stored description.
 *
 * An address counts only when the posting itself presents it for applications:
 * - strong: next to CV / resume / candidature / cover letter, or next to an apply verb (apply, send, envoyer,
 *   postuler…) without question/information/accommodation wording;
 * - weak: a recruiting mailbox (rh@, hr@, jobs@, careers@, recrutement@…) without such context.
 * Never: accommodation, privacy/DPO, no-reply, legal, press, billing addresses, placeholders (example.com,
 * prenom.nom@…), monitoring/tracking domains (sentry, wixpress) and image names (logo@2x.png).
 */
import { fold } from '../lib/text.js';

export interface ApplyEmail {
  email: string; // as written in the posting
  strong: boolean; // presented for sending the CV / application
}

const EMAIL_IN_TEXT = /(?<![\w.%+'-])[a-z0-9][a-z0-9._%+'-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}(?![a-z0-9-])/gi;

const BLOCKED_LOCAL = new RegExp(
  [
    'accommodat', 'accessib', 'disabilit', 'privacy', 'gdpr', 'rgpd', 'dpo', 'data[._-]?protection', 'donnees[._-]?personnelles',
    'no[._-]?reply', 'do[._-]?not[._-]?reply', 'unsubscribe', 'abuse', 'postmaster', 'mailer[._-]?daemon', 'webmaster', 'legal',
    'compliance', 'ethic', 'whistle', 'security', 'fraud', 'press', 'media', 'invoice', 'billing', 'factur', 'newsletter',
    'example', 'your[._-]?(name|email|mail)', 'prenom', 'firstname', 'first[._-]name', '^name$', '^email$', '^mail$', '^xxx+$', '^test$',
  ].join('|'),
  'i',
);
const BLOCKED_DOMAIN = /(^|\.)(example\.(com|org|net)|domain\.(com|tn)|email\.com|test\.com|company\.com|yourcompany\.com|entreprise\.(com|tn)|societe\.(com|tn)|sentry\.io|sentry-next\.wixpress\.com|wixpress\.com|noreply\.github\.com|users\.noreply\.github\.com)$/i;
const BLOCKED_TLD = /\.(png|jpe?g|gif|svg|webp|ico|bmp|css|js|json|html?|php|pdf)$/i;

/** Recruiting mailboxes. rh/hr need a separator ("rh.sousse@", "hr@") so names like "rhaiem@" or "hristo@" do not count. */
const RECRUITING_LOCAL = /(^|[._-])(rh|hr|jobs?|careers?|carrieres?|recrutements?|recruitment|recruiting|recruit|recruiter|talents?|emploi|emplois|candidatures?|cv|hiring|staffing|rrhh|people)([._-]|\d|$)|^(jobs|careers|recrutement|recruitment|recruiting|talent|candidature|hiring)/i;

/** Nouns that only appear when talking about the application itself. */
const APPLY_NOUN = /\b(cv|c\.v|resume|resumes|curriculum|candidature|candidatures|lettre de motivation|cover letter|motivation letter)\b/;
/** Verbs that announce where to apply ("applications" is left out: in French it means software applications). */
const APPLY_VERB = /\b(apply|applying|send|sending|submit|email us|e-mail us|email your|e-mail your|mail your|share your|forward your|write to|envoyer|envoyez|envoi|adresser|adressez|faire parvenir|transmettre|transmettez|postuler|postulez|deposer|deposez|interested candidates|candidats interesses)\b/;
/** Wording of addresses given for something other than applying. */
const OTHER_PURPOSE = /\b(questions?|informations?|renseignements?|accommodations?|accessibility|disabilit\w*|privacy|confidentialite|donnees personnelles|personal data|support|assistance|complaints?|reclamations?|fraud\w*|scams?|phishing|affirmative action|equal opportunity|eeo|notify|signaler)\b/;

export function isBlockedEmail(email: string): boolean {
  const [local = '', domain = ''] = email.toLowerCase().split('@');
  return BLOCKED_LOCAL.test(local) || BLOCKED_DOMAIN.test(domain) || BLOCKED_TLD.test(email);
}

/**
 * Sentences around the address (folded): `last` = the sentence that leads to it + the rest of its own sentence,
 * `near` = the sentence before too. Sentences end at . ! ? or a line break.
 */
function contextOf(text: string, start: number, end: number): { last: string; near: string } {
  const before = fold(text.slice(Math.max(0, start - 240), start)).replace(/\bc\.v\b/g, 'cv');
  const sentences = before.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  const after = fold(text.slice(end, end + 60)).split(/[,;!?\n]|\.(?:\s|$)/)[0] ?? ''; // rest of the clause only
  return { last: `${sentences.at(-1) ?? ''} ${after}`, near: `${sentences.slice(-2).join(' ')} ${after}` };
}

/** Application addresses written in the text, best first (strong before weak, then order of appearance). */
export function findApplyEmails(text: string): ApplyEmail[] {
  const found = new Map<string, ApplyEmail & { pos: number }>();
  for (const m of text.matchAll(EMAIL_IN_TEXT)) {
    const email = m[0];
    const key = email.toLowerCase();
    if (isBlockedEmail(email)) continue;
    const { last, near } = contextOf(text, m.index, m.index + email.length);
    // "CV" in the very sentence that gives the address beats any other wording; otherwise an apply word nearby counts
    // unless that sentence is about questions, accommodations, privacy, fraud…
    const strong = APPLY_NOUN.test(last) || ((APPLY_NOUN.test(near) || APPLY_VERB.test(near)) && !OTHER_PURPOSE.test(last));
    const weak = RECRUITING_LOCAL.test(key.split('@')[0]!) && !OTHER_PURPOSE.test(near);
    if (!strong && !weak) continue;
    const prev = found.get(key);
    if (!prev) found.set(key, { email, strong, pos: m.index });
    else if (strong) prev.strong = true;
  }
  return [...found.values()]
    .sort((a, b) => Number(b.strong) - Number(a.strong) || a.pos - b.pos)
    .map(({ email, strong }) => ({ email, strong }));
}
