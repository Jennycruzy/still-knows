import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// A small AgentMail with a few inboxes. It answers in the shape the real one was seen to answer in.

const FOOT = '\n\n--\nSent via AgentMail';

export function localAgentMail(...inboxes: string[]) {
  const all: any[] = [];
  const calls: string[] = [];
  const names = new Map<string, any>();
  // `next` answers the next send with that status and does nothing. `cut` takes the next mail and then drops the line.
  const how: { next: number | null; cut: boolean; files: string } = { next: null, cut: false, files: '' };
  let clock = Date.now();

  function put(inbox: string, label: string, m: any) {
    all.push({ inbox_id: inbox, labels: [label], timestamp: new Date((clock += 1000)).toISOString(), ...m });
  }
  function carry(from: string, m: any) {
    const message_id = `<${all.length + 1}@mail.example>`;
    const mail = { message_id, from: `Someone <${from}>`, ...m, text: m.text + FOOT };
    put(from, 'sent', mail);
    for (const to of m.to) {
      const inbox = to.replace(/\+[^@]*@/, '@');
      if (inboxes.includes(inbox)) put(inbox, 'received', { ...mail, headers: m.headers ?? {} });
    }
    return { message_id, thread_id: 't' };
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x');
    calls.push(`${req.method} ${decodeURIComponent(url.pathname)}`);
    const parts = [];
    for await (const part of req) parts.push(part);
    const say = (status: number, body: unknown) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    const [, inbox, rest] = /^\/v0\/inboxes\/([^/]+)\/messages(\/.*)?$/.exec(decodeURIComponent(url.pathname)) ?? [];
    if (!inbox || !inboxes.includes(inbox)) return say(403, { error: 'endpoint not allowed' });
    if (req.method === 'POST' && (rest === '/send' || rest?.endsWith('/reply'))) {
      if (how.next) {
        const status = how.next;
        how.next = null;
        return say(status, {});
      }
      const name = String(req.headers['idempotency-key']);
      if (!names.has(name)) names.set(name, carry(inbox, { ...(rest === '/send' ? {} : { in_reply_to: rest.slice(1, -'/reply'.length) }), ...JSON.parse(Buffer.concat(parts).toString()) }));
      if (how.cut) {
        how.cut = false;
        return void req.socket.destroy();
      }
      return say(200, names.get(name));
    }
    const file = rest && /\/attachments\/([^/]+)$/.exec(rest);
    if (file) return say(200, { attachment_id: file[1], download_url: how.files + file[1] });
    const here = all.filter((m) => m.inbox_id === inbox);
    if (rest) {
      const one = here.find((m) => `/${m.message_id}` === rest);
      return one ? say(200, one) : say(404, {});
    }
    const { limit, page_token, after, labels, ascending } = Object.fromEntries(url.searchParams);
    const some = here.filter((m) => (!after || m.timestamp > after) && (!labels || m.labels.includes(labels)));
    if (ascending !== 'true') some.reverse();
    const at = Number(page_token ?? 0);
    const end = at + Number(limit);
    say(200, { messages: some.slice(at, end).map(({ text, in_reply_to, ...m }) => m), ...(end < some.length ? { next_page_token: String(end) } : {}) });
  });
  return new Promise<{ url: string; all: any[]; calls: string[]; how: typeof how; carry: typeof carry; close: () => void }>((ok) => {
    server.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, all, calls, how, carry, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}
