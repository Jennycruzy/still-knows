import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');
const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => `src/${f}`);

const direct = new Map(files.map((file) => {
  const text = readFileSync(join(root, file), 'utf8');
  const found = [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);
  return [file, found.map((f) => (f.startsWith('.') ? relative(root, join(root, dirname(file), f)) : f))];
}));

function everything(file: string, seen = new Set<string>()): Set<string> {
  for (const next of direct.get(file) ?? []) if (!seen.has(next)) everything(next, seen.add(next));
  return seen;
}

const home = (...names: string[]) => names.map((n) => `src/home/${n}.ts`);
const APPROVE = 'src/approve/';
const CONNECTORS = 'src/connectors/';
const MODEL = 'src/connectors/model.ts';
const BOX = 'src/connectors/box.ts';

// file, what it must stay away from, what is let through, and whether imports of imports count too
const BANS: [file: string, never: string[], except: string[], deep: boolean][] = [
  ['src/config.ts', [''], [], false],
  ['src/gate.ts', [''], ['src/config.ts'], false],
  ['src/home/main.ts', [CONNECTORS], [], false],
  ['src/home/run.ts', [APPROVE, ...home('send')], [], false],
  ['src/home/run_set.ts', [APPROVE, ...home('send')], [], false],
  ['src/home/routes.ts', [CONNECTORS], [], false],
  ['src/home/visits.ts', [CONNECTORS, ...home('agent')], [], false],
  ['src/home/db.ts', ['src/'], ['src/config.ts'], false],
  ['src/home/intake.ts', ['src/reader/'], [], false],
  ['src/home/reader_client.ts', [CONNECTORS], [], false],
  ['src/home/search.ts', [CONNECTORS], [], false],
  ['src/home/facts.ts', [''], [], false],
  ['src/home/ended.ts', [''], ['src/home/facts.ts'], false],
  ['src/home/sums.ts', [''], ['src/home/facts.ts'], false],
  ['src/home/prompts.ts', [''], [], false],
  ['src/home/agent.ts', [APPROVE, CONNECTORS, ...home('send', 'mail', 'daily', 'routes', 'db'), 'node:fs', 'node:net', 'node:http', 'node:child_process'], [MODEL], true],
  ['src/home/decide.ts', [CONNECTORS, ...home('agent')], [MODEL], false],
  ['src/home/cases.ts', [CONNECTORS, ...home('agent')], [], false],
  ['src/home/repeats.ts', [APPROVE, CONNECTORS, ...home('agent', 'run', 'send')], [], false],
  ['src/home/samplepapers.ts', ['src/'], home('db', 'intake', 'search'), false],
  ['src/home/people.ts', ['src/'], ['src/home/db.ts'], false],
  ['src/home/replies.ts', [CONNECTORS, ...home('agent')], [], false],
  ['src/approve/approve.ts', [CONNECTORS, ...home('agent', 'send')], [], true],
  ['src/home/send.ts', home('agent'), [], false],
  ['src/home/play_company.ts', [APPROVE, ...home('agent', 'send')], [], false],
  ['src/home/mail.ts', [APPROVE, ...home('agent')], [], false],
  ['src/home/meaning.ts', [APPROVE, ...home('agent', 'send', 'decide')], [], false],
  ['src/home/voice.ts', [APPROVE, ...home('agent', 'send', 'decide')], [], false],
  ['src/home/sound.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'decide')], [], false],
  ['src/home/question.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'decide', 'run')], [], false],
  ['src/home/keepsake.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'decide', 'run')], [], false],
  ['src/home/daily.ts', home('agent'), [], false],
  ['src/home/inwords.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'decide', 'run')], [MODEL], false],
  ['src/home/speakin.ts', ['src/'], ['src/connectors/tongues.ts'], false],
  ['src/home/chase.ts', [APPROVE, CONNECTORS, ...home('agent', 'send')], [MODEL], false],
  ['src/home/money.ts', [CONNECTORS], [MODEL], false],
  ['src/home/events.ts', [CONNECTORS], [], false],
  ['src/home/digs.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'routes')], [MODEL], false],
  ['src/home/atwork.ts', ['src/'], ['src/config.ts', ...home('cases', 'db', 'events')], false],
  ['src/home/diary.ts', ['src/'], home('db'), false],
  ['src/home/view.ts', [APPROVE, CONNECTORS, ...home('agent', 'send', 'run')], [], false],
  ['src/home/tricks.ts', ['src/'], home('cases', 'db', 'events', 'facts', 'search'), false],
  ['src/home/letterpage.ts', [''], [], false],
  ['src/home/shown.ts', ['src/'], ['src/config.ts', ...home('cases', 'db', 'facts')], false],
  ['src/home/hook.ts', ['src/'], ['src/config.ts'], false],
  ['src/home/awake.ts', ['src/', 'node:child_process'], ['src/config.ts'], false],
  ['src/home/nap.ts', ['src/'], ['src/config.ts'], false],
  ['src/home/door.ts', [APPROVE, CONNECTORS, ...home('agent', 'decide', 'run', 'send', 'mail', 'routes')], [], false],
  ['src/home/forwarded.ts', [APPROVE, ...home('agent', 'decide', 'send', 'routes', 'digs')], [], false],
  ['src/home/familycopy.ts', [APPROVE, CONNECTORS, ...home('agent', 'run', 'run_set', 'digs', 'decide', 'send', 'mail', 'routes')], [BOX], true],
  ...files.filter((f) => f.startsWith(CONNECTORS)).map((f): [string, string[], string[], boolean] => [f, [CONNECTORS, APPROVE, ...home('agent')], [], false]),
  ...files.filter((f) => f.startsWith('src/reader/')).map((f): [string, string[], string[], boolean] => [f, ['src/home/', APPROVE, CONNECTORS], [], true]),
];

test('no file imports what it must stay away from', () => {
  for (const [file, never, except, deep] of BANS) {
    if (!direct.has(file)) continue;
    const got = deep ? everything(file) : direct.get(file)!;
    for (const one of got) assert.ok(except.includes(one) || !never.some((n) => one.startsWith(n)), `${file} reaches ${one}`);
  }
});

test('every file has a rule', () => {
  for (const file of files) assert.ok(BANS.some(([f]) => f === file), `${file} has no rule`);
});

const importersOf = (file: string) => files.filter((f) => direct.get(f)!.includes(file));

test('only the right files reach approval, the agent and the decision', () => {
  assert.deepEqual(importersOf('src/approve/approve.ts').filter((f) => !home('routes', 'send').includes(f)), []);
  for (const file of home('agent', 'decide')) assert.deepEqual(importersOf(file).filter((f) => f !== 'src/home/run.ts'), []);
});

test('only the family copy talks to Box', () => {
  assert.deepEqual(importersOf(BOX), home('familycopy'));
});

test('no-parser-on-home: nothing on home opens a file itself', () => {
  for (const file of files.filter((f) => !f.startsWith('src/reader/'))) {
    const got = direct.get(file)!;
    assert.ok(!got.some((f) => f.startsWith('src/reader/')), `${file} imports the reader`);
    assert.ok(!got.includes('node:zlib') && !got.includes('node:child_process'), `${file} could open a file`);
  }
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies ?? {}), []);
});
