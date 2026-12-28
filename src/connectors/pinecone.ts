import { config } from '../config.ts';
import { line, through } from '../gate.ts';

// The only file that talks to the meaning search. It holds no key: the connector adds one on the way out.

export type Place = { sha256: string; page: number; char_start: number; char_end: number };
export type Near = Place & { score: number };
export type Meaning = {
  put(space: string, pieces: (Place & { text: string })[]): Promise<void>;
  near(space: string, texts: string[], as?: 'query' | 'passage'): Promise<Near[][]>; // 'passage' to compare like with like
  spaces(): Promise<string[]>;
  empty(space: string): Promise<void>;
};

export class MeaningAway extends Error {}

const MODEL = 'llama-text-embed-v2';
const ours = line(() => config.meaning_at_once);

export function meaningAt(base: string, index: string): Meaning {
  const ask = async (path: string, body: unknown, seconds = config.meaning_seconds_per_call): Promise<any> => {
    const once = () => {
      const signal = AbortSignal.timeout(seconds * 1000);
      return ours(() => through(`${base.replace(/\/$/, '')}${path}`, {
        method: 'POST', body: JSON.stringify(body), signal,
        headers: { 'content-type': 'application/json', 'x-pinecone-api-version': '2025-10' },
      }, [429, 503]), signal);
    };
    // After a sleep the first call may go out on a line that is long dead. Every call here can be made twice.
    const res = await once().catch((e) => (e.name === 'TimeoutError' ? null : once().catch(() => null)));
    if (!res?.ok) throw new MeaningAway(res ? `the meaning search answered ${res.status}` : 'the meaning search cannot be reached');
    return res.json().catch(() => { throw new MeaningAway('the meaning search gave no answer'); });
  };
  const vectors = async (texts: string[], input_type: 'passage' | 'query', seconds?: number): Promise<number[][]> => {
    const { data } = await ask('/embed', { model: MODEL, parameters: { input_type, truncate: 'END' }, inputs: texts.map((text) => ({ text })) }, seconds);
    if (data?.length !== texts.length) throw new MeaningAway('the meaning search lost some words');
    return data.map((d: any) => d.values);
  };
  const at = (what: string) => `/indexes/${index}/${what}`;
  return {
    async put(space, pieces) {
      for (let i = 0; i < pieces.length; i += config.meaning_pieces_at_once) {
        const some = pieces.slice(i, i + config.meaning_pieces_at_once);
        const values = await vectors(some.map((p) => p.text), 'passage');
        // Only the place goes with it. The words themselves are not kept there.
        await ask(at('vectors/upsert'), { namespace: space, vectors: some.map(({ sha256, page, char_start, char_end }, n) => ({ id: `${sha256}:${page}:${char_start}`, values: values[n], metadata: { sha256, page, char_start, char_end } })) });
      }
    },
    async near(space, texts, as = 'query') {
      const values = await vectors(texts, as, config.meaning_seconds_to_look);
      return Promise.all(values.map(async (vector) => {
        const { matches } = await ask(at('query'), { namespace: space, vector, topK: config.meaning_hits, includeMetadata: true }, config.meaning_seconds_to_look);
        return (matches ?? []).map((m: any) => ({ ...m.metadata, score: m.score }));
      }));
    },
    spaces: async () => Object.keys((await ask(at('describe_index_stats'), {})).namespaces ?? {}),
    async empty(space) {
      await ask(at('vectors/delete'), { namespace: space, deleteAll: true });
    },
  };
}
