import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { config } from '../config.ts';
import { NotTaken, type Mail, type Mailer } from '../connectors/agentmail.ts';
import { getCase, moveCase, WrongState, type CaseState } from './cases.ts';
import { inOneGo, isVisitors, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { attachedPicture } from './intake.ts';
import { hashOf, onePageOnly, replyOf, saveDraft, subjectOf, type ReplyRow } from './replies.ts';

// The only file that sends mail. It needs her yes to these very words, and on the public page it can write to one place only.

// Where the sample company reads its mail when no other inbox is named at the start.
export const COMPANY_BOX = 'company@still-knows.example';

export class NotAllowed extends WrongState {}

export type PostOptions = { db: Db; dataDir: string; mailer: Mailer | null; family?: boolean; company?: string; again?: number };
export type Post = ReturnType<typeof startPost>;

export function startPost({ db, dataDir, mailer, family = false, company = COMPANY_BOX, again = config.mail_again_seconds }: PostOptions) {
  const going = new Map<number, Promise<void>>();
  const turnedAway = new Map<number, number>();
  const lookLater = (seconds: number) => setTimeout(() => post.settle().catch((err) => console.error(err)), seconds * 1000).unref();

  function refuse(why: string, case_id: number | null = null): never {
    logLine(db, { case_id, kind: 'refused', text: `refused to send: ${why}`, public: true });
    throw new NotAllowed(why);
  }

  // Every mail goes through here. The lock is looked at last, right before the mail is handed over.
  async function carry(mail: Mail, case_id: number | null = null): Promise<string> {
    if (!family && mail.to !== company) refuse('an outside address', case_id);
    if (!mailer) throw new NotTaken('no mailer');
    return (await mailer.send(mail)).id;
  }

  function addressOf(case_id: number): string {
    const make = db.prepare('UPDATE cases SET case_address = ? WHERE id = ? AND case_address IS NULL');
    make.run(mailer!.inbox.replace('@', `+${randomBytes(8).toString('hex')}@`), case_id);
    return (db.prepare('SELECT case_address FROM cases WHERE id = ?').get(case_id) as { case_address: string }).case_address;
  }

  const outOf = (reply_id: number) => db.prepare("SELECT id, remote_id, received FROM messages WHERE reply_id = ? AND direction = 'out'").get(reply_id) as { id: number; remote_id: string | null; received: number } | undefined;

  // Writing again goes under the first mail, so the company finds both in one place.
  const firstMail = (case_id: number) => (db.prepare("SELECT remote_id FROM messages WHERE case_id = ? AND direction = 'out' AND remote_id IS NOT NULL ORDER BY id LIMIT 1").get(case_id) as { remote_id: string } | undefined)?.remote_id ?? null;

  // A case can have its clock moved on by hand, so the wait is counted from where the clock stood.
  const went = (reply: ReplyRow, at: number) =>
    db.prepare('UPDATE replies SET posted_at = ?, posted_shift_days = (SELECT clock_shift_days FROM cases WHERE id = replies.case_id) WHERE id = ?').run(at, reply.id);

  function accepted(reply: ReplyRow, remote_id: string, at: number) {
    inOneGo(db, () => {
      db.prepare("UPDATE messages SET remote_id = ? WHERE reply_id = ? AND direction = 'out'").run(remote_id, reply.id);
      went(reply, at);
      // It did go after all, so the copy she was asked about again is not needed.
      db.prepare('DELETE FROM replies WHERE case_id = ? AND id > ? AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.reply_id = replies.id)').run(reply.case_id, reply.id);
      const row = getCase(db, reply.case_id, reply.visit_id);
      if (row?.state !== 'approved_not_sent') return;
      moveCase(db, row.id, row.visit_id, 'mail_accepted', 'code');
      logLine(db, { case_id: row.id, kind: 'mail', text: `reply sent, account ${shortAccount(row.account)}`, public: true });
    });
  }

  async function deliver(reply: ReplyRow) {
    // What a visitor says yes to stays in the visit, so it does not wait for the mail to be there.
    const stays = isVisitors(db, reply.case_id);
    if ((!mailer && !stays) || outOf(reply.id)) return;
    const [page] = reply.pages;
    const path = page && attachedPicture(db, dataDir, reply.visit_id, page);
    if (page && !(path && existsSync(path))) return void logLine(db, { case_id: reply.case_id, kind: 'late', text: 'reply not sent yet: the page to attach is not ready', public: true });
    const mail: Mail = {
      from: mailer ? addressOf(reply.case_id) : '', to: family ? reply.send_to! : company, subject: subjectOf(reply.account), body: reply.body,
      picture: path ? { name: 'copy.png', bytes: readFileSync(path) } : null, answers: firstMail(reply.case_id),
    };
    // Written first, so a mail that may have gone is never sent again by itself.
    const wrote = db.prepare("INSERT OR IGNORE INTO messages(case_id, reply_id, direction, sender, went_to, received, body) VALUES (?,?,'out',?,?,?,?)").run(reply.case_id, reply.id, mail.from, mail.to, Date.now(), reply.body);
    if (!wrote.changes) return;
    try {
      // A visitor's own words stay in the visit. They are shown as sent and handed to nobody.
      accepted(reply, stays ? `kept-${randomBytes(8).toString('hex')}` : await carry(mail, reply.case_id), Date.now());
    } catch (e) {
      const known = e instanceof NotTaken || e instanceof NotAllowed;
      if (known) db.prepare('DELETE FROM messages WHERE id = ?').run(Number(wrote.lastInsertRowid));
      if (getCase(db, reply.case_id, reply.visit_id)) logLine(db, { case_id: reply.case_id, kind: 'late', text: known ? 'reply not sent yet' : 'not sure the reply went', public: true });
      if (e instanceof NotAllowed) throw e;
      if (!known) return void lookLater(config.mail_unsure_seconds + 1);
      // Tried a few more times while she may still be looking. After that it goes with the next mail that comes, or in the morning.
      const tries = (turnedAway.get(reply.id) ?? 0) + 1;
      turnedAway.set(reply.id, tries);
      if (tries <= config.mail_again_tries) lookLater(again);
    }
  }

  // The same words again, waiting for a new yes.
  function askAgain(reply: ReplyRow) {
    saveDraft(db, { case_id: reply.case_id, kind: reply.kind, body: reply.body, pages: reply.pages, send_to: reply.send_to });
    logLine(db, { case_id: reply.case_id, kind: 'late', text: 'could not find the reply in the inbox, asked her again', public: true });
  }

  function check(reply: ReplyRow | undefined): asserts reply is ReplyRow {
    if (!reply) refuse('there is no such reply');
    const yes = db.prepare('SELECT 1 FROM approvals WHERE reply_id = ? AND full_hash = ?').get(reply.id, hashOf(reply));
    if (!yes || hashOf(reply) !== reply.full_hash) refuse('nobody said yes to these words', reply.case_id);
    if (reply.how !== 'mail' || !reply.send_to) refuse('this one goes by post', reply.case_id);
    onePageOnly(reply.pages);
  }

  async function send(reply_id: number, visit_id: string): Promise<CaseState> {
    const reply = replyOf(db, reply_id, visit_id);
    check(reply);
    if (!going.has(reply_id)) going.set(reply_id, deliver(reply).finally(() => going.delete(reply_id)));
    await going.get(reply_id);
    return getCase(db, reply.case_id, visit_id)?.state ?? reply.state;
  }

  const post = {
    // Where everything goes on the public page. A family's own copy has no such place.
    inbox: family ? null : company,
    carry,
    send,

    // On waking: find out about the ones we were unsure of, and send the ones that were turned away.
    async settle(now = Date.now()) {
      if (!mailer) return;
      const late = db.prepare("SELECT r.id, c.visit_id, c.case_address FROM cases c JOIN replies r ON r.case_id = c.id JOIN approvals a ON a.reply_id = r.id WHERE c.state = 'approved_not_sent' AND r.posted_at IS NULL ORDER BY r.id").all() as { id: number; visit_id: string; case_address: string | null }[];
      for (const { id, visit_id, case_address } of late) {
        const reply = replyOf(db, id, visit_id);
        if (!reply || reply.state !== 'approved_not_sent' || going.has(id)) continue;
        const out = outOf(id);
        const newest = !db.prepare('SELECT 1 FROM replies WHERE case_id = ? AND id > ?').get(reply.case_id, id);
        if (!out) {
          // One that is refused must not hold up the others.
          if (newest) await send(id, visit_id).catch((e) => e instanceof NotAllowed || console.error(e));
        } else if (now - out.received >= config.mail_unsure_seconds * 1000) {
          // A look that failed says nothing about the reply, so it is left for the next look.
          const there = await mailer.sent(case_address!).catch(() => null);
          if (!there) continue;
          const found = there.find((m) => m.body.trim() === reply.body.trim());
          if (found) accepted(reply, found.id, out.received);
          else if (newest) askAgain(reply);
        }
      }
    },

    // She printed it, signed it and put it in the post. The wait starts now.
    posted(reply_id: number, visit_id: string): CaseState {
      return inOneGo(db, () => {
        const reply = replyOf(db, reply_id, visit_id);
        if (!reply) throw new WrongState('no such reply');
        const state = moveCase(db, reply.case_id, visit_id, 'posted_it', 'her');
        went(reply, Date.now());
        logLine(db, { case_id: reply.case_id, kind: 'mail', text: `reply posted by hand, account ${shortAccount(reply.account)}`, public: true });
        return state;
      });
    },
  };
  return post;
}
