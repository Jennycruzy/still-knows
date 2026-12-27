import { createHash } from 'node:crypto';
import { config } from '../config.ts';

// The only file that talks to Box. It holds no key: the connector adds one on the way out.
// It is given one folder by name. Every folder and file it reads or writes is one it has itself found inside that folder.

export type Item = { id: string; name: string; folder: boolean; etag: string; sha1: string | null; size: number };
export type Box = {
  list(folder?: string): Promise<Item[]>; // our own folder when none is named
  folder(name: string): Promise<string>; // finds it in our folder, or makes it there
  put(folder: string, name: string, bytes: Buffer): Promise<Item>;
  putAgain(file: Pick<Item, 'id' | 'etag'>, bytes: Buffer): Promise<Item>; // only if it is still as we saw it
  get(file: string, most: number): Promise<Buffer>;
};

export class BoxAway extends Error {}
// Box, or the connector, looked at this and said no. Asking again the same way will not help.
export class BoxRefused extends Error {}
// It is not as we last saw it: someone changed the file, or put one of that name there, in the meantime.
export class Changed extends BoxRefused {}
// An id that was never found inside our own folder. Nothing is asked of Box.
export class Outside extends BoxRefused {}

const FIELDS = 'id,type,name,etag,sha1,size';
// Box's own name for the top of the account. It is used once, to find our folder, and is never listed.
const TOP = '0';

const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex');

export function boxAt(base: string, folder: string, page = config.box_items_per_page): Box {
  const found = new Set<string>();
  let ours: Promise<string> | undefined;

  async function ask(method: 'GET' | 'POST', path: string, more: RequestInit = {}, also: number[] = []): Promise<Response> {
    const res = await fetch(`${base.replace(/\/$/, '')}${path}`, { method, ...more, redirect: 'manual', signal: AbortSignal.timeout(config.box_seconds_per_call * 1000) }).catch(() => null);
    if (res?.ok || (res && also.includes(res.status))) return res;
    void res?.body?.cancel().catch(() => {});
    if (!res || [401, 408, 429].includes(res.status) || res.status >= 500) throw new BoxAway(res ? `Box answered ${res.status}` : 'Box cannot be reached');
    throw new ([409, 412].includes(res.status) ? Changed : BoxRefused)(`Box answered ${res.status}`);
  }

  async function told(res: Response): Promise<any> {
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new BoxAway('Box gave an answer we cannot read');
    return body;
  }

  // Whatever Box names in answer to a question about our own folder is ours to use from then on.
  function mine(v: any): Item {
    if (typeof v?.id !== 'string' || !/^\d+$/.test(v.id) || typeof v.name !== 'string') throw new BoxAway('Box gave an answer we cannot read');
    found.add(v.id);
    return { id: v.id, name: v.name, folder: v.type === 'folder', etag: String(v.etag ?? ''), sha1: typeof v.sha1 === 'string' ? v.sha1 : null, size: Number(v.size) || 0 };
  }

  function known(id: string): string {
    if (!found.has(id)) throw new Outside('that is not in our folder');
    return id;
  }

  // Asking Box to make a folder finds it too: when the name is taken, Box says which folder has it.
  async function make(name: string, inside: string): Promise<string> {
    const res = await ask('POST', `/2.0/folders?fields=${FIELDS}`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, parent: { id: inside } }) }, [409]);
    const body = await told(res);
    const there = res.status === 409 ? [body.context_info?.conflicts].flat().find((c) => c?.type === 'folder') : body;
    if (!there) throw new BoxRefused('that name is taken by something that is not a folder');
    return mine(there).id;
  }

  const top = () => (ours ??= make(folder, TOP).catch((e) => {
    ours = undefined;
    throw e;
  }));

  async function upload(path: string, bytes: Buffer, about: object | null, etag?: string): Promise<Item> {
    const form = new FormData();
    // Box wants to be told about the file before the file itself.
    if (about) form.set('attributes', JSON.stringify(about));
    form.set('file', new Blob([new Uint8Array(bytes)]), 'file');
    // With the hash sent along, Box keeps nothing that was damaged on the way.
    const headers = { 'content-md5': sha1(bytes), ...(etag === undefined ? {} : { 'if-match': etag }) };
    const body = await told(await ask('POST', `${path}?fields=${FIELDS}`, { headers, body: form }));
    return mine(body.entries?.[0]);
  }

  return {
    async list(inside) {
      const id = inside === undefined ? await top() : known(inside);
      const items: Item[] = [];
      for (let marker = '', n = 0; n < config.box_pages_per_folder; n++) {
        const q = new URLSearchParams({ fields: FIELDS, usemarker: 'true', limit: String(page), ...(marker ? { marker } : {}) });
        const body = await told(await ask('GET', `/2.0/folders/${id}/items?${q}`));
        if (!Array.isArray(body.entries)) throw new BoxAway('Box gave an answer we cannot read');
        for (const e of body.entries) if (e?.type === 'file' || e?.type === 'folder') items.push(mine(e));
        marker = typeof body.next_marker === 'string' ? body.next_marker : '';
        if (!marker) return items;
      }
      throw new BoxRefused('there is more in that folder than we look through');
    },

    folder: async (name) => make(name, await top()),

    put: async (inside, name, bytes) => upload('/upload/files/content', bytes, { name, parent: { id: known(inside) } }),

    putAgain: async (file, bytes) => upload(`/upload/files/${known(file.id)}/content`, bytes, null, file.etag),

    async get(file, most) {
      const res = await ask('GET', `/2.0/files/${known(file)}/content`);
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
          size += part.length;
          if (size > most) throw new BoxRefused('that file is too big');
          parts.push(part);
        }
      } catch (e) {
        throw e instanceof BoxRefused ? e : new BoxAway('the line dropped while a file was coming');
      }
      return Buffer.concat(parts);
    },
  };
}
