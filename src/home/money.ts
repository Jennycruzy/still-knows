import { config } from '../config.ts';
import type { Ask } from '../connectors/model.ts';
import { logLine, type Db } from './db.ts';

// What was spent today. Kept without a case, so that clearing a visit away never hands its money back.

export const noteSpent = (db: Db, cost: number, own: boolean) => logLine(db, { kind: 'spent', text: JSON.stringify({ cost, own }), public: false });

export function spentToday(db: Db, own = false): number {
  const midnight = new Date().setUTCHours(0, 0, 0, 0);
  const rows = db.prepare("SELECT text FROM log WHERE kind = 'spent' AND at >= ?").all(midnight) as { text: string }[];
  return rows.map((r) => JSON.parse(r.text) as { cost: number; own: boolean }).reduce((sum, r) => sum + (own && !r.own ? 0 : r.cost), 0);
}

// For the small questions outside a dig: reading a reply, writing again. They stop when the day's money is gone.
export const withinTheDay = (db: Db, ask: Ask | null, day = config.spend_per_day_public): Ask => async (question) => {
  if (!ask || spentToday(db) + config.small_call_dollars > day) throw new Error('resting until tomorrow');
  const said = await ask(question);
  noteSpent(db, said.cost, false);
  return said;
};
