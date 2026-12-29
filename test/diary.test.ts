import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diary } from '../src/home/diary.ts';
import { openCase } from '../src/home/cases.ts';
import { FAMILY, openDb } from '../src/home/db.ts';
import { deleteVisit } from '../src/home/visits.ts';
import { shelve } from './shelf.ts';
import { tempDir } from './tmp.ts';

Object.assign(globalThis, { document: { documentElement: { dataset: {} } } });
const { diaryWords, wokeToo } = await import('../page/words.js');

const dataDir = tempDir('diary-');
const db = openDb(dataDir);
const visit = 'v'.repeat(43);
db.prepare("INSERT INTO archives(id, kind, created) VALUES (?, 'visit', 1)").run(visit);
const ours = openCase(db, FAMILY, FAMILY);
db.prepare("UPDATE cases SET company = 'Quillfeather Books' WHERE id = ?").run(ours);
const hers = openCase(db, visit, visit);
db.prepare("UPDATE cases SET company = 'Private Clinic' WHERE id = ?").run(hers);

const start = Date.UTC(2026, 0, 5, 13);
const write = (seconds: number, kind: string, text: string, case_id: number | null = null, open = 1) =>
  db.prepare('INSERT INTO log(at, case_id, kind, text, public) VALUES (?, ?, ?, ?, ?)').run(start + seconds * 1000, case_id, kind, text, open);
const jobAt = (seconds: number, exit_code: number, trigger = 'cron') =>
  db.prepare("INSERT INTO jobs(kind, state, started, ended, exit_code, trigger) VALUES ('daily', 'done', ?, ?, ?, ?)").run(start + seconds * 1000, start + (seconds + 3) * 1000, exit_code, trigger);

write(-9000, 'mail', 'a letter was sent on by mail');
write(-7200, 'wake', 'woke after 3 minutes asleep');
jobAt(0, 0);
write(1, 'wake', 'woke after 2 hours asleep');
write(2, 'mail', 'they wrote that nothing is owed, account …02', ours);
write(3, 'wake', 'the daily job ran by its own clock, exit code 0');
write(600, 'mail', 'mail came and woke me after 9 minutes asleep');
write(601, 'mail', 'a letter was sent on by mail');
write(620, 'verdict', 'not_owed, account …02', ours);
write(621, 'note', 'I changed the case note: 4 added, account …02', ours);
write(622, 'why', 'a secret reason', ours, 0);
write(4000, 'wake', 'someone opened the page and woke me after 55 minutes asleep');
write(4010, 'wipe', "cleaned the machine that opened a visitor's file");
write(4011, 'wipe', "cleaned the machine that opened a visitor's file");
write(4020, 'verdict', 'owed, account …77', hers);
write(4021, 'mail', 'reply sent, account …77', hers);
jobAt(4100, 0, 'early');
jobAt(86_400, 1);
jobAt(2 * 86_400, 0);

test('every waking is there with its hour, its reason and what was done, newest first', () => {
  assert.deepEqual(diary(db).map((w) => [(w.at - start) / 1000, w.why, w.slept, w.did.map((d) => [d.what, d.times])]), [
    [172_800, 'job', null, []],
    [86_400, 'job', null, []],
    [4000, 'visitor', '55 minutes', [['wiped', 2], ['visitor_letter', 1]]],
    [600, 'mail', '9 minutes', [['came_by_mail', 1], ['verdict', 1], ['note', 1]]],
    [0, 'job', '2 hours', [['settled', 1]]],
    [-7200, null, '3 minutes', []],
  ]);
});

test('it is told in plain words', () => {
  const [quiet, failed, visitor, mail, job] = diary(db).map(diaryWords);
  assert.deepEqual(quiet, { head: 'Its daily job started.', did: ['Looked for answers to the letters it sent. Nothing had to be done.'] });
  assert.deepEqual(failed.did, ['One part of the job did not finish.']);
  assert.deepEqual(visitor, { head: 'Woke after 55 minutes asleep. Someone opened the page.', did: ["Wiped the reader after it opened a visitor's file, 2 times.", 'Looked into a letter for a visitor.'] });
  assert.deepEqual(mail, { head: 'Woke after 9 minutes asleep. Mail came.', did: ['Found a letter sent on by mail.', 'Looked into the letter from Quillfeather Books: not owed.', 'Kept the case note on Quillfeather Books up to date in the family folder.'] });
  assert.deepEqual(job.did, ['Quillfeather Books wrote that nothing is owed.']);
  assert.deepEqual([wokeToo(1), wokeToo(14)], ['It woke one other time that day.', 'It woke 14 other times that day.']);
});

test("nothing of a visitor is in it, no account and no private line, and a visitor's letter goes with the visit", () => {
  assert.doesNotMatch(JSON.stringify(diary(db)), /Private Clinic|…|account|secret|@/);
  deleteVisit(db, dataDir, visit);
  assert.deepEqual(diary(db)[2].did.map((d) => d.what), ['wiped']);
});

test('a letter whose case holds no company is told by who sent it, without the address', () => {
  const nameless = openCase(db, FAMILY, FAMILY);
  const at = 3 * 86_400;
  write(at, 'wake', 'woke after 5 minutes asleep');
  write(at + 1, 'verdict', 'cant_tell, account …21', nameless);
  write(at + 2, 'note', 'I wrote the case note, account …21', nameless);
  assert.match(diaryWords(diary(db)[0]).did.join(' '), /^Looked into the letter from a company that gave no name: can't tell\. Kept the case note on a company that gave no name/);
  const paper = shelve(db, { name: 'came.jpg', text: 'A letter', role: 'demand' });
  db.prepare("INSERT INTO letters(case_id, visit_id, paper_id, sender, received) VALUES (?, ?, ?, 'Dunmarrow Legal Services, 9 Quay Street', 0)").run(nameless, FAMILY, paper);
  assert.equal(diary(db)[0].did[0].company, 'Dunmarrow Legal Services');
});
