// The storage's reader (store.js), without a page: against the made-up
// storage and damaged files. From md-browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const Store = createRequire(import.meta.url)(join(ROOT, 'store.js'));
const dir = mkdtempSync(join(tmpdir(), 'floppydb-store-'));
after(() => rmSync(dir, { recursive: true, force: true }));
execFileSync('python3', [join(ROOT, 'tests/make_content.py'), dir]);

// fetch() over a folder; change(path, bytes) may damage an answer
function serve(root, change = (_, b) => b) {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    asked.push(path + (options?.cache ? ` ${options.cache}` : ''));
    const file = join(root, path);
    let bytes = existsSync(file) ? Uint8Array.from(readFileSync(file)) : null;
    bytes = change(path, bytes, asked);
    if (bytes === 'silent') await new Promise((_, end) => options?.signal?.addEventListener('abort', () => end(options.signal.reason)));
    if (bytes === 'down') throw new TypeError('Failed to fetch');
    return bytes ? new Response(bytes) : new Response('no', { status: 404 });
  };
  return asked;
}
const BASE = 'http://storage.test/v2';
const kind = k => e => e.kind === k;
const put = (bytes, at, ...values) => { bytes.set(values, at); return bytes; };

test('checksums as the storage computes them', () => {
  assert.equal(Store.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
});

test('loads every game', async () => {
  const asked = serve(dir), steps = [];
  const { games, serial, fresh } = await Store.load(BASE, (done, total) => steps.push([done, total]));
  assert.equal(games.length, 60);
  assert.equal(serial, 7);
  assert.deepEqual(steps.at(-1), [27, 27]);
  assert.equal(asked.length, 29);
  assert.equal(fresh.length, 12);
  assert.ok(fresh.every((e, i) => i === 0 || fresh[i - 1].date >= e.date));
  const odd = games.find(g => g.title.includes('<b>'));
  assert.equal(odd.letter, '0');
  assert.equal(odd.title, '3 Coins & <b>Tags</b>');
});

test('every field is what make_content.py wrote', async () => {
  serve(dir);
  const { games } = await Store.load(BASE);
  games.forEach((g, n) => assert.deepEqual([g.st, g.ste, g.ram, g.year, g.diskNumber, g.pic !== null, g.ply !== null, g.txt !== null],
    [1 + n % 2, n % 4 ? 1 : 3, 512 * (1 + n % 2), n % 7 ? 1985 + n % 9 : 0, n % 2 ? Math.min(2, g.disks) : 1, n % 9 !== 5, n % 6 === 0, n % 3 > 0], g.title));
  // A red pixel and a blue one, side by side
  const file = readFileSync(join(dir, 'v2', Store.picturePath(games[0])));
  file.writeUInt16LE(0x700, 16 + 2 * 1);
  file.writeUInt16LE(0x007, 16 + 2 * 2);
  file[48] = 0x12;
  const bytes = Uint8Array.from(file);
  assert.deepEqual([...Store.parsePicture(bytes.buffer, Store.crc32(bytes)).rgba.subarray(0, 8)], [255, 0, 0, 255, 0, 0, 255, 255]);
  // Every file is held to its checksum
  const wrong = kind('damaged'), of = path => Uint8Array.from(readFileSync(join(dir, 'v2', path))).buffer;
  const g = games.find(g => g.txt !== null);
  assert.throws(() => Store.parseSet(of(Store.setPath(g)), g.set, g.disks, g.setCrc ^ 1), wrong);
  assert.throws(() => Store.parseText(of(Store.textPath(g)), g.txt ^ 1), wrong);
  assert.throws(() => Store.parsePicture(bytes.buffer, 1), wrong);
});

test('a storage that stops answering is not waited for', async () => {
  const usual = { ...Store.limits };
  assert.ok(usual.file <= 30000 && usual.fresh <= 3000);
  Object.assign(Store.limits, { file: 200, fresh: 50 });
  serve(dir, (path, b) => path.endsWith('NEW.IDX') ? 'silent' : b);
  const { games, fresh } = await Store.load(BASE);
  assert.deepEqual([games.length, fresh.length], [60, 0]);
  serve(dir, (path, b) => path.endsWith('/M.IDX') ? 'silent' : b);
  await assert.rejects(Promise.race([Store.load(BASE), new Promise((_, end) => setTimeout(() => end(new Error('waits for ever')), 3000))]), kind('network'));
  Object.assign(Store.limits, usual);
});

test('reads all the files of every game', async () => {
  serve(dir);
  const { games } = await Store.load(BASE);
  for (const game of games) {
    if (game.pic !== null) {
      const p = await Store.read(BASE + Store.picturePath(game), b => Store.parsePicture(b, game.pic));
      assert.equal(p.rgba.length, 256000);
      assert.equal(p.rgba[3], 255);
    }
    if (game.txt !== null) {
      const t = await Store.read(BASE + Store.textPath(game), b => Store.parseText(b, game.txt));
      assert.match(t.steps || t.description, t.steps ? /^Open MENU\.PRG on the desktop, press \d, then Space\.$/ : /^A made-up game .* <words>\.$/);
    }
    const disks = await Store.read(BASE + Store.setPath(game), b => Store.parseSet(b, game.set, game.disks, game.setCrc));
    assert.equal(disks.length, game.disks);
    for (const disk of disks) {
      const bytes = readFileSync(join(dir, 'v2', disk.path));
      assert.deepEqual([bytes.length, Store.crc32(bytes)], [disk.size, disk.crc]);
      assert.match(Store.cardName(disk.label), /^[^\\/:*?"<>|]+\.st\.rw$/);
    }
  }
});

test('a newer layout is told apart from damage', async () => {
  serve(dir, (path, b) => path.endsWith('CATALOG.BIN') ? put(b, 4, 6) : b);
  await assert.rejects(Store.load(BASE), kind('layout'));
  serve(dir, (path, b) => path.endsWith('/K.IDX') ? put(b, 4, 3) : b);
  await assert.rejects(Store.load(BASE), kind('layout'));
});

test('no answer, an error page, and damaged files', async () => {
  serve(dir, () => 'down');
  await assert.rejects(Store.load(BASE), kind('network'));
  serve(dir, () => null);
  await assert.rejects(Store.load(BASE), kind('network'));
  serve(dir, () => new TextEncoder().encode('<html>Please sign in</html>'));
  await assert.rejects(Store.load(BASE), kind('damaged'));
  serve(dir, (path, b) => path.endsWith('/A.IDX') ? b.slice(0, -1) : b);
  await assert.rejects(Store.load(BASE), kind('damaged'));
});

test('an index kept from an earlier publication is asked for again', async () => {
  const asked = serve(dir, (path, b, all) => path.endsWith('/A.IDX') && !all.at(-1).endsWith('reload') ? put(b, 20, 65) : b);
  assert.equal((await Store.load(BASE)).games.length, 60);
  assert.ok(asked.includes('/v2/console/INDEX/A.IDX reload'));
});

test('the list of new games is optional', async () => {
  const file = readFileSync(join(dir, 'v2/console/NEW.IDX'));
  const cases = {
    missing: () => null, cut: b => b.slice(0, -1), short: b => b.slice(0, 20), empty: () => new Uint8Array(),
    'another serial': b => put(b, 12, 9), 'another version': b => put(b, 4, 2), checksum: b => put(b, 40, 9, 9),
  };
  for (const [name, change] of Object.entries(cases)) {
    serve(dir, (path, b) => path.endsWith('NEW.IDX') ? change(b) : b);
    const { games, fresh } = await Store.load(BASE);
    assert.deepEqual([games.length, fresh.length], [60, 0], name);
  }
  // One entry whose game is not in its index: the rest stays
  serve(dir, (path, b) => {
    if (!path.endsWith('NEW.IDX')) return b;
    put(b, 32, 1, 2, 3, 4);
    new DataView(b.buffer).setUint32(16, Store.crc32(b.subarray(32)), true);
    return b;
  });
  assert.equal((await Store.load(BASE)).fresh.length, (file.length - 32) / 12 - 1);
});

test('search', async () => {
  const game = (title, disk = '', publisher = '') => ({ title, disk, publisher });
  const games = [game('Xenon 2: Megablast', 'Automation 45', 'Image Works'), game('Xenon', 'Automation 453'),
    game('The Curse of Xenon', 'Medway 4'), game("Zak's Quest", 'Pompey 45'), game('Déjà Vu')];
  const found = q => Store.search(games, q).map(g => g.title);
  assert.deepEqual(found('xenon'), ['Xenon', 'Xenon 2: Megablast', 'The Curse of Xenon']);
  assert.deepEqual(found('Automation 45'), ['Xenon 2: Megablast', 'Xenon']);
  for (const q of ['zaks', "zak's", 'zak’s']) assert.deepEqual(found(q), ["Zak's Quest"]);
  assert.deepEqual(found('deja'), ['Déjà Vu']);
  assert.deepEqual(found('image mega'), ['Xenon 2: Megablast']);
  assert.deepEqual(found('enon'), []);
  assert.deepEqual(found(' - '), []);
});

test('crew and collection number', () => {
  for (const [disk, crew, number] of [['Automation 453', 'Automation', '453'], ['Automation 69 3', 'Automation', '69 3'], ['Automation 500 LB', 'Automation', '500 LB'],
    ['Automation 500 E2', 'Automation', '500 E2'], ['Adrenalin PD 12', 'Adrenalin PD', '12'], ['D-Bug 68', 'D-Bug', '68'], ['Homebrew', 'Homebrew', '']]) {
    assert.deepEqual(Store.splitDisk(disk), { crew, number }, disk);
  }
  const games = ['D-Bug 10', 'D-Bug 9', 'Automation 1', 'D-Bug 9 B'].map(Store.splitDisk);
  assert.deepEqual(Store.crews(games), [{ name: 'D-Bug', games: 3 }, { name: 'Automation', games: 1 }]);
  // Browsers of 2022 have no toSorted
  assert.deepEqual(Store.byNumber(Object.assign(games.filter(g => g.crew === 'D-Bug'), { toSorted: undefined })).map(g => g.number), ['9', '9 B', '10']);
});

test('names for the card', () => {
  assert.equal(Store.cardName('Automation 453 A'), 'Automation 453 A.st.rw');
  assert.equal(Store.cardName('Zork 1/2: Why?'), 'Zork 1-2- Why-.st.rw');
  assert.equal(Store.cardName(' .Dots. '), 'Dots.st.rw');
  assert.equal(Store.cardName('Disk 1..2'), 'Disk 1.2.st.rw');
});
