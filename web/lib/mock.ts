/**
 * DEV-ONLY fixtures for the UI (loaded by ./api.ts only when NEXT_PUBLIC_MOCK=1). In-memory, resets on reload.
 * Companies are fictional.
 */
import type { ApplicationDetail, Insights, JobCard, JobDetail, JobStatus, JobsView, SpontaneousItem, Stats } from "./types";

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

function app(partial: Partial<ApplicationDetail>): ApplicationDetail {
  return {
    id: "app-" + Math.random().toString(36).slice(2, 10),
    channel: "manual",
    sendStatus: "",
    jobTitle: "",
    toEmail: "",
    toName: "",
    language: "en",
    subject: "",
    body: "",
    coverLetterText: "",
    coverLetterUrl: "",
    applyUrl: "",
    queuedAt: "",
    sendAfter: "",
    sentAt: "",
    followupDueAt: "",
    followedUpAt: "",
    lastReplyAt: "",
    replySnippet: "",
    checks: "",
    error: "",
    formAnswers: [],
    formSource: "",
    ...partial,
  };
}

const LETTER_EN = `Dear Hiring Team,

I am writing to apply for the {title} position at {company}, which I found on {source}. I am a Full-Stack Software Engineer graduating in 2026, working mainly with Node.js, NestJS, React and TypeScript, and my interest lies in {focus}.

During my final-year internship I built and shipped a NestJS + React platform used daily by the operations team, covering authentication, REST APIs and a PostgreSQL schema. I also built an LLM-powered assistant with retrieval over internal documents.

I am based in Sousse and available immediately. I would welcome the opportunity to discuss how I can contribute to your team.

Kind regards,
Selim Boudagga`;

const LETTER_FR = `Madame, Monsieur,

Je vous adresse ma candidature au poste de {title} chez {company}, publié sur {source}. Ingénieur logiciel full-stack (diplômé en 2026), je travaille principalement avec Node.js, NestJS, React et TypeScript.

Lors de mon stage de fin d'études, j'ai conçu et livré une plateforme NestJS + React utilisée quotidiennement par l'équipe opérations.

Basé à Sousse, je suis disponible immédiatement. Je serais ravi d'échanger avec vous.

Veuillez agréer, Madame, Monsieur, mes salutations distinguées.
Selim Boudagga`;

function letter(lang: "en" | "fr", title: string, company: string, source: string, focus = "building reliable web products") {
  return (lang === "fr" ? LETTER_FR : LETTER_EN)
    .replace("{title}", title)
    .replace("{company}", company)
    .replace("{source}", source)
    .replace("{focus}", focus);
}

const DESCRIPTION = `About the role
We are looking for a junior engineer to join our product team. You will build features end to end, from the database to the UI, and work closely with design and product.

What you will do
- Build REST/GraphQL APIs with Node.js (NestJS)
- Build React screens with TypeScript
- Write tests and take part in code reviews

What we are looking for
- 0–2 years of experience (internships count)
- Good knowledge of JavaScript/TypeScript, SQL
- English (written), French is a plus

How to apply
Send your CV and a short cover letter through the form on our careers page.`;

interface Seed {
  id: string;
  title: string;
  company: string;
  location: string;
  workMode: JobCard["workMode"];
  score: number | null;
  status: JobStatus;
  source: string;
  postedDaysAgo: number;
  salary?: string;
  lang?: "en" | "fr";
  seniority?: string;
  reasons?: string;
  kit?: Partial<ApplicationDetail> | null;
  hasPdf?: boolean;
  updatedHoursAgo?: number;
  notes?: string;
  remote?: string;
}

const seeds: Seed[] = [
  {
    id: "j-sahel",
    title: "Full-Stack Developer (NestJS / React)",
    company: "Sahel Digital",
    location: "Sousse",
    workMode: "Hybrid",
    score: 86,
    status: "Review",
    source: "Tanitjobs",
    postedDaysAgo: 1,
    lang: "fr",
    seniority: "Junior",
    reasons: "Exact stack match (NestJS, React, TypeScript). Junior role, 0–2 years. Hybrid in Sousse. Applications through the company form.",
    kit: { applyUrl: "https://example.com/careers/sahel/fullstack", coverLetterUrl: "https://drive.google.com/file/d/mock-sahel/view", language: "fr" },
    hasPdf: true,
  },
  {
    id: "j-orbit",
    title: "Junior Backend Engineer (Node.js)",
    company: "Orbit Payments",
    location: "Remote (EMEA)",
    workMode: "Remote",
    score: 74,
    status: "Review",
    source: "Remotive",
    postedDaysAgo: 2,
    salary: "€28k – €35k",
    seniority: "Junior",
    remote: "EMEA",
    reasons: "Node.js + PostgreSQL backend, junior level. Remote open to EMEA. Payments domain is new but listed as a plus only.",
    kit: { applyUrl: "https://example.com/jobs/orbit/123" },
  },
  {
    id: "j-kairos",
    title: "AI Application Engineer (LLM)",
    company: "Kairos AI",
    location: "Tunis",
    workMode: "On-site",
    score: 63,
    status: "Review",
    source: "Keejob",
    postedDaysAgo: 4,
    seniority: "Junior / Mid",
    reasons: "LLM apps with RAG (matches the assistant project). On-site in Tunis (scored lower). Asks for 1–3 years.",
    kit: { applyUrl: "https://example.com/kairos/apply", coverLetterUrl: "https://drive.google.com/file/d/mock-kairos/view" },
    hasPdf: true,
  },
  {
    id: "j-monastir",
    title: "Frontend Developer React",
    company: "Monastir Soft",
    location: "Monastir",
    workMode: "On-site",
    score: 57,
    status: "Review",
    source: "LinkedIn (JSearch)",
    postedDaysAgo: 6,
    lang: "fr",
    reasons: "React frontend, junior. On-site in Monastir. No backend work, so a weaker fit.",
    kit: { applyUrl: "https://example.com/monastir-soft/react", language: "fr" },
  },
  {
    id: "j-cloudnest",
    title: "Software Engineer, Backend",
    company: "Cloudnest",
    location: "Remote (Worldwide)",
    workMode: "Remote",
    score: 79,
    status: "Queued",
    source: "We Work Remotely",
    postedDaysAgo: 1,
    remote: "Worldwide",
    reasons: "Node.js/TypeScript backend, entry level welcome. Remote worldwide. Email application to careers@cloudnest.example.",
    kit: {
      channel: "email",
      sendStatus: "Pending",
      toEmail: "careers@cloudnest.example",
      toName: "Maya",
      queuedAt: iso(-35 * 60_000),
      sendAfter: iso(HOUR + 25 * 60_000),
    },
  },
  {
    id: "j-atlas",
    title: "Junior Full-Stack Engineer",
    company: "Atlas Health",
    location: "Remote (MENA)",
    workMode: "Remote",
    score: 81,
    status: "Replied",
    source: "Himalayas",
    postedDaysAgo: 12,
    remote: "MENA",
    updatedHoursAgo: 5,
    reasons: "Full-stack TypeScript, junior. Remote open to MENA.",
    kit: {
      channel: "email",
      sendStatus: "Sent",
      toEmail: "jobs@atlashealth.example",
      sentAt: iso(-6 * DAY),
      followupDueAt: iso(1 * DAY),
      lastReplyAt: iso(-5 * HOUR),
      replySnippet: "Hi Selim, thanks for applying! We'd love to schedule a 30-minute intro call this week. Are you available on Thursday?",
    },
  },
  {
    id: "j-datavora",
    title: "Node.js Developer",
    company: "Datavora",
    location: "Sousse",
    workMode: "On-site",
    score: 72,
    status: "Sent",
    source: "TunisieTravail",
    postedDaysAgo: 9,
    lang: "fr",
    updatedHoursAgo: 50,
    reasons: "Node.js + MongoDB, junior, on-site in Sousse.",
    kit: { channel: "manual", sendStatus: "Sent", sentAt: iso(-2 * DAY), followupDueAt: iso(5 * DAY), language: "fr", applyUrl: "https://example.com/datavora" },
  },
  {
    id: "j-pixelforge",
    title: "React Developer",
    company: "Pixelforge",
    location: "Remote (Europe)",
    workMode: "Remote",
    score: 76,
    status: "Interview",
    source: "Arbeitnow",
    postedDaysAgo: 20,
    updatedHoursAgo: 30,
    notes: "Interview Thursday 15:00 (Tunis) with the CTO. Prepare the RAG project demo.",
    reasons: "React + TypeScript, junior-friendly, remote across Europe incl. North Africa.",
    kit: { channel: "manual", sendStatus: "Sent", sentAt: iso(-10 * DAY), followedUpAt: iso(-3 * DAY), lastReplyAt: iso(-2 * DAY), replySnippet: "Great, let's book the interview for Thursday at 2pm CET." },
  },
  {
    id: "j-nomad",
    title: "Full-Stack JavaScript Engineer",
    company: "Nomad Stack",
    location: "Remote (Worldwide)",
    workMode: "Remote",
    score: 66,
    status: "New",
    source: "RemoteOK",
    postedDaysAgo: 3,
    salary: "$40k – $55k",
    remote: "Worldwide",
    reasons: "JS full-stack, worldwide remote. Mentions 2+ years, borderline.",
    kit: null,
  },
  {
    id: "j-kasbah",
    title: "PHP / Laravel Developer",
    company: "Kasbah Web",
    location: "Sfax",
    workMode: "On-site",
    score: 44,
    status: "New",
    source: "Keejob",
    postedDaysAgo: 8,
    lang: "fr",
    reasons: "PHP/Laravel is outside the main stack. On-site in Sfax.",
    kit: null,
  },
  {
    id: "j-lumen",
    title: "Frontend Engineer",
    company: "Lumen Analytics",
    location: "Remote (EMEA)",
    workMode: "Remote",
    score: 61,
    status: "Rejected",
    source: "Jobicy",
    postedDaysAgo: 30,
    updatedHoursAgo: 72,
    reasons: "React frontend, remote EMEA.",
    kit: { channel: "manual", sendStatus: "Sent", sentAt: iso(-21 * DAY), lastReplyAt: iso(-3 * DAY), replySnippet: "Unfortunately we have decided to move forward with other candidates." },
  },
  {
    id: "j-medina",
    title: "Backend Developer (NestJS, PostgreSQL)",
    company: "Medina Logistics",
    location: "Sousse",
    workMode: "On-site",
    score: 82,
    status: "Review",
    source: "Keejob",
    postedDaysAgo: 0,
    lang: "fr",
    reasons: "NestJS + PostgreSQL backend, junior profile, on-site in Sousse. Strong stack match; logistics domain is a plus only.",
    kit: { applyUrl: "https://example.com/medina/careers/backend", coverLetterUrl: "https://drive.google.com/file/d/mock-medina/view", language: "fr" },
    hasPdf: true,
  },
  {
    id: "j-verdant",
    title: "Junior Software Engineer, AI Products",
    company: "Verdant Labs",
    location: "Remote (Worldwide)",
    workMode: "Remote",
    score: 71,
    status: "Review",
    source: "Ashby",
    postedDaysAgo: 2,
    salary: "$45k – $60k",
    remote: "Worldwide",
    reasons: "LLM application work in TypeScript, entry level. Remote worldwide. Python listed as nice to have.",
    kit: { applyUrl: "https://example.com/verdant/apply" },
  },
  {
    id: "j-cap-bon",
    title: "Développeur Full-Stack JavaScript",
    company: "Cap Bon Systems",
    location: "Nabeul",
    workMode: "Hybrid",
    score: 59,
    status: "Review",
    source: "TunisieTravail",
    postedDaysAgo: 3,
    lang: "fr",
    reasons: "Full-stack JS (Express + Vue). Hybrid in Nabeul, outside Sousse/Monastir. Vue instead of React.",
    kit: { applyUrl: "https://example.com/capbon/jobs/fs", language: "fr" },
  },
  {
    id: "j-quantum",
    title: "Graduate Engineer, Platform",
    company: "Quantum Ledger",
    location: "Remote (EMEA)",
    workMode: "Remote",
    score: 52,
    status: "New",
    source: "Greenhouse",
    postedDaysAgo: 5,
    remote: "EMEA",
    reasons: "Graduate programme, Go and Kubernetes heavy. Remote EMEA. Weaker stack match.",
    kit: null,
  },
  {
    id: "j-oasis",
    title: "Frontend Developer (Angular)",
    company: "Oasis Telecom",
    location: "Tunis",
    workMode: "On-site",
    score: 48,
    status: "New",
    source: "Tanitjobs",
    postedDaysAgo: 4,
    lang: "fr",
    reasons: "Angular frontend, on-site in Tunis. Stack mismatch (React expected).",
    kit: null,
  },
];

const MOCK_FORM_ANSWERS: ApplicationDetail["formAnswers"] = [
  { label: "First name", answer: "Selim", kind: "text", required: true, note: "" },
  { label: "Email", answer: "selim@example.com", kind: "text", required: true, note: "" },
  { label: "Resume", answer: "", kind: "file", required: true, note: "Upload cv_en.pdf" },
  { label: "Years of experience with SQL", answer: "1", kind: "number", required: false, note: "SQL counted via PostgreSQL and MySQL (internships and projects)." },
  {
    label: "Why do you want to join us?",
    answer: "You build multi-tenant SaaS on Node.js and React, which is what I built at my last internship: a NestJS/MongoDB backend with secure REST APIs, shipped to production with CI/CD.",
    kind: "long",
    required: true,
    note: "",
  },
  { label: "GitHub", answer: "https://github.com/example", kind: "link", required: false, note: "" },
  { label: "Gender", answer: "", kind: "choice", required: false, note: "Voluntary, your choice" },
];

function build(s: Seed): JobDetail {
  const lang = s.lang ?? "en";
  const application = s.kit
    ? app({
        jobTitle: s.title,
        language: lang,
        subject: lang === "fr" ? `Candidature – ${s.title}` : `Application – ${s.title}`,
        body:
          lang === "fr"
            ? `Bonjour,\n\nJe vous adresse ma candidature au poste de ${s.title}. Vous trouverez mon CV en pièce jointe.\n\nCordialement,\nSelim Boudagga`
            : `Hello${s.kit.toName ? " " + s.kit.toName : ""},\n\nI would like to apply for the ${s.title} position at ${s.company}. Please find my CV attached.\n\nKind regards,\nSelim Boudagga`,
        coverLetterText: letter(lang, s.title, s.company, s.source),
        ...((s.kit.channel ?? "manual") === "manual" ? { formSource: "workable", formAnswers: MOCK_FORM_ANSWERS } : {}),
        ...s.kit,
      })
    : null;
  return {
    id: s.id,
    title: s.title,
    company: s.company,
    location: s.location,
    workMode: s.workMode,
    score: s.score,
    status: s.status,
    source: s.source,
    postedAt: iso(-s.postedDaysAgo * DAY - 3 * HOUR),
    updatedAt: iso(-(s.updatedHoursAgo ?? 2) * HOUR),
    salary: s.salary ?? "",
    hasKit: !!application,
    hasPdf: !!s.hasPdf,
    channel: application?.channel ?? "",
    sendAfter: application?.sendAfter ?? "",
    lastReplyAt: application?.lastReplyAt ?? "",
    url: `https://example.com/postings/${s.id}`,
    description: DESCRIPTION,
    scoreReasons: s.reasons ?? "",
    remoteEligibility: s.remote ?? (s.workMode === "Remote" ? "Unknown" : "Tunisia"),
    seniority: s.seniority ?? "Junior",
    roleCategory: "Full-Stack",
    language: lang,
    applyMethod: application?.channel === "email" ? "email" : "form",
    hrEmail: application?.toEmail ?? "",
    hrName: application?.toName ?? "",
    recommendedChannel: application?.channel === "email" ? "email" : "form",
    notes: s.notes ?? "",
    filterReason: "",
    application: application
      ? {
          ...application,
          checks:
            s.id === "j-sahel"
              ? "on-site/hybrid outside the auto-send zone; posting asks for the online form"
              : application.checks,
        }
      : null,
  };
}

const db: Map<string, JobDetail> = new Map(seeds.map((s) => [s.id, build(s)]));
let dryRun = true;

function card(j: JobDetail): JobCard {
  return {
    id: j.id,
    title: j.title,
    company: j.company,
    location: j.location,
    workMode: j.workMode,
    score: j.score,
    status: j.status,
    source: j.source,
    postedAt: j.postedAt,
    updatedAt: j.updatedAt,
    salary: j.salary,
    hasKit: j.hasKit,
    hasPdf: j.hasPdf,
    channel: j.channel,
    sendAfter: j.sendAfter,
    lastReplyAt: j.lastReplyAt,
  };
}

const VIEW_STATUSES: Record<JobsView, JobStatus[]> = {
  review: ["Review"],
  queued: ["Queued"],
  applied: ["Sent", "Followed-up", "Replied", "Interview", "Offer"],
  archive: ["Rejected", "Closed"],
  explore: ["New"],
};

function stats(): Stats {
  const all = [...db.values()];
  const count = (...st: JobStatus[]) => all.filter((j) => st.includes(j.status)).length;
  return {
    counts: {
      review: count("Review"),
      queued: count("Queued"),
      applied: count("Sent", "Followed-up"),
      replied: count("Replied"),
      interview: count("Interview"),
      offer: count("Offer"),
      newToday: 2,
      approval: spontaneous.filter((i) => i.status === "Approval").length,
    },
    dryRun,
    lastRunAt: iso(-2 * HOUR - 14 * 60_000),
    sources: [
      { source: "Remotive", fetched: 48, newAfterDedupe: 6, passedFilter: 3, error: "", alert: false },
      { source: "RemoteOK", fetched: 95, newAfterDedupe: 11, passedFilter: 4, error: "", alert: false },
      { source: "Himalayas", fetched: 20, newAfterDedupe: 2, passedFilter: 1, error: "", alert: false },
      { source: "We Work Remotely", fetched: 30, newAfterDedupe: 3, passedFilter: 1, error: "", alert: false },
      { source: "JSearch", fetched: 10, newAfterDedupe: 7, passedFilter: 5, error: "", alert: false },
      { source: "Tanitjobs", fetched: 0, newAfterDedupe: 0, passedFilter: 0, error: "HTTP 503 Service Unavailable", alert: true },
      { source: "Keejob", fetched: 25, newAfterDedupe: 4, passedFilter: 2, error: "", alert: false },
      { source: "Gmail alerts", fetched: 0, newAfterDedupe: 0, passedFilter: 0, error: "", alert: false },
    ],
  };
}

/** Deterministic pseudo-random numbers so the charts look the same on every reload. */
function rng(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    return x / 2_147_483_648;
  };
}

function tunisDay(ms: number): string {
  return new Date(ms + HOUR).toISOString().slice(0, 10);
}

function insights(): Insights {
  const r = rng(42);
  const daily = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(NOW - (29 - i) * DAY);
    const weekend = day.getUTCDay() === 0 || day.getUTCDay() === 6;
    const ramp = i < 4 ? 0.45 : 1; // the pipeline started a month ago
    const collected = Math.round((weekend ? 22 : 48) * ramp + r() * 26);
    const passed = Math.round(collected * (0.24 + r() * 0.12));
    const kits = Math.min(passed, Math.round(r() * 3.2 + (weekend ? 0 : 0.6)));
    const applied = Math.min(kits + 1, Math.round(r() * 1.6));
    return { date: tunisDay(day.getTime()), collected, passed, kits, applied };
  });
  const sum = (k: "collected" | "passed" | "kits" | "applied") => daily.reduce((a, d) => a + d[k], 0);
  const collected = sum("collected");
  const passed = sum("passed");
  const scored = passed - 9;
  const kits = sum("kits");
  const applied = Math.max(sum("applied"), 14);
  const replied = 4;
  const interviews = 2;
  const shape = [0.04, 0.07, 0.1, 0.13, 0.17, 0.16, 0.14, 0.11, 0.06, 0.02];
  const scoreBuckets = shape.map((f, i) => ({ from: i * 10, to: i === 9 ? 100 : i * 10 + 9, count: Math.round(scored * f) }));
  return {
    generatedAt: new Date(NOW).toISOString(),
    thresholds: { review: 50, autoSend: 70 },
    totals: { collected, passed, scored, kits, applied, replied, interviews, offers: 0, responseRate: replied / applied },
    funnel: [
      { stage: "Collected", count: collected },
      { stage: "Passed filter", count: passed },
      { stage: "Scored by AI", count: scored },
      { stage: "Apply kit", count: kits },
      { stage: "Applied", count: applied },
      { stage: "Replied", count: replied },
      { stage: "Interview", count: interviews },
    ],
    daily,
    scoreBuckets,
    bySource: [
      { source: "JSearch", collected: 412, passed: 168, kits: 19, avgScore: 51 },
      { source: "RemoteOK", collected: 1240, passed: 131, kits: 8, avgScore: 44 },
      { source: "Keejob", collected: 286, passed: 104, kits: 11, avgScore: 49 },
      { source: "Remotive", collected: 518, passed: 87, kits: 6, avgScore: 46 },
      { source: "Tanitjobs", collected: 233, passed: 71, kits: 5, avgScore: 47 },
      { source: "Himalayas", collected: 301, passed: 45, kits: 3, avgScore: 42 },
      { source: "We Work Remotely", collected: 164, passed: 30, kits: 2, avgScore: 40 },
      { source: "TunisieTravail", collected: 97, passed: 22, kits: 1, avgScore: 38 },
      { source: "Gmail alerts", collected: 12, passed: 9, kits: 1, avgScore: 55 },
      { source: "Emploitic", collected: 41, passed: 0, kits: 0, avgScore: null },
    ],
    workMode: [
      { mode: "Remote", count: Math.round(passed * 0.58) },
      { mode: "On-site", count: Math.round(passed * 0.24) },
      { mode: "Hybrid", count: Math.round(passed * 0.11) },
      { mode: "Unknown", count: Math.round(passed * 0.07) },
    ],
    eligibility: [
      { label: "Worldwide", count: 142 },
      { label: "Tunisia", count: 131 },
      { label: "Unknown", count: 97 },
      { label: "EMEA", count: 88 },
      { label: "Restricted", count: 61 },
      { label: "US-only", count: 54 },
      { label: "EU-only", count: 39 },
      { label: "MENA", count: 18 },
    ],
    filterReasons: [
      { reason: "title contains", count: 1184 },
      { reason: "not a software role", count: 702 },
      { reason: "location outside Tunisia, not remote", count: 391 },
      { reason: "5+ years required", count: 214 },
      { reason: "internship", count: 176 },
      { reason: "US-only remote", count: 98 },
      { reason: "blacklisted company", count: 22 },
      { reason: "duplicate posting", count: 17 },
    ],
  };
}

function touch(j: JobDetail, patch: Partial<JobDetail>): JobDetail {
  const next = { ...j, ...patch, updatedAt: new Date().toISOString() };
  db.set(j.id, next);
  return next;
}

const json = (status: number, data: unknown = null) => ({ status, data });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SPONT_BODY = `Madame, Monsieur,

Ingénieur logiciel Full-Stack diplômé en 2026, je conçois des applications web complètes, de l'API à la mise en production, et je souhaite rejoindre votre équipe.

Pendant mon stage de fin d'études, j'ai construit et mis en production WinouRent, un SaaS multi-tenant : 6 services NestJS/MongoDB, une interface React, une sécurité JWT/OAuth2, un déploiement Docker automatisé pour chaque client et un assistant IA qui répond aux questions métier en langage naturel.

Disponible immédiatement, je serais heureux d'en parler lors d'un court échange. Mon CV est en pièce jointe.

Bien cordialement,
Selim Boudagga`;

const spontaneous: SpontaneousItem[] = [
  ["sp-1", "Atlas Code", "Sousse", "recrutement@atlascode.example", "Approval"],
  ["sp-2", "Medina Soft", "Monastir", "contact@medinasoft.example", "Approval"],
  ["sp-3", "Carthage Apps", "Tunis", "rh@carthageapps.example", "Approval"],
  ["sp-4", "Sahel Data", "Sousse", "jobs@saheldata.example", "Sent"],
].map(([id, company, city, toEmail, status]) => ({
  id,
  company,
  website: `https://www.${company.toLowerCase().replace(/\s+/g, "")}.example`,
  city,
  toEmail,
  emailSourceUrl: `https://www.${company.toLowerCase().replace(/\s+/g, "")}.example/contact`,
  language: "fr",
  subject: "Ingénieur logiciel Full-Stack (NestJS, React, IA) – Candidature spontanée – Selim Boudagga",
  body: SPONT_BODY,
  status: status as SpontaneousItem["status"],
  queuedAt: iso(-3 * HOUR),
  sentAt: status === "Sent" ? iso(-DAY) : "",
  lastReplyAt: "",
  error: "",
}));

export async function mockFetch(method: string, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  await sleep(250 + Math.random() * 250);
  const url = new URL(path, "http://mock.local");
  const p = url.pathname;

  if (p === "/api/stats") return json(200, stats());
  if (p === "/api/insights") return json(200, insights());
  if (p === "/api/spontaneous" && method === "GET") {
    const want: Record<string, string[]> = { approval: ["Approval"], queued: ["Pending"], sent: ["Sent", "DryRun", "Failed"], skipped: ["Cancelled"] };
    const st = want[url.searchParams.get("status") ?? "approval"] ?? ["Approval"];
    return json(200, { items: spontaneous.filter((i) => st.includes(i.status)) });
  }
  if ((p === "/api/spontaneous/approve" || p === "/api/spontaneous/skip") && method === "POST") {
    const ids = (body as { ids?: string[] }).ids ?? [];
    let n = 0;
    for (const i of spontaneous) {
      if (ids.includes(i.id) && i.status === "Approval") {
        i.status = p.endsWith("approve") ? "Pending" : "Cancelled";
        n++;
      }
    }
    return json(200, p.endsWith("approve") ? { approved: n } : { skipped: n });
  }
  if (p === "/api/config" && method === "PATCH") {
    dryRun = !!(body as { dryRun?: boolean }).dryRun;
    return json(200, stats());
  }

  if (p === "/api/jobs" && method === "GET") {
    const view = (url.searchParams.get("view") ?? "review") as JobsView;
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const minScore = Number(url.searchParams.get("minScore") ?? 0);
    let list = [...db.values()].filter((j) => VIEW_STATUSES[view]?.includes(j.status));
    if (view === "explore") list = list.filter((j) => j.score !== null && j.score >= minScore);
    if (q) list = list.filter((j) => (j.title + " " + j.company).toLowerCase().includes(q));
    if (view === "review" || view === "explore") list.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    else if (view === "queued") list.sort((a, b) => a.sendAfter.localeCompare(b.sendAfter));
    else list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const limit = Number(url.searchParams.get("limit") ?? 0);
    if (limit > 0) list = list.slice(0, limit);
    return json(200, { jobs: list.map(card) });
  }

  const m = p.match(/^\/api\/jobs\/([^/]+)(\/cancel)?$/);
  if (m) {
    const j = db.get(decodeURIComponent(m[1]));
    if (!j) return json(404, { error: "Job not found" });
    if (m[2]) {
      if (j.status !== "Queued" || j.application?.sendStatus !== "Pending") return json(409, { error: "This email is no longer queued" });
      return json(200, touch(j, { status: "Review", sendAfter: "", application: { ...j.application, sendStatus: "Cancelled", sendAfter: "" } }));
    }
    if (method === "GET") return json(200, j);
    if (method === "PATCH") {
      const { action, notes } = (body ?? {}) as { action?: string; notes?: string };
      let next = j;
      if (notes !== undefined) next = touch(next, { notes });
      const now = new Date().toISOString();
      const a = next.application;
      switch (action) {
        case "applied":
          next = touch(next, {
            status: "Sent",
            application: a ? { ...a, sendStatus: "Sent", sentAt: now, followupDueAt: new Date(Date.now() + 7 * DAY).toISOString() } : null,
          });
          break;
        case "not_interested":
          next = touch(next, { status: "Closed", application: a ? { ...a, sendStatus: "Cancelled" } : null });
          break;
        case "interview":
          next = touch(next, { status: "Interview" });
          break;
        case "offer":
          next = touch(next, { status: "Offer" });
          break;
        case "rejected":
          next = touch(next, { status: "Rejected" });
          break;
        case "reopen":
          next = touch(next, { status: next.hasKit ? "Review" : "New" });
          break;
      }
      return json(200, next);
    }
  }
  return json(404, { error: "Not found" });
}
