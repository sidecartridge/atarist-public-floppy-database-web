#!/usr/bin/env python3
"""A small made-up copy of the public storage, for the tests. From md-browser.

    tests/make_content.py OUT

Writes OUT/v2/console/ in the published layout, version 5: 60 games
on 24 disk sets, with drawn title screens and disks of random bytes. No real
game, picture or disk is in it, so it can go anywhere. The same bytes every
time. It holds on purpose: sets of 1 to 5 disks, sets shared by several games,
a game on its set's second disk, labels FAT refuses, games without picture,
publisher or year, letters with no games, and 12 new games.
"""
import random
import struct
import sys
import zlib
from pathlib import Path

HOMEBREW = (6, 18)  # disk sets with no crew and no number
LETTERS = "0ABCDEFGHIJKLMNOPQRSTUVWXYZ"
WORDS = ("Amber Basalt Cobalt Dune Ember Flint Garnet Harbor Indigo Jasper Kelp Lantern Marble "
         "Nimbus Onyx Pepper Quartz Raven Sable Tundra Umber Velvet Willow Yonder Zephyr").split()
NOUNS = "Runner Quest Patrol Maze Racer Tactics Drift Tower Siege Puzzle".split()
crc = zlib.crc32


def text(value, size):
    raw = value.encode("ascii")
    assert len(raw) <= size, value
    return raw.ljust(size, b"\0")


def picture(rng, magic=b"MDCP"):
    palette = [0] + [rng.randrange(0x777 + 1) & 0x777 for _ in range(14)] + [0x777]
    body = bytearray()
    cx, cy, step = rng.randrange(60, 260), rng.randrange(40, 160), rng.randrange(9, 25)
    for y in range(200):
        for x in range(0, 320, 2):
            a = (abs(x - cx) + abs(y - cy)) // step % 16
            b = (abs(x + 1 - cx) + abs(y - cy)) // step % 16
            body.append(a << 4 | b)
    head = magic + struct.pack("<HHHBBB3x", 2, 320, 200, 16, 0, 7) + struct.pack("<16H", *palette)
    return head + bytes(body)


def build(out):
    rng = random.Random(20261229)
    root = Path(out) / "v2" / "console"

    def write(path, data):
        file = root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(data)
        return crc(data)

    # The disk sets. Labels are unique, as published; some hold "/", ":" or "?".
    sets, number = [], 100
    for i in range(24):
        sid = 0x10000000 + i * 0x0A0B0C1
        count = {3: 2, 7: 3, 11: 5, 15: 2, 19: 2}.get(i, 1)
        disks, record = [], b""
        for d in range(count):
            size = 368640 if i % 5 else 737280
            data = rng.getrandbits(8 * 4096).to_bytes(4096, "little") * (size // 4096)
            name = (f"Made at home {i}" if i in HOMEBREW else
                    f"Zinc-Bug {i + 4}" if i % 4 == 1 else
                    f"Copper Crew PD {i}" if i in (4, 20) else
                    f"Copper Crew {number + i} LB" if i == 2 else
                    f"Copper Crew {number + i}" if count == 1 else
                    f"Copper Crew {number + i} {d + 1}/{count}" if i != 15 else
                    f"Tin: Pot? {'AB'[d]}")
            check = write(f"DISK/{sid:08X}"[:7] + f"/{sid:08X}.D{d + 1:02d}", data)
            record += struct.pack("<II", size, check) + text(name, 20) + bytes([i % 3 == 0, 0, 0, 0])
            disks.append(name)
        data = b"MDCS" + struct.pack("<HB9x", 1, count) + record
        sets.append((sid, disks, write(f"DISK/{sid >> 24:02X}/{sid:08X}.SET", data)))

    # The games, sorted by title within each letter; X and Q stay empty.
    games, titles = [], set()
    while len(titles) < 57:
        title = f"{rng.choice(WORDS)} {rng.choice(NOUNS)}"
        if title[0] not in "XQ":
            titles.add(title)
    titles |= {"3 Coins & <b>Tags</b>", "The Amber Hour", "Zephyr's \"Long\" Title Of Forty Characters"[:40]}
    fold = lambda t: t.lower()[4:] if t.lower().startswith("the ") else t.lower()  # noqa: E731
    for n, title in enumerate(sorted(titles, key=fold)):
        first = fold(title)[0].upper()
        letter = first if first.isalpha() else "0"
        gid = (0x51000000 + n * 0x01020305) & 0xFFFFFFFF
        sid, disks, set_crc = sets[n % len(sets)]
        flags, pic, ply, txt = 3 if n % 4 else 1, 0, 0, 0
        if n % 9 != 5:
            flags |= 8
            pic = write(f"GAME/{gid >> 24:02X}/{gid:08X}.PIC", picture(rng))
        if n % 6 == 0:
            flags |= 16
            ply = write(f"GAME/{gid >> 24:02X}/{gid:08X}.PLY", picture(rng))
        if n % 3:
            desc = ["A made-up game for the bench: rock & roll, with", "its author's own <words>."] if n % 2 else []
            flags |= 64 if desc else 0
            steps = [] if n % 12 == 1 else [f"Open MENU.PRG on the desktop, press {n % 9 + 1},", "then Space."]
            flags |= 128 if steps else 0
            lines = desc + [""] * (3 - len(desc)) + steps + [""] * (4 - len(steps))
            txt = write(f"GAME/{gid >> 24:02X}/{gid:08X}.TXT",
                        b"MDCD" + struct.pack("<HBB", 2, len(desc), len(steps)) + b"".join(text(l, 50) for l in lines))
        games.append((letter, struct.pack(
            "<I40s24s19sBHBBIBBBBIIIIIII", gid, text(title, 40),
            text("" if n % 5 == 0 else f"{WORDS[n % 25]} Soft", 24), text("Homebrew" if n % len(sets) in HOMEBREW else disks[0].split(" 1/")[0][:19], 19),
            min(2, len(disks)) if n % 2 else 1, 0 if n % 7 == 0 else 1985 + n % 9, len(disks), flags, 0,
            1 + n % 2, 3 if n % 4 == 0 else 1, 1 + n % 2, n % 9 + 1, sid, pic, ply, 0, txt, 0, set_crc)))

    index = b""
    for letter in LETTERS:
        records = [r for l, r in games if l == letter]
        data = (b"MDCI" + struct.pack("<HHH", 2, len(records), 128) + letter.encode() + bytes(5)
                + b"".join(records))
        index += struct.pack("<HHII", len(records), 128, len(data), write(f"INDEX/{letter}.IDX", data))
    write("CATALOG.BIN", b"MDCC" + struct.pack("<HHII", 5, 27, 7, 1798502400) + index + bytes(44))
    # The newest homebrew, newest first
    fresh = b"".join(struct.pack("<IIB3x", struct.unpack_from("<I", r)[0], 1798502400 - 86400 * 9 * (n // 2), ord(l))
                     for n, (l, r) in enumerate(sorted(games[::5], key=lambda g: struct.unpack_from("<I", g[1]))))
    write("NEW.IDX", b"MDCN" + struct.pack("<HHHHII12x", 1, len(fresh) // 12, 12, 0, 7, crc(fresh)) + fresh)
    return len(games), len(sets)


if __name__ == "__main__":
    target = Path(sys.argv[1])
    print("%d games on %d disk sets in %s" % (*build(target), target))
