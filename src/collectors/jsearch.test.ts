import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize } from '../pipeline/normalize.js';
import { CONFIG_DEFAULTS } from '../sheet/schema.js';
import { latinPlace, parseSearch, perSlot, pickSearches, runSlot, searchParams, toRawJob, type Search } from './jsearch.js';

test('JSearch: parseSearch', () => {
  assert.deepEqual(parseSearch('développeur web Sousse @ tn'), { query: 'développeur web Sousse', country: 'tn', remote: false });
  // remote = remote jobs open to Tunisia (Tunisian index), never the US default
  assert.deepEqual(parseSearch('junior react developer @ remote'), { query: 'junior react developer', country: 'tn', remote: true });
  assert.deepEqual(parseSearch('junior react developer @ Remote:GB'), { query: 'junior react developer', country: 'gb', remote: true });
  assert.equal(parseSearch('développeur Tunis'), undefined); // no place: would search the US index
  assert.equal(parseSearch('développeur @ tunisia'), undefined);
  assert.equal(parseSearch(' @ tn'), undefined);
});

test('JSearch: run slots follow the 4 scheduled runs (Tunis time), with room for delays', () => {
  const at = (iso: string) => runSlot(new Date(iso));
  const d = at('2026-12-02T05:17:00Z').day;
  assert.deepEqual(at('2026-12-02T05:17:00Z'), { day: d, slot: 0 }); // 06:17 Tunis
  assert.deepEqual(at('2026-12-02T07:50:00Z'), { day: d, slot: 0 }); // 06:17 run delayed to 08:50
  assert.deepEqual(at('2026-12-02T10:17:00Z'), { day: d, slot: 1 }); // 11:17
  assert.deepEqual(at('2026-12-02T14:17:00Z'), { day: d, slot: 2 }); // 15:17
  assert.deepEqual(at('2026-12-02T18:17:00Z'), { day: d, slot: 3 }); // 19:17
  assert.deepEqual(at('2026-12-02T23:40:00Z'), { day: d, slot: 3 }); // 00:40 Tunis: still the previous day's last run
  assert.deepEqual(at('2026-12-03T02:00:00Z'), { day: d + 1, slot: 0 }); // 03:00 Tunis: next day
});

test('JSearch: daily budget split', () => {
  assert.deepEqual(perSlot(6), [2, 1, 2, 1]);
  assert.deepEqual(perSlot(5), [2, 1, 1, 1]);
  assert.deepEqual(perSlot(4), [1, 1, 1, 1]);
  assert.deepEqual(perSlot(7), [2, 2, 2, 1]);
  assert.deepEqual(perSlot(0), [0, 0, 0, 0]);
});

test('JSearch: rotation uses every search once per cycle, 6 a day, deterministic', () => {
  const list: Search[] = Array.from({ length: 24 }, (_, i) => ({ query: `q${i}`, country: 'tn', remote: false }));
  const runs = ['05:17', '10:17', '14:17', '18:17'];
  const seen: string[] = [];
  for (let day = 0; day < 4; day++) {
    let perDay = 0;
    for (const hm of runs) {
      const now = new Date(`2026-12-${String(10 + day).padStart(2, '0')}T${hm}:00Z`);
      const picked = pickSearches(list, 6, now);
      assert.deepEqual(picked, pickSearches(list, 6, now)); // same time -> same searches
      perDay += picked.length;
      seen.push(...picked.map((p) => p.query));
    }
    assert.equal(perDay, 6);
  }
  assert.equal(seen.length, 24);
  assert.equal(new Set(seen).size, 24); // 4 days x 6 = each of the 24 searches exactly once
  // consecutive passes over the list alternate month / week
  const a = pickSearches(list, 6, new Date('2026-12-10T05:17:00Z'))[0]!;
  const b = pickSearches(list, 6, new Date('2026-12-14T05:17:00Z'))[0]!;
  assert.equal(a.query, b.query);
  assert.notEqual(a.datePosted, b.datePosted);
  assert.deepEqual(pickSearches([], 6, new Date()), []);
  assert.deepEqual(pickSearches(list, 0, new Date()), []);
});

test('JSearch: default config searches all parse, mostly Tunisia, budget fits the free plan', () => {
  const entries = CONFIG_DEFAULTS.find((c) => c.key === 'jsearch_searches')!.value.split(',').map((s) => s.trim());
  const parsed = entries.map(parseSearch);
  assert.ok(parsed.every(Boolean), 'every default search parses');
  assert.ok(parsed.filter((s) => s!.country === 'tn' && !s!.remote).length >= entries.length / 2);
  const perDay = Number(CONFIG_DEFAULTS.find((c) => c.key === 'jsearch_requests_per_day')!.value);
  assert.ok(perDay * 31 <= 190, `${perDay}/day x 31 days must stay under the 200/month free plan`);
});

test('JSearch: request parameters', () => {
  const tn = searchParams({ query: 'développeur Sousse', country: 'tn', remote: false }, 'month');
  assert.equal(tn.get('country'), 'tn');
  assert.equal(tn.get('date_posted'), 'month');
  assert.equal(tn.get('work_from_home'), null);
  assert.equal(tn.get('language'), null);
  assert.equal(tn.get('exclude_job_publishers'), 'Keejob');
  const remote = searchParams({ query: 'junior react developer', country: 'tn', remote: true }, 'week');
  assert.equal(remote.get('country'), 'tn');
  assert.equal(remote.get('work_from_home'), 'true');
  assert.equal(remote.get('date_posted'), 'week');
});

test('JSearch: Arabic Tunisian places become Latin names; remote searches mark jobs remote', () => {
  assert.equal(latinPlace('سوسة'), 'Sousse');
  assert.equal(latinPlace('ولاية المنستير'), 'Monastir');
  assert.equal(latinPlace('Sfax'), 'Sfax');
  assert.equal(latinPlace(undefined), '');
  const onsite = toRawJob(
    {
      job_id: 'abc==',
      job_title: 'Satoripop recrute des développeurs web expérimentés',
      employer_name: 'Satoripop',
      job_publisher: 'Farojob',
      job_city: 'سوسة',
      job_state: 'سوسة',
      job_country: 'TN',
      job_description: 'Envoyez votre CV à careers@satoripop.tn\nMerci',
      job_apply_link: 'https://www.farojob.net/jobs/satoripop/',
    },
    { query: 'développeur Sousse', country: 'tn', remote: false },
  )!;
  assert.equal(onsite.location, 'Sousse, Tunisia');
  assert.equal(onsite.remote, undefined);
  assert.equal(onsite.descriptionHtml, 'Envoyez votre CV à careers@satoripop.tn<br>Merci');
  // real 2026-12-02 results: Arabic town without state; Tunisian board with no place fields
  const kalaa = toRawJob({ job_id: 'k', job_title: 'Instalingo recrute Développeur Full Stack', employer_name: 'Instalingo', job_city: 'القلعة الكبرى', job_state: 'سوسة', job_country: 'TN', job_publisher: 'Farojob' }, { query: 'q', country: 'tn', remote: false })!;
  assert.equal(kalaa.location, 'Kalaa Kebira, Sousse, Tunisia');
  const tanit = toRawJob({ job_id: 't', job_title: 'Développeur(se) web Full Stack .NET (H/F) | Sousse', employer_name: 'CISA INFORMATIQUE', job_publisher: 'Tanitjobs.com' }, { query: 'q', country: 'tn', remote: false })!;
  assert.equal(tanit.location, 'Sousse, Tunisia');
  const rapid = toRawJob({ job_id: 'r', job_title: 'Développeur Web FullStack (.NET)', employer_name: 'CISA INFORMATIQUE', job_publisher: 'RapidJob' }, { query: 'q', country: 'tn', remote: false })!;
  assert.equal(rapid.location, 'Tunisia');
  const remote = toRawJob({ job_id: 'x', job_title: 'Frontend Developer', employer_name: 'Acme', job_is_remote: false, job_publisher: 'Jobgether' }, { query: 'q', country: 'tn', remote: true })!;
  assert.equal(remote.remote, true);
  assert.equal(remote.location, '');
  assert.equal(toRawJob({ job_id: '', job_title: 'x', employer_name: 'y' }, { query: 'q', country: 'tn', remote: false }), undefined);
});

test('toRawJob + normalize: null fields from JSearch (employment type, places) do not break the job', () => {
  const s: Search = { query: 'développeur Sousse', country: 'tn', remote: false };
  const raw = toRawJob(
    { job_id: 'x1', job_title: 'Développeur Full Stack', employer_name: 'Acme', job_employment_type: null, job_city: null, job_state: null, job_country: 'TN', job_description: 'React, Node.js' } as unknown as Parameters<typeof toRawJob>[0],
    s,
  );
  assert.ok(raw);
  assert.equal(raw.employmentType, undefined);
  const job = normalize(raw);
  assert.equal(job.title, 'Développeur Full Stack');
  assert.equal(job.locationRaw, 'Tunisia');
});