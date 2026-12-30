// The page in headless Chrome, against the made-up storage: node --test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openPage } from './browser.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const Store = createRequire(import.meta.url)(join(ROOT, 'store.js'));
const dir = mkdtempSync(join(tmpdir(), 'floppydb-page-'));
const saved = join(dir, 'saved');
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript', png: 'image/png' };
const file = path => { const b = readFileSync(join(dir, 'v2', path)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

// change(path, bytes): the bytes to answer, null for a 404, 'down' for no answer
const usual = (_, bytes) => bytes;
let change = usual, page, site, storage, home, games;

const listen = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
const serve = answer => createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname).replace(/\/$/, '/index.html');
  const bytes = answer(path);
  if (bytes === 'down') return request.socket.destroy();
  response.writeHead(bytes ? 200 : 404, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Type': TYPES[path.split('.').pop()] || 'application/octet-stream' });
  response.end(bytes || 'no');
});
const read = path => existsSync(path) ? readFileSync(path) : null;

before(async () => {
  execFileSync('python3', [join(ROOT, 'tests/make_content.py'), dir]);
  games = Store.parseCatalog(file('console/CATALOG.BIN')).letters.flatMap(l => Store.parseIndex(file(`console/INDEX/${l.letter}.IDX`), l));
  site = serve(path => read(join(ROOT, path)));
  storage = serve(path => change(path, read(join(dir, path))));
  home = await listen(site) + '/';
  page = await openPage({ hosts: { 'ataristdb.sidecartridge.com': await listen(storage) } });
  await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: saved });
});
after(async () => {
  await page?.close();
  for (const server of [site, storage]) { server?.closeAllConnections(); server?.close(); }
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => { change = usual; rmSync(saved, { recursive: true, force: true }); page.errors.length = 0; });

const open = async (hash = '') => {
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.goto(home + hash);
  await page.until(`!document.querySelector('.browser-loading-card').offsetParent`);
};
const openGame = async game => {
  await open('#game=' + Store.hex(game.id));
  await page.until(`document.querySelectorAll('.game-disk').length === ${game.disks}`);
};
const count = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.offsetParent).length`);
const text = selector => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.offsetParent).map(e => e.innerText).join('|')`);
const width = (w, h) => page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
const files = () => existsSync(saved) ? readdirSync(saved).filter(f => !f.endsWith('.crdownload')).sort() : [];
const waitFor = async (check, what) => {
  for (const end = Date.now() + 15000; !check(); await new Promise(done => setTimeout(done, 50))) if (Date.now() > end) throw new Error(`never: ${what}`);
};
const disksOf = game => Store.parseSet(file(Store.setPath(game)), game.set, game.disks, game.setCrc)
  .map(d => ({ name: Store.cardName(d.label).replace('.st.rw', '.st'), path: d.path, data: Buffer.from(file(d.path)) }));

test('starts with the newest homebrew, loads each file once, and asks nobody else', async () => {
  page.requests.length = 0;
  await open();
  assert.equal(await count('.game-card'), 12);
  assert.match(await text('.games-heading h2'), /New homebrew/);
  assert.match(await page.eval(`document.querySelector('.games-search input').placeholder`), /60 games/);
  const lists = page.requests.filter(r => /CATALOG|\.IDX/.test(r));
  assert.equal(lists.length, 29);
  assert.ok(lists.every(r => r.startsWith('https://ataristdb.sidecartridge.com/v2/console/')));
  assert.deepEqual([page.errors, page.leaks], [[], []]);
});

test('every letter shows its games, and draws their pictures', async () => {
  await open();
  for (const letter of Store.LETTERS) {
    const here = games.filter(g => g.letter === letter);
    if (!here.length) { assert.equal(await page.eval(`!!document.querySelector('.games-letter[href="#${letter}"]')`), false); continue; }
    await page.click(`.games-letter[href="#${letter}"]`);
    await page.until(`document.querySelector('.games-letter.is-active')?.hash === '#${letter}' && document.querySelectorAll('.game-card').length === ${here.length}`);
    // The page puts the scroll where it was: the next letter moves until then
    await page.eval('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
  }
  const drawn = games.find(g => g.pic !== null);
  await open('#' + drawn.letter);
  await page.until(`document.querySelector('.game-card canvas').width === 320`);
  assert.deepEqual(page.errors, []);
});

test('search, crews, and Back', async () => {
  await open();
  await page.type('.games-search input', 'amber');
  const found = Store.search(games, 'amber').length;
  await page.until(`location.hash === '#find=amber' && document.querySelectorAll('.game-card').length === ${found}`);
  await page.eval('history.back()');
  await page.until(`document.querySelectorAll('.game-card').length === 12`);
  const [crew] = Store.crews(games);
  await page.click(`.games-crew[href="#crew=${encodeURIComponent(crew.name)}"]`);
  await page.until(`document.querySelectorAll('.game-card').length === ${crew.games}`);
  await page.type('.games-search input', 'zzzz');
  await page.until(`document.querySelectorAll('.game-card').length === 0`);
  assert.match(await text('.games-note'), /No game, publisher or disk/);
});

test('a game: what is known of it, its disks, and markup shown as text', async () => {
  const odd = games.find(g => g.title.includes('<b>'));
  await openGame(odd);
  assert.equal(await text('.game h2'), odd.title);
  const game = games.find(g => g.txt !== null && g.ply !== null) || games.find(g => g.txt !== null);
  await openGame(game);
  await page.until(`document.querySelectorAll('.game-screens canvas').length === ${(game.pic !== null) + (game.ply !== null)}`);
  assert.match(await text('.game-facts'), /Atari STE/);
  assert.equal(await count('.games-grid .game-card'), games.filter(g => g.set === game.set).length - 1);
  assert.equal(await text('.game-disk-name'), disksOf(game).map(d => d.name).join('|'));
});

test('one disk is saved as .st, byte by byte', async () => {
  const game = games.find(g => g.disks === 1), [disk] = disksOf(game);
  await openGame(game);
  assert.equal(await count('.game-download'), 0);
  await page.click('.game-disk button');
  await waitFor(() => files().length === 1, 'the disk saved');
  assert.deepEqual(files(), [disk.name]);
  assert.ok(disk.name.endsWith('.st'));
  assert.ok(readFileSync(join(saved, disk.name)).equals(disk.data));
  assert.equal(await text('.game-disk-state'), 'Downloaded');
});

test('all the disks of a game, with names a computer accepts', async () => {
  for (const game of [games.find(g => g.disks === 5), games.find(g => disksOf(g).length === 2 && disksOf(g)[0].name.startsWith('Tin'))]) {
    const disks = disksOf(game);
    await openGame(game);
    await page.click('.game-download button');
    await waitFor(() => files().length === disks.length, `${disks.length} disks saved`);
    for (const disk of disks) assert.ok(readFileSync(join(saved, disk.name)).equals(disk.data), disk.name);
    rmSync(saved, { recursive: true, force: true });
  }
});

test('a damaged or missing disk is not saved, and can be tried again', async () => {
  const game = games.find(g => g.disks === 1), [disk] = disksOf(game);
  const damaged = bytes => { const b = Buffer.from(bytes); b[1000] ^= 1; return b; };
  for (const [how, says] of [[damaged, /arrived damaged/], [b => b.subarray(0, 5000), /arrived damaged/], [() => null, /doesn’t answer/], [() => 'down', /doesn’t answer/]]) {
    change = (path, bytes) => path.endsWith(disk.path) ? how(bytes) : bytes;
    await openGame(game);
    await page.click('.game-disk button');
    await page.until(`document.querySelector('.game-disk-state.is-failed')`);
    assert.match(await text('.game-disk-state'), says);
    assert.deepEqual(files(), []);
  }
  change = usual;
  await page.click('.game-disk button');
  await waitFor(() => files().length === 1, 'the disk saved at the second try');
});

test('the list: no answer, a newer layout, a damaged file, and trying again', async () => {
  const newer = b => { const c = Buffer.from(b); c.writeUInt16LE(6, 4); return c; };
  for (const [how, says] of [[() => 'down', /can’t be loaded/], [() => null, /can’t be loaded/],
    [(p, b) => p.endsWith('CATALOG.BIN') ? newer(b) : b, /needs an update/], [(p, b) => p.endsWith('/A.IDX') ? b.subarray(0, -1) : b, /arrived incomplete/]]) {
    change = how;
    await open();
    assert.match(await text('.games-failed h2'), says);
    assert.equal(await count('.games-search'), 0);
  }
  change = usual;
  await page.click('.games-failed button');
  await page.until(`document.querySelectorAll('.game-card').length === 12`);
});

test('without the list of new games there is no New, and the rest works', async () => {
  change = (path, bytes) => path.endsWith('NEW.IDX') ? null : bytes;
  await open();
  assert.equal(await count('.games-letter-new'), 0);
  assert.ok(await count('.game-card') > 0);
});

test('on a phone nothing is wider than the screen', async () => {
  await width(375, 740);
  try {
    for (const hash of ['', '#A', '#game=' + Store.hex(games.find(g => g.disks === 5).id)]) {
      await open(hash);
      assert.ok(await page.eval('document.documentElement.scrollWidth <= innerWidth'), hash || 'home');
    }
    assert.equal(await count('.app-nav-link'), 0);
    await page.click('.app-nav-toggle');
    await page.until(`document.querySelector('.app-nav-link').offsetParent`);
  } finally { await width(1280, 900); }
});

test('the cookie banner asks, and its settings open without leaving the list', async () => {
  // The banner hides from automated browsers
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'webdriver', { get: () => false })` });
  await open('#A');
  await page.until(`document.querySelector('#cm')?.getBoundingClientRect().height > 0`);
  assert.equal(page.requests.some(r => r.includes('googletagmanager')), false);
  await page.eval(`document.querySelector('[data-cc=c-settings]').click()`);
  await page.until(`document.documentElement.classList.contains('show--settings')`);
  assert.equal(await page.eval('location.hash'), '#A');
});
