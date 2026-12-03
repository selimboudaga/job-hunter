import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findApplyEmails, isBlockedEmail } from './email.js';

// Snippets modelled on real postings (Farojob / Tanitjobs / LinkedIn via JSearch, ATS boards), 2026-12.

test('FR: "envoyez votre CV à" -> strong', () => {
  assert.deepEqual(
    findApplyEmails("Profil recherché : Bac+5 en informatique, 0 à 2 ans d'expérience.\nLes candidats intéressés sont priés d'envoyer leur CV à l'adresse suivante : recrutement.devixi@ixin.net"),
    [{ email: 'recrutement.devixi@ixin.net', strong: true }],
  );
  assert.deepEqual(
    findApplyEmails('Merci de nous faire parvenir votre candidature (CV + lettre de motivation) par mail : careers@satoripop.tn.'),
    [{ email: 'careers@satoripop.tn', strong: true }], // final period not part of the address
  );
  assert.deepEqual(findApplyEmails('Postulez en envoyant un mail à\nRH.Sousse@Acme-Group.com.tn'), [{ email: 'RH.Sousse@Acme-Group.com.tn', strong: true }]);
});

test('EN: "share your resume at" / "send your application to" -> strong', () => {
  assert.deepEqual(findApplyEmails('Interested candidates can share their updated resume at hr@nextgen-solutions.ae'), [{ email: 'hr@nextgen-solutions.ae', strong: true }]);
  assert.deepEqual(findApplyEmails('To apply, send your application to talent.team@globex.io with the subject "Junior Backend".'), [{ email: 'talent.team@globex.io', strong: true }]);
});

test('a generic company address counts only when the posting sends the CV there', () => {
  assert.deepEqual(findApplyEmails('Innovative Spirit recrute un développeur web. Envoyez votre CV à contact@spirit-innovative.com'), [
    { email: 'contact@spirit-innovative.com', strong: true },
  ]);
  assert.deepEqual(findApplyEmails('Société basée à Sousse depuis 2010.\n\nTél : 73 000 000 – info@acme.tn'), []);
  assert.deepEqual(findApplyEmails('For any question about this role, email info@acme.com'), []);
});

test('accommodation, privacy, no-reply and placeholder addresses are never used', () => {
  const text = [
    'Apply on our careers page.',
    'If you need a reasonable accommodation to apply, contact reasonableaccommodations@airbnb.com.',
    'Candidates needing assistance can write to candidate_accommodations@stripe.com.',
    'Please send privacy requests to privacy@acme.com or our DPO dpo@acme.fr.',
    'This email was sent from noreply@greenhouse.io. Send your CV to prenom.nom@entreprise.com',
    'Error tracking: 1a2b3c@o12345.ingest.sentry.io  logo@2x.png',
  ].join('\n');
  assert.deepEqual(findApplyEmails(text), []);
  for (const e of ['reasonableaccommodations@airbnb.com', 'candidate_accommodations@stripe.com', 'privacy@acme.com', 'dpo@acme.fr', 'no-reply@x.com', 'noreply@greenhouse.io', 'jobs@example.com', 'logo@2x.png', 'abc@sentry-next.wixpress.com']) {
    assert.equal(isBlockedEmail(e), true, e);
  }
  for (const e of ['rh@acme.tn', 'careers@satoripop.tn', 'recrutement.devixi@ixin.net', 'contact@spirit-innovative.com']) {
    assert.equal(isBlockedEmail(e), false, e);
  }
});

test('recruiting mailbox without apply wording -> weak; names starting with rh/hr are not mailboxes', () => {
  assert.deepEqual(findApplyEmails('Nos bureaux : Sousse, Tunis.\nÉquipe recrutement : jobs@vermeg.com'), [{ email: 'jobs@vermeg.com', strong: false }]);
  assert.deepEqual(findApplyEmails('Team lead: rhaiem.ali@acme.tn | hristo@acme.bg'), []);
});

test('"applications" (French: software) is not an apply verb; strong ranked before weak; duplicates merged', () => {
  assert.deepEqual(findApplyEmails("Développement d'applications web en React. Contact commercial : info@acme.tn"), []);
  const text = 'Hiring team: careers@acme.com\n\n\nOur stack: NestJS.\n\nSend your CV to jobs.tn@acme.com. You can also email jobs.tn@acme.com for updates.';
  assert.deepEqual(findApplyEmails(text), [
    { email: 'jobs.tn@acme.com', strong: true },
    { email: 'careers@acme.com', strong: false },
  ]);
});

// Real cases from the Sheet (2026-12-02)
test('real postings: fraud / affirmative-action / disability addresses are dropped, "How to apply / Email your portfolio" is found', () => {
  // LaunchDarkly (WeWorkRemotely)
  assert.deepEqual(
    findApplyEmails(
      'LD invites any applicant to review our written Affirmative Action Plan. To do so, contact People Ops at hr@launchdarkly.com. Do you need a disability accommodation?\nWe will never ask for payment. All our openings are listed with links to apply. Please notify us of any fraudulent representation by sending an email to careers@launchdarkly.com.\nTo apply: https://weworkremotely.com/x',
    ),
    [],
  );
  // Alimentiv (Jobicy)
  assert.deepEqual(
    findApplyEmails('Alimentiv is committed to providing accommodation for persons with disabilities throughout the recruitment and selection process. Requests can be directed to recruitment@alimentiv.com.\nCompensation'),
    [],
  );
  // Fluence (Remotive)
  assert.deepEqual(
    findApplyEmails('How to apply\n\nEmail your portfolio, GitHub repository, and as an optional bonus, 1-2 other relevant projects to techjobs@fluencetraining.com, along with a short note on a security/privacy consideration.'),
    [{ email: 'techjobs@fluencetraining.com', strong: true }],
  );
  // a question sentence with the CV in it still counts
  assert.deepEqual(findApplyEmails('Pour toute question ou pour postuler, envoyez votre CV à rh@acme.tn'), [{ email: 'rh@acme.tn', strong: true }]);
  assert.deepEqual(findApplyEmails('Questions about the role? careers@acme.com'), []);
});
