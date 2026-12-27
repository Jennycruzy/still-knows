import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { config } from '../src/config.ts';
import { BoxAway, boxAt, BoxRefused, Changed, Outside } from '../src/connectors/box.ts';
import { madeUpBox } from './box.ts';

const OURS = "Dad's post";
const ASKED = /^(POST \/2\.0\/folders|GET \/2\.0\/folders\/\d+\/items|POST \/upload\/files\/content|POST \/upload\/files\/\d+\/content|GET \/2\.0\/files\/\d+\/content)$/;

// An account that already holds someone else's folder, which is none of our business.
function account(t: TestContext) {
  const box = madeUpBox();
  t.after(box.close);
  const theirs = box.add('0', 'Someone else', null);
  const secret = box.add(theirs.id, 'private.txt', Buffer.from('not ours to read'));
  return { box, theirs, secret };
}

test('box-allowed-and-403: our folder is found or made, and all five things we ask of Box work', async (t) => {
  const { box } = account(t);
  const first = boxAt(box.url, OURS);
  assert.deepEqual(await first.list(), []);
  const ours = box.named(OURS, '0')!;
  const letters = await first.folder('Letters in');
  assert.equal(await first.folder('letters in'), letters, 'the same folder under any spelling');
  const put = await first.put(letters, 'gym.jpg', Buffer.from('a photograph'));
  assert.deepEqual(put, { id: put.id, name: 'gym.jpg', folder: false, etag: '0', sha1: 'dc5577e2e647723e1f5a0bcefc99c5fd9b3fb812', size: 12 });
  const again = await first.putAgain(put, Buffer.from('a better photograph'));
  assert.deepEqual([again.id, again.etag, again.size], [put.id, '1', 19]);
  assert.equal((await first.get(put.id, 100)).toString(), 'a better photograph');
  assert.deepEqual(await first.list(letters), [again]);

  // After a new start it finds the same folder and makes nothing twice.
  const second = boxAt(box.url, OURS);
  assert.deepEqual(await second.list(), [{ id: letters, name: 'Letters in', folder: true, etag: '0', sha1: null, size: 0 }]);
  assert.equal(await second.folder('Letters in'), letters);
  assert.equal(box.inside('0').filter((t) => t.name === OURS).length, 1);
  assert.equal(box.inside(ours.id).length, 1);

  for (const call of box.calls) assert.match(call, ASKED);
  assert.equal((await fetch(`${box.url}/2.0/files/${put.id}`, { method: 'DELETE' })).status, 403, 'the made-up Box turns away what the real connector turns away');
});

test('it cannot reach anything outside its own folder, even when handed the id', async (t) => {
  const { box, theirs, secret } = account(t);
  const ours = boxAt(box.url, OURS);
  await ours.list();
  const before = box.calls.length;
  await assert.rejects(ours.get(secret.id, 100), Outside);
  await assert.rejects(ours.list(theirs.id), Outside);
  await assert.rejects(ours.list('0'), Outside);
  await assert.rejects(ours.put(theirs.id, 'ours.txt', Buffer.from('x')), Outside);
  await assert.rejects(ours.putAgain({ id: secret.id, etag: '0' }, Buffer.from('x')), Outside);
  await assert.rejects(ours.get('../../2.0/folders/0', 100), Outside);
  assert.equal(box.calls.length, before, 'nothing was even asked');
  assert.equal(box.words(secret.id), 'not ours to read');
  assert.ok(!box.calls.some((c) => c.includes('/folders/0/') || c.includes(theirs.id) || c.includes(secret.id)), 'the top of the account is never listed');
});

test('a long folder comes in pages, and one with no end is given up', async (t) => {
  const { box } = account(t);
  const ours = boxAt(box.url, OURS, 2);
  const folder = await ours.folder('Old papers');
  for (let i = 0; i < 5; i++) await ours.put(folder, `paper ${i}.txt`, Buffer.from(`words ${i}`));
  const before = box.calls.length;
  assert.deepEqual((await ours.list(folder)).map((i) => i.name), [0, 1, 2, 3, 4].map((i) => `paper ${i}.txt`));
  assert.equal(box.calls.length - before, 3);

  const slow = boxAt(box.url, OURS, 1);
  const deep = await slow.folder('Old papers');
  for (let i = 5; i <= config.box_pages_per_folder; i++) await slow.put(deep, `paper ${i}.txt`, Buffer.from(`words ${i}`));
  await assert.rejects(slow.list(deep), BoxRefused);
});

test('a file that changed since we looked is not written over', async (t) => {
  const { box } = account(t);
  const ours = boxAt(box.url, OURS);
  const folder = await ours.folder('A case');
  const note = await ours.put(folder, 'Case note.txt', Buffer.from('ours\n'));
  box.edit(note.id, 'ours\nhers\n');
  await assert.rejects(ours.putAgain(note, Buffer.from('ours\nmore of ours\n')), Changed);
  assert.equal(box.words(note.id), 'ours\nhers\n');
  await assert.rejects(ours.put(folder, 'case note.TXT', Buffer.from('another')), Changed, 'a name that is taken is not taken twice');
  const [now] = await ours.list(folder);
  assert.equal((await ours.putAgain(now, Buffer.from('ours\nhers\nmore of ours\n'))).etag, '2');
});

test('away is told from refused: 401, 429 and 5xx can be tried later, a plain no cannot', async (t) => {
  const { box } = account(t);
  const ours = boxAt(box.url, OURS);
  box.how.next = 503;
  await assert.rejects(ours.list(), BoxAway);
  const folder = await ours.folder('A case');
  const file = await ours.put(folder, 'a.txt', Buffer.from('twelve bytes'));
  for (const status of [401, 408, 429, 500, 502, 503]) {
    box.how.next = status;
    await assert.rejects(ours.get(file.id, 100), BoxAway, String(status));
  }
  for (const status of [400, 403, 404, 413]) {
    box.how.next = status;
    const no = await ours.put(folder, 'b.txt', Buffer.from('x')).catch((e) => e);
    assert.ok(no instanceof BoxRefused && !(no instanceof Changed), String(status));
  }
  box.how.next = 302;
  await assert.rejects(ours.get(file.id, 100), BoxRefused, 'it follows nobody elsewhere');
  await assert.rejects(ours.get(file.id, 11), BoxRefused, 'a file bigger than we take');
  assert.equal(box.inside(folder).length, 1);

  box.how.cut = true;
  await assert.rejects(ours.put(folder, 'c.txt', Buffer.from('x')), BoxAway);
  assert.equal(box.inside(folder).length, 2, 'Box took it, and we were not told');
  box.close();
  await assert.rejects(boxAt(box.url, OURS).list(), BoxAway);
});
