import { config } from '../config.ts';

// The only file that talks to the voice service. It holds no key: the connector adds one on the way out.

export type Word = { text: string; ms_start: number; ms_end: number };
export type Heard = { words: Word[]; seconds: number };
export type Speaker = 'helper' | 'walter';
export type Voice = {
  listen(sound: Buffer): Promise<Heard>;
  speak(text: string, speaker?: Speaker, as?: 'mp3' | 'wav'): Promise<Buffer>;
};

export class VoiceAway extends Error {}
// The service looked at this sound and could not use it, so asking again will not help.
export class NotSound extends Error {}

const VOICES: Record<Speaker, string> = { helper: 'aura-2-thalia-en', walter: 'aura-2-pluto-en' };
const AS = { mp3: { encoding: 'mp3' }, wav: { encoding: 'linear16', container: 'wav', sample_rate: '16000' } };

export function voiceAt(base: string): Voice {
  const ask = async (path: string, params: Record<string, string>, type: string, body: BodyInit) => {
    // Nobody on the way may keep his voice to learn from.
    const url = `${base.replace(/\/$/, '')}${path}?${new URLSearchParams({ ...params, mip_opt_out: 'true' })}`;
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body, signal: AbortSignal.timeout(config.voice_seconds_per_call * 1000) }).catch(() => null);
    if (res?.ok) return res;
    if (res && [400, 413, 415, 422].includes(res.status)) throw new NotSound(`the voice service answered ${res.status}`);
    throw new VoiceAway(res ? `the voice service answered ${res.status}` : 'the voice service cannot be reached');
  };
  return {
    async listen(sound) {
      const res = await ask('/v1/listen', { model: 'nova-3', smart_format: 'true' }, 'application/octet-stream', new Uint8Array(sound));
      const body = (await res.json().catch(() => null)) as any;
      const words = body?.results?.channels?.[0]?.alternatives?.[0]?.words;
      if (!Array.isArray(words)) throw new VoiceAway('the voice service gave no words');
      return {
        words: words.map((w: any) => ({ text: String(w.punctuated_word ?? w.word), ms_start: Math.round(w.start * 1000), ms_end: Math.round(w.end * 1000) })),
        seconds: Number(body.metadata?.duration) || 0,
      };
    },
    async speak(text, speaker = 'helper', as = 'mp3') {
      const res = await ask('/v1/speak', { model: VOICES[speaker], ...AS[as] }, 'application/json', JSON.stringify({ text }));
      const sound = /^audio\//i.test(res.headers.get('content-type') ?? '') ? Buffer.from(await res.arrayBuffer().catch(() => new ArrayBuffer(0))) : null;
      if (!sound?.length) throw new VoiceAway('the voice service gave no sound');
      return sound;
    },
  };
}
