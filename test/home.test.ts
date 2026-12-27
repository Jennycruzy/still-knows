import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { getCase, moveCase, moves, openCase, WrongState, type CaseState, type Move } from '../src/home/cases.ts';
import { FAMILY, logLine, openDb, type Db } from '../src/home/db.ts';
import { clearOldVisits, deleteVisit, papersFolder } from '../src/home/visits.ts';

const fresh = () => mkdtempSync(join(tmpdir(), 'home-'));
const VISIT = 'v'.repeat(43);
const OTHER = 'o'.repeat(43);

function addVisit(db: Db, id: string, expires = Date.now() + 60_000) {
  db.prepare("INSERT INTO archives(id, kind, created, expires) VALUES (?, 'visit', 0, ?)").run(id, expires);
}

test('the database builds itself on an empty disk, and again changes nothing', () => {
  const dir = join(fresh(), 'deep', 'er');
  openDb(dir).close();
  const db = openDb(dir);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
  for (const t of ['archives', 'papers', 'chunks', 'chunks_fts', 'cases', 'letters', 'proposals', 'doubts', 'checks', 'replies', 'approvals', 'tokens', 'coverage', 'messages', 'notes', 'came_by_box', 'jobs', 'log']) assert.ok(tables.includes(t), t);
});

function fillVisit(db: Db, dir: string, visit: string, marker: string) {
  addVisit(db, visit);
  const paper = Number(db.prepare("INSERT INTO papers(archive_id, visit_id, sha256, name, bytes, state, role, added) VALUES (?, ?, ?, ?, 1, 'done', 'paper', 0)").run(visit, visit, marker, marker).lastInsertRowid);
  db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, text) VALUES (?, 1, 0, 9, ?)').run(paper, `${marker} words`);
  const id = openCase(db, visit, visit);
  const letter = Number(db.prepare('INSERT INTO letters(case_id, visit_id, sender, paper_id, received) VALUES (?, ?, ?, ?, 0)').run(id, visit, marker, paper).lastInsertRowid);
  const proposal = Number(db.prepare("INSERT INTO proposals(letter_id, answer, quote) VALUES (?, 'cant_tell', ?)").run(letter, marker).lastInsertRowid);
  db.prepare("INSERT INTO doubts(proposal_id, doubt, why) VALUES (?, 'yes', ?)").run(proposal, marker);
  db.prepare("INSERT INTO checks(proposal_id, check_id, passed, detail, at) VALUES (?, 'letter_read', 0, ?, 0)").run(proposal, marker);
  const reply = Number(db.prepare("INSERT INTO replies(case_id, kind, body, how, full_hash, drafted) VALUES (?, 'first', ?, 'print', 'h', 0)").run(id, marker).lastInsertRowid);
  db.prepare("INSERT INTO approvals(reply_id, full_hash, token_hash, at) VALUES (?, 'h', ?, 0)").run(reply, marker);
  db.prepare("INSERT INTO messages(case_id, reply_id, direction, body) VALUES (?, ?, 'in', ?)").run(id, reply, marker);
  db.prepare('INSERT INTO notes(case_id, last_hash) VALUES (?, ?)').run(id, marker);
  db.prepare('INSERT INTO coverage(archive_id, visit_id, last_date, paper_id) VALUES (?, ?, ?, ?)').run(visit, visit, marker, paper);
  logLine(db, { case_id: id, kind: 'search', text: marker, public: false });
  mkdirSync(papersFolder(dir, visit), { recursive: true });
  writeFileSync(join(papersFolder(dir, visit), marker), marker);
  return id;
}

test('after a visit is deleted, nothing on disk or in the database holds its words', () => {
  const dir = fresh();
  const db = openDb(dir);
  const marker = 'ZQMARKERWORDZQ';
  fillVisit(db, dir, VISIT, marker);
  const other = fillVisit(db, dir, OTHER, 'someoneelse');
  assert.equal(db.prepare('SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?').get(marker)!.n, 1);

  deleteVisit(db, dir, VISIT);

  assert.equal(db.prepare('SELECT count(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?').get(marker)!.n, 0);
  assert.ok(!existsSync(papersFolder(dir, VISIT)));
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.ok(!readFileSync(join(file.parentPath, file.name)).toString('latin1').toLowerCase().includes(marker.toLowerCase()), file.name);
  }
  assert.ok(getCase(db, other, OTHER));
});

test('the family papers cannot be deleted as if they were a visit', () => {
  const dir = fresh();
  const db = openDb(dir);
  assert.throws(() => deleteVisit(db, dir, FAMILY));
  assert.throws(() => deleteVisit(db, dir, '../../etc'));
});

test('only visits whose time is up are cleared', () => {
  const dir = fresh();
  const db = openDb(dir);
  addVisit(db, VISIT, Date.now() - 1);
  addVisit(db, OTHER);
  assert.equal(clearOldVisits(db, dir), 1);
  assert.deepEqual((db.prepare('SELECT id FROM archives ORDER BY id').all() as { id: string }[]).map((r) => r.id), [FAMILY, OTHER]);
});

test('log lines cannot be edited', () => {
  const db = openDb(fresh());
  logLine(db, { kind: 'wake', text: 'Woke up', public: true });
  assert.throws(() => db.exec("UPDATE log SET text = 'something else'"), /never edited/);
});

const STATES: CaseState[] = ['new', 'digging', 'stuck', 'judged', 'to_print', 'approved_not_sent', 'waiting', 'chase_ready', 'needs_you', 'closed'];

function caseIn(db: Db, state: CaseState) {
  const id = openCase(db, FAMILY, VISIT);
  db.prepare('UPDATE cases SET state = ? WHERE id = ?').run(state, id);
  const letter = Number(db.prepare('INSERT INTO letters(case_id, visit_id, received) VALUES (?, ?, 0)').run(id, VISIT).lastInsertRowid);
  const proposal = Number(db.prepare("INSERT INTO proposals(letter_id, answer) VALUES (?, 'not_owed')").run(letter).lastInsertRowid);
  db.prepare("INSERT INTO checks(proposal_id, check_id, passed, detail, at) VALUES (?, 'letter_read', 1, '', 0)").run(proposal);
  const reply = Number(db.prepare("INSERT INTO replies(case_id, kind, body, how, full_hash, drafted) VALUES (?, 'first', 'x', 'mail', 'h', 0)").run(id).lastInsertRowid);
  db.prepare("INSERT INTO approvals(reply_id, full_hash, token_hash, at) VALUES (?, 'h', 't', 0)").run(reply);
  db.prepare("INSERT INTO messages(case_id, direction, class, quote) VALUES (?, 'in', 'answered', 'Nothing is owed')").run(id);
  return { id, letter, proposal, reply };
}

test('every state and every move: allowed ones work, all others change nothing', () => {
  const db = openDb(fresh());
  addVisit(db, VISIT);
  for (const state of STATES) {
    for (const move of Object.keys(moves) as Move[]) {
      const { id, proposal } = caseIn(db, state);
      const go = () => moveCase(db, id, VISIT, move, moves[move].by[0], { answer: 'not_owed', reason: 'cancelled', proposal_id: proposal });
      if ((moves[move].from as CaseState[]).includes(state)) assert.equal(go(), moves[move].to);
      else {
        const before = getCase(db, id, VISIT);
        assert.throws(go, WrongState);
        assert.deepEqual(getCase(db, id, VISIT), before);
      }
    }
  }
});

test('moves that need something first', () => {
  const db = openDb(fresh());
  addVisit(db, VISIT);
  addVisit(db, OTHER);
  const result = (proposal_id: number, answer: 'not_owed' | 'owed' | 'cant_tell' = 'not_owed') => ({ answer, reason: null, proposal_id });

  const a = caseIn(db, 'digging');
  assert.throws(() => moveCase(db, a.id, OTHER, 'judge', 'code', result(a.proposal)), WrongState);
  assert.throws(() => moveCase(db, a.id, VISIT, 'judge', 'code'), WrongState);
  assert.throws(() => moveCase(db, a.id, VISIT, 'judge', 'code', result(caseIn(db, 'digging').proposal)), WrongState);
  assert.throws(() => moveCase(db, a.id, VISIT, 'judge', 'code', result(a.proposal, 'owed')), WrongState);
  db.prepare('UPDATE checks SET passed = 0 WHERE proposal_id = ?').run(a.proposal);
  assert.throws(() => moveCase(db, a.id, VISIT, 'judge', 'code', result(a.proposal)), WrongState);
  assert.equal(moveCase(db, a.id, VISIT, 'judge', 'code', result(a.proposal, 'cant_tell')), 'judged');

  const b = caseIn(db, 'approved_not_sent');
  db.prepare("UPDATE replies SET full_hash = 'changed' WHERE id = ?").run(b.reply);
  assert.throws(() => moveCase(db, b.id, VISIT, 'mail_accepted', 'code'), WrongState);

  const c = caseIn(db, 'waiting');
  db.prepare('UPDATE messages SET quote = NULL WHERE case_id = ?').run(c.id);
  assert.throws(() => moveCase(db, c.id, VISIT, 'company_answered', 'code'), WrongState);

  const d = caseIn(db, 'judged');
  assert.throws(() => moveCase(db, d.id, VISIT, 'approve_mail', 'daily'), WrongState);
  db.prepare('DELETE FROM approvals WHERE reply_id = ?').run(d.reply);
  assert.throws(() => moveCase(db, d.id, VISIT, 'approve_mail', 'her'), WrongState);
});
