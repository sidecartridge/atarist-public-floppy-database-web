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
  // The made-up storage is small: "Show more" after 20 games, not 200
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes('const STEP = 200;'));
  site = serve(path => path === '/index.html' ? html.replace('const STEP = 200;', 'const STEP = 20;') : read(join(ROOT, path)));
  storage = serve(path => change(path, read(join(dir, path))));
  home = await listen(site) + '/';
  // Under its real name too: only there the analytics can run
  page = await openPage({ hosts: { 'ataristdb.sidecartridge.com': await listen(storage), 'ataristpublicfloppydb.sidecartridge.com': home.slice(0, -1) } });
  await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: saved });
});
after(async () => {
  const device = page?.requests.filter(r => /\.(cgi|shtml)/.test(r));
  await page?.close();
  for (const server of [site, storage]) { server?.closeAllConnections(); server?.close(); }
  rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(device, []);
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
// Chrome may save a file of its own there
const files = () => existsSync(saved) ? readdirSync(saved).filter(f => f.endsWith('.st')).sort() : [];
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
  await page.until(`document.querySelectorAll('.game-card').length === ${Math.min(20, crew.games)}`);
  await page.type('.games-search input', 'zzzz');
  await page.until(`document.querySelectorAll('.game-card').length === 0`);
  assert.match(await text('.games-note'), /No game, publisher or disk/);
});

test('a crew within a letter and within a search', async () => {
  const cards = () => page.eval(`[...document.querySelectorAll('.games-grid a')].map(a => a.hash.slice(6)).sort().join()`);
  const ids = list => list.map(g => Store.hex(g.id)).sort().join();
  const [{ name }] = Store.crews(games), theirs = games.filter(g => g.crew === name);
  const { letter } = theirs.find(g => games.some(o => o.letter === g.letter && o.crew !== name));
  const word = Store.search(games, 'amber').length ? 'amber' : 'runner';
  await open('#' + letter);
  await page.click(`.games-crew[href="#${letter}&crew=${encodeURIComponent(name)}"]`);
  await page.until(`document.querySelector('.games-crew.is-active').innerText.startsWith('${name}')`);
  assert.equal(await cards(), ids(theirs.filter(g => g.letter === letter)));
  await open(`#find=${word}&crew=${encodeURIComponent(name)}`);
  const found = Store.search(games, word), both = found.filter(g => g.crew === name);
  assert.ok(both.length && both.length < found.length);
  assert.equal(await cards(), ids(both));
});

test('Show more, and Back to the same place and card', async () => {
  const [crew] = Store.crews(games);
  assert.ok(crew.games > 20);
  await open('#crew=' + encodeURIComponent(crew.name));
  assert.equal(await count('.game-card'), 20);
  await page.click('.games-more');
  await page.until(`document.querySelectorAll('.game-card').length === ${Math.min(40, crew.games)}`);
  await page.eval(`document.querySelectorAll('.game-card')[20].scrollIntoView()`);
  const [y, hash] = await page.eval(`[scrollY, document.querySelectorAll('.game-card')[20].hash]`);
  assert.ok(y > 0);
  await page.eval(`document.querySelectorAll('.game-card')[20].click()`);
  await page.until(`document.querySelector('.game')`);
  await page.eval('history.back()');
  await page.until(`document.activeElement.hash === '${hash}'`);
  assert.equal(await page.eval('scrollY'), y);
});

test('a key typed just before another view is opened does not undo it', async () => {
  await open();
  await page.eval(`(() => { const i = document.querySelector('.games-search input'); i.value = 'amber'; i.dispatchEvent(new Event('input', { bubbles: true })); location.hash = '#A'; })()`);
  await new Promise(done => setTimeout(done, 500));
  assert.equal(await page.eval('location.hash'), '#A');
});

test('results in sight appear without moving the page, so a click lands where it was aimed', async () => {
  await open();
  await page.eval(`document.querySelector('.games-search input').focus({ preventScroll: true })`);
  const at = await page.eval(`(() => { const r = document.querySelector('.games-letter[href="#B"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.send('Input.insertText', { text: 'amber' });
  await page.until(`location.hash === '#find=amber'`);
  await page.eval('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
  assert.equal(await page.eval('scrollY'), 0);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  await page.until(`location.hash === '#B'`, 3000);
});

test('typing does not move the page before its results, and Back returns to the place', async () => {
  const [crew] = Store.crews(games);
  await open('#crew=' + encodeURIComponent(crew.name));
  await page.eval(`scrollTo(0, 700)`);
  const y = await page.eval('scrollY');
  assert.ok(y > 400);
  await page.eval(`document.querySelector('.games-search input').focus({ preventScroll: true })`);
  for (const key of 'zep') await page.send('Input.insertText', { text: key });
  assert.equal(await page.eval('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(scrollY))))'), y);
  await page.until(`location.hash.startsWith('#find=zep')`);
  await page.eval('history.back()');
  await page.until(`location.hash.startsWith('#crew=') && Math.abs(scrollY - ${y}) < 1`, 3000);
});

test('a letter chosen again opens at its start', async () => {
  await width(375, 740);
  try {
    await open('#M');
    await page.eval(`document.querySelectorAll('.game-card')[4].scrollIntoView()`);
    await page.eval(`document.querySelector('.games-letter[href="#S"]').click()`);
    await page.until(`document.querySelector('.games-heading h2').innerText === 'S'`);
    await page.click('.games-letter[href="#M"]');
    await page.until(`(() => { const h = document.querySelector('.games-heading h2'), y = h.getBoundingClientRect().top; return h.innerText === 'M' && y > 0 && y < innerHeight; })()`, 3000);
  } finally { await width(1280, 900); }
});

test('on a phone, the crew of a game opens at its start', async () => {
  await width(375, 740);
  try {
    const game = games.find(g => g.number && games.filter(o => o.crew === g.crew).length > 10);
    await openGame(game);
    await page.until(`document.querySelector('.game-screens canvas')?.width === 320 || !document.querySelector('.game-screens canvas')`);
    // A real game's page can be this long, with nothing else on the screen
    await page.eval(`document.querySelector('.game').style.paddingBottom = '2000px'; scrollTo(0, 1200)`);
    assert.equal(await page.eval('scrollY'), 1200);
    await page.eval(`document.querySelector('.game-facts a').click()`);
    await page.until(`(() => { const h = document.querySelector('.games-heading h2'), y = h.getBoundingClientRect().top; return h.innerText === ${JSON.stringify(game.crew)} && y > 0 && y < innerHeight; })()`, 3000);
  } finally { await width(1280, 900); }
});

test('Contribute does not forget the place of the first list', async () => {
  await open();
  await page.eval('scrollTo(0, 300)');
  const y = await page.eval('scrollY');
  await page.eval(`location.hash = '#A'`);
  await page.until(`document.querySelector('.games-heading h2').innerText === 'A'`);
  await page.eval(`[...document.querySelectorAll('.app-nav-link')].find(a => a.innerText === 'Contribute').click()`);
  await page.eval(`document.querySelector('#contribute [data-close]').click()`);
  await page.eval('history.back()');
  await page.until(`!location.hash && Math.abs(scrollY - ${y}) < 1`, 3000);
  assert.ok(y > 0);
});

test('leaving a game by its letter does not send the focus to its card', async () => {
  const game = games.find(g => g.letter === 'S');
  await openGame(game);
  await page.click('.games-letter[href="#S"]');
  await page.until(`document.querySelector('.games-heading h2').innerText === 'S'`);
  await page.eval('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))');
  assert.equal(await page.eval(`document.activeElement.classList.contains('game-card')`), false);
});

test('a game that is not in the list says so', async () => {
  await open('#game=DEADBEEF');
  assert.match(await text('.games-missing'), /not in the list/);
  await page.click('.games-letter[href="#A"]');
  await page.until(`!document.querySelector('.games-missing').offsetParent`);
});

test('a game: what is known of it, its disks, and markup shown as text', async () => {
  const odd = games.find(g => g.title.includes('<b>'));
  await openGame(odd);
  assert.equal(await text('.game h2'), odd.title);
  // Different verdicts, both screens, a text, and the second of its disks
  const says = ['', 'works', 'works, patched for the Multi-device', 'does not work'];
  for (const game of [games.find(g => g.txt !== null && g.ply !== null && g.pic !== null) || games.find(g => g.ply !== null && g.pic !== null),
    games.find(g => g.st !== g.ste && g.txt !== null && g.number), games.find(g => g.diskNumber === 2)]) {
    await openGame(game);
    const facts = Object.fromEntries(await page.eval(`[...document.querySelectorAll('.game-facts div')].filter(e => e.offsetParent).map(e => [e.querySelector('dt').innerText, [...e.querySelectorAll('dd')].find(d => d.offsetParent).innerText])`));
    assert.deepEqual([facts['Atari ST'], facts['Atari STE'], facts['Collection number'] || ''], [says[game.st], says[game.ste], game.number]);
    if (game.txt !== null) {
      const { description, steps } = Store.parseText(file(Store.textPath(game)), game.txt);
      await page.until(`document.querySelector('.game').innerText.includes(${JSON.stringify(description || steps)})`);
    }
    const screens = [[Store.picturePath(game), game.pic], [Store.playPath(game), game.ply]].filter(([, crc]) => crc !== null);
    await page.until(`[...document.querySelectorAll('.game-screens canvas')].filter(c => c.width === 320).length === ${screens.length}`);
    for (const [n, [path, crc]] of screens.entries()) {
      const { rgba } = Store.parsePicture(file(path), crc), at = 4 * (100 * 320 + 40);
      assert.deepEqual(await page.eval(`[...document.querySelectorAll('.game-screens canvas')[${n}].getContext('2d').getImageData(40, 100, 60, 1).data]`), [...rgba.subarray(at, at + 240)], path);
    }
    assert.equal(await count('.games-grid .game-card'), games.filter(g => g.set === game.set).length - 1);
    assert.equal(await text('.game-disk-name'), disksOf(game).map(d => d.name).join('|'));
    const marked = await page.eval(`[...document.querySelectorAll('.game-disk')].map(d => !!d.querySelector('.games-note').offsetParent)`);
    assert.deepEqual(marked, disksOf(game).map((_, i) => game.disks > 1 && i + 1 === game.diskNumber));
  }
});

test('a text, a picture or the disks that cannot be read', async () => {
  const game = games.find(g => g.txt !== null && g.pic !== null);
  change = (path, bytes) => /\.(TXT|PIC|SET)$/.test(path) ? null : bytes;
  await open('#game=' + Store.hex(game.id));
  await page.until(`document.querySelector('.game').innerText.includes('can’t be loaded')`);
  await page.until(`document.querySelector('.game-disks').innerText.includes('list of disks can’t be loaded')`);
  await page.until(`document.querySelector('.game-screens').innerText.includes('Title screen: it can’t be loaded')`);
  change = usual;
  await page.click('.game-disks [role=alert] button');
  await page.until(`document.querySelectorAll('.game-disk').length === ${game.disks}`);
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

test('a disk is never saved twice, and leaving the game keeps its state', async () => {
  const game = games.find(g => g.disks === 5), disks = disksOf(game), key = d => d.path.split('/').pop();
  let asked = [];
  change = (path, bytes) => { if (disks.some(d => path.endsWith(d.path))) asked.push(path.split('/').pop()); return path.endsWith(disks[3].path) ? null : bytes; };
  await openGame(game);
  await page.eval(`document.querySelector('.game-download button').click(); document.querySelectorAll('.game-disk button')[2].click()`);
  await page.eval(`location.hash = '#A'`);
  await page.until(`!document.querySelector('.game')`);
  await page.eval('history.back()');
  await page.until(`document.querySelectorAll('.game-disk-state.is-done').length === 4 && document.querySelector('.game-disk-state.is-failed')`);
  assert.deepEqual(asked, disks.map(key));
  asked = [];
  change = (path, bytes) => { if (disks.some(d => path.endsWith(d.path))) asked.push(path.split('/').pop()); return bytes; };
  await page.click('.game-download button');
  await waitFor(() => files().length === 5, 'five disks saved');
  assert.deepEqual(asked, [key(disks[3])]);
});

test('an old copy of a disk in the browser is asked for again', async () => {
  const game = games.find(g => g.disks === 1), [disk] = disksOf(game);
  let asked = 0;
  change = (path, bytes) => path.endsWith(disk.path) && !asked++ ? bytes.subarray(1) : bytes;
  await openGame(game);
  await page.click('.game-disk button');
  await waitFor(() => files().length === 1, 'the disk saved');
  assert.ok(readFileSync(join(saved, disk.name)).equals(disk.data));
});

test('a damaged or missing disk is not saved, and can be tried again', async () => {
  const game = games.find(g => g.disks === 1), [disk] = disksOf(game);
  const damaged = bytes => { const b = Buffer.from(bytes); b[1000] ^= 1; return b; };
  for (const [how, says] of [[damaged, /arrived damaged/], [b => b.subarray(0, 5000), /arrived damaged/], [() => null, /can’t give this disk now/], [() => 'down', /can’t be reached/]]) {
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
  // In the middle of a publication: the whole list is asked for once more
  let asked = 0;
  change = (path, bytes) => path.endsWith('/A.IDX') && ++asked <= 2 ? bytes.subarray(0, -1) : bytes;
  await open();
  assert.equal(await count('.game-card'), 12);
  change = () => 'down';
  await open();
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
    // What was asked for is on the screen
    const seen = selector => page.until(`(() => { const r = document.querySelector('${selector}')?.getBoundingClientRect(); return r && r.top >= 0 && r.bottom <= innerHeight; })()`, 3000);
    await open('#A');
    await seen('.games-heading h2');
    await page.click('.games-letter[href="#S"]');
    await seen('.games-heading h2');
    await page.click('.game-card');
    await seen('.game h2');
    await page.type('.games-search input', 'runner');
    await page.until(`location.hash === '#find=runner'`);
    await seen('.games-heading h2');
    await seen('.games-search input');
    await open();
    assert.equal(await page.eval('scrollY'), 0);
    assert.equal(await count('.app-nav-link'), 0);
    await page.click('.app-nav-toggle');
    await page.until(`document.querySelector('.app-nav-link').offsetParent`);
  } finally { await width(1280, 900); }
});

test('Contribute: the form or an email, without leaving the list', async () => {
  await open('#A');
  await page.eval(`[...document.querySelectorAll('.app-nav-link')].find(a => a.innerText === 'Contribute').click()`);
  await page.until(`document.querySelector('#contribute').open`);
  assert.match(await page.eval(`document.querySelector('#contribute [data-form]').href`), /^https:\/\/github\.com\/sidecartridge\/atarist-public-floppy-db\/issues\/new/);
  await page.click('#contribute [data-email]');
  await page.until(`document.querySelector('#contribute [data-step=email]').offsetParent`);
  const address = await page.eval(`document.querySelector('#contribute input').value`);
  assert.match(address, /^\S+@\S+$/);
  assert.ok(await page.eval(`document.querySelector('#contribute [href^=mailto]').href.startsWith('mailto:${address}?')`));
  await page.click('#contribute [data-close]');
  assert.equal(await page.eval(`document.querySelector('#contribute').open`), false);
  assert.equal(await page.eval('location.hash'), '#A');
  // Spam robots read the files: the address is whole in none
  for (const name of ['index.html', 'contribute.js']) assert.ok(!readFileSync(join(ROOT, name), 'utf8').includes(address), name);
});

test('one title and one description, for search engines and social networks', async () => {
  await open();
  const { titles, texts } = await page.eval(`(() => {
    const meta = n => document.querySelector('meta[name="' + n + '"], meta[property="' + n + '"]').content;
    const graph = JSON.parse(document.querySelector('script[type="application/ld+json"]').text)['@graph'];
    const web = graph.find(g => g['@type'] === 'WebSite'), here = graph.find(g => g['@type'] === 'CollectionPage');
    return { titles: [document.title, meta('og:title'), meta('twitter:title'), here.name],
      texts: [meta('description'), meta('og:description'), meta('twitter:description'), web.description, here.description] };
  })()`);
  assert.deepEqual([new Set(titles).size, new Set(texts).size], [1, 1]);
  assert.ok(titles[0].length <= 60 && texts[0].length <= 160, `${titles[0].length} ${texts[0].length}`);
});

test('the cookie banner asks, and its settings open without leaving the list', async () => {
  // The banner hides from automated browsers
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'webdriver', { get: () => false })` });
  await open('#A');
  await page.until(`document.querySelector('#cm')?.getBoundingClientRect().height > 0`);
  await page.eval(`document.querySelector('[data-cc=c-settings]').click()`);
  await page.until(`document.documentElement.classList.contains('show--settings')`);
  assert.equal(await page.eval('location.hash'), '#A');
});

test('no analytics before the visitor accepts', async () => {
  const google = () => page.requests.filter(r => r.includes('googletagmanager')).length;
  await page.send('Page.navigate', { url: 'https://ataristpublicfloppydb.sidecartridge.com/' });
  await page.until(`document.querySelector('#cm')?.getBoundingClientRect().height > 0 && document.querySelector('.game-card')`);
  assert.equal(google(), 0);
  await page.eval(`document.querySelector('#c-p-bn').click()`);
  await waitFor(() => google() === 1, 'analytics after accepting');
});
