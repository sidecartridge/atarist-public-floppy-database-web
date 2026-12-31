// store.js: reads the public storage, layout version 5. No page in here:
// tools/dev/tests/test_store_reader.mjs runs it as it is.
const Store = (() => {
  const LETTERS = '0ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const LAYOUT = 5;

  // kind: 'network' (no answer), 'layout' (newer than this app), 'damaged'
  class StoreError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
  }

  const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const hex = n => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const sharded = (folder, id, ext) => `/console/${folder}/${hex(id).slice(0, 2)}/${hex(id)}.${ext}`;

  // The bytes of a file with its magic, version, size and CRC-32 checked.
  // Pass null for a size or checksum that nothing lists.
  function open(buffer, magic, version, size, crc) {
    const bytes = new Uint8Array(buffer), view = new DataView(buffer);
    const text = (at, length) => {
      let s = '';
      for (let i = at; i < at + length && bytes[i]; i++) s += String.fromCharCode(bytes[i]);
      return s;
    };
    if (bytes.length < 8 || text(0, 4) !== magic) throw new StoreError('damaged', `not a ${magic} file`);
    const found = view.getUint16(4, true);
    if (found !== version) throw new StoreError('layout', `${magic} version ${found}, not ${version}`);
    if (size !== null && bytes.length !== size) throw new StoreError('damaged', `${magic}: ${bytes.length} bytes, not ${size}`);
    if (crc !== null && crc32(bytes) !== crc) throw new StoreError('damaged', `${magic}: wrong checksum`);
    return { bytes, text, u16: at => view.getUint16(at, true), u32: at => view.getUint32(at, true) };
  }

  function parseCatalog(buffer) {
    const f = open(buffer, 'MDCC', LAYOUT, 384, null);
    if (f.u16(6) !== LETTERS.length) throw new StoreError('damaged', 'MDCC: not 27 letters');
    return {
      serial: f.u32(8),
      letters: [...LETTERS].map((letter, i) => {
        const at = 16 + 12 * i;
        return { letter, games: f.u16(at), recordSize: f.u16(at + 2), size: f.u32(at + 4), crc: f.u32(at + 8) };
      }),
    };
  }

  // "Automation 453" is crew and collection number. The disk's part can follow:
  // "Automation 500 LB", "Automation 69 3". Homebrew has no number.
  function splitDisk(disk) {
    const [, crew, number = ''] = /^(.*?)(?: (\d.*))?$/.exec(disk);
    return { crew, number };
  }

  // One letter's games; entry is the letter's in parseCatalog().letters
  function parseIndex(buffer, entry) {
    const f = open(buffer, 'MDCI', 2, entry.size, entry.crc);
    const count = f.u16(6), size = f.u16(8);
    if (count !== entry.games || size !== 128 || f.bytes.length !== 16 + count * size) {
      throw new StoreError('damaged', 'MDCI: not what the catalogue lists');
    }
    return Array.from({ length: count }, (_, i) => {
      const at = 16 + i * size, flags = f.bytes[at + 91];
      return {
        id: f.u32(at), letter: entry.letter,
        title: f.text(at + 4, 40), publisher: f.text(at + 44, 24), year: f.u16(at + 88),
        disk: f.text(at + 68, 19), ...splitDisk(f.text(at + 68, 19)), diskNumber: f.bytes[at + 87], disks: f.bytes[at + 90],
        st: f.bytes[at + 96], ste: f.bytes[at + 97], ram: f.bytes[at + 98] * 512,
        set: f.u32(at + 100), setCrc: f.u32(at + 124),
        pic: flags & 8 ? f.u32(at + 104) : null,
        ply: flags & 16 ? f.u32(at + 108) : null,
        txt: flags & 192 ? f.u32(at + 116) : null,
      };
    });
  }

  // {width, height, rgba} of a title or play screen
  function parsePicture(buffer, crc) {
    const f = open(buffer, 'MDCP', 2, 32048, crc);
    const colours = Array.from({ length: 16 }, (_, i) => {
      const word = f.u16(16 + 2 * i), channel = shift => Math.round(((word >> shift) & 7) * 255 / 7);
      return [channel(8), channel(4), channel(0)];
    });
    const rgba = new Uint8ClampedArray(320 * 200 * 4).fill(255);
    for (let i = 0; i < 32000; i++) {
      rgba.set(colours[f.bytes[48 + i] >> 4], 8 * i);
      rgba.set(colours[f.bytes[48 + i] & 15], 8 * i + 4);
    }
    return { width: 320, height: 200, rgba };
  }

  // {description, steps}: the lines were wrapped for the ST's screen
  function parseText(buffer, crc) {
    const f = open(buffer, 'MDCD', 2, 358, crc);
    const lines = (first, count) => Array.from({ length: count }, (_, i) => f.text(8 + 50 * (first + i), 50).trim())
      .filter(Boolean).join(' ');
    return { description: lines(0, Math.min(3, f.bytes[6])), steps: lines(3, Math.min(4, f.bytes[7])) };
  }

  // The disks of a set, in order
  function parseSet(buffer, set, count, crc) {
    const f = open(buffer, 'MDCS', 1, 16 + 32 * count, crc);
    if (f.bytes[6] !== count) throw new StoreError('damaged', 'MDCS: not the disks the index lists');
    return Array.from({ length: count }, (_, i) => ({
      number: i + 1,
      path: sharded('DISK', set, 'D' + String(i + 1).padStart(2, '0')),
      size: f.u32(16 + 32 * i), crc: f.u32(20 + 32 * i), label: f.text(24 + 32 * i, 20),
    }));
  }

  // The newest homebrew, newest first: [{id, letter, date}]. The file is
  // optional: null when it is not the one that goes with this catalogue.
  function parseNew(buffer, serial) {
    let f;
    try { f = open(buffer, 'MDCN', 1, null, null); } catch { return null; }
    if (f.bytes.length < 32) return null;
    const count = f.u16(6);
    if (f.u16(8) !== 12 || f.bytes.length !== 32 + 12 * count || f.u32(12) !== serial ||
        crc32(f.bytes.subarray(32)) !== f.u32(16)) return null;
    return Array.from({ length: count }, (_, i) => {
      const at = 32 + 12 * i;
      return { id: f.u32(at), date: new Date(f.u32(at + 4) * 1000), letter: String.fromCharCode(f.bytes[at + 8]) };
    });
  }

  // The name a disk gets on the card: writable (.st.rw), and with nothing FAT
  // refuses. A label is at most 20 characters, so it always fits.
  const cardName = label => label.replace(/[\\/:*?"<>|]/g, '-').replace(/\.{2,}/g, '.').replace(/^[ .]+|[ .]+$/g, '') + '.st.rw';

  // --- Fetching

  const limits = { file: 30000, fresh: 3000 };  // ms; the longest file is some 40 KB

  async function get(url, options) {
    let answer;
    try {
      answer = await fetch(url, { ...options, signal: AbortSignal.timeout(limits.file) });
      if (answer.ok) return await answer.arrayBuffer();
    } catch { throw new StoreError('network', `no answer from ${url}`); }
    throw new StoreError('network', `${url}: HTTP ${answer.status}`);
  }

  // A file and its reader; a second try skips the browser's cache, which may
  // hold the file of an earlier publication.
  async function read(url, parse) {
    try { return parse(await get(url)); } catch (error) {
      if (error.kind !== 'damaged') throw error;
      return parse(await get(url, { cache: 'reload' }));
    }
  }

  // Everything the list needs: {serial, games, fresh}; progress(done, total)
  async function load(base, progress = () => {}) {
    const once = async () => {
      const catalog = parseCatalog(await get(`${base}/console/CATALOG.BIN`, { cache: 'no-cache' }));
      let done = 0;
      // Optional: asked for with the others, and not waited for much longer
      const newest = get(`${base}/console/NEW.IDX`, { cache: 'no-cache' }).then(b => parseNew(b, catalog.serial)).catch(() => null);
      const lists = await Promise.all(catalog.letters.map(async entry => {
        const list = await read(`${base}/console/INDEX/${entry.letter}.IDX`, b => parseIndex(b, entry));
        progress(++done, catalog.letters.length);
        return list;
      }));
      const games = lists.flat(), byId = new Map(games.map(g => [g.id, g]));
      const fresh = (await Promise.race([newest, new Promise(late => setTimeout(late, limits.fresh))]) || []).filter(e => byId.get(e.id)?.letter === e.letter).map(e => ({ game: byId.get(e.id), date: e.date }));
      return { serial: catalog.serial, games, fresh };
    };
    try { return await once(); } catch (error) {
      if (error.kind !== 'damaged') throw error;
      // The storage may have been in the middle of a publication
      await new Promise(wait => setTimeout(wait, 2000));
      return once();
    }
  }

  // --- Searching: every word asked for starts a word of the title, the
  // publisher or the crackers' disk

  const words = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’‘´`]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

  function search(games, query) {
    const asked = words(query), whole = asked.join(' ');
    if (!asked.length) return [];
    const ranked = [[], [], []];
    for (const game of games) {
      game.words ??= { title: words(game.title), disk: words(game.disk), publisher: words(game.publisher) };
      const { title, disk, publisher } = game.words, all = [...title, ...disk, ...publisher];
      if (!asked.every(a => all.some(w => w.startsWith(a)))) continue;
      const name = title.join(' ');
      ranked[name === whole || disk.join(' ') === whole ? 0 : name.startsWith(whole) ? 1 : 2].push(game);
    }
    return ranked.flat();
  }

  // The crews with how many of these games each has, the largest first
  function crews(games) {
    const count = {};
    for (const { crew } of games) count[crew] = (count[crew] || 0) + 1;
    return Object.entries(count).map(([name, games]) => ({ name, games })).sort((a, b) => b.games - a.games || (a.name < b.name ? -1 : 1));
  }

  // One crew's games by collection number, as they came out
  const byNumber = games => [...games].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));

  return {
    LETTERS, StoreError, limits, crc32, hex, cardName, search, load, read, splitDisk, crews, byNumber,
    parseCatalog, parseIndex, parsePicture, parseText, parseSet, parseNew,
    picturePath: game => sharded('GAME', game.id, 'PIC'),
    playPath: game => sharded('GAME', game.id, 'PLY'),
    textPath: game => sharded('GAME', game.id, 'TXT'),
    setPath: game => sharded('DISK', game.set, 'SET'),
  };
})();
if (typeof module !== 'undefined') module.exports = Store;
