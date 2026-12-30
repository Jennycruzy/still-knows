import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

// Walter's shared papers and the lasting pile of cases both belong to this one archive.
export const FAMILY = 'family';

const STATES = `'new','digging','stuck','judged','to_print','approved_not_sent','waiting','chase_ready','needs_you','closed'`;
const ANSWERS = `'not_owed','owed','cant_tell'`;
const REASONS = `'cancelled','paid','not_his','company_cleared'`;

// Each entry runs once, in order. Never change one that has shipped; add another.
const MIGRATIONS = [
  `
  CREATE TABLE archives (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('family','visit')),
    created INTEGER NOT NULL,
    expires INTEGER
  ) STRICT;

  CREATE TABLE papers (
    id INTEGER PRIMARY KEY,
    archive_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    visit_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    sha256 TEXT NOT NULL,
    name TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('waiting','reading','done','locked','unopened','sound_waiting')),
    how TEXT CHECK (how IN ('text','converted','ocr','speech','salvaged')),
    doc_date TEXT,
    role TEXT NOT NULL CHECK (role IN ('paper','demand','reply','company_message')),
    pages INTEGER NOT NULL DEFAULT 0,
    added INTEGER NOT NULL,
    UNIQUE (archive_id, visit_id, sha256)
  ) STRICT;

  CREATE TABLE chunks (
    id INTEGER PRIMARY KEY,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page INTEGER, char_start INTEGER, char_end INTEGER,
    box TEXT,
    ms_start INTEGER, ms_end INTEGER,
    text TEXT NOT NULL
  ) STRICT;
  CREATE INDEX chunks_paper ON chunks(paper_id);

  CREATE VIRTUAL TABLE chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='porter unicode61');
  CREATE TRIGGER chunks_in AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER chunks_out AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;

  CREATE TABLE cases (
    id INTEGER PRIMARY KEY,
    archive_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    visit_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    company TEXT, account TEXT,
    state TEXT NOT NULL DEFAULT 'new' CHECK (state IN (${STATES})),
    answer TEXT CHECK (answer IN (${ANSWERS})),
    reason TEXT CHECK (reason IN (${REASONS})),
    opened INTEGER NOT NULL,
    clock_shift_days INTEGER NOT NULL DEFAULT 0,
    closed INTEGER,
    case_address TEXT UNIQUE,
    box_folder TEXT
  ) STRICT;
  CREATE INDEX cases_visit ON cases(visit_id);

  CREATE TABLE letters (
    id INTEGER PRIMARY KEY,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    visit_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    sender TEXT, creditor TEXT,
    paper_id INTEGER REFERENCES papers(id) ON DELETE CASCADE,
    amount TEXT, account TEXT, period_start TEXT, period_end TEXT,
    received INTEGER NOT NULL,
    name TEXT, letter_date TEXT, printed_email TEXT
  ) STRICT;

  CREATE TABLE proposals (
    id INTEGER PRIMARY KEY,
    letter_id INTEGER NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
    answer TEXT NOT NULL CHECK (answer IN (${ANSWERS})),
    reason TEXT CHECK (reason IN (${REASONS})),
    proof_paper_id INTEGER, pointer TEXT, quote TEXT,
    proof2_paper_id INTEGER, pointer2 TEXT, quote2 TEXT,
    ruled_out TEXT CHECK (ruled_out IN (${REASONS},'owed')),
    clues TEXT NOT NULL DEFAULT '[]',
    what_to_check TEXT NOT NULL DEFAULT '',
    model TEXT, steps INTEGER, cost REAL, seconds REAL
  ) STRICT;

  CREATE TABLE doubts (
    id INTEGER PRIMARY KEY,
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    author TEXT, author2 TEXT, period_start TEXT, period_end TEXT, end_date TEXT,
    doubt TEXT NOT NULL CHECK (doubt IN ('yes','no')),
    paper_id INTEGER, why TEXT,
    papers_given TEXT NOT NULL DEFAULT '[]',
    model TEXT, cost REAL, seconds REAL
  ) STRICT;

  CREATE TABLE checks (
    id INTEGER PRIMARY KEY,
    proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
    check_id TEXT NOT NULL,
    passed INTEGER NOT NULL CHECK (passed IN (0,1)),
    detail TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE replies (
    id INTEGER PRIMARY KEY,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('first','chase')),
    body TEXT NOT NULL,
    attached_pages TEXT NOT NULL DEFAULT '[]',
    send_to TEXT,
    how TEXT NOT NULL CHECK (how IN ('mail','print')),
    full_hash TEXT NOT NULL,
    drafted INTEGER NOT NULL,
    posted_at INTEGER
  ) STRICT;

  CREATE TABLE approvals (
    id INTEGER PRIMARY KEY,
    reply_id INTEGER NOT NULL REFERENCES replies(id) ON DELETE CASCADE,
    full_hash TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    at INTEGER NOT NULL,
    UNIQUE (reply_id, full_hash)
  ) STRICT;

  CREATE TABLE coverage (
    archive_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    visit_id TEXT REFERENCES archives(id) ON DELETE CASCADE,
    company TEXT,
    last_date TEXT NOT NULL,
    paper_id INTEGER REFERENCES papers(id) ON DELETE CASCADE
  ) STRICT;
  CREATE UNIQUE INDEX coverage_one ON coverage(archive_id, ifnull(visit_id,''), ifnull(company,''));

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    reply_id INTEGER REFERENCES replies(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('in','out')),
    remote_id TEXT, sender TEXT, received INTEGER,
    class TEXT CHECK (class IN ('answered','refused','stalling','automatic')),
    quote TEXT, body TEXT
  ) STRICT;
  CREATE UNIQUE INDEX messages_once ON messages(reply_id) WHERE direction = 'out';
  CREATE UNIQUE INDEX messages_remote ON messages(case_id, remote_id) WHERE remote_id IS NOT NULL;

  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    box_file_id TEXT, last_hash TEXT, last_writer TEXT
  ) STRICT;

  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    state TEXT NOT NULL,
    started INTEGER NOT NULL, ended INTEGER, exit_code INTEGER,
    trigger TEXT NOT NULL CHECK (trigger IN ('cron','early','page'))
  ) STRICT;

  CREATE TABLE log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    public INTEGER NOT NULL CHECK (public IN (0,1))
  ) STRICT;
  CREATE INDEX log_case ON log(case_id);
  CREATE TRIGGER log_is_final BEFORE UPDATE ON log BEGIN SELECT RAISE(ABORT, 'log lines are never edited'); END;
  `,
  `ALTER TABLE messages ADD COLUMN paper_id INTEGER REFERENCES papers(id) ON DELETE SET NULL;`,
  `
  ALTER TABLE papers ADD COLUMN folder TEXT NOT NULL DEFAULT '';
  CREATE TABLE pages (
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    lines TEXT NOT NULL,
    picture INTEGER NOT NULL CHECK (picture IN (0,1)),
    PRIMARY KEY (paper_id, page)
  ) STRICT;
  CREATE TABLE recordings (sample TEXT PRIMARY KEY, run_at INTEGER NOT NULL, case_id INTEGER NOT NULL, said TEXT NOT NULL) STRICT;
  `,
  `
  CREATE TABLE tokens (
    id INTEGER PRIMARY KEY,
    reply_id INTEGER NOT NULL REFERENCES replies(id) ON DELETE CASCADE,
    full_hash TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE
  ) STRICT;
  `,
  `ALTER TABLE messages ADD COLUMN went_to TEXT;`,
  `CREATE TABLE placed (paper_id INTEGER PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE, at INTEGER NOT NULL) STRICT;`,
  `
  ALTER TABLE notes ADD COLUMN text TEXT;
  ALTER TABLE notes ADD COLUMN ours TEXT NOT NULL DEFAULT '';
  ALTER TABLE notes ADD COLUMN trying TEXT;
  CREATE UNIQUE INDEX notes_case ON notes(case_id);
  CREATE TABLE came_by_box (
    box_file_id TEXT NOT NULL,
    sha1 TEXT NOT NULL,
    paper_id INTEGER REFERENCES papers(id) ON DELETE SET NULL,
    PRIMARY KEY (box_file_id, sha1)
  ) STRICT;
  `,
  `
  ALTER TABLE replies ADD COLUMN posted_shift_days INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE jobs ADD COLUMN case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE;
  `,
  // What a line says can never change. Which case it hangs on can, when two letters are put together.
  `
  DROP TRIGGER log_is_final;
  CREATE TRIGGER log_is_final BEFORE UPDATE OF id, at, kind, text, public ON log BEGIN SELECT RAISE(ABORT, 'log lines are never edited'); END;
  `,
  `
  CREATE TABLE came_by_mail (
    mail_id TEXT NOT NULL,
    part TEXT NOT NULL,
    paper_id INTEGER REFERENCES papers(id) ON DELETE SET NULL,
    PRIMARY KEY (mail_id, part)
  ) STRICT;
  `,
  `
  CREATE TABLE alike (
    case_id INTEGER PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
    other_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE
  ) STRICT;
  `,
  `
  DROP TABLE alike;
  CREATE TABLE alike (
    case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    other_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    score REAL NOT NULL,
    PRIMARY KEY (case_id, other_id)
  ) STRICT;
  `,
  `
  CREATE TABLE keepsakes (
    case_id INTEGER PRIMARY KEY REFERENCES cases(id) ON DELETE CASCADE,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE
  ) STRICT;
  `,
  // One letter, one case, one answer. Letters about the same matter carry the number of the first of them.
  `
  ALTER TABLE cases ADD COLUMN matter INTEGER;
  CREATE INDEX cases_matter ON cases(matter);
  CREATE UNIQUE INDEX letters_case ON letters(case_id);
  `,
  // What the model put into another language, sentence by sentence. It goes when the visit goes.
  `
  CREATE TABLE turned (
    archive_id TEXT NOT NULL REFERENCES archives(id) ON DELETE CASCADE,
    lang TEXT NOT NULL, english TEXT NOT NULL, words TEXT NOT NULL,
    PRIMARY KEY (archive_id, lang, english)
  ) STRICT;
  `,
];

export function openDb(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'home.sqlite'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;');
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    inOneGo(db, () => db.exec(`${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1};`));
  }
  db.prepare("INSERT OR IGNORE INTO archives(id, kind, created) VALUES (?, 'family', ?)").run(FAMILY, Date.now());
  return db;
}

// All of it happens or none of it. Inside another one it simply joins in.
export function inOneGo<T>(db: Db, work: () => T): T {
  if (db.isTransaction) return work();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// A visitor's own letter is told of in these words only, whatever the caller wrote.
const OWN_LINES: Record<string, string> = {
  letter: 'another letter came', paper: 'opened a paper', again: 'looking again, with more papers', wake: 'looked at again', chase: 'the wait is over', mail: 'a message was kept', play: 'the company was played',
  stuck: 'could not finish', late: 'waiting', refused: 'refused a request', away: 'the search by meaning did not answer', note: 'a note was read',
};
const IN_WORDS: Record<string, string> = { not_owed: 'not owed', owed: 'owed', cant_tell: "can't tell" };

// The words of this letter are a visitor's. A trick is looked into among Walter's papers, and even so its letter lies with the visit.
export const isVisitors = (db: Db, case_id: number) => !!db.prepare(`SELECT 1 FROM cases c WHERE c.id = ? AND (c.archive_id != '${FAMILY}'
  OR EXISTS (SELECT 1 FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = c.id AND p.archive_id != '${FAMILY}'))`).get(case_id);

function ownLine(db: Db, case_id: number, kind: string, text: string): string | null {
  if (!isVisitors(db, case_id)) return null;
  const [, check, how] = (kind === 'check' && /^(\w+) (passed|failed)\b/.exec(text)) || [];
  const answer = kind === 'verdict' ? IN_WORDS[/^\w+/.exec(text)?.[0] ?? ''] : undefined;
  return `Visitor letter ${case_id}: ${check ? `${check} ${how}` : answer ?? OWN_LINES[kind] ?? 'one step more'}`;
}

// A public line holds only words we chose. Callers never pass file text, addresses or whole account numbers.
export function logLine(db: Db, line: { case_id?: number | null; kind: string; text: string; public: boolean }): number {
  const text = (line.public && line.case_id && ownLine(db, line.case_id, line.kind, line.text)) || line.text;
  const done = db.prepare('INSERT INTO log(at, case_id, kind, text, public) VALUES (?, ?, ?, ?, ?)').run(Date.now(), line.case_id ?? null, line.kind, text, line.public ? 1 : 0);
  return Number(done.lastInsertRowid);
}
