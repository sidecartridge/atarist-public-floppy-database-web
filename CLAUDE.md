# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Browsable website of the public Atari ST collection (see `README.md`). It is
the Floppy DB page of the sibling `md-browser` firmware repo
(`rp/src/fs/browser_home.shtml`, tag v3.0.0), adapted to run for any visitor
with no device attached.

**Stack: plain static, no build.** Alpine.js, Pure.css and Font Awesome load
from CDNs. Run locally with `python3 -m http.server` and open the root.

**Files.**
- `store.js`: reads the public storage. An unchanged copy of `md-browser`'s:
  don't edit it, copy the new version over it.
- `contribute.js`: the window that "Contribute" opens. Also `md-browser`'s,
  unchanged. The email address is joined at run time, against spam robots: never
  write it whole in a file.
- `styles.css`: `md-browser`'s, unused file-manager rules included. The rules of
  this site alone are at the end, under "Only on the public site".
- `index.html`: the page. All its logic is one Alpine component, `appManager()`,
  in an inline `<script>` in the `<head>`, bound via `x-data` on `<body>`. Alpine
  calls its `init()` by itself: an `x-init` would load everything twice.
- The `<head>` also has the SEO metadata (title, description, OG/Twitter tags,
  JSON-LD). If you change the copy, keep those consistent with it.

**How the page works.** The address says what is shown (`#new`, `#A`, `#0`,
`#find=`, `#crew=`, `#game=<id>`; a crew combines with a letter or a search) and
`route()` turns it into the component's state. The thousands of games stay
outside Alpine's reactive state. Alpine's `x-show` shows things in the next
frame, so anything that measures or scrolls after a change must wait for it.

**Different from `md-browser`.** The microSD folder picker, the download job on
the device, "Return to Booster" and the `.cgi`/SSI calls are gone. `download()`
fetches each disk, checks its size and CRC-32 and saves it as `.st` (the device
uses `.st.rw`). Because of this site's introduction, a view opened by a link or a
search moves the page to the search block, unless its results are already in
sight; Back and Forward restore a list's place, and open a game at its start.

**Tests.** `node --test` runs `tests/store.test.mjs` (the reader) and
`tests/page.test.mjs` (the page in headless Chrome, `tests/browser.mjs`) against
a made-up storage (`tests/make_content.py`). A test that fails only now and then
may be right: look for a race in the page before changing the test.

**Cookie banner and analytics.** The block before `</head>` is copied verbatim
from `../rp-webusb-picoflash/index.html` (same as sidecartridge.com):
orestbida/cookieconsent v2.9.2 (MIT) inlined, plus the sidecartridge.com GA4
property `G-6VT9RXTJ2N` as a `type="text/plain" data-cookiecategory="analytics"`
script. GA runs only after consent and only loads gtag on `*.sidecartridge.com`,
so local tests send no hits. On sidecartridge.com hosts `cookie_domain` is
`sidecartridge.com`, so the `cc_cookie` choice is shared with the main site. The
banner uses the default light theme (no `c_darkmode` body class). The footer's
"Cookies" link (`data-cc="c-settings"`) reopens the settings.

**Data.** Everything comes from `https://ataristdb.sidecartridge.com/v2/console/`
(the firmware uses the same address over http; here it must be https). Its layout
has a version number: `store.js` refuses another one, so a new layout needs a new
`store.js` first. The storage is published by another project, never from here.
The older `db/*.csv` lists on the same host are not read any more.

**Deploy.** Pushing to `main` deploys to GitHub Pages via
`.github/workflows/deploy.yml` (no build; uploads the repo root, so every tracked
file is published). The custom domain is in `CNAME`
(`ataristpublicfloppydb.sidecartridge.com`). `.nojekyll` disables Jekyll. Pages source must be set to "GitHub
Actions" in repo settings.

---

## Working style

These behavioral guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think before coding

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity first

Minimum code that solves the problem. Nothing speculative.
- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical changes

Touch only what you must. Clean up only your own mess.
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.
- When your changes orphan an import/variable/function, remove it. Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

### 4. Goal-driven execution

Define success criteria. Loop until verified.
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan with a verification check per step.

### 5. No AI attribution

Never add AI-tool attribution to commits, PR descriptions, code comments,
docs, or any other artifact. This means **no**:
- "Generated with Claude Code", "Co-authored by Claude", "Made with ChatGPT",
  or any similar phrasing.
- `Co-Authored-By: Claude …`, `Co-Authored-By: ChatGPT …`, or any other
  AI co-author trailer.
- "AI-assisted", "written with the help of an LLM", etc., as comments or
  changelog entries.

Write the message as the human author. Do not mention AI tools used to
produce the work.
