import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from 'cheerio';
import { jobPostingFromHtml, ldLocation } from './detail.js';
import { parsePage } from './emploitic.js';
import { minYearsFromFrench, parseList } from './keejob.js';
import { parseCards } from './tanitjobs.js';
import { parseFeed } from './tunisietravail.js';

// Fixtures copied from the live sites (2026-12-01).

test('Keejob list lines', () => {
  const items = parseList(
    [
      '# Keejob : offres d\'emploi actives en Tunisie',
      '- [Développeur Web FullStack (.NET) à Sousse](https://www.keejob.com/offres-emploi/249641/d%C3%A9veloppeur-web-fullstack-net-%C3%A0-sousse.md): CISA INFORMATIQUE · Hammam Sousse, Sousse, Tunisie · CDI · publiée le 2026-11-22',
      '- [Développeur (se) Java Spring Medium/Senior](https://www.keejob.com/offres-emploi/250066/d%C3%A9veloppeur-java-spring-boot-hf.md): SREZ CONSULTING · La Marsa, Tunis, Tunisie · CDI, Indépendant/Freelance, CDD · Télétravail · publiée le 2026-11-18',
    ].join('\n'),
  );
  assert.equal(items.length, 2);
  assert.deepEqual(
    { id: items[0]!.id, company: items[0]!.company, location: items[0]!.location, contract: items[0]!.contract, mode: items[0]!.mode },
    { id: '249641', company: 'CISA INFORMATIQUE', location: 'Hammam Sousse, Sousse, Tunisie', contract: 'CDI', mode: '' },
  );
  assert.equal(items[0]!.url, 'https://www.keejob.com/offres-emploi/249641/d%C3%A9veloppeur-web-fullstack-net-%C3%A0-sousse/');
  assert.equal(items[0]!.mdUrl, 'https://www.keejob.com/offres-emploi/249641/d%C3%A9veloppeur-web-fullstack-net-%C3%A0-sousse.md');
  assert.equal(items[1]!.mode, 'Télétravail');
  assert.equal(items[1]!.contract, 'CDI, Indépendant/Freelance, CDD');
  assert.equal(items[1]!.postedAt?.toISOString().slice(0, 10), '2026-11-18');
  assert.equal(minYearsFromFrench('Entre 2 et 5 ans'), 2);
  assert.equal(minYearsFromFrench('Plus de 5 ans'), 5);
  assert.equal(minYearsFromFrench("Moins d'un an"), 0);
  assert.equal(minYearsFromFrench(''), undefined);
});

test('Tanitjobs cards', () => {
  const cards = parseCards(`<div class="sj-card-content"> <div class="sj-card-title"> <a href="https://www.tanitjobs.com/job/2080275/responsable-it-iqlow/"> Responsable IT (IQLOW) </a> </div> <div class="sj-card-company"> <a href="https://www.tanitjobs.com/job/2080275/responsable-it-iqlow/"> Bestlab </a> <span class="sj-sep">·</span> Technopole El Gazala, Ariana, Tunisie </div> <div class="sj-card-desc"> Bestlab est une société de conseil en informatique... </div> <div class="sj-card-tags"> <span class="sj-card-tag sj-loc">Technopole El Gazala, Ariana, Tunisie</span> <span class="sj-card-tag sj-type">CDI</span> </div></div>`);
  assert.deepEqual(cards, [
    {
      id: '2080275',
      url: 'https://www.tanitjobs.com/job/2080275/responsable-it-iqlow/',
      title: 'Responsable IT (IQLOW)',
      company: 'Bestlab',
      location: 'Technopole El Gazala, Ariana, Tunisie',
      type: 'CDI',
      snippet: 'Bestlab est une société de conseil en informatique...',
    },
  ]);
});

test('TunisieTravail feed', () => {
  const items = parseFeed(`<?xml version="1.0"?><rss><channel><item>
    <title>Société Générale d’Organisation des Foires recrute des Développeurs Web</title>
    <link>https://www.tunisietravail.net/sgof-recrute-des-developpeurs-web-134100/</link>
    <pubDate>Mon, 23 Nov 2026 05:00:51 +0000</pubDate>
    <category>IT</category><category>Sousse</category><category>Tunisie</category>
    <guid>https://www.tunisietravail.net/?p=134100</guid>
    <description>Profil recherché ...</description></item></channel></rss>`);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.id, '134100');
  assert.equal(items[0]!.company, 'Société Générale d’Organisation des Foires');
  assert.equal(items[0]!.title, 'des Développeurs Web');
  assert.deepEqual(items[0]!.categories, ['IT', 'Sousse', 'Tunisie']);
});

test('Emploitic page', () => {
  const jobs = parsePage(`<script type="application/ld+json">{"@context":"https://schema.org","@type":"SearchResultsPage","mainEntity":{"@type":"ItemList","itemListElement":[{"@type":"ListItem","position":1,"url":"https://emploitic.com/entreprises/huawei-telecommunications-algeria-sarl/offres-d-emploi/informatique-telecom-internet/vertical-sales-engineer-r5hgw","item":{"@type":"JobPosting","title":"Vertical Sales Engineer","description":"<p>Role</p>","datePosted":"2026-11-30T16:13:27.054Z","employmentType":"TEMPORARY","hiringOrganization":{"@type":"Organization","name":"HUAWEI TELECOMMUNICATIONS ALGERIA SARL"},"jobLocation":[{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Bab Ezzouar","addressRegion":"Alger","addressCountry":"DZ"}}]}}]}}</script>`);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.sourceJobId, 'vertical-sales-engineer-r5hgw');
  assert.equal(jobs[0]!.location, 'Bab Ezzouar, Alger, Algeria');
  assert.equal(jobs[0]!.company, 'HUAWEI TELECOMMUNICATIONS ALGERIA SARL');
  assert.equal(jobs[0]!.postedAt?.toISOString(), '2026-11-30T16:13:27.054Z');
});

test('JSON-LD JobPosting', () => {
  const $ = load(`<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Assistante","datePosted":"2026-11-23","jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"Tunis","addressCountry":"TN"}}}</script>`);
  const ld = jobPostingFromHtml($);
  assert.equal(ld?.datePosted, '2026-11-23');
  assert.equal(ldLocation(ld!), 'Tunis, TN');
  assert.equal(jobPostingFromHtml(load('<p>no data</p>')), undefined);
});
