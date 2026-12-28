import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { giveToken, sayYes } from '../src/approve/approve.ts';
import { config } from '../src/config.ts';
import { BoxAway, boxAt, BoxRefused, type Box } from '../src/connectors/box.ts';
import { getCase, openCase } from '../src/home/cases.ts';
import { FAMILY, openDb, type Db } from '../src/home/db.ts';
import { herWords, LETTERS_IN, NOTE, NotFamily, OLD_PAPERS, startFamilyCopy } from '../src/home/familycopy.ts';
import { bytesOf, handSample, keepCovered, keepFile, pictureOf, putDown, readWaiting, unchanged } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { saveDraft } from '../src/home/replies.ts';
import { runLetter } from '../src/home/run.ts';
import { searchPapers, type PaperRow } from '../src/home/search.ts';
import { startPost, COMPANY_BOX } from '../src/home/send.ts';
import { localBox } from './box.ts';
import { companyModel, localMail, plainReader, PLAN, sampleModel, wholeHouse } from './desk.ts';
import { visitArchive } from './shelf.ts';

const OURS = "Dad's post";
const WORDS = 'He cancelled this in 2009, before the months they are charging for. Here is his letter.';
const DAY = String.raw`\d{1,2} [A-Z][a-z]+ \d{4}`;

function house(t: TestContext, at?: { db: Db; dataDir: string }) {
  const dataDir = at?.dataDir ?? mkdtempSync(join(tmpdir(), 'copy-'));
  const db = at?.db ?? openDb(dataDir);
  const cloud = localBox();
  t.after(cloud.close);
  const box = boxAt(cloud.url, OURS);
  const copy = startFamilyCopy({ db, dataDir, box });
  const folderOf = (case_id: number) => cloud.things.get(getCase(db, case_id, FAMILY)!.box_folder!)!;
  const filesOf = (case_id: number) => cloud.inside(folderOf(case_id).id);
  const noteOf = (case_id: number) => filesOf(case_id).find((f) => f.name === NOTE)!;
  const log = (open: 0 | 1) => (db.prepare("SELECT text FROM log WHERE kind IN ('note','box','refused','late') AND public = ? ORDER BY id").all(open) as { text: string }[]).map((l) => l.text);
  const uploads = () => cloud.calls.filter((c) => c.startsWith('POST /upload/')).length;
  return { db, dataDir, cloud, box, copy, folderOf, filesOf, noteOf, log, uploads };
}

// A judged letter with its proof, as the dig leaves it. With a visit named, every row of it belongs to that visitor.
function judged(db: Db, dataDir: string, visit = FAMILY, mark = 'gym') {
  const letter = keepFile(db, dataDir, { archive_id: FAMILY, visit_id: visit, folder: 'letters', name: `${mark}.jpg`, bytes: Buffer.from(`photograph of the ${mark} letter`), role: 'demand' }).id;
  const proof = keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: 'Letters', name: 'cancel pinefield.doc', bytes: Buffer.from('his old letter'), role: 'paper' }).id;
  db.prepare("UPDATE papers SET state = 'done', pages = 1 WHERE id IN (?, ?)").run(letter, proof);
  putDown(pictureOf(dataDir, db.prepare('SELECT * FROM papers WHERE id = ?').get(proof) as PaperRow, 1), Buffer.from('picture of his old letter'));
  const case_id = openCase(db, FAMILY, visit);
  db.prepare("UPDATE cases SET state = 'judged', answer = 'not_owed', reason = 'cancelled', company = 'Pinefield Health Club', account = 'PF-20417' WHERE id = ?").run(case_id);
  const l = db.prepare("INSERT INTO letters(case_id, visit_id, sender, creditor, paper_id, amount, account, received) VALUES (?, ?, 'Brindlemoth Accounts', 'Pinefield Health Club', ?, '89.00', 'PF-20417', ?)").run(case_id, visit, letter, Date.parse('2026-12-02T09:00:00Z'));
  const p = db.prepare("INSERT INTO proposals(letter_id, answer, proof_paper_id, pointer) VALUES (?, 'not_owed', ?, ?)").run(l.lastInsertRowid, proof, JSON.stringify({ paper_id: proof, page: 1 }));
  db.prepare("INSERT INTO checks(proposal_id, check_id, passed, detail, at) VALUES (?, 'letter_read', 1, '', 0)").run(p.lastInsertRowid);
  db.prepare("INSERT INTO log(at, case_id, kind, text, public) VALUES (?, ?, 'verdict', ?, 0)").run(Date.parse('2026-12-02T09:05:00Z'), case_id, JSON.stringify({ answer: 'not_owed', reason: 'cancelled', words: WORDS }));
  return { case_id, letter, proof };
}

function sent(db: Db, case_id: number, proof: number, at = Date.parse('2026-12-03T10:00:00Z'), covered?: string) {
  const reply = saveDraft(db, { case_id, kind: 'first', body: 'Walter Pruett cancelled this membership in writing. A copy is attached.', pages: [{ paper_id: proof, page: 1, covered }], send_to: 'accounts@brindlemoth.example' });
  db.prepare('UPDATE replies SET posted_at = ? WHERE id = ?').run(at, reply);
  db.prepare("INSERT INTO messages(case_id, reply_id, direction, remote_id, sender, went_to, received, body) VALUES (?, ?, 'out', 'mail-1', 'walter@still-knows.example', ?, ?, 'x')").run(case_id, reply, COMPANY_BOX, at);
  db.prepare("UPDATE cases SET state = 'waiting' WHERE id = ?").run(case_id);
}

const close = (db: Db, case_id: number) => db.prepare("UPDATE cases SET state = 'closed', closed = ? WHERE id = ?").run(Date.parse('2026-12-20T10:00:00Z'), case_id);

test('a letter dropped in the family folder gets the same answer as on the page, and its whole case is filed there', async (t) => {
  const { db, dataDir, proofId } = await wholeHouse();
  const h = house(t, { db, dataDir });
  assert.deepEqual(await h.copy.takeIn(), { came: 0, letters: [] });
  const ours = h.cloud.named(OURS, '0')!;
  const [lettersIn, oldPapers] = [h.cloud.named(LETTERS_IN, ours.id)!, h.cloud.named(OLD_PAPERS, ours.id)!];
  h.cloud.add(lettersIn.id, 'pinefield.jpg', Buffer.from('her photograph of the letter'));
  h.cloud.add(oldPapers.id, 'shoebox.tif', Buffer.from('a scan from the shoebox'));

  const got = await h.copy.takeIn();
  assert.deepEqual([got.came, got.letters.map((p) => [p.name, p.folder, p.role, p.state, p.visit_id])], [2, [['pinefield.jpg', LETTERS_IN, 'demand', 'waiting', FAMILY]]]);
  const [letter] = got.letters;
  assert.equal(bytesOf(dataDir, letter).toString(), 'her photograph of the letter', 'kept as it came, and not opened here');
  assert.deepEqual({ ...db.prepare("SELECT role, state, visit_id FROM papers WHERE name = 'shoebox.tif' AND folder = ?").get(OLD_PAPERS)! }, { role: 'paper', state: 'waiting', visit_id: FAMILY });
  const again = await h.copy.takeIn();
  assert.deepEqual([again.came, again.letters.map((p) => p.id)], [0, [letter.id]], 'each file once, and a letter with no case yet is handed over again');

  await readWaiting(db, dataDir, plainReader);
  const limits = { steps: 25, spend: 1, seconds: 30 };
  const through = async (visit: string, paper_id: number) => {
    const case_id = openCase(db, FAMILY, visit);
    db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visit, paper_id, Date.now() - 60_000);
    await runLetter({ db, ask: sampleModel(db, proofId, 'pinefield', case_id).ask, case_id, visit_id: visit, unchanged: (p) => unchanged(dataDir, p), limits, now: Date.parse('2026-12-20T12:00:00Z') });
    const { answer, reason } = getCase(db, case_id, visit)!;
    return { case_id, answer, reason, reply: db.prepare('SELECT id, body FROM replies WHERE case_id = ?').get(case_id) as { id: number; body: string } };
  };
  const visit = visitArchive(db);
  const page = await through(visit, handSample(db, dataDir, 'pinefield', visit)!.id);
  const door = await through(FAMILY, letter.id);
  assert.deepEqual([door.answer, door.reason, door.reply.body], [page.answer, page.reason, page.reply.body]);
  assert.equal(door.answer, PLAN.pinefield.answer);
  assert.deepEqual((await h.copy.takeIn()).letters, []);

  // Judged, and the reply still waiting for a yes: the letter, his paper and the note.
  assert.deepEqual(await h.copy.copyCase(door.case_id), { put: 2, you_changed: false });
  assert.match(h.folderOf(door.case_id).name, new RegExp(`^Pinefield Health Club, ${DAY}, case ${door.case_id}$`));
  assert.deepEqual(h.filesOf(door.case_id).map((f) => f.name), [NOTE, 'From his papers, cancel pinefield.doc, page 1.png', 'Their letter.jpg']);
  assert.equal(h.cloud.words(h.cloud.named('Their letter.jpg')!.id), 'her photograph of the letter');
  assert.equal(h.cloud.words(h.cloud.named('From his papers, cancel pinefield.doc, page 1.png')!.id), 'picture of cancel pinefield.doc');
  const note = () => h.cloud.words(h.noteOf(door.case_id).id).split('\n');
  assert.deepEqual(note().slice(0, 3), ['Pinefield Health Club, account PF-20417', 'Write anything you like in this file. I read it, keep your words and never change them.', '']);
  assert.match(note()[3], new RegExp(`^${DAY}: A letter came from Brindlemoth Accounts for Pinefield Health Club\\. It asks for \\$89\\.00 on account PF-20417\\.$`));
  assert.match(note()[4], new RegExp(`^${DAY}: Not owed\\. He cancelled this in 2009`));

  // She says yes, it goes, they answer, and the case closes. Each step is filed as it happens.
  const mail = localMail();
  sayYes(db, door.reply.id, FAMILY, giveToken(db, door.reply.id, FAMILY));
  await startPost({ db, dataDir, mailer: mail.mailer }).send(door.reply.id, FAMILY);
  assert.deepEqual(await h.copy.copyCase(door.case_id), { put: 1, you_changed: false });
  const reply = h.filesOf(door.case_id).find((f) => f.name.startsWith('Reply 1, sent '))!;
  assert.match(h.cloud.words(reply.id), new RegExp(`^Sent to company@still-knows\\.example on ${DAY}\nSubject: About account PF-20417\n\n${door.reply.body.slice(0, 30)}`));
  assert.match(note().at(-2)!, /: The reply went to company@still-knows\.example\.$/);

  mail.write(getCase(db, door.case_id, FAMILY)!.case_address!, 'Sorry, our mistake. Account PF-20417 was cancelled from 30 November 2009. Nothing is owed for January to March 2010.');
  await startMailroom({ db, dataDir, mailer: mail.mailer, ask: companyModel }).poll();
  assert.equal(getCase(db, door.case_id, FAMILY)!.state, 'closed');
  assert.deepEqual(await h.copy.copyCase(door.case_id), { put: 1, you_changed: false });
  assert.match(h.cloud.words(h.filesOf(door.case_id).find((f) => f.name.startsWith('Their answer 1, '))!.id), /^From: company@still-knows\.example\nReceived: .*\n\nSorry, our mistake\./);
  assert.match(note().at(-3)!, /: They wrote back: "Account PF-20417 was cancelled from 30 November 2009\. Nothing is owed for January to March 2010\."$/);
  assert.match(note().at(-2)!, /: This case is closed\. They wrote that nothing is owed\.$/);

  // Two more looks change nothing: no upload, no new version, no new line in the log.
  const before = [h.uploads(), h.log(1).length, h.log(0).length];
  assert.deepEqual(await h.copy.copyCase(door.case_id), { put: 0, you_changed: false });
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 0, you_changed: [] });
  assert.deepEqual([h.uploads(), h.log(1).length, h.log(0).length], before);
  assert.deepEqual(h.filesOf(door.case_id).map((f) => [f.name === NOTE, f.versions.length]).sort(), [[false, 1], [false, 1], [false, 1], [false, 1], [true, 3]]);
  assert.equal(h.cloud.inside(ours.id).length, 3, 'two folders to drop things in, and one case');
});

test('you-changed-kept: her words in a note are read, kept and never written over', async (t) => {
  const h = house(t);
  const { case_id } = judged(h.db, h.dataDir);
  await h.copy.copyCase(case_id);
  const first = h.cloud.words(h.noteOf(case_id).id);
  const papers = () => (h.db.prepare('SELECT count(*) AS n FROM papers').get() as { n: number }).n;
  const had = papers();

  // She writes a line of her own, and takes out one of ours.
  const hers = first.replace(/^.*Not owed\..*\n/m, '') + 'Dad says he gave the gym card back at the desk, to a woman called Zinnia.\n';
  h.cloud.edit(h.noteOf(case_id).id, hers);
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 0, you_changed: [case_id] });
  assert.equal(h.cloud.words(h.noteOf(case_id).id), hers, 'her note is as she left it');
  assert.equal(h.noteOf(case_id).versions.length, 2);
  assert.deepEqual(h.log(1), ['I changed the case note: 4 added, account …17', 'you changed the case note: 1 added, 1 taken out. Your words are kept as a clue for the next look, account …17']);
  assert.equal(h.log(0).at(-1), `you changed:\n+ Dad says he gave the gym card back at the desk, to a woman called Zinnia.\n- 2 December 2026: Not owed. ${WORDS}`);
  assert.deepEqual({ ...h.db.prepare('SELECT last_writer, trying FROM notes WHERE case_id = ?').get(case_id)! }, { last_writer: 'her', trying: null });

  // A clue for the next look, and never one of the papers.
  assert.equal(herWords(h.db, case_id), 'Dad says he gave the gym card back at the desk, to a woman called Zinnia.');
  assert.equal(papers(), had);
  assert.deepEqual(searchPapers(h.db, { archive_id: FAMILY, visit_id: FAMILY }, { words: 'Zinnia' }), []);

  // When something more happens, our line goes after hers. The line she took out is not put back.
  close(h.db, case_id);
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 0, you_changed: [] });
  assert.equal(h.cloud.words(h.noteOf(case_id).id), `${hers}20 December 2026: This case is closed. You said it is dealt with.\n`);
  assert.equal(h.log(1).at(-1), 'I changed the case note: 1 added, account …17');
  assert.equal(herWords(h.db, case_id), 'Dad says he gave the gym card back at the desk, to a woman called Zinnia.');

  const before = [h.uploads(), h.log(1).length];
  await h.copy.copyAll();
  assert.deepEqual([h.uploads(), h.log(1).length], before);
  assert.ok(!h.log(1).some((l) => /Zinnia|20417|Pruett/.test(l)), 'her words and whole numbers stay out of the log anyone may read');
});

test('her note in another shape: saved by an old editor, renamed, too long, or no longer plain text', async (t) => {
  const h = house(t);
  const a = judged(h.db, h.dataDir).case_id;
  await h.copy.copyCase(a);
  const first = h.cloud.words(h.noteOf(a).id);

  // A mark at the start, Windows line ends, and a renamed file and folder: still hers, still found, and our line ends like hers.
  h.cloud.edit(h.noteOf(a).id, `\uFEFF${first.replace(/\n/g, '\r\n')}Ring them on Monday`);
  h.noteOf(a).name = 'Gym note.txt';
  h.folderOf(a).name = 'Gym, sorted';
  close(h.db, a);
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 0, you_changed: [a] });
  assert.equal(herWords(h.db, a), 'Ring them on Monday');
  assert.equal(h.log(1).at(-2), 'you changed the case note: 1 added. Your words are kept as a clue for the next look, account …17');
  const note = h.filesOf(a).find((f) => f.name === 'Gym note.txt')!;
  assert.ok(h.cloud.words(note.id).endsWith('Ring them on Monday\r\n20 December 2026: This case is closed. You said it is dealt with.\r\n'));
  assert.equal(h.cloud.inside(h.cloud.named(OURS, '0')!.id).length, 1, 'no second folder and no second note');
  assert.equal(h.filesOf(a).filter((f) => f.name.endsWith('ote.txt')).length, 1);

  // Not plain text any more: left exactly as it is, said once, and nothing is added to it.
  h.cloud.edit(note.id, Buffer.from([0xff, 0xfe, 0x48, 0x00, 0xd8, 0x00]));
  h.db.prepare("UPDATE cases SET state = 'judged', closed = NULL WHERE id = ?").run(a);
  h.db.prepare("UPDATE cases SET state = 'closed', closed = ? WHERE id = ?").run(Date.parse('2026-12-24T10:00:00Z'), a);
  for (let i = 0; i < 2; i++) await h.copy.copyAll();
  assert.equal(note.versions.length, 4);
  assert.equal(h.log(1).filter((l) => l.startsWith('you changed the case note and I cannot read it now')).length, 1);

  // Far too long: the same.
  h.cloud.edit(note.id, 'x'.repeat(config.note_max_kb * 1024 + 1));
  for (let i = 0; i < 2; i++) await h.copy.copyAll();
  assert.equal(note.versions.length, 5);
  assert.equal(h.log(1).filter((l) => l.startsWith('you changed the case note and I cannot read it now')).length, 2);
  assert.ok(!h.cloud.calls.slice(-4).some((c) => c.endsWith(`/files/${note.id}/content`)), 'and it is not even fetched');
});

test('an edit that lands while we are writing is not written over', async (t) => {
  const h = house(t);
  const { case_id } = judged(h.db, h.dataDir);
  await h.copy.copyCase(case_id);
  const note = h.noteOf(case_id);
  const late = `${h.cloud.words(note.id)}I found his 2009 diary. More tomorrow.\n`;
  close(h.db, case_id);
  h.cloud.how.before = () => h.cloud.edit(note.id, late);
  assert.deepEqual(await h.copy.copyCase(case_id), { put: 0, you_changed: false });
  assert.equal(h.cloud.words(note.id), late, 'Box kept hers and turned ours away');
  assert.equal(h.log(1).length, 1);

  assert.deepEqual(await h.copy.copyCase(case_id), { put: 0, you_changed: true });
  assert.equal(h.cloud.words(note.id), `${late}20 December 2026: This case is closed. You said it is dealt with.\n`);
  assert.deepEqual(h.log(1).slice(1), ['you changed the case note: 1 added. Your words are kept as a clue for the next look, account …17', 'I changed the case note: 1 added, account …17']);
});

test('cut off after every single upload, it still ends with one copy of each thing and knows its own words', async (t) => {
  const h = house(t);
  const { case_id, proof } = judged(h.db, h.dataDir);
  sent(h.db, case_id, proof);
  const untilDone = async () => {
    for (let cuts = 0; ; cuts++) {
      h.cloud.how.cut = true;
      const done = await h.copy.copyCase(case_id).catch((e) => (assert.ok(e instanceof BoxAway), null));
      h.cloud.how.cut = false;
      if (done) return cuts;
    }
  };
  assert.equal(await untilDone(), 4, 'the letter, his paper, the reply and the note were each cut off once');
  assert.deepEqual(h.filesOf(case_id).map((f) => [f.name, f.versions.length]), [
    [NOTE, 1], ['From his papers, cancel pinefield.doc, page 1.png', 1], ['Reply 1, sent 3 December 2026.txt', 1], ['Their letter.jpg', 1],
  ]);
  assert.equal(h.cloud.inside(h.cloud.named(OURS, '0')!.id).length, 1);
  assert.deepEqual(h.log(1), ['I changed the case note: 5 added, account …17']);

  // The same when it is a later line that Box takes without our hearing of it.
  close(h.db, case_id);
  assert.equal(await untilDone(), 1);
  assert.equal(h.noteOf(case_id).versions.length, 2);
  assert.equal(h.cloud.words(h.noteOf(case_id).id).match(/This case is closed/g)!.length, 1);
  assert.deepEqual(h.log(1).slice(1), ['I changed the case note: 1 added, account …17']);
  assert.equal(herWords(h.db, case_id), null);

  // And if she writes on top of a line of ours that we never heard had landed, only her line is called hers.
  h.db.prepare("UPDATE cases SET state = 'judged', closed = NULL WHERE id = ?").run(case_id);
  h.db.prepare("UPDATE cases SET state = 'closed', closed = ? WHERE id = ?").run(Date.parse('2026-12-24T10:00:00Z'), case_id);
  h.cloud.how.cut = true;
  await assert.rejects(h.copy.copyCase(case_id), BoxAway);
  h.cloud.how.cut = false;
  h.cloud.edit(h.noteOf(case_id).id, `${h.cloud.words(h.noteOf(case_id).id)}Thank you\n`);
  assert.deepEqual(await h.copy.copyCase(case_id), { put: 0, you_changed: true });
  assert.deepEqual(h.log(1).slice(2), ['I changed the case note: 1 added, account …17', 'you changed the case note: 1 added. Your words are kept as a clue for the next look, account …17']);
  assert.equal(herWords(h.db, case_id), 'Thank you');
  assert.equal(h.cloud.words(h.noteOf(case_id).id).match(/24 December 2026: This case is closed/g)!.length, 1);
});

test('a page with a line blacked out is filed as the picture that went, and a reminder posted by hand is filed too', async (t) => {
  const h = house(t);
  const { case_id, proof } = judged(h.db, h.dataDir);
  sent(h.db, case_id, proof, undefined, keepCovered(h.dataDir, FAMILY, Buffer.from('his old letter with a line blacked out')));
  const chase = saveDraft(h.db, { case_id, kind: 'chase', body: 'We wrote to you two weeks ago and have had no answer.', pages: [], send_to: null });
  h.db.prepare('UPDATE replies SET posted_at = ? WHERE id = ?').run(Date.parse('2026-12-17T10:00:00Z'), chase);
  assert.deepEqual(await h.copy.copyCase(case_id), { put: 5, you_changed: false });
  const words = (name: string) => h.cloud.words(h.filesOf(case_id).find((f) => f.name === name)!.id);
  assert.equal(words('Reply 1, the copy that went with it.png'), 'his old letter with a line blacked out');
  assert.equal(words('From his papers, cancel pinefield.doc, page 1.png'), 'picture of his old letter');
  assert.equal(words('Reply 1, sent 3 December 2026.txt'), `Sent to ${COMPANY_BOX} on 3 December 2026\nSubject: About account PF-20417\n\nWalter Pruett cancelled this membership in writing. A copy is attached.\n\nWith it went: Reply 1, the copy that went with it.png\n`);
  assert.equal(words('Reminder 2, sent 17 December 2026.txt'), 'Posted by hand on 17 December 2026\n\nWe wrote to you two weeks ago and have had no answer.\n');
  assert.deepEqual(words(NOTE).split('\n').slice(-3), [`3 December 2026: The reply went to ${COMPANY_BOX}.`, '17 December 2026: A reminder was posted by hand.', '']);
});

test("visit-never-to-box: nothing of a visitor's can be copied, by any way in", async (t) => {
  const h = house(t);
  const visit = visitArchive(h.db);
  const theirs = judged(h.db, h.dataDir, visit, 'VISITORSLETTER');
  sent(h.db, theirs.case_id, theirs.proof);
  h.db.prepare("INSERT INTO messages(case_id, direction, remote_id, sender, received, class, quote, body) VALUES (?, 'in', 'in-1', 'a@b.example', 1, 'answered', 'VISITORSQUOTE', 'VISITORSANSWER')").run(theirs.case_id);

  await assert.rejects(h.copy.copyCase(theirs.case_id), NotFamily);
  assert.deepEqual(h.cloud.calls, [], 'Box was not even asked');
  assert.deepEqual(h.log(1), [`refused to copy a visitor's papers to the family folder, case ${theirs.case_id}`]);

  // The morning round passes the visitor's case by and files the family's.
  const ours = judged(h.db, h.dataDir);
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 2, you_changed: [] });
  assert.equal(getCase(h.db, theirs.case_id, visit)!.box_folder, null);

  // A family case that points at a visitor's paper is refused whole, before anything of it goes.
  const mixed = judged(h.db, h.dataDir, FAMILY, 'mixed');
  h.db.prepare('UPDATE letters SET paper_id = ? WHERE case_id = ?').run(theirs.letter, mixed.case_id);
  await assert.rejects(h.copy.copyCase(mixed.case_id), NotFamily);
  assert.deepEqual(await h.copy.copyAll(), { cases: 1, put: 0, you_changed: [] });
  assert.equal(getCase(h.db, mixed.case_id, FAMILY)!.box_folder, null);

  // A case in any archive but the family's is refused too.
  h.db.prepare('UPDATE cases SET archive_id = ? WHERE id = ?').run(visit, ours.case_id);
  await assert.rejects(h.copy.copyCase(ours.case_id), NotFamily);

  const everything = [...h.cloud.things.values()].map((x) => `${x.name}\n${x.versions.map(String).join('\n')}`).join('\n');
  assert.doesNotMatch(everything, /VISITORS/);
  assert.equal(h.cloud.inside(h.cloud.named(OURS, '0')!.id).length, 1);
});

test('the folders she drops things into: each file once, within the limits, and never opened here', async (t) => {
  const h = house(t);
  await h.copy.takeIn();
  const ours = h.cloud.named(OURS, '0')!.id;
  const [lettersIn, oldPapers] = [h.cloud.named(LETTERS_IN, ours)!.id, h.cloud.named(OLD_PAPERS, ours)!.id];
  const fetched = () => h.cloud.calls.filter((c) => c.endsWith('/content') && c.startsWith('GET')).length;

  h.cloud.add(lettersIn, 'nothing in it.jpg', Buffer.alloc(0));
  h.cloud.add(lettersIn, 'far too big.pdf', Buffer.alloc(config.file_mb.family * 1024 * 1024 + 1));
  h.cloud.add(h.cloud.add(lettersIn, 'A folder of hers', null).id, 'deep.jpg', Buffer.from('not looked for'));
  const gas = h.cloud.add(lettersIn, 'gas bill.jpg', Buffer.from('a photograph of the gas bill'));
  h.cloud.add(oldPapers, 'same again.jpg', Buffer.from('a photograph of the gas bill'));
  assert.deepEqual((await h.copy.takeIn()).letters.map((p) => p.name), ['gas bill.jpg']);
  assert.equal(fetched(), 2);
  assert.deepEqual(h.log(1), ['left a letter in the family folder: it is empty or too big', 'a letter came in through the family folder', 'left a letter in the family folder: it is empty or too big']);
  const rows = () => (h.db.prepare('SELECT name, folder, role, state FROM papers ORDER BY id').all() as Record<string, string>[]).map((p) => Object.values(p).join(' | '));
  assert.deepEqual(rows(), [`gas bill.jpg | ${LETTERS_IN} | demand | waiting`], 'the same bytes are one paper, and nothing was opened');

  // A second look fetches nothing. A file she replaces is a new paper.
  await h.copy.takeIn();
  assert.equal(fetched(), 2);
  h.cloud.edit(gas.id, 'a sharper photograph of the gas bill');
  assert.deepEqual((await h.copy.takeIn()).letters.map((p) => p.name), ['gas bill.jpg', 'gas bill.jpg']);
  assert.equal(rows().length, 2);

  // More than one look takes: the rest come the next time. And when Box goes away half way, nothing is taken twice.
  for (let i = 0; i < config.box_files_per_look + 3; i++) h.cloud.add(oldPapers, `shoebox ${String(i).padStart(2, '0')}.tif`, Buffer.from(`scan ${i}`));
  assert.equal((await h.copy.takeIn()).came, config.box_files_per_look);
  let gets = 0;
  const flaky: Box = { ...h.box, get: (file, most) => (++gets === 2 ? Promise.reject(new BoxAway('away')) : h.box.get(file, most)) };
  await assert.rejects(startFamilyCopy({ db: h.db, dataDir: h.dataDir, box: flaky }).takeIn(), BoxAway);
  assert.equal((await h.copy.takeIn()).came, 2);
  assert.equal((await h.copy.takeIn()).came, 0);
  assert.equal(rows().length, 2 + config.box_files_per_look + 3);
  assert.equal(new Set(rows()).size, rows().length - 1);
});

test('when Box is away the cases wait, and one case that cannot go does not hold up the rest', async (t) => {
  const h = house(t);
  assert.deepEqual(await h.copy.copyCase(openCase(h.db, FAMILY, FAMILY)), { put: 0, you_changed: false });
  assert.deepEqual(h.cloud.calls, [], 'a letter with no answer yet has nothing to file');
  const [a, b] = [judged(h.db, h.dataDir, FAMILY, 'gym').case_id, judged(h.db, h.dataDir, FAMILY, 'water').case_id];
  for (const status of [401, 429, 503]) {
    h.cloud.how.next = status;
    await assert.rejects(h.copy.copyAll(), BoxAway);
  }
  assert.deepEqual([getCase(h.db, a, FAMILY)!.box_folder, h.uploads()], [null, 0]);
  assert.deepEqual(await h.copy.copyAll(), { cases: 2, put: 4, you_changed: [] });

  close(h.db, a);
  close(h.db, b);
  const fussy: Box = { ...h.box, list: (folder) => (folder === h.folderOf(a).id ? Promise.reject(new BoxRefused('no')) : h.box.list(folder)) };
  assert.deepEqual(await startFamilyCopy({ db: h.db, dataDir: h.dataDir, box: fussy }).copyAll(), { cases: 1, put: 0, you_changed: [] });
  assert.deepEqual([h.cloud.words(h.noteOf(a).id).includes('closed'), h.cloud.words(h.noteOf(b).id).includes('closed')], [false, true]);
  assert.equal(h.log(1).at(-2), 'could not copy this case to the family folder, account …17');
  assert.deepEqual(await h.copy.copyAll(), { cases: 2, put: 0, you_changed: [] });
  assert.ok(h.cloud.words(h.noteOf(a).id).includes('closed'));

  // A note that is gone from the folder is written again, whole.
  const whole = h.cloud.words(h.noteOf(a).id);
  h.cloud.things.delete(h.noteOf(a).id);
  await h.copy.copyAll();
  assert.equal(h.cloud.words(h.noteOf(a).id), whole);
});
