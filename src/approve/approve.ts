import { createHash, randomBytes } from 'node:crypto';
import { moveCase, WrongState, type CaseState } from '../home/cases.ts';
import { inOneGo, type Db } from '../home/db.ts';
import { hashOf, isOpen, replyOf } from '../home/replies.ts';

// Her yes. Nothing leaves without a row written here, and only a token given to her own page can write one.

const TOKENS_KEPT = 5;
const sha = (token: string) => createHash('sha256').update(token).digest('hex');

// One token for the reply as it stands now. Only its hash is kept.
export function giveToken(db: Db, reply_id: number, visit_id: string): string | null {
  const reply = replyOf(db, reply_id, visit_id);
  if (!reply || !isOpen(db, reply)) return null;
  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO tokens(reply_id, full_hash, token_hash) VALUES (?,?,?)').run(reply_id, hashOf(reply), sha(token));
  db.prepare('DELETE FROM tokens WHERE reply_id = ? AND id NOT IN (SELECT id FROM tokens WHERE reply_id = ? ORDER BY id DESC LIMIT ?)').run(reply_id, reply_id, TOKENS_KEPT);
  return token;
}

export const goodToken = (db: Db, reply_id: number, token: unknown, full_hash: string) =>
  typeof token === 'string' && !!db.prepare('SELECT 1 FROM tokens WHERE reply_id = ? AND token_hash = ? AND full_hash = ?').get(reply_id, sha(token), full_hash);

// The same tap twice is one yes. A yes to words that have changed since is no yes.
export function sayYes(db: Db, reply_id: number, visit_id: string, token: unknown): CaseState {
  return inOneGo(db, () => {
    const reply = replyOf(db, reply_id, visit_id);
    if (!reply || typeof token !== 'string') throw new WrongState('no such reply');
    const had = db.prepare('SELECT 1 FROM approvals WHERE reply_id = ? AND full_hash = ? AND token_hash = ?').get(reply_id, reply.full_hash, sha(token));
    if (had) return reply.state;
    const full_hash = hashOf(reply);
    if (full_hash !== reply.full_hash || !isOpen(db, reply) || !goodToken(db, reply_id, token, full_hash)) throw new WrongState('the words changed');
    db.prepare('INSERT INTO approvals(reply_id, full_hash, token_hash, at) VALUES (?,?,?,?)').run(reply_id, full_hash, sha(token), Date.now());
    db.prepare('DELETE FROM tokens WHERE reply_id = ?').run(reply_id);
    return moveCase(db, reply.case_id, visit_id, reply.how === 'print' ? 'approve_print' : reply.state === 'approved_not_sent' ? 'approve_again' : 'approve_mail', 'her');
  });
}
