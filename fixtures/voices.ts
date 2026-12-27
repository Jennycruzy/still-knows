import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { voiceAt } from '../src/connectors/deepgram.ts';

// Walter's voice notes. Nobody recorded these: a synthetic voice reads the words, and the page says so.

export const NOTES = [
  { path: 'Garden/note pinefield.wav', date: '2009-11-03', says: 'Third of November. I have written to Pinefield and told them I am finished with it. I kept a copy of the letter. I also kept the umbrella.' },
  { path: 'Garden/note evergreen.wav', date: '2011-01-02', says: 'Remind me to cancel the Evergreen. The car is retired. So am I.' },
  { path: 'Garden/tomatoes.wav', date: '2013-08-17', says: 'The tomatoes by the fence are winning.' },
] as const;

if (import.meta.main) {
  const voice = voiceAt(process.env.VOICE_URL!);
  const root = process.argv[2] ?? join(import.meta.dirname, 'walter');
  for (const n of NOTES) {
    const to = join(root, n.path);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, await voice.speak(n.says, 'walter', 'wav'));
    utimesSync(to, new Date(`${n.date}T12:00:00Z`), new Date(`${n.date}T12:00:00Z`));
  }
}
