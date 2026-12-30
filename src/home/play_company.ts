import { randomBytes } from 'node:crypto';
import { config } from '../config.ts';
import type { Mailer } from '../connectors/agentmail.ts';
import { getCase, WrongState, type CaseRow } from './cases.ts';
import { inOneGo, isVisitors, logLine, type Db } from './db.ts';
import { shortAccount } from './events.ts';
import { inWords, isDate, periodInWords } from './facts.ts';

// For the public page only. A visitor can play the company, and then one of these fixed mails goes from the sample company's inbox to that visit's own case.

export const PLAYS = ['ignore', 'looking', 'mistake'] as const;
export type PlayId = (typeof PLAYS)[number];
export type Company = ReturnType<typeof startCompany>;

export function startCompany({ db, mailer, inbox }: { db: Db; mailer: Mailer | null; inbox: string | null }) {
  // What it answers is the letter we wrote about, never one that came since.
  // Without an account, months and an address of ours to write to, there is nothing to send, so those buttons are not shown.
  function words(case_id: number): Record<'looking' | 'mistake', string> | null {
    const l = db.prepare(`SELECT l.account, l.period_start, l.period_end, c.reason, c.case_address,
        (SELECT d.end_date FROM doubts d JOIN proposals p ON p.id = d.proposal_id WHERE p.letter_id = l.id ORDER BY d.id DESC LIMIT 1) AS ended
      FROM letters l JOIN cases c ON c.id = l.case_id JOIN proposals r ON r.letter_id = l.id WHERE l.case_id = ? ORDER BY r.id DESC LIMIT 1`).get(case_id) as Record<string, string | null> | undefined;
    if (!l?.account || !l.case_address || !isDate(l.period_start) || !isDate(l.period_end)) return null;
    const why = l.reason === 'cancelled' && isDate(l.ended) ? `Account ${l.account} was cancelled from ${inWords(l.ended)}.` : `We have looked at account ${l.account} again.`;
    return {
      looking: `Thank you for your message about account ${l.account}. We are looking into it and will be in touch.`,
      mistake: `Sorry, our mistake. ${why} Nothing is owed for ${periodInWords([l.period_start, l.period_end])}.`,
    };
  }

  // While one answer is on its way a second tap has to wait.
  const going = new Set<number>();

  return {
    // What can be played now: nothing at all, silence only, or an answer too.
    plays: (row: CaseRow): readonly PlayId[] => (!inbox || row.state !== 'waiting' ? [] : words(row.id) ? PLAYS : ['ignore']),

    async play(case_id: number, visit_id: string, what: PlayId) {
      const row = getCase(db, case_id, visit_id);
      if (!inbox || row?.state !== 'waiting') throw new WrongState('nobody is waiting for the company');
      const account = shortAccount(row.account);
      const body = what === 'ignore' ? null : words(case_id)?.[what];
      if (body === undefined) throw new WrongState('there is nothing true to write');
      if (body && !mailer) throw new Error('no mailer');
      const { played } = db.prepare("SELECT count(*) AS played FROM log WHERE case_id = ? AND kind = 'play'").get(case_id) as { played: number };
      if (played >= config.company_plays_per_case || going.has(case_id)) throw new WrongState('played enough');
      going.add(case_id);
      try {
        // Each turn is its own mail, because the same words may be sent again after the next letter. One that failed is the same turn again.
        if (body && !isVisitors(db, case_id)) await mailer!.send({ from: inbox, to: row.case_address!, subject: 'Your letter', body, picture: null, turn: played });
      } finally {
        going.delete(case_id);
      }
      inOneGo(db, () => {
        // The visit may have been cleared away meanwhile.
        if (!getCase(db, case_id, visit_id)) return;
        // About a visitor's own letter nothing leaves the visit, so what the company says is put straight in.
        if (body && isVisitors(db, case_id)) db.prepare("INSERT INTO messages(case_id, direction, remote_id, sender, received, body) VALUES (?,'in',?,?,?,?)").run(case_id, `kept-${randomBytes(8).toString('hex')}`, inbox, Date.now(), body);
        logLine(db, { case_id, kind: 'play', text: `a visitor played the company${body ? ' and wrote back' : ': no answer'}, account ${account}`, public: true });
      });
    },
  };
}
