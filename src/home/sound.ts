import { config } from '../config.ts';
import { logLine, type Db } from './db.ts';
import { deleteVisit } from './visits.ts';
import type { SpeakIn } from './speakin.ts';
import { askAloud, readAloud } from './voice.ts';

// Reads our own words out and writes down her spoken question. Both stop for the day when enough has been said.

type Voice = Parameters<typeof readAloud>[0];
export type Speech = { say(visit_id: string, text: string, lang?: string): Promise<Buffer>; ask(sound: Buffer): Promise<string> };

export class SaidEnough extends Error {}
export class NoWords extends Error {}

export function speechFrom(db: Db, dataDir: string, voice: Voice, most = config.spoken_chars_per_day, questions = config.spoken_questions_per_day, speakIn?: SpeakIn): Speech {
  const today = (kind: string) => (db.prepare('SELECT coalesce(sum(CAST(text AS INTEGER)), 0) AS n FROM log WHERE kind = ? AND at >= ?').get(kind, new Date().setUTCHours(0, 0, 0, 0)) as { n: number }).n;
  // What is being said now holds its place, and is counted for the day once the service has answered.
  const held = { spoken: 0, asked: 0 };
  async function within<T>(kind: 'spoken' | 'asked', size: number, cap: number, work: () => Promise<T>): Promise<T> {
    if (today(kind) + held[kind] + size > cap) throw new SaidEnough();
    held[kind] += size;
    try {
      const done = await work();
      logLine(db, { kind, text: String(size), public: false });
      return done;
    } finally {
      held[kind] -= size;
    }
  }
  // Only new words are counted. What was already said once is played again from its file.
  const counted: Voice = {
    ...voice,
    speak: (text, ...how) => within('spoken', text.length, most, () => voice.speak(text, ...how)),
    listen: (sound) => within('asked', 1, questions, () => voice.listen(sound)),
  };
  return {
    async say(visit_id, text, lang) {
      if (lang && !speakIn) throw new Error('there is no voice for other languages');
      const inIt: Voice = lang ? { ...voice, speak: (words) => within('spoken', words.length, most, () => speakIn!(words, lang)) } : counted;
      const sound = await readAloud(inIt, dataDir, visit_id, text);
      // If she cleared her visit away meanwhile, its sound goes too.
      if (!db.prepare('SELECT 1 FROM archives WHERE id = ?').get(visit_id)) deleteVisit(db, dataDir, visit_id);
      return sound;
    },
    // The sound itself is never kept.
    async ask(sound) {
      const words = await askAloud(counted, sound).catch((e) => { throw e?.constructor?.name === 'NotSound' ? new NoWords() : e; });
      if (!words.trim()) throw new NoWords();
      return words;
    },
  };
}
