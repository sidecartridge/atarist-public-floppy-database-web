# atarist-public-floppy-database-web

Browsable website of the Atari ST games and homebrew downloadable with the SidecarTridge Multi-device.

**Live:** https://ataristpublicfloppydb.sidecartridge.com/

A static page that shows the public collection of Atari ST games and homebrew to anyone, with no
device attached. Visitors find a game by letter, by crew or by words, see its pictures and how it
runs on an ST and an STE, and download its disks as `.st` images. It is the Floppy DB page of
[md-browser](https://github.com/sidecartridge/md-browser) v3.0.0 without the parts that need the
device.

## Stack

Plain static page, no build step. Alpine.js, Pure.css and Font Awesome load from CDNs. The local
files are `index.html`, `styles.css`, `favicon.png`, `store.js`, which reads the public storage, and
`contribute.js`, the window to send a disk. The last two are unchanged copies of md-browser's.

## Run locally

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

## Tests

```bash
node --test
```

They need Node 22 or later, Python 3, Google Chrome (or its path in `CHROME`) and an internet
connection for the CDNs. The page runs in headless Chrome against a small made-up storage, so no
real disk is downloaded.

## Deploy

Pushing to `main` publishes to GitHub Pages via `.github/workflows/deploy.yml` (no build; the
repo root is uploaded as-is). The site is served over HTTPS on the custom domain in `CNAME`
(`ataristpublicfloppydb.sidecartridge.com`). In the repository settings, Pages → Build and
deployment → Source is **GitHub Actions**.

`version.txt` has the version of the site and `CHANGELOG.md` what each one brought. The commit of
each version on `main` has its tag, `vX.Y.Z`.

## SEO

`index.html` carries a keyword-aware `<title>` and meta description, a canonical link, Open
Graph and Twitter Card tags (preview image: the SidecarTridge logo), and JSON-LD structured
data (`WebSite` / `Organization` / `CollectionPage`). Mentions of the SidecarTridge
Multi-device link to its
[product page](https://sidecartridge.com/products/sidecartridge-multidevice-atari-st/).

## Data

The page reads `https://ataristdb.sidecartridge.com/v2/console/`: binary files with a catalogue, one
index per letter, the newest homebrew, and the pictures, texts and disks of each game. The page
checks them against the sizes and checksums that the storage lists. `store.js` reads version 5 of that layout, and says that the page
needs an update when it finds another.
