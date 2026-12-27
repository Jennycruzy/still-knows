import { FAMILY, inOneGo, type Db } from './db.ts';

export type CaseState = 'new' | 'digging' | 'stuck' | 'judged' | 'to_print' | 'approved_not_sent' | 'waiting' | 'chase_ready' | 'needs_you' | 'closed';
export type Answer = 'not_owed' | 'owed' | 'cant_tell';
export type Reason = 'cancelled' | 'paid' | 'not_his' | 'company_cleared';

export type CaseRow = {
  id: number; archive_id: string; visit_id: string; company: string | null; account: string | null;
  state: CaseState; answer: Answer | null; reason: Reason | null; opened: number; clock_shift_days: number;
  closed: number | null; case_address: string | null; box_folder: string | null;
};

export type By = 'her' | 'code' | 'daily';

// What happened, which states it may happen in, and who may cause it. Anything not listed here cannot happen.
export const moves = {
  dig: { from: ['new', 'stuck'], to: 'digging', by: ['her'] },
  stop: { from: ['digging'], to: 'new', by: ['her'] },
  cut_short: { from: ['digging'], to: 'new', by: ['code'] },
  give_up: { from: ['digging'], to: 'stuck', by: ['code'] },
  judge: { from: ['digging'], to: 'judged', by: ['code'] },
  approve_print: { from: ['judged', 'chase_ready'], to: 'to_print', by: ['her'] },
  approve_mail: { from: ['judged', 'chase_ready'], to: 'approved_not_sent', by: ['her'] },
  approve_again: { from: ['approved_not_sent'], to: 'approved_not_sent', by: ['her'] },
  mail_accepted: { from: ['approved_not_sent'], to: 'waiting', by: ['code', 'daily'] },
  posted_it: { from: ['to_print'], to: 'waiting', by: ['her'] },
  chase_due: { from: ['waiting'], to: 'chase_ready', by: ['daily'] },
  waited_enough: { from: ['waiting', 'chase_ready'], to: 'needs_you', by: ['daily'] },
  company_refused: { from: ['waiting', 'chase_ready'], to: 'needs_you', by: ['code', 'daily'] },
  company_answered: { from: ['waiting', 'chase_ready', 'needs_you'], to: 'closed', by: ['code', 'daily'] },
  dealt_with: { from: ['judged', 'needs_you'], to: 'closed', by: ['her'] },
  new_letter: { from: ['closed', 'judged', 'stuck', 'needs_you'], to: 'digging', by: ['her'] },
} satisfies Record<string, { from: CaseState[]; to: CaseState; by: By[] }>;

export type Move = keyof typeof moves;

export class WrongState extends Error {}

export function getCase(db: Db, id: number, visitId: string): CaseRow | undefined {
  return db.prepare('SELECT * FROM cases WHERE id = ? AND visit_id = ?').get(id, visitId) as CaseRow | undefined;
}

// The lasting pile can be read by anyone and changed by nobody.
export function seeCase(db: Db, id: number, visitId: string): CaseRow | undefined {
  return getCase(db, id, visitId) ?? getCase(db, id, FAMILY);
}

export function listCases(db: Db, visitId: string): CaseRow[] {
  return db.prepare('SELECT * FROM cases WHERE visit_id = ? ORDER BY id DESC').all(visitId) as CaseRow[];
}

export function openCase(db: Db, archiveId: string, visitId: string): number {
  return Number(db.prepare('INSERT INTO cases(archive_id, visit_id, opened) VALUES (?, ?, ?)').run(archiveId, visitId, Date.now()).lastInsertRowid);
}

// A letter that has been read gets a case, whichever way it came. The same letter twice is the same case.
export function openLetter(db: Db, paper_id: number, visitId: string): { case_id: number; again: boolean } {
  return inOneGo(db, () => {
    const had = db.prepare('SELECT case_id FROM letters WHERE paper_id = ? AND visit_id = ?').get(paper_id, visitId) as { case_id: number } | undefined;
    if (had) return { case_id: had.case_id, again: true };
    const case_id = openCase(db, FAMILY, visitId);
    db.prepare('INSERT INTO letters(case_id, visit_id, paper_id, received) VALUES (?,?,?,?)').run(case_id, visitId, paper_id, Date.now());
    return { case_id, again: false };
  });
}

// The only place a case changes state. Every move names the visit, so a wrong id changes nothing.
export function moveCase(db: Db, id: number, visitId: string, move: Move, by: By, result?: { answer: Answer; reason: Reason | null; proposal_id: number }): CaseState {
  return inOneGo(db, () => {
    const row = getCase(db, id, visitId);
    if (!row) throw new WrongState('no such case');
    const { from, to, by: allowed } = moves[move] as { from: CaseState[]; to: CaseState; by: By[] };
    if (!allowed.includes(by)) throw new WrongState(`${move} is not for ${by}`);
    if (!from.includes(row.state)) throw new WrongState(`${move} cannot happen when a case is ${row.state}`);

    if (move === 'judge') {
      const ran = result && (db.prepare(`SELECT count(*) AS n FROM checks c JOIN proposals p ON p.id = c.proposal_id JOIN letters l ON l.id = p.letter_id WHERE p.id = ? AND l.case_id = ?`).get(result.proposal_id, id) as { n: number });
      if (!result || !ran || ran.n === 0) throw new WrongState('no checks were run');
      const { answer: proposed } = db.prepare('SELECT answer FROM proposals WHERE id = ?').get(result.proposal_id) as { answer: Answer };
      if (result.answer !== 'cant_tell') {
        const failed = db.prepare('SELECT count(*) AS n FROM checks WHERE proposal_id = ? AND passed = 0').get(result.proposal_id) as { n: number };
        if (result.answer !== proposed || failed.n > 0) throw new WrongState('an answer can only go down');
      }
      db.prepare('UPDATE cases SET answer = ?, reason = ? WHERE id = ?').run(result.answer, result.reason, id);
    }
    if (['approve_print', 'approve_mail', 'approve_again', 'mail_accepted', 'posted_it'].includes(move)) {
      const yes = db.prepare('SELECT 1 FROM replies r JOIN approvals a ON a.reply_id = r.id AND a.full_hash = r.full_hash WHERE r.case_id = ? AND r.id = (SELECT max(id) FROM replies WHERE case_id = ?)').get(id, id);
      if (!yes) throw new WrongState('nobody said yes to this reply');
    }
    if (move === 'company_answered') {
      const said = db.prepare("SELECT 1 FROM messages WHERE case_id = ? AND direction = 'in' AND class = 'answered' AND quote IS NOT NULL").get(id);
      if (!said) throw new WrongState('the company has not said so');
    }
    db.prepare('UPDATE cases SET state = ?, closed = ? WHERE id = ?').run(to, to === 'closed' ? Date.now() : null, id);
    return to;
  });
}
