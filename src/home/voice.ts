import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config.ts';
import { NotSound, VoiceAway, voiceAt, type Voice, type Word } from '../connectors/deepgram.ts';
import { inOneGo, type Db } from './db.ts';
import { writtenOn } from './facts.ts';
import { putDown, soundOf } from './intake.ts';
import type { PaperRow } from './search.ts';
import { papersFolder } from './visits.ts';

// Old voice notes become words that can be searched, each with the moment it was said. They are clues, never proof.

export const voiceFromStart = (env: NodeJS.ProcessEnv): Voice | null => (env.VOICE_URL ? voiceAt(env.VOICE_URL) : null);

export type Said = { text: string; ms_start: number; ms_end: number };

// One piece for each sentence, or for each stretch between long silences.
export function sentences(words: Word[]): Said[] {
  const out: Said[] = [];
  let open = false;
  for (const w of words) {
    const last = out.at(-1);
    if (open && last && w.ms_start - last.ms_end <= config.voice_pause_ms) {
      last.text += ` ${w.text}`;
      last.ms_end = w.ms_end;
    } else out.push({ ...w });
    open = !/[.!?]["'”’]?$/.test(w.text);
  }
  return out;
}

// Listens to every note that is waiting. If the service is away they keep waiting, and nothing else stops.
export async function hearWaiting(db: Db, dataDir: string, voice: Voice): Promise<number> {
  let count = 0;
  const waiting = db.prepare("SELECT * FROM papers WHERE state = 'sound_waiting' ORDER BY id").all() as PaperRow[];
  for (const paper of waiting) {
    const file = soundOf(dataDir, paper);
    if (!existsSync(file)) continue;
    let said: Said[];
    try {
      said = sentences((await voice.listen(readFileSync(file))).words);
    } catch (e) {
      if (!(e instanceof NotSound)) throw e;
      said = [];
    }
    inOneGo(db, () => {
      // The visit may have been cleared away while we listened.
      const still = db.prepare("SELECT 1 FROM papers WHERE id = ? AND state = 'sound_waiting'").get(paper.id);
      if (!still) return;
      if (!said.length) return void db.prepare("UPDATE papers SET state = 'unopened' WHERE id = ?").run(paper.id);
      // The words also lie on one page, a sentence to a line, so they are quoted the same way as any paper.
      const chunk = db.prepare('INSERT INTO chunks(paper_id, page, char_start, char_end, ms_start, ms_end, text) VALUES (?,1,?,?,?,?,?)');
      const lines: { start: number; end: number; box: null }[] = [];
      for (const s of said) {
        const start = lines.length ? lines.at(-1)!.end + 1 : 0;
        lines.push({ start, end: start + s.text.length, box: null });
        chunk.run(paper.id, start, start + s.text.length, s.ms_start, s.ms_end, s.text);
      }
      db.prepare('INSERT INTO pages(paper_id, page, lines, picture) VALUES (?,1,?,0)').run(paper.id, JSON.stringify(lines));
      db.prepare("UPDATE papers SET state = 'done', how = 'speech', pages = 1, doc_date = ? WHERE id = ?").run(writtenOn(said.map((s) => s.text).join('\n')), paper.id);
      count++;
    });
  }
  return count;
}

// Her question, spoken. The words come back to the box, where she can mend them before she asks.
export async function askAloud(voice: Voice, sound: Buffer): Promise<string> {
  const { words, seconds } = await voice.listen(sound);
  if (seconds > config.spoken_question_seconds) throw new NotSound('too long');
  return words.map((w) => w.text).join(' ');
}

// Reads our own words out. The same words are only ever paid for once in a visit.
export async function readAloud(voice: Voice, dataDir: string, visit_id: string, text: string): Promise<Buffer> {
  const words = text.trim().slice(0, config.read_aloud_chars);
  const file = join(papersFolder(dataDir, visit_id), `${createHash('sha256').update(words).digest('hex')}.spoken.mp3`);
  if (existsSync(file)) return readFileSync(file);
  const sound = await voice.speak(words);
  if (!sound.length) throw new VoiceAway('the voice service gave no sound');
  putDown(file, sound);
  return sound;
}
