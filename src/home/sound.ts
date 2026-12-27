import { config } from '../config.ts';
import { logLine, type Db } from './db.ts';
import { deleteVisit } from './visits.ts';
import { askAloud, readAloud } from './voice.ts';

// Reads our own words out and writes down her spoken question. Both stop for the day when enough has been said.

type Voice = Parameters<typeof readAloud>[0];
export type Speech = { say(visit_id: string, text: string): Promise<Buffer>; ask(sound: Buffer): Promise<string> };

export class SaidEnough extends Error {}
export class NoWords extends Error {}

export function speechFrom(db: Db, dataDir: string, voice: Voice, most = config.spoken_chars_per_day, questions = config.spoken_questions_per_day): Speech {
  const today = (kind: string) => (db.prepare('SELECT coalesce(sum(CAST(text AS INTEGER)), 0) AS n FROM log WHERE kind = ? AND at >= ?').get(kind, new Date().setUTCHours(0, 0, 0, 0)) as { n: number }).n;
  // Only new words are counted. What was already said once is played again from its file.
  const counted: Voice = {
    ...voice,
    speak(text, ...how) {
      if (today('spoken') + text.length > most) throw new SaidEnough();
      logLine(db, { kind: 'spoken', text: String(text.length), public: false });
      return voice.speak(text, ...how);
    },
  };
  return {
    async say(visit_id, text) {
      const sound = await readAloud(counted, dataDir, visit_id, text);
      // If she cleared her visit away meanwhile, its sound goes too.
      if (!db.prepare('SELECT 1 FROM archives WHERE id = ?').get(visit_id)) deleteVisit(db, dataDir, visit_id);
      return sound;
    },
    // The sound itself is never kept.
    async ask(sound) {
      if (today('asked') >= questions) throw new SaidEnough();
      logLine(db, { kind: 'asked', text: '1', public: false });
      const words = await askAloud(voice, sound).catch((e) => { throw e?.constructor?.name === 'NotSound' ? new NoWords() : e; });
      if (!words.trim()) throw new NoWords();
      return words;
    },
  };
}
