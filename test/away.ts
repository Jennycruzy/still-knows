import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { mailerAt } from '../src/connectors/agentmail.ts';
import { boxAt, BoxAway } from '../src/connectors/box.ts';
import { voiceAt } from '../src/connectors/deepgram.ts';
import { modelAt, type Ask } from '../src/connectors/model.ts';
import { MeaningAway, meaningAt } from '../src/connectors/pinecone.ts';
import { getCase } from '../src/home/cases.ts';
import { FAMILY } from '../src/home/db.ts';
import { startDigs } from '../src/home/digs.ts';
import { startDoor } from '../src/home/door.ts';
import { LETTERS_IN, NOTE, startFamilyCopy } from '../src/home/familycopy.ts';
import { keepFile, readWaiting, soundOf } from '../src/home/intake.ts';
import { startMailroom } from '../src/home/mail.ts';
import { placeNew } from '../src/home/meaning.ts';
import { startCompany } from '../src/home/play_company.ts';
import { CLAIMS } from '../src/home/prompts.ts';
import { blackOutAt, readerAt, unzipAt } from '../src/home/reader_client.ts';
import { serve } from '../src/home/routes.ts';
import { startPost, TEST_INBOX } from '../src/home/send.ts';
import { speechFrom } from '../src/home/sound.ts';
import { hearWaiting } from '../src/home/voice.ts';
import { unzip, ZipRefused } from '../src/reader/zip.ts';
import { localAgentMail } from './agentmail.ts';
import { localBox } from './box.ts';
import { companyModel, letterText, PLAN, plainReader, sampleModel, takesWords, wholeHouse, type Id } from './desk.ts';
import { makeZip } from './make.ts';

// Each service outside is cut off in turn, four ways: the line drops, it says 429, it says 500, it answers with
// something that is not JSON. The real connectors are used, against local stand-ins that can be made to fail.
// Each time the page must stay up, the case must still be there, nothing may be stamped or sent that should not
// be, what she is told must be plain and true, and when the service is back the work must go on.

const WAYS = [['the line drops', 'dropped'], ['it answers 429', 'busy'], ['it answers 500', 'broken'], ['it answers with a web page where JSON should be', 'babbling']] as const;
type Way = (typeof WAYS)[number][1] | 'there';
type Asked = { method: string; path: string; type: string; body: Buffer };

// A local stand-in for a service outside. While it is "there" it answers as the real one would.
async function standIn(real: (asked: Asked) => Promise<{ code?: number; type?: string; body: Buffer | string | object }>) {
  const is = { way: 'there' as Way, when: (_: Asked) => true as boolean, failed: 0, served: 0 };
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part);
    const asked = { method: req.method!, path: req.url!, type: String(req.headers['content-type'] ?? ''), body: Buffer.concat(parts), headers: req.headers };
    if (is.way !== 'there' && is.when(asked)) {
      is.failed++;
      if (is.way === 'dropped') return void req.socket.destroy();
      if (is.way === 'busy') return void res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '1' }).end('{"error":"too many requests"}');
      if (is.way === 'broken') return void res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"internal error"}');
      return void res.writeHead(200, { 'content-type': 'text/html' }).end('<html><body><h1>Service Temporarily Unavailable</h1></body></html>');
    }
    is.served++;
    const out = await real(asked).catch(() => null);
    if (!out) return void req.socket.destroy();
    const body = Buffer.isBuffer(out.body) || typeof out.body === 'string' ? out.body : JSON.stringify(out.body);
    res.writeHead(out.code ?? 200, { 'content-type': out.type ?? 'application/json' }).end(body);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  after(() => { server.close(); server.closeAllConnections(); });
  const cut = (way: Way, when: (asked: Asked) => boolean = () => true) => Object.assign(is, { way, when, failed: 0 });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, is, cut, back: () => cut('there') };
}
// A stand-in that passes everything on to a fuller one, when it is there.
const inFrontOf = (target: string) => standIn(async ({ method, path, body, ...asked }) => {
  const headers = Object.fromEntries(Object.entries((asked as unknown as { headers: Record<string, string> }).headers).filter(([k]) => !['host', 'connection', 'content-length', 'transfer-encoding'].includes(k)));
  const res = await fetch(`${target}${path}`, { method, headers, body: ['GET', 'HEAD'].includes(method) ? undefined : new Uint8Array(body), redirect: 'manual' });
  return { code: res.status, type: res.headers.get('content-type') ?? 'application/json', body: Buffer.from(await res.arrayBuffer()) };
});

const { db, dataDir, proofId } = await wholeHouse();

// The model: a scripted one behind the same wire the real one speaks.
let letterNow: Id = 'pinefield';
let scripted: Ask | null = null;
const jobOf = (name: string) => name.split('/')[1] as 'read' | 'propose' | 'doubt' | 'small';
const model = await standIn(async ({ body }) => {
  const wire = JSON.parse(body.toString());
  const job = jobOf(wire.model);
  const system = wire.messages.find((m: { role: string }) => m.role === 'system')?.content as string | undefined;
  const messages = wire.messages.filter((m: { role: string }) => m.role !== 'system').map((m: { role: string; content: unknown }) => ({ role: m.role, text: typeof m.content === 'string' ? m.content : (m.content as { text: string }[])?.[0]?.text ?? '' }));
  const about = job === 'small' || (job === 'doubt' && system?.includes(CLAIMS.company_cleared));
  if (job === 'read') {
    // A letter from the family folder says by its file name which sample it is. On the page it is the one just tapped.
    const { id, name } = db.prepare("SELECT c.id, (SELECT p.name FROM letters l JOIN papers p ON p.id = l.paper_id WHERE l.case_id = c.id ORDER BY l.id DESC LIMIT 1) AS name FROM cases c WHERE c.state = 'digging' ORDER BY c.id DESC").get() as { id: number; name: string | null };
    const which = (Object.keys(PLAN) as Id[]).find((k) => name === `${k}.jpg`) ?? letterNow;
    scripted = sampleModel(db, proofId, which, id, 0.001).ask;
  }
  const said = await (about ? companyModel : scripted!)({ job, system, messages, max_tokens: wire.max_tokens });
  return { body: { choices: [{ message: { content: said.text, tool_calls: said.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }], usage: { cost: 0.001 } } };
});
const jobAsked = (asked: Asked) => jobOf(JSON.parse(asked.body.toString()).model);
const ask = modelAt(model.url, { read: 'maker/read', propose: 'maker/propose', doubt: 'maker/doubt', small: 'maker/small' });

// The search by meaning: takes what it is given, and finds nothing.
const meaningIn = await standIn(async ({ path, body }) => ({ body: path === '/embed' ? { data: JSON.parse(body.toString()).inputs.map(() => ({ values: [0.1, 0.2] })) } : path.endsWith('/query') ? { matches: [] } : { namespaces: {} } }));
const meaning = meaningAt(meaningIn.url, 'papers');

// The voice service: hears the same few words in anything, and says anything in three bytes.
const voiceIn = await standIn(async ({ path }) => (path.startsWith('/v1/listen')
  ? { body: { metadata: { duration: 2 }, results: { channels: [{ alternatives: [{ words: ['I', 'paid', 'the', 'water', 'in', 'June.'].map((word, i) => ({ word, start: i * 0.3, end: i * 0.3 + 0.2 })) }] }] } } }
  : { type: 'audio/mpeg', body: Buffer.from('mp3') }));
const voice = voiceAt(voiceIn.url);

// The reader: takes the bytes of a file as its words, and a zip apart.
const readerIn = await standIn(async ({ path, body }) => {
  const at = new URL(path, 'http://reader');
  if (at.pathname === '/redact') return { body: { png: JSON.parse(body.toString()).png } };
  if (at.pathname === '/unzip') {
    try {
      return { body: { files: unzip(body, { files: 20, bytes: 25e6 }).map((f) => ({ name: f.name, bytes: f.bytes.toString('base64') })) } };
    } catch (e) {
      if (e instanceof ZipRefused) return { code: 413, body: { error: e.message } };
      throw e;
    }
  }
  const name = at.searchParams.get('name')!;
  const known = await plainReader(body, name, 10);
  return { body: known.how === 'unopened' ? await takesWords(body, name, 10) : known };
});
const reads = readerAt(readerIn.url, 0);

// Box and the mail service: the fuller local ones, each behind a stand-in that can be cut off.
const cloud = localBox();
after(cloud.close);
const boxIn = await inFrontOf(cloud.url);
const OURS = 'walter@still-knows.example';
const office = await localAgentMail(OURS, TEST_INBOX);
after(office.close);
const mailIn = await inFrontOf(office.url);
const mailer = mailerAt(mailIn.url, OURS, [TEST_INBOX]);

// The house, wired the way the real one is: a reading that fails leaves the papers waiting, and says so to nobody but the log.
let reading: Promise<unknown> = Promise.resolve();
const readOnce = async () => {
  await readWaiting(db, dataDir, reads).catch(() => {});
  await hearWaiting(db, dataDir, voice).catch(() => {});
  await placeNew(db, meaning).catch((e) => { if (!(e instanceof MeaningAway)) throw e; });
};
const read = () => (reading = reading.then(readOnce));
const post = startPost({ db, dataDir, mailer });
const room = startMailroom({ db, dataDir, mailer, ask });
const digs = startDigs({ db, dataDir, ask, meaning, limits: { steps: 25, spend: 0.2, seconds: 30 }, day: 1000, page_wait: 0.05 });
const company = startCompany({ db, mailer, inbox: TEST_INBOX });
const page = serve({
  db, dataDir, post, digs, company, speech: speechFrom(db, dataDir, voice), blackOut: blackOutAt(readerIn.url), meaning, day: { db, dataDir, ask, post, room },
  pageDir: join(import.meta.dirname, '../page'), read, unzip: unzipAt(readerIn.url, 0),
});
await new Promise<void>((ok) => page.listen(0, '127.0.0.1', ok));
after(() => { page.close(); page.closeAllConnections(); });
const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;
const copy = startFamilyCopy({ db, dataDir, box: boxAt(boxIn.url, "Dad's post") });
const door = startDoor({ db, copy, digs, read: async () => void (await read()) });

let callers = 0;
async function browser() {
  const cookie = (await fetch(url, { headers: { 'x-forwarded-for': `10.6.${callers >> 4}.${++callers}` } })).headers.get('set-cookie')!.split(';')[0];
  const go = async (method: string, path: string, body?: Buffer | object, name?: string) => {
    const sent = body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body);
    const res = await fetch(`${url}${path}`, { method, headers: { cookie, origin: url, ...(name ? { 'x-file-name': encodeURIComponent(name) } : {}) }, body: sent });
    const type = res.headers.get('content-type') ?? '';
    const text = await res.text();
    return { code: res.status, type, text, body: type === 'application/json' ? JSON.parse(text) : text };
  };
  // A sample letter, tapped and watched to the end the way the page does it.
  const tap = async (id: Id) => {
    letterNow = id;
    const { case_id } = (await go('POST', '/api/letters', { sample: id })).body as { case_id: number };
    const watched = await go('GET', `/api/cases/${case_id}/events`);
    return { case_id, watched, card: async () => (await go('GET', `/api/cases/${case_id}`)).body };
  };
  return { id: cookie.split('=')[1], go, tap };
}
type Browser = Awaited<ReturnType<typeof browser>>;

// The page is up, and it still has the case.
async function stillStanding(who: Browser, case_id?: number) {
  const pile = await who.go('GET', '/api/cases');
  assert.deepEqual([pile.code, pile.type], [200, 'application/json']);
  if (case_id) assert.ok(pile.body.cases.some((c: { id: number }) => c.id === case_id), 'the case is still on her pile');
  assert.equal((await who.go('GET', '/')).code, 200);
}
// What the page tells her never repeats what a broken service said.
const noneOfTheirs = (text: string) => assert.doesNotMatch(text, /Temporarily Unavailable|internal error|too many requests|<html|ECONNRESET|fetch failed|socket|SyntaxError|\bat \w+ \(/);
const count = (sql: string, ...values: (string | number)[]) => (db.prepare(`SELECT count(*) AS n FROM ${sql}`).get(...values) as { n: number }).n;
const lastWords = (watched: { text: string }) => JSON.parse(watched.text.trim().split('\n').at(-1)!.replace(/^data: /, '')) as { words?: string };
const STUCK = 'I could not finish. Nothing was sent. Try again.';
// Her yes, as the page gives it: the words she was shown, by their token.
const sayYesTo = async (who: Browser, reply_id: number) => who.go('POST', `/api/replies/${reply_id}/approve`, { token: (await who.go('PUT', `/api/replies/${reply_id}`, {})).body.token });

export const PARTS = ['what opens and answers a letter', 'what carries mail and files'] as const;

// One part to a test file, so that neither file runs long. Both stand on the same house and the same stand-ins.
export function cutOff(part: (typeof PARTS)[number]) {
  const never = (() => {}) as unknown as typeof test;
  const [opening, carrying] = part === PARTS[0] ? [test, never] : [never, test];

  for (const [said, way] of WAYS) {
    for (const [when, job] of [['as the letter is read', 'read'], ['as his papers are looked through', 'propose']] as const) {
      opening(`the model, when ${said} ${when}: the letter is kept without a stamp, she is told to try again, and trying again works`, async (t) => {
        t.after(model.back);
        const a = await browser();
        model.cut(way, (asked) => jobAsked(asked) === job);
        const { case_id, watched, card } = await a.tap('pinefield');
        assert.ok(model.is.failed >= 2, 'it was tried again before giving up');
        assert.match(watched.text, /event: stuck\n/);
        assert.equal(lastWords(watched).words, STUCK);
        noneOfTheirs(watched.text);
        const stuck = await card();
        assert.deepEqual([stuck.state, stuck.answer, stuck.reply ?? null], ['stuck', null, null]);
        noneOfTheirs(JSON.stringify(stuck));
        assert.deepEqual([count('replies WHERE case_id = ?', case_id), count('messages WHERE case_id = ?', case_id)], [0, 0]);
        await stillStanding(a, case_id);

        model.back();
        assert.match((await a.go('GET', `/api/cases/${case_id}/events`)).text, /event: reply_ready\n/);
        const done = await card();
        assert.deepEqual([done.state, done.answer, done.reason], ['judged', 'not_owed', 'cancelled']);
      });
    }

    opening(`the model, when ${said} at the second reading: no stamp stands on one reading alone`, async (t) => {
      t.after(model.back);
      const a = await browser();
      model.cut(way, (asked) => jobAsked(asked) === 'doubt');
      const { case_id, watched, card } = await a.tap('pinefield');
      const now = await card();
      assert.ok(model.is.failed >= 1);
      assert.deepEqual([now.state, now.answer, now.reason], ['judged', 'cant_tell', null], 'the first model said not owed, and that was not enough');
      assert.equal(now.failed_check, 'no_doubt');
      noneOfTheirs(watched.text + JSON.stringify(now));
      assert.equal(count("messages WHERE case_id = ? AND direction = 'out'", case_id), 0);
      await stillStanding(a, case_id);
      model.back();
    });

    opening(`the search by meaning, when ${said}: the plain search carries on alone, the answer is the same, and the log says so`, async (t) => {
      t.after(meaningIn.back);
      const a = await browser();
      meaningIn.cut(way);
      // A new paper of his comes in while it is away. It is read and searchable by its words; only its place by meaning waits.
      const paper = keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: 'Saved', name: `garden gate ${WAYS.findIndex((w) => w[1] === way) + 1}.txt`, bytes: Buffer.from(`Kept while ${said}.\nThe garden gate was mended in May 2019.`), role: 'paper' });
      await readWaiting(db, dataDir, reads);
      await assert.rejects(placeNew(db, meaning), MeaningAway);
      const before = count('placed');
      assert.deepEqual([count("papers WHERE id = ? AND state = 'done'", paper.id), count('placed WHERE paper_id = ?', paper.id)], [1, 0], 'not marked as placed when it was not');
      const { case_id, watched, card } = await a.tap('water');
      assert.ok(meaningIn.is.failed >= 1, 'it was asked');
      const now = await card();
      assert.deepEqual([now.state, now.answer, now.failed_check], ['judged', 'owed', null]);
      noneOfTheirs(watched.text + JSON.stringify(now));
      const told = db.prepare("SELECT text FROM log WHERE case_id = ? AND kind = 'away' AND public = 1").all(case_id) as { text: string }[];
      assert.ok(told.length >= 1 && told.every((l) => l.text === 'the meaning search did not answer, so only his own words were searched'), 'said in the log, in our own words');
      const asked = await a.go('POST', '/api/questions', { words: 'water account 3381-07' });
      assert.deepEqual([asked.code, asked.body.papers.length > 0], [200, true]);
      assert.equal(count('placed'), before);
      await stillStanding(a, case_id);
      meaningIn.back();
      await placeNew(db, meaning);
      assert.equal(count('placed WHERE paper_id = ?', paper.id), 1, 'and placed once the search is back');
    });

    opening(`the voice service, when ${said}: a spoken question and a reading aloud are turned away plainly, his voice notes wait, and letters go on`, async (t) => {
      t.after(voiceIn.back);
      const a = await browser();
      const { case_id } = await a.tap('pinefield');
      // One of his voice notes, opened by the reader and waiting to be listened to.
      const sound = Buffer.from(`RIFF a note kept while ${way}`);
      const note = keepFile(db, dataDir, { archive_id: FAMILY, visit_id: FAMILY, folder: 'Voice notes', name: `note ${way}.wav`, bytes: sound, role: 'paper' });
      db.prepare("UPDATE papers SET state = 'sound_waiting' WHERE id = ?").run(note.id);
      writeFileSync(soundOf(dataDir, { visit_id: FAMILY, sha256: createHash('sha256').update(sound).digest('hex') }), sound);
      const state = () => ({ ...(db.prepare('SELECT state, how FROM papers WHERE id = ?').get(note.id) as { state: string; how: string | null }) });

      voiceIn.cut(way);
      const spoken = await a.go('POST', '/api/speech/ask', Buffer.from('RIFF her question'));
      assert.deepEqual([spoken.code, spoken.body], [503, { error: 'waking' }]);
      // What it sends where sound should be has a test of its own, below.
      if (way !== 'babbling') {
        const aloud = await a.go('POST', '/api/speech', { case_id });
        assert.deepEqual([aloud.code, aloud.body], [503, { error: 'waking' }]);
      }
      await assert.rejects(hearWaiting(db, dataDir, voice));
      await read();
      assert.deepEqual(state(), { state: 'sound_waiting', how: null }, 'his note is neither lost nor marked as heard');
      assert.ok(voiceIn.is.failed >= (way === 'babbling' ? 2 : 3));
      // A letter does not need the voice service.
      const other = await a.tap('water');
      assert.equal((await other.card()).answer, 'owed');
      await stillStanding(a, case_id);

      voiceIn.back();
      assert.deepEqual((await a.go('POST', '/api/speech/ask', Buffer.from('RIFF her question'))).body, { words: 'I paid the water in June.' });
      assert.equal((await a.go('POST', '/api/speech', { case_id })).type, 'audio/mpeg');
      await read();
      assert.deepEqual(state(), { state: 'done', how: 'speech' });
    });

    opening(`the reader, when ${said}: her letter and papers are kept and wait, a zip is turned away whole, and all are read once it is back`, async (t) => {
      t.after(readerIn.back);
      const a = await browser();
      readerIn.cut(way);
      const paper = `Pinefield Health Club\nPlease cancel my membership, account PF-20417, from 30 November 2009.\nWalter Pruett\n3 November 2009\nSent while ${said}.`;
      assert.equal((await a.go('PUT', `/api/papers/${createHash('sha256').update(paper).digest('hex')}`, Buffer.from(paper), 'cancel.doc')).code, 200);
      const sent = await a.go('POST', '/api/letters', Buffer.from(`${letterText('pinefield')}\nSent while ${said}.`), 'IMG_0001.jpg');
      assert.equal(sent.code, 202);
      await reading;
      assert.ok(readerIn.is.failed >= 2);
      const list = (await a.go('GET', '/api/papers')).body;
      assert.deepEqual([list.mine, list.letters, list.waiting, list.ready, list.unopened.length], [1, 1, 1, 0, 0], 'waiting, and not written off as files that cannot be opened');
      assert.deepEqual((await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body, { waiting: true });
      assert.equal(readdirSync(join(dataDir, 'papers', a.id)).length, 2, 'both files are safe on disk');

      const zip = await a.go('POST', '/api/zips', makeZip([{ name: 'a.txt', bytes: Buffer.from('one') }]), 'old.zip');
      assert.deepEqual([zip.code, zip.body], [503, { error: 'waking' }]);
      assert.equal(count('papers WHERE visit_id = ?', a.id), 2, 'and nothing of the zip was half kept');
      // Covering a line on a reply needs the reader too. The reply stays as it was.
      const b = await browser();
      const { case_id, card } = await b.tap('pinefield');
      const { reply } = await card();
      const covered = await b.go('PUT', `/api/replies/${reply.id}`, { boxes: [[0.1, 0.1, 0.3, 0.2]] });
      assert.deepEqual([covered.code, covered.body, (await card()).reply.body, count('approvals')], [503, { error: 'waking' }, reply.body, count('approvals')]);
      noneOfTheirs(zip.text + covered.text + JSON.stringify(list));
      await stillStanding(a);
      await stillStanding(b, case_id);

      readerIn.back();
      await read();
      const opened = (await a.go('GET', `/api/letters/${sent.body.paper_id}`)).body;
      assert.ok(opened.case_id > 0);
      assert.deepEqual([(await a.go('GET', '/api/papers')).body.waiting, (await a.go('GET', '/api/papers')).body.ready], [0, 1]);
      assert.equal((await a.go('POST', '/api/zips', makeZip([{ name: 'a.txt', bytes: Buffer.from('one') }]), 'old.zip')).code, 200);
      assert.equal((await b.go('PUT', `/api/replies/${reply.id}`, { boxes: [[0.1, 0.1, 0.3, 0.2]] })).code, 200);
      await reading;
    });

    carrying(`the mail service, when ${said}: nothing goes that she does not know of, the company gets her reply once, and its answer is read when it can be`, async (t) => {
      t.after(mailIn.back);
      const a = await browser();
      const { case_id, card } = await a.tap('pinefield');
      const first = (await card()).reply as { id: number; body: string };
      const caseAddress = () => getCase(db, case_id, a.id)!.case_address!;
      const reached = () => office.all.filter((m) => m.inbox_id === TEST_INBOX && m.labels.includes('received') && JSON.stringify(m).includes(caseAddress()));
      const told = () => (db.prepare("SELECT text FROM log WHERE case_id = ? AND kind = 'late' AND public = 1 ORDER BY id").all(case_id) as { text: string }[]).map((l) => l.text);
      const later = () => Date.now() + 10 * 60_000;

      mailIn.cut(way);
      const yes = await sayYesTo(a, first.id);
      assert.deepEqual([yes.code, yes.body], [200, { state: 'approved_not_sent' }]);
      assert.ok(mailIn.is.failed >= 1);
      // 429 is a plain no. The other three leave us not knowing, and we say that and not more.
      const sure = way === 'busy';
      assert.deepEqual(told(), [sure ? 'reply not sent yet' : 'not sure the reply went']);
      assert.deepEqual([reached().length, count('approvals WHERE reply_id = ?', first.id)], [0, 1], 'nothing went, and her yes is not lost');
      const late = await card();
      assert.equal(late.state, 'approved_not_sent');
      noneOfTheirs(yes.text + JSON.stringify(late));
      await stillStanding(a, case_id);
      // While it is away, trying again sends nothing and moves nothing on.
      await post.settle(later());
      assert.deepEqual([reached().length, getCase(db, case_id, a.id)!.state], [0, 'approved_not_sent']);

      mailIn.back();
      await post.settle(later());
      if (!sure) {
        // It is not in the inbox's list of sent mail, so it never went. The same words wait for a new yes; nothing goes by itself.
        const again = (await card()).reply as { id: number; body: string };
        assert.deepEqual([again.id !== first.id, again.body, (await card()).state, reached().length], [true, first.body, 'approved_not_sent', 0]);
        assert.ok(told().includes('could not find the reply in the inbox, asked her again'));
        assert.deepEqual((await sayYesTo(a, again.id)).body, { state: 'waiting' });
      }
      await post.settle(later());
      assert.deepEqual([reached().length, getCase(db, case_id, a.id)!.state], [1, 'waiting'], 'one reply, once');
      assert.equal(reached()[0].text.includes(first.body), true);

      // The company answers. With the mail away her page still opens the case, and shows no more than it knows.
      // The local mail service counts its own seconds from when it was started, so this one is given the time it really is.
      office.carry(TEST_INBOX, { to: [caseAddress()], subject: 'Re: your letter', timestamp: new Date().toISOString(), text: 'Sorry, our mistake. Account PF-20417 was cancelled from 30 November 2009. Nothing is owed for January to March 2010.' });
      mailIn.cut(way);
      const unseen = count("log WHERE kind = 'late' AND text = 'could not look for replies' AND public = 0");
      await room.pageOpen(case_id, later());
      assert.equal(count("log WHERE kind = 'late' AND text = 'could not look for replies' AND public = 0"), unseen + 1, 'kept in our own log, not shown to her');
      await assert.rejects(room.poll(case_id));
      const waiting = await card();
      assert.equal(waiting.state, 'waiting');
      noneOfTheirs(JSON.stringify(waiting));
      await stillStanding(a, case_id);
      mailIn.back();
      await room.poll(case_id);
      assert.deepEqual([(await card()).state, reached().length], ['closed', 1]);
    });
  }

  opening('a web page that comes where sound should be is not kept and played to her as sound', { todo: 'speak() in src/connectors/deepgram.ts takes any 200 answer as sound, and readAloud() in src/home/voice.ts keeps it for the rest of the visit' }, async (t) => {
    t.after(voiceIn.back);
    const a = await browser();
    const { case_id } = await a.tap('pinefield');
    voiceIn.cut('babbling');
    const aloud = await a.go('POST', '/api/speech', { case_id });
    const kept = readdirSync(join(dataDir, 'papers', a.id)).filter((f) => f.endsWith('.spoken.mp3'));
    assert.deepEqual([aloud.code, aloud.body, kept], [503, { error: 'waking' }, []]);
    voiceIn.back();
    assert.equal((await a.go('POST', '/api/speech', { case_id })).text, 'mp3', 'and once the service is back she hears the real thing');
  });

  for (const [said, way] of WAYS) {
    carrying(`the mail service, when ${said}, as a visitor plays the company: the case goes on waiting and the answer can be played once the mail is back`, async (t) => {
      t.after(mailIn.back);
      const a = await browser();
      const { case_id, card } = await a.tap('pinefield');
      assert.deepEqual((await sayYesTo(a, (await card()).reply.id)).body, { state: 'waiting' });
      mailIn.cut(way);
      const played = await a.go('POST', `/api/cases/${case_id}/company`, { what: 'mistake' });
      assert.deepEqual([played.code, played.body, (await card()).state], [503, { error: 'waking' }, 'waiting']);
      assert.equal(count("messages WHERE case_id = ? AND direction = 'in'", case_id), 0);
      await stillStanding(a, case_id);
      mailIn.back();
      const mails = office.all.length;
      assert.equal((await a.go('POST', `/api/cases/${case_id}/company`, { what: 'mistake' })).code, 200);
      // The local mail service counts its own seconds from when it was started, so this mail is given the time it really is.
      for (const m of office.all.slice(mails)) m.timestamp = new Date().toISOString();
      await room.poll(case_id);
      assert.equal((await card()).state, 'closed');
    });
  }

  carrying('a company answer that could not be sent is not written in the open log as sent, and does not use up a turn', { todo: 'play() in src/home/play_company.ts logs "played the company and wrote back" and counts the turn before the mail is handed over' }, async (t) => {
    t.after(mailIn.back);
    const a = await browser();
    const { case_id, card } = await a.tap('pinefield');
    await sayYesTo(a, (await card()).reply.id);
    mailIn.cut('broken');
    await a.go('POST', `/api/cases/${case_id}/company`, { what: 'mistake' });
    assert.equal(count("log WHERE case_id = ? AND kind = 'play'", case_id), 0);
  });

  carrying('a reply that went as the line dropped is found in the inbox afterwards, and is not sent a second time', async (t) => {
    t.after(mailIn.back);
    const a = await browser();
    const { case_id, card } = await a.tap('pinefield');
    const { reply } = await card();
    // The mail service takes the mail and then the line drops, so no answer comes back.
    office.how.cut = true;
    assert.deepEqual((await sayYesTo(a, reply.id)).body, { state: 'approved_not_sent' });
    const reached = () => office.all.filter((m) => m.inbox_id === TEST_INBOX && m.labels.includes('received') && JSON.stringify(m).includes(getCase(db, case_id, a.id)!.case_address!)).length;
    assert.equal(reached(), 1);
    await post.settle(Date.now() + 10 * 60_000);
    assert.deepEqual([(await card()).state, (await card()).reply.id, reached()], ['waiting', reply.id, 1]);
  });

  carrying('while the inbox cannot be looked into, she is not asked to say yes again to a reply that may have gone', { todo: 'settle() in src/home/send.ts reads a look that failed as "not in the inbox": it asks her again and logs that it could not find the reply' }, async (t) => {
    t.after(mailIn.back);
    const a = await browser();
    const { case_id, card } = await a.tap('pinefield');
    const { reply } = await card();
    office.how.cut = true;
    await sayYesTo(a, reply.id);
    mailIn.cut('broken');
    await post.settle(Date.now() + 10 * 60_000);
    const lines = (db.prepare("SELECT text FROM log WHERE case_id = ? AND kind = 'late' AND public = 1 ORDER BY id").all(case_id) as { text: string }[]).map((l) => l.text);
    assert.deepEqual([count('replies WHERE case_id = ?', case_id), lines], [1, ['not sure the reply went']]);
  });

  carrying('the family folder, cut off each of the four ways: a look that fails harms nothing, a letter in it is still answered, and it is filed once the folder is back', async (t) => {
    t.after(boxIn.back);
    await door.look();
    const lettersIn = cloud.named(LETTERS_IN)!.id;
    const newest = () => db.prepare('SELECT id, state, answer, box_folder FROM cases WHERE visit_id = ? ORDER BY id DESC LIMIT 1').get(FAMILY) as { id: number; state: string; answer: string | null; box_folder: string | null } | undefined;
    const cases = () => count('cases WHERE visit_id = ?', FAMILY);
    const filed = () => cloud.inside(cloud.named("Dad's post")!.id).flatMap((f) => (f.folder ? cloud.inside(f.id).map((g) => `${f.name}/${g.name}`) : [f.name])).sort();
    assert.equal(cases(), 0);

    // Two letters at once the first time, so one copy that cannot be made is seen not to hold up the next letter.
    const letters: Id[][] = [['pinefield', 'water'], ['evergreen'], [], []];
    for (const [said, way] of WAYS) {
      const ids = letters.shift()!;
      for (const id of ids) cloud.add(lettersIn, `${id}.jpg`, Buffer.from(letterText(id)));
      const [had, before, last] = [cases(), filed(), newest()];

      // Nothing of the folder answers at all.
      boxIn.cut(way);
      await door.look();
      assert.ok(boxIn.is.failed >= 1, said);
      await assert.rejects(copy.takeIn(), BoxAway, said);
      if (last) await assert.rejects(copy.copyCase(last.id), BoxAway, said);
      assert.deepEqual([cases(), filed(), newest()], [had, before, last], `${said}: nothing was half taken in, and what is there is as it was`);
      const a = await browser();
      await stillStanding(a);
      assert.equal((await (await a.tap('evergreen')).card()).answer, 'cant_tell', `${said}: the page goes on answering letters`);

      // The folder can be read and not written to. Every letter in it is answered all the same; only the copies wait.
      boxIn.cut(way, (asked) => asked.method !== 'GET');
      await door.look();
      const fresh = db.prepare('SELECT state, answer, box_folder FROM cases WHERE visit_id = ? ORDER BY id DESC LIMIT ?').all(FAMILY, ids.length).reverse().map((c) => ({ ...c }));
      assert.deepEqual(fresh, ids.map((id) => ({ state: 'judged', answer: PLAN[id].answer, box_folder: null })), `${said}: answered, and not yet filed`);
      assert.deepEqual([cases(), filed()], [had + ids.length, before]);

      boxIn.back();
      await door.look();
      assert.equal(cases(), had + ids.length, `${said}: taken in once, not again`);
      for (const c of db.prepare('SELECT box_folder FROM cases WHERE visit_id = ?').all(FAMILY) as { box_folder: string | null }[]) {
        assert.ok(c.box_folder && cloud.inside(c.box_folder).some((f) => f.name === NOTE), `${said}: filed once the folder could be written to`);
      }
    }
    const answers = (db.prepare('SELECT answer FROM cases WHERE visit_id = ? ORDER BY id').all(FAMILY) as { answer: string }[]).map((c) => c.answer);
    assert.deepEqual(answers, ['not_owed', 'owed', 'cant_tell']);
    assert.equal(count('approvals a JOIN replies r ON r.id = a.reply_id JOIN cases c ON c.id = r.case_id WHERE c.visit_id = ?', FAMILY), 0, 'and nobody said yes for her');
  });
}
