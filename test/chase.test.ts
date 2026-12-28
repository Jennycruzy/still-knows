import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { config } from '../src/config.ts';
import type { Ask } from '../src/connectors/model.ts';
import { getCase, moveCase, WrongState } from '../src/home/cases.ts';
import { chaseIfDue, nextStep, writeNow } from '../src/home/chase.ts';
import { runDay, type Day } from '../src/home/daily.ts';
import { FAMILY, type Db } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { inWords } from '../src/home/facts.ts';
import { handSample } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { startCompany } from '../src/home/play_company.ts';
import type { Meaning } from '../src/connectors/pinecone.ts';
import { likenLetter, placeLetters } from '../src/home/meaning.ts';
import { joinCases, mightBelong, openLetter, toRead } from '../src/home/repeats.ts';
import { replyOf } from '../src/home/replies.ts';
import { startPost } from '../src/home/send.ts';
import { caseView } from '../src/home/view.ts';
import { letterText, localMail, wholeHouse } from './desk.ts';

// After the reply has gone: waiting, writing again, what the company answers, and what happens when they write again.

const house = await wholeHouse();
const { db, dataDir } = house;
const TEST = 'company@still-knows.example';
const DAY = 86_400_000;
const today = () => inWords(new Date().toISOString().slice(0, 10));
const CHASE = (sent: string, back = 'and have had no answer.') => `We wrote to you on ${sent} about $89.00 on account PF-20417 ${back} Walter Pruett cancelled this membership in writing on 3 November 2009, to end on 30 November 2009. The copy is attached again. Please confirm in writing that nothing is owed. Carol, helping her father Walter with his post.`;

function startVisit() {
  const id = randomBytes(32).toString('base64url');
  db.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', ?, ?)").run(id, Date.now(), Date.now() + 40 * DAY);
  return id;
}

async function walk({ visit = startVisit(), go = true } = {}) {
  const mail = localMail();
  const ask: Ask = house.ask;
  const post = startPost({ db, dataDir, mailer: mail.mailer });
  const room = startMailroom({ db, dataDir, mailer: mail.mailer, ask });
  const digs = startDigs({ db, dataDir, ask, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000 });
  const company = startCompany({ db, mailer: { ...mail.mailer, send: async (m) => (mail.write(m.to, m.body), { id: 'played' }) }, inbox: TEST });
  const day: Day = { db, dataDir, ask, post, room };
  const { case_id } = openLetter(db, handSample(db, dataDir, 'pinefield', visit)!.id, visit);
  await digs.alone(case_id, visit);
  const now = () => getCase(db, case_id, visit)!;
  const view = () => caseView(db, now());
  const yes = async () => {
    const { id } = view().reply as { id: number };
    sayYes(db, id, visit, giveToken(db, id, visit));
    return post.send(id, visit);
  };
  if (go) assert.equal(await yes(), 'waiting');
  const later = () => runDay(day, { case_id, visit_id: visit });
  return { mail, post, room, digs, company, day, visit, case_id, now, view, yes, later };
}
const log = (case_id: number) => (db.prepare('SELECT text FROM log WHERE case_id = ? AND public = 1 ORDER BY id').all(case_id) as { text: string }[]).map((l) => l.text);

test('chase-waits-for-tap: with no answer it writes again, word for word, and nothing goes until she says yes', async () => {
  const w = await walk();
  await w.company.play(w.case_id, w.visit, 'ignore');
  assert.deepEqual([w.mail.letters.length, w.now().state], [0, 'waiting']);
  assert.deepEqual(await w.later().then(({ early, exit_code }) => ({ early, exit_code })), { early: true, exit_code: 0 });
  assert.equal(w.now().state, 'chase_ready');
  assert.equal(w.view().reply.body, CHASE(today()));
  assert.deepEqual(w.view().reply.attached_pages, w.mail.box.length === 1 && replyOf(db, (db.prepare('SELECT min(id) AS id FROM replies WHERE case_id = ?').get(w.case_id) as { id: number }).id, w.visit)!.pages);
  await w.post.settle();
  await runDay(w.day);
  await assert.rejects(w.post.send(w.view().reply.id, w.visit));
  assert.deepEqual([w.mail.box.length, w.now().state], [1, 'chase_ready']);

  assert.equal(await w.yes(), 'waiting');
  const [first, chase] = w.mail.box;
  assert.deepEqual([w.mail.box.length, chase.body, chase.from, chase.to], [2, CHASE(today()), first.from, TEST]);
  assert.equal(chase.answers, w.view().inbox.length && (db.prepare("SELECT remote_id FROM messages WHERE case_id = ? AND direction = 'out' ORDER BY id").get(w.case_id) as { remote_id: string }).remote_id);
  assert.ok(chase.picture);
});

test('the wait is two weeks to the day, then two weeks more, and then it needs her', async () => {
  const w = await walk();
  const at = Date.now();
  const due = (days: number) => chaseIfDue(db, house.ask, w.now(), at + days * DAY);
  assert.equal(await due(config.chase_first_days - 0.1), 'not_due');
  assert.equal(await due(config.chase_first_days + 0.1), 'chase_ready');
  assert.equal(await due(400), 'not_due');
  await w.yes();
  assert.equal(await due(config.chase_second_days - 0.1), 'not_due');
  await w.later();
  assert.equal(w.now().state, 'chase_ready');
  assert.match(w.view().reply.body, /^We wrote to you on .* and have had no answer\./);
  await w.yes();
  await w.later();
  assert.equal(w.now().state, 'needs_you');
  assert.equal(w.mail.box.length, 3);
  assert.ok(log(w.case_id).includes('no answer after writing 3 times, account …17'), log(w.case_id).join('\n'));
});

test('early-run-labelled: a run started by a visitor is never written down as the clock, and moves one case only', async () => {
  const [a, b] = [await walk(), await walk()];
  await a.later();
  assert.deepEqual([a.now().state, b.now().state, b.now().clock_shift_days], ['chase_ready', 'waiting', 0]);
  assert.equal(log(a.case_id).at(-1), 'the daily job, run early by a visitor, exit code 0');
  assert.deepEqual({ ...db.prepare('SELECT trigger, state FROM jobs WHERE case_id = ?').get(a.case_id) }, { trigger: 'early', state: 'done' });
  await assert.rejects(runDay(a.day, { case_id: b.case_id, visit_id: a.visit }), /nothing is waiting/);
  assert.equal(b.now().clock_shift_days, 0);
  await assert.rejects(a.later(), /nothing is waiting/);
});

test('wake-chase-live: the clock wakes it, the lasting pile waits a day and says so, and a visit still waits two weeks', async () => {
  const lasting = await walk({ visit: FAMILY });
  const visit = await walk();
  await runDay(lasting.day, undefined, Date.now() + 0.9 * DAY);
  assert.equal(lasting.now().state, 'waiting');
  const ran = await runDay(lasting.day, undefined, Date.now() + 1.1 * DAY);
  assert.deepEqual([ran.exit_code, ran.early, lasting.now().state, visit.now().state], [0, false, 'chase_ready', 'waiting']);
  assert.ok(log(lasting.case_id).includes('wrote again and is waiting for a yes, account …17, after 1 day for this live test'));
  const all = db.prepare("SELECT text FROM log WHERE kind = 'wake' AND case_id IS NULL ORDER BY id DESC").get() as { text: string };
  assert.equal(all.text, 'the daily job ran by its own clock, exit code 0');
  assert.equal(lasting.mail.box.length, 1);
});

test('the copy the daily job makes holds nothing of a visitor', async () => {
  const w = await walk();
  await runDay(w.day);
  assert.ok(existsSync(`${dataDir}/copy.sqlite`));
  const copy = new DatabaseSync(`${dataDir}/copy.sqlite`, { readOnly: true });
  assert.deepEqual({ ...copy.prepare('SELECT count(*) AS n FROM cases WHERE visit_id <> ?').get(FAMILY) }, { n: 0 });
  assert.ok((copy.prepare('SELECT count(*) AS n FROM papers').get() as { n: number }).n > 10);
  copy.close();
  assert.equal(readFileSync(`${dataDir}/copy.sqlite`).includes(w.visit), false);
});

test('one step that fails is written down, the rest still runs, and the run does not say it went well', async () => {
  const w = await walk();
  const ran = await runDay({ ...w.day, copy: async () => { throw new Error('away'); } }, undefined, Date.now() + 15 * DAY);
  assert.deepEqual([ran.exit_code, w.now().state], [1, 'chase_ready']);
  assert.deepEqual({ ...db.prepare('SELECT state, exit_code FROM jobs WHERE id = ?').get(ran.job) }, { state: 'failed', exit_code: 1 });
});

test('the company says what it always says: looking changes nothing, sorry closes it, word for word', async () => {
  const w = await walk();
  assert.deepEqual(w.company.plays(w.now()), ['ignore', 'looking', 'mistake']);
  await w.company.play(w.case_id, w.visit, 'looking');
  assert.equal(w.mail.letters[0].body, 'Thank you for your message about account PF-20417. We are looking into it and will be in touch.');
  await w.room.poll();
  assert.equal(w.now().state, 'waiting');
  await w.later();
  assert.equal(w.view().reply.body, `${CHASE(today(), '!').split(' !')[0]}. Your reply of ${today()} did not settle it.${CHASE('', '!').split('!')[1]}`);
  assert.deepEqual(w.company.plays(w.now()), []);
  await assert.rejects(w.company.play(w.case_id, w.visit, 'mistake'), /nobody is waiting/);
  await w.yes();
  await w.company.play(w.case_id, w.visit, 'mistake');
  assert.equal(w.mail.letters[1].body, 'Sorry, our mistake. Account PF-20417 was cancelled from 30 November 2009. Nothing is owed for January to March 2010.');
  await w.room.poll();
  assert.equal(w.now().state, 'closed');
});

test('the company cannot be played without end, for another visit, or when there is nothing true to write', async () => {
  const [a, b] = [await walk(), await walk()];
  await assert.rejects(a.company.play(b.case_id, a.visit, 'mistake'));
  db.prepare('UPDATE letters SET period_start = NULL WHERE case_id = ?').run(b.case_id);
  assert.deepEqual(b.company.plays(b.now()), ['ignore']);
  await assert.rejects(b.company.play(b.case_id, b.visit, 'looking'), /nothing true/);
  for (let i = 0; i < config.company_plays_per_case; i++) await a.company.play(a.case_id, a.visit, 'ignore');
  await assert.rejects(a.company.play(a.case_id, a.visit, 'ignore'), /played enough/);
});

// Another letter from the same company, as if it came through the door.
let written = 0;
function another(db: Db, visit: string, text: string) {
  const paper = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, pages, added) VALUES ('family', ?, ?, 'again.jpg', 1, 'done', 'demand', 1, 0)").run(visit, `again ${++written}`).lastInsertRowid);
  db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?, 1, 0, ?, ?)').run(paper, text.length, text);
  return paper;
}

test('second-letter-same-case: when they write again it is kept with the earlier letter and looked into by itself', async () => {
  const w = await walk();
  const text = letterText('pinefield').replace(/Brindlemoth Accounts/g, 'Wexcombe Recovery');
  const count = () => (db.prepare('SELECT count(*) AS n FROM cases WHERE visit_id = ?').get(w.visit) as { n: number }).n;

  // While we wait, the new one is a case of its own. The next letter of ours about the earlier one speaks of it.
  const second = openLetter(db, another(db, w.visit, text), w.visit).case_id;
  assert.notEqual(second, w.case_id);
  assert.deepEqual([count(), w.now().state, toRead(db, w.now()), toRead(db, getCase(db, second, w.visit)!)], [2, 'waiting', false, true]);
  assert.equal(w.view().newer!.case_id, second);
  await w.later();
  assert.match(w.view().reply.body, new RegExp(`and have had no answer\\. You wrote again on ${today()}\\. This is still about your earlier letter\\. .* nothing is owed for January to March 2010\\. Carol`));
  await w.yes();

  // Once the earlier one is settled, it stays settled, and a third letter is looked into like any other.
  await w.company.play(w.case_id, w.visit, 'mistake');
  await w.room.poll();
  assert.equal(w.now().state, 'closed');
  const third = openLetter(db, another(db, w.visit, text.replace('2 December', '20 December')), w.visit).case_id;
  const top = caseView(db, getCase(db, third, w.visit)!);
  assert.deepEqual([count(), w.now().state, toRead(db, w.now()), top.earlier.map((l) => l.case_id)], [3, 'closed', false, [second, w.case_id]]);
  assert.ok(log(third).includes('they wrote again, kept with the earlier letter, account …17'));
});

test('a letter is only put with another by itself when company and account are both printed and fit one case', async () => {
  const w = await walk({ go: false });
  const text = letterText('pinefield');
  const other = (words: string) => openLetter(db, another(db, w.visit, words), w.visit).case_id;
  assert.notEqual(other(text.replaceAll('PF-20417', 'PF-20418')), w.case_id);
  assert.notEqual(other(text.replaceAll('Pinefield Health Club', 'Oakridge Sports')), w.case_id);
  const elsewhere = startVisit();
  assert.notEqual(openLetter(db, another(db, elsewhere, text), elsewhere).case_id, w.case_id);
});

test('two letters she says belong together are kept together, each with its own answer, and never one that has been answered', async () => {
  const w = await walk({ go: false });
  const second = openLetter(db, another(db, w.visit, 'Pinefield Health Club. Final notice.'), w.visit).case_id;
  assert.notEqual(second, w.case_id);
  const row = () => getCase(db, second, w.visit)!;
  assert.equal(mightBelong(db, row()), null);
  db.prepare("UPDATE cases SET company = 'Pinefield Health Club' WHERE id = ?").run(second);
  assert.deepEqual(mightBelong(db, row())?.case_id, w.case_id);
  assert.equal(mightBelong(db, w.now()), null);
  db.prepare("UPDATE cases SET account = 'PF-99999' WHERE id = ?").run(second);
  assert.equal(mightBelong(db, row()), null);

  assert.throws(() => joinCases(db, w.case_id, second, w.visit), /cannot be put together/);
  assert.throws(() => joinCases(db, second, w.case_id, startVisit()), /no such case/);
  const before = w.view();
  assert.equal(joinCases(db, second, w.case_id, w.visit), second);
  assert.deepEqual([w.now().state, w.view().words, w.view().newer!.case_id], ['judged', before.words, second]);
  assert.deepEqual([caseView(db, row()).earlier.map((l) => [l.case_id, l.answer]), toRead(db, row())], [[[w.case_id, 'not_owed']], true]);
  assert.throws(() => joinCases(db, second, w.case_id, w.visit), /cannot be put together/);
  assert.equal(mightBelong(db, row()), null, 'she is not asked twice');

  const sent = await walk();
  const older = openLetter(db, another(db, sent.visit, 'nothing much'), sent.visit).case_id;
  assert.throws(() => joinCases(db, sent.case_id, older, sent.visit), /cannot be put together/);
});

test('they write again under a new name and a new number, and she is asked whether it is the same matter', async () => {
  const w = await walk({ go: false });
  const spaces = new Map<string, { sha256: string; text: string }[]>();
  let score = 0.6;
  const meaning = {
    put: async (space: string, some: { sha256: string; text: string }[]) => void spaces.set(space, [...(spaces.get(space) ?? []), ...some]),
    near: async (space: string) => [(spaces.get(space) ?? []).map(({ sha256 }) => ({ sha256, page: 1, char_start: 0, char_end: 1, score }))],
  } as unknown as Meaning;
  await placeLetters(db, meaning);
  const water = openLetter(db, another(db, w.visit, 'Tarnbeck Water. $44.10 is due.'), w.visit).case_id;
  const paper = another(db, w.visit, 'Ashcombe Recovery Partners. Your old gym owes us $112.00.');
  const { case_id } = openLetter(db, paper, w.visit);
  const says = (more: object) => {
    const l = { company: 'Ashcombe Recovery Partners', account: 'ARP-55102', amount: '112.00', from: '2010-01-01', to: '2010-03-31', ...more };
    db.prepare('UPDATE cases SET company = ?, account = ? WHERE id = ?').run(l.company, l.account, case_id);
    db.prepare('UPDATE letters SET amount = ?, period_start = ?, period_end = ? WHERE case_id = ?').run(l.amount, l.from, l.to, case_id);
    return mightBelong(db, getCase(db, case_id, w.visit)!)?.case_id;
  };
  score = 0.4;
  await likenLetter(db, meaning, case_id, paper);
  assert.equal(says({}), undefined);
  score = 0.6;
  await likenLetter(db, meaning, case_id, paper);
  assert.equal(says({}), w.case_id);
  assert.equal(says({ from: null, to: null }), undefined, 'reading alike is not enough');
  assert.equal(says({ from: null, to: null, amount: '89.00' }), w.case_id);
  assert.equal(says({ from: '2015-01-01', to: '2015-03-31' }), undefined);
  assert.equal(says({ company: 'Pinefield Health Club', account: 'PF-99999' }), undefined, 'one company, two numbers, two matters');
  db.prepare('INSERT INTO alike(case_id, other_id, score) VALUES (?, ?, 0.9)').run(case_id, water);
  assert.equal(says({}), w.case_id, 'one that only reads alike does not come first');
  // It is kept apart from his papers, and nobody else's letters are looked at.
  assert.ok([...spaces.keys()].every((s) => s.endsWith('-letters')));
  const v = startVisit();
  const theirs = another(db, v, 'Ashcombe Recovery Partners. Your old gym owes us $112.00. Again.');
  await likenLetter(db, meaning, openLetter(db, theirs, v).case_id, theirs);
  assert.equal(db.prepare('SELECT count(*) AS n FROM alike').get()!.n, 2);
  assert.equal(joinCases(db, case_id, w.case_id, w.visit), case_id);
  assert.equal(says({}), undefined, 'she has told us, and is not asked again');
});

test('a case is never closed or sent by the daily job', () => {
  const v = startVisit();
  const id = Number(db.prepare("INSERT INTO cases(archive_id, visit_id, state, opened) VALUES ('family', ?, 'chase_ready', 0)").run(v).lastInsertRowid);
  for (const event of ['approve_mail', 'approve_print', 'dealt_with', 'posted_it', 'mail_accepted'] as const) assert.throws(() => moveCase(db, id, v, event as any, 'daily'), event);
});

test('they replied but did not answer: she can have the next letter at once, it waits for a yes of its own, and after three she is told what to check', async () => {
  const w = await walk();
  assert.equal(nextStep(db, w.now()), null, 'silence has nothing to answer');
  await assert.rejects(writeNow(db, house.ask, w.now()), WrongState);
  for (const kind of ['first', 'second']) {
    await w.company.play(w.case_id, w.visit, 'looking');
    await w.room.poll(w.case_id);
    assert.equal(nextStep(db, w.now()), 'write', kind);
    assert.equal(await writeNow(db, house.ask, w.now()), 'chase_ready');
    assert.match(w.view().reply!.body, /We wrote to you on .* on account PF-20417/);
    await assert.rejects(w.post.send(w.view().reply!.id, w.visit), undefined, 'nothing goes by itself');
    assert.equal(await w.yes(), 'waiting');
    assert.equal(nextStep(db, w.now()), null, 'the new letter has no answer yet');
  }
  await w.company.play(w.case_id, w.visit, 'looking');
  await w.room.poll(w.case_id);
  assert.equal(nextStep(db, w.now()), 'check');
  await assert.rejects(writeNow(db, house.ask, w.now()), WrongState);
  assert.ok(!log(w.case_id).some((l) => /live test/.test(l)));
});
