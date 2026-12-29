import { config } from '../config.ts';

// Reads the answer aloud in the family's own language. It is the same voice service, reached at the same address,
// with a voice that grew up with the language. It holds no key either.

const VOICES: Record<string, string> = { es: 'aura-2-agustina-es', fr: 'aura-2-agathe-fr', de: 'aura-2-elara-de', it: 'aura-2-maia-it' };

export type SpeakIn = (text: string, lang: string) => Promise<Buffer>;

export const tonguesAt = (base: string): SpeakIn => async (text, lang) => {
  const url = `${base.replace(/\/$/, '')}/v1/speak?${new URLSearchParams({ model: VOICES[lang], encoding: 'mp3', mip_opt_out: 'true' })}`;
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(config.voice_seconds_per_call * 1000) });
  const sound = res.ok && /^audio\//i.test(res.headers.get('content-type') ?? '') ? Buffer.from(await res.arrayBuffer()) : null;
  if (!sound?.length) throw new Error(`the voice service gave no sound (${res.status})`);
  return sound;
};
