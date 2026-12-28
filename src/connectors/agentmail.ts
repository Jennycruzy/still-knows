import { createHash } from 'node:crypto';
import { config } from '../config.ts';
import { through } from '../gate.ts';

// The only file that talks to AgentMail. It holds no key: the connector adds one on the way out.
// It writes from the inboxes it is given, and reads the first of them. It cannot name another.

// `answers` is the mail it is written under. `turn` tells apart two mails with the very same words.
export type Mail = { from: string; to: string; subject: string; body: string; picture: { name: string; bytes: Buffer } | null; answers?: string | null; turn?: number };
export type Sent = { id: string; to: string; body: string };
// `answers` holds the mails this one says it is an answer to.
export type Came = { id: string; from: string; to: string[]; received: number; headers: Record<string, string>; body: string; answers?: string[]; files?: { id: string; name: string; size: number }[] };
export type Mailer = {
  inbox: string; // our own address; each case adds its own plus part
  send(mail: Mail): Promise<{ id: string }>;
  sent(from: string): Promise<Sent[]>;
  came(since: number): Promise<Came[]>; // what others wrote to us, and never our own mail
  file(mail: string, id: string, most: number): Promise<Buffer | null>; // null when it is bigger than `most` bytes
};

// The mail was turned away before it was taken, so trying again cannot send it twice. Any other error leaves us unsure.
export class NotTaken extends Error {}
export class MailAway extends Error {}

const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string');
const withoutPlus = (address: string) => address.replace(/\+[^@]*@/, '@');
// Files are fetched from here and from nowhere else, whatever address the mail service names.
const FILES = 'https://cdn.agentmail.to/attachments/';
// The free plan writes this line under every mail. It is not part of what anyone said.
const words = (m: any) => (list(m.text)[0] ?? list(m.extracted_text)[0] ?? '').replace(/\s*\n-- ?\r?\nSent via AgentMail\s*$/, '');

export function mailerAt(base: string, inbox: string, others: string[] = [], files = FILES): Mailer {
  const ours = [inbox, ...others];
  const read = new Map<string, any>();
  const at = (from: string) => `${base.replace(/\/$/, '')}/v0/inboxes/${from}/messages`;
  const wait = () => AbortSignal.timeout(config.mail_seconds_per_call * 1000);

  async function get(path: string): Promise<any> {
    const res = await through(`${at(inbox)}${path}`, { redirect: 'manual', signal: wait() }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : void res?.body?.cancel().catch(() => {});
    if (!body || typeof body !== 'object') throw new MailAway(res ? `the mail answered ${res.status}` : 'the mail cannot be reached');
    return body;
  }

  async function* listed(ask: Record<string, string>) {
    let next: string | undefined;
    for (let page = 0; page < config.mail_pages; page++) {
      const { messages, next_page_token } = await get(`?${new URLSearchParams({ limit: String(config.mail_per_page), ...ask, ...(next ? { page_token: next } : {}) })}`);
      if (!Array.isArray(messages)) throw new MailAway('the mail gave an answer we cannot read');
      yield* messages.filter((m) => typeof m?.message_id === 'string');
      if (!(next = list(next_page_token)[0])) return;
    }
    throw new MailAway('there is more mail than we look through');
  }

  // A list tells who and when. The words come one mail at a time, and a mail does not change once it is there.
  async function whole(id: string): Promise<any> {
    if (!read.has(id)) {
      const m = await get(`/${encodeURIComponent(id)}`);
      if (read.size >= config.mail_kept_in_mind) read.delete(read.keys().next().value!);
      read.set(id, m);
    }
    return read.get(id);
  }

  return {
    inbox,

    async send(mail) {
      const from = withoutPlus(mail.from);
      if (!ours.includes(from)) throw new NotTaken('that is not an inbox of ours');
      const body = JSON.stringify({
        to: [mail.to], ...(mail.answers ? {} : { subject: mail.subject }), text: mail.body, ...(mail.from === from ? {} : { reply_to: [mail.from] }),
        ...(mail.picture ? { attachments: [{ filename: mail.picture.name, content_type: 'image/png', content: mail.picture.bytes.toString('base64') }] } : {}),
      });
      // The same mail always has the same name, so if it is asked for twice within a day it still goes once.
      const headers = { 'content-type': 'application/json', 'idempotency-key': createHash('sha256').update([from, mail.answers, mail.turn, body].filter((x) => x !== undefined && x !== null).join('\n')).digest('hex') };
      const res = await through(`${at(from)}/${mail.answers ? `${encodeURIComponent(mail.answers)}/reply` : 'send'}`, { method: 'POST', headers, body, redirect: 'manual', signal: wait() }).catch((e) => {
        throw new (['ECONNREFUSED', 'ENOTFOUND'].includes(e?.cause?.code) ? NotTaken : MailAway)('the mail cannot be reached');
      });
      const said: any = await res.json().catch(() => null);
      if (res.ok && typeof said?.message_id === 'string') return { id: said.message_id };
      const refused = res.status >= 400 && res.status < 500 && ![408, 409].includes(res.status);
      throw new (refused ? NotTaken : MailAway)(`the mail answered ${res.status}`);
    },

    async sent(from) {
      const mine: Sent[] = [];
      for await (const m of listed({ labels: 'sent' })) {
        if (!list(m.labels).includes('sent') || !list(m.reply_to).includes(from)) continue;
        mine.push({ id: m.message_id, to: list(m.to)[0] ?? '', body: words(await whole(m.message_id)) });
      }
      return mine;
    },

    // Mail that failed the sender check, and mail held as spam, is not in this list unless it is asked for. We do not ask.
    async came(since) {
      const letters: Came[] = [];
      for await (const m of listed({ after: new Date(since - 1000).toISOString(), ascending: 'true' })) {
        const from = list(m.from)[0];
        if (!list(m.labels).includes('received') || !from) continue;
        const full = await whole(m.message_id);
        letters.push({
          id: m.message_id, from, to: [...list(m.to), ...list(m.cc)], received: Date.parse(m.timestamp), body: words(full), headers: full.headers ?? {},
          answers: [...list(full.in_reply_to), ...list(full.references)],
          files: (Array.isArray(full.attachments) ? full.attachments : []).filter((a: any) => typeof a?.attachment_id === 'string')
            .map((a: any) => ({ id: a.attachment_id, name: list(a.filename)[0] ?? `file.${list(a.content_type)[0]?.split('/')[1] ?? 'bin'}`, size: Number(a.size) || 0 })),
        });
      }
      return letters;
    },

    async file(mail, id, most) {
      const { download_url } = await get(`/${encodeURIComponent(mail)}/attachments/${encodeURIComponent(id)}`);
      if (typeof download_url !== 'string' || !new URL(download_url).href.startsWith(files)) throw new MailAway('the mail named a place for the file that we do not go to');
      const res = await fetch(download_url, { redirect: 'manual', signal: wait() }).catch(() => null);
      if (!res?.ok || !res.body) throw new MailAway('the file in the mail cannot be fetched');
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const part of res.body) {
          if ((size += part.length) > most) return null;
          parts.push(part);
        }
      } catch {
        throw new MailAway('the file in the mail broke off');
      }
      return Buffer.concat(parts);
    },
  };
}
