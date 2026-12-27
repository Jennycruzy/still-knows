import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// A small made-up Box: folders, files with versions, pages of a list, and the same answers the real one gives.
// Anything we never ask the real one is turned away the way its connector turns it away.

type Thing = { id: string; folder: boolean; name: string; parent: string; versions: Buffer[] };

const sha1 = (bytes: Buffer) => createHash('sha1').update(bytes).digest('hex');

function partsOf(body: Buffer, type: string): { name: string; bytes: Buffer }[] {
  const edge = Buffer.from(`--${/boundary=(.+)$/.exec(type)?.[1]}`);
  const parts = [];
  for (let at = body.indexOf(edge), next; (next = body.indexOf(edge, at + edge.length)) >= 0; at = next) {
    const part = body.subarray(at + edge.length + 2, next - 2);
    const split = part.indexOf('\r\n\r\n');
    parts.push({ name: /name="([^"]+)"/.exec(part.subarray(0, split).toString())![1], bytes: part.subarray(split + 4) });
  }
  return parts;
}

export function madeUpBox() {
  const things = new Map<string, Thing>([['0', { id: '0', folder: true, name: 'All Files', parent: '', versions: [] }]]);
  let last = 1000;
  const calls: string[] = [];
  // `next` answers the next call with that status and does nothing. `cut` takes the next upload and then drops the line.
  // `before` runs once, just before the next new version is looked at.
  const how: { next: number | null; cut: boolean; before: (() => void) | null } = { next: null, cut: false, before: null };

  const add = (parent: string, name: string, bytes: Buffer | null): Thing => {
    const thing = { id: String(++last), folder: bytes === null, name, parent, versions: bytes ? [bytes] : [] };
    things.set(thing.id, thing);
    return thing;
  };
  const inside = (parent: string) => [...things.values()].filter((t) => t.parent === parent).sort((a, b) => a.name.localeCompare(b.name));
  const taken = (parent: string, name: string, folder: boolean) => inside(parent).find((t) => t.folder === folder && t.name.toLowerCase() === name.toLowerCase());
  const show = (t: Thing) => ({
    type: t.folder ? 'folder' : 'file', id: t.id, name: t.name, etag: String(Math.max(0, t.versions.length - 1)),
    ...(t.folder ? {} : { sha1: sha1(t.versions.at(-1)!), size: t.versions.at(-1)!.length }),
  });
  const problem = (status: number, code: string, context_info?: unknown) => [status, { type: 'error', status, code, context_info }] as const;
  const badName = (name: unknown) => typeof name !== 'string' || !name || name !== name.trim() || /[/\\\x00-\x1f]/.test(name);

  function answer(method: string, url: URL, headers: Record<string, any>, body: Buffer): readonly [number, unknown] {
    const path = url.pathname;
    let m: RegExpExecArray | null;
    if (method === 'POST' && path === '/2.0/folders') {
      const { name, parent } = JSON.parse(body.toString());
      if (!things.get(parent?.id)?.folder) return problem(404, 'not_found');
      if (badName(name)) return problem(400, 'item_name_invalid');
      const had = taken(parent.id, name, true);
      return had ? problem(409, 'item_name_in_use', { conflicts: [show(had)] }) : [201, show(add(parent.id, name, null))];
    }
    if (method === 'GET' && (m = /^\/2\.0\/folders\/(\d+)\/items$/.exec(path))) {
      if (!things.get(m[1])?.folder) return problem(404, 'not_found');
      const [from, limit] = [Number(url.searchParams.get('marker') ?? 0), Number(url.searchParams.get('limit'))];
      const all = inside(m[1]);
      return [200, { entries: all.slice(from, from + limit).map(show), limit, ...(from + limit < all.length ? { next_marker: String(from + limit) } : {}) }];
    }
    if (method === 'GET' && (m = /^\/2\.0\/files\/(\d+)\/content$/.exec(path))) {
      const file = things.get(m[1]);
      return file && !file.folder ? [200, file.versions.at(-1)] : problem(404, 'not_found');
    }
    if (method === 'POST' && (m = /^\/upload\/files\/(?:(\d+)\/)?content$/.exec(path))) {
      const parts = partsOf(body, String(headers['content-type']));
      const bytes = parts.find((p) => p.name === 'file')?.bytes;
      if (!bytes || parts.at(-1)!.name !== 'file') return problem(400, 'bad_request');
      if (headers['content-md5'] && headers['content-md5'] !== sha1(bytes)) return problem(400, 'bad_digest');
      if (m[1]) {
        how.before?.();
        how.before = null;
        const file = things.get(m[1]);
        if (!file || file.folder) return problem(404, 'not_found');
        if (headers['if-match'] !== undefined && headers['if-match'] !== show(file).etag) return problem(412, 'precondition_failed');
        file.versions.push(bytes);
        return [201, { total_count: 1, entries: [show(file)] }];
      }
      const { name, parent } = JSON.parse(parts[0].bytes.toString());
      if (!things.get(parent?.id)?.folder) return problem(404, 'not_found');
      if (badName(name)) return problem(400, 'item_name_invalid');
      const had = taken(parent.id, name, false);
      return had ? problem(409, 'item_name_in_use', { conflicts: show(had) }) : [201, { total_count: 1, entries: [show(add(parent.id, name, bytes))] }];
    }
    return [403, { error: 'endpoint is not supported by the Box connector' }];
  }

  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    const url = new URL(req.url!, 'http://box');
    calls.push(`${req.method} ${url.pathname}`);
    const { next, cut } = how;
    how.next = null;
    const [status, body] = next ? [next, { type: 'error', status: next }] : answer(req.method!, url, req.headers, Buffer.concat(parts));
    if (cut && !next && url.pathname.startsWith('/upload/')) {
      how.cut = false;
      return void res.destroy();
    }
    res.writeHead(status, { 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }).listen(0);

  const named = (name: string, parent?: string) => [...things.values()].find((t) => t.name === name && (parent === undefined || t.parent === parent));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    things, calls, how, add, inside, named,
    // What someone does by hand in Box: a new version of a file, with no word to us.
    edit: (id: string, text: string | Buffer) => void things.get(id)!.versions.push(Buffer.from(text)),
    words: (id: string) => things.get(id)!.versions.at(-1)!.toString(),
    close: () => void server.close(),
  };
}
