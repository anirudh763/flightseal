# Live product audit, 2026-12-02

Evidence only; nothing in the product was changed. Target: <https://flightseal.vercel.app> (the repository's
`homepageUrl`). The live console served the same hashed assets as `docs/console/index.html` on `main` at `09d6766`
(`index-qPHP1EeT.js`, `index-BBbt2umG.css`, `manifest-B62nGdrH.webmanifest`), so findings apply to that commit.
Invariants are cited as AD-n from the [architecture spine](ARCHITECTURE.md).

## What was run

All runs used Playwright 1.63.0 Chromium and axe-core 4.14.0 from `tests/web/node_modules`, a fresh browser context
per page load (so no service worker carried over), against the live URL. Scripts and screenshots stayed outside the
repository.

| Check | Scope | Result |
| --- | --- | --- |
| Route matrix | 22 hashes (every sidebar, footer and legal page, moved pages, the sample, two unknown hashes) x 390/1440 px x `prefers-color-scheme` light/dark = 88 loads | 0 console errors, 0 page errors, 0 pages wider than the viewport, 0 axe violations (WCAG 2.0/2.1 A and AA, 2.2 AA tags). The console is light-only (`color-scheme: light`, `newweb/src/style.css:889`), so the dark loads render the light theme; there is no dark theme to test (F-13). |
| Failed requests | same 88 loads | only `#/app/system`: 4 aborted requests per load (finding F-08) |
| Navigation | clicked: Seal, Verify, Trust, the brand link, Flight-log tools and its three links, Help, Install help, Report a bug, Add company, Generate Ed25519 key; at 390 the Menu sheet (open, Escape, follow a link); plus a `goto` of every `#` link | every link reaches a page with a matching `<h1>` and focus moves to it; Escape closes Menu, Install help and Report a bug and returns focus to the opener; Report a bug only opens a GitHub issue draft on request (0 off-origin requests during the run) |
| Keyboard (automated, not a human pass) | 45 Tabs on Home and Seal at 1440, Verify at 390; skip link; Try a sample by keyboard | focus never lost or trapped, every stop shows a ring, skip link moves focus to the content, sample reached in 4 Tabs and focus lands on the result heading |
| Flows | Try a sample; reload; Back/Forward; Seal 2 files to a proof ZIP; verify that ZIP with one changed original | all complete with no errors (details in F-05, F-06) |
| Edge inputs | empty, non-ZIP, 70 MB zero-filled `.zip`, random `.fseal`, 0-byte file sealed, 101 files, a 48,000,000-byte file in Small file mode | each gets a specific message or a disabled action; none crashed |
| Old links and hashes | 10 old root-page and console URLs | each opens a console page (`#%%%` opens Page not found); two lose what they pointed at (F-11) |
| Offline | offline reload at 0, 1, 3 and 6 s after the first load, with no Prepare step; and after Help → Prepare offline | fails at 0 and 1 s; at 3 s the console reloads but the sample does not load; at 6 s the service worker controls the page and the console and sample both work (F-07) |
| 320 px, dark, reduced motion | Home, Seal, Verify, Trust, sample | no overflow, 0 animated elements; the page stays light in dark mode (F-13) |
| Deployment | `curl` of 18 paths on Vercel, headers on Vercel and GitHub Pages | see [Deployment](#deployment) |

No VoiceOver or other screen-reader pass was done; axe passing is not a screen-reader study.

## Findings

Severity: **High** = a security or trust gap on a live URL; **Medium** = a user is sent the wrong way or blocked
without a clear reason; **Low** = friction or wording; **Info** = recorded behaviour, no change proposed yet.

| ID | Severity | Finding | Evidence |
| --- | --- | --- | --- |
| F-01 | High | Two public deployments of the same files with different security headers. GitHub Pages (built from `main /docs`) sends no CSP header, no `frame-ancestors`, no `nosniff`, no `Referrer-Policy`; only the `<meta>` CSP applies, and `frame-ancestors` cannot be set by `<meta>`, so the Pages copy can be framed. | `gh api repos/anirudh763/flightseal/pages`: `status: built`, source `main /docs`. `curl -sI https://anirudh763.github.io/flightseal/console/` returns only `strict-transport-security` and `cache-control: max-age=600`; Vercel returns the full set from `vercel.json:23`. |
| F-02 | Medium | No live smoke test. Nothing checks the deployed site after a merge (asset names, Wasm MIME type, headers, Try a sample). | `ls tests/web newweb/tests` has no live test; CI (`.github/workflows/ci.yml`) runs only local gates. |
| F-03 | Medium | On Seal, the choice "What are you sealing? Large files / Small file" sits below the Seal the list button, so the mode is chosen after the main action. | Screenshot at 390 px: order is Files, Job reference, Signing, Case ID, More options, **Seal the list**, then the radio group. |
| F-04 | Medium | The local-profile pages break the owner copy rule: taglines as `<h1>` ("Return to your saved view.", "Keep your workspace context."), "All HashWing tools stay free.", and an Email + Password form for a profile that never leaves the browser. Its "Read local handling and trust limits" link goes to `#/app/help`, which now redirects to **Trust**, while those limits moved to **Help** (`#/app/guide`). | `#/login`, `#/signup` text captures; source `newweb/src/main.jsx:2134`; redirect map `newweb/src/routes.mjs:4`. |
| F-05 | Medium | A changed copy of a sealed file reads "1 missing · 1 not in the list" instead of "1 differs" when the proof ZIP was sealed with file names off (the default). The reviewer is told a file is missing when it was delivered but changed. | Own-flow run: sealed `notes.txt` + `capture.bin` as AUDIT-1, verified with an edited `notes.txt`: "File integrity 1 match · 0 differ · 1 missing · 1 not in the list". The Seal page does say names help ("Include file names under More options"). |
| F-06 | Low | The sample result shows "Selected: manifest.fseal" (an internal name) under the heading, empty bordered rows above Files differ, and a "Try a sample" link under the sample it already shows. | `shots/390-light-_app_verify_sample_support_case.png` (audit run); text capture. |
| F-07 | Medium | Offline readiness is invisible where people work. The service worker precaches on its own within a few seconds of the first visit (no Prepare step is needed), but until it finishes an offline reload fails with `ERR_INTERNET_DISCONNECTED`, and Seal and Verify show no ready or not-ready state; only Help shows it. | Timed offline runs: reload failed at 0 and 1 s; at 3 s the console loaded but the sample did not; at 6 s (`navigator.serviceWorker.controller` set) both worked. Help → Prepare offline also reports "ready". An earlier run that went offline immediately had wrongly suggested Prepare was required. |
| F-08 | Low | `#/app/system` (an old link) redirects to Verify but first fires `/healthz`, `/readyz`, `/api/system`, `/metrics` at the site root, which do not exist on a static host. | 4 aborted requests in each of the 4 `#/app/system` loads; source `newweb/src/product-pages.jsx:14`. |
| F-09 | Low | The not-found page's only action is "Return to samples", which opens Flight-log samples, not Home. | `#/nope`, `#%%%`; `newweb/src/main.jsx:1957`. |
| F-10 | Low | Home's title is "HashWing · HashWing"; sidebar links carry `?record=0` into every Seal, Verify and Trust URL. | Route matrix titles; nav `href`s `#/app/protect?record=0`, `#/app/verify?record=0`, `#/app/trust?record=0`. `newweb/src/main.jsx:96`, `:528`. |
| F-11 | Low | Two old links lose what they pointed at: `/flightseal/#/verify?sample=px4-intact` opens an empty Verify (the console's sample is now `px4`), and `/flightseal/#/help` opens Trust. | Old-URL run; `docs/redirect.mjs:11` keeps `px4-intact`, `newweb/src/routes.mjs:6` allows only `px4`. |
| F-12 | Low | A stale label in an error: "To seal any other file, use Seal & send." The page is now called Seal. | Shown when an unsupported file is chosen in the flight-log source input; `newweb/src/main.jsx:964`, `:1016`. |
| F-13 | Info | Dark mode is not supported: with `prefers-color-scheme: dark` the body stays `rgb(243, 246, 250)`. This matches the owner's light-default standard. | 320 px dark run. |
| F-14 | Low | A 0-byte file seals with no note ("Sealed · 1 file · 0 bytes"). | Edge run with `empty.txt`. |
| F-16 | Low | In Small file mode an over-cap file is accepted and Seal stays enabled; the 45 MiB limit is reported only after pressing Seal. | Edge run with a 48,000,000-byte file. |
| F-17 | Info | Reloading Seal clears chosen files and the Case ID with no prompt; the prompt exists only once a bundle is sealed and not downloaded. | Mid-flow run. |
| F-18 | Low | Nothing calls `navigator.storage.persist()`, so a browser can evict the offline cache, trusted keys, Sealed on this device and the outbox; Safari can clear script-written storage after a period without use ([storage for the web](https://web.dev/articles/storage-for-the-web)). | `grep -rn storage.persist newweb/src docs` finds nothing. |
| F-15 | Info | Vercel serves `access-control-allow-origin: *` on every file and plain-text 404 pages; hash routes make deep path URLs (`/flightseal/console/verify`) 404 by design. | `curl` results under Deployment. |

Nothing was found for: console errors, axe violations, horizontal overflow at 390 or 1440 (or 320), keyboard traps,
missing focus rings, duplicate visible controls, or links that go nowhere. The heuristic first flagged unnamed
buttons, but those were in hidden panels that are not in the Tab order, and axe reported no `button-name` issue.

## Deployment

How it deploys today: **Vercel** serves `docs/` as built, with no build step (`vercel.json:4`-`6`) and is the README's
live link. **GitHub Pages** also builds from `main /docs` (legacy build) and was last deployed for `09d6766`. **Amplify**
(`amplify.yml`, `customHttp.yml`) is prepared but no app exists. All three serve the same committed `docs/console`.

| Path on Vercel | Status | Type |
| --- | --- | --- |
| `/` | 307 to `/flightseal/console/` | |
| `/flightseal`, `/flightseal/console` | 308 to the slash form | |
| `/flightseal/`, `/flightseal/console/` | 200 | `text/html` |
| `/flightseal/console/assets/index-qPHP1EeT.js` | 200, `max-age=31536000, immutable` | `application/javascript` |
| `/flightseal/wasm/flightseal.wasm` | 200 | `application/wasm` |
| `/flightseal/sw.js` | 200, `max-age=0, must-revalidate` | `application/javascript` |
| `/flightseal/console/assets/nope.js`, `/flightseal/nope` | 404 | `text/plain` |
| `/flightseal/verify`, `/flightseal/console/verify`, `/flightseal/healthz`, `/flightseal/api/system` | 404 | `text/plain` |

Reload on every hash route returns the same page (hash routes never reach the server). Vercel headers: CSP as in
`vercel.json:23`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS (Vercel's own). No `Permissions-Policy`, which
`customHttp.yml` sets for Amplify. Amplify's prepared `customHttp.yml` adds `X-Frame-Options` and `Permissions-Policy` but not the `.wasm` type or
immutable-cache rules in `vercel.json`. Against the spine: AD-2 and AD-7 hold on Vercel; F-01 breaks AD-7's "hosts
agree on headers" on Pages; AD-9 (live smoke test) does not exist yet (F-02).

## User council: how users can use this conveniently

Four personas walked the live app using the runs above. The BMAD party-mode scripts are not installed here, so the
council was run by hand. Each says what got in the way; the ranked list follows.

- **Priya, first visit, on a phone (390 px).** "Home is clear: three choices. Try a sample worked in under a second.
  On Seal I filled everything and only then saw 'What are you sealing?' under the button. On the sample, 'Selected:
  manifest.fseal' meant nothing to me, and a 'Try a sample' link under the sample I was already looking at made me
  think it had not loaded."
- **Marco, daily expert (1440 px).** "My links all carry `?record=0`. When a client sends back an edited file, the
  result says 'missing' unless I remembered to tick file names under More options, so I now tick it every time.
  I lost signal on site seconds after opening it and the reload failed; nothing on Verify told me it wasn't ready yet."
- **Sam, keyboard only.** "Tab order is short and every stop has a ring; the skip link works and the sample result
  takes focus. The profile page sent me to Trust when it said 'limits'. I did not get a screen-reader pass here, and
  axe passing does not tell me how the result reads aloud."
- **Lee, maintainer and reviewer.** "There are two live copies and only one has the headers we wrote. Nothing tells
  us a deploy broke. An old `#/app/system` link fires four requests at a host that has no server."

| Rank | Convenience item | Personas | Findings |
| --- | --- | --- | --- |
| C-1 | Choose what you are sealing before the Seal button, not after. | Priya, Marco | F-03 |
| C-2 | Say "differs" for a changed copy; make file names the default in a proof ZIP, or say clearly why a delivered file reads as missing. | Marco, Priya | F-05 |
| C-3 | One live address with the full security headers, checked after every deploy. | Lee | F-01, F-02 |
| C-4 | Show offline readiness (preparing, then ready) on Seal and Verify during the first precache, not only on Help. | Marco | F-07 |
| C-5 | Links go where their words say (profile "limits", not-found, old links). | Sam, Priya | F-04, F-09, F-11 |
| C-6 | Plain result header for the sample: no internal file names, no redundant sample link, no empty rows. | Priya | F-06 |
| C-7 | Clean URLs and titles; no requests to servers that do not exist. | Marco, Lee | F-08, F-10 |
| C-8 | Words match the product: no taglines, no "Seal & send", a note for empty files. | Priya, Sam | F-04, F-12, F-14 |
| C-9 | A human screen-reader pass of seal, verify, errors and downloads (owner decision: VoiceOver next). | Sam | none, gap |

## Edge cases the fix phase must test

| Case | What the live app does now |
| --- | --- |
| Empty file on Verify | Treated as a sealed file; asks for the receipt message; Check stays disabled. |
| 0-byte file on Seal | Seals it ("1 file · 0 bytes") with no note (F-14). |
| Non-ZIP renamed `.zip` | "Use the original HashWing proof ZIP. The archive is incomplete or has unexpected contents."; Check disabled. |
| 70 MB zero-filled `.zip` | Same malformed-archive message (this tests a bad archive, not a size cap). |
| 48,000,000-byte file in Small file mode (cap 45 MiB) | Accepted into the list with Seal enabled; only after Seal: "This file is larger than 45 MiB. Choose Large files instead." (F-16). Page stayed scriptable (longest gap between 100 ms probes: 116 ms). |
| Random bytes as `.fseal` | Asks for the receipt message; Check disabled; no crash. |
| 101 files on Seal | "You picked 101 files. Choose up to 100 at a time…"; Seal disabled. |
| Unsupported type in the flight-log input | Clear error, with the stale "Seal & send" label (F-12). |
| Unknown hash (`#/nope`, `#/app/nope`, `#%%%`) | Page not found with "Return to samples" (F-09). |
| Unknown sample (`?sample=bogus`), bad record (`?record=abc`) | Ignored; plain Verify. |
| Moved pages (`#/app/help`, `jobs`, `records`, `receipts`, `system`) | Redirect to Trust, Seal, Verify, Verify, Verify; `system` fires 4 requests first (F-08). |
| Old root links (`/flightseal/#/records/5`, `?record=3`, `#/verify?sample=px4-intact`) | Open Verify; record and sample are dropped (F-11). |
| Deep path URL (`/flightseal/console/verify`) | Vercel 404, plain text (F-15). |
| Reload on the sample result | Result shown again. |
| Back, then Forward from the sample | Back to Home; Forward reloads the result. |
| Reload with files chosen, before sealing | No prompt; chosen files and Case ID are cleared (F-17). |
| Back with a sealed, undownloaded bundle | No prompt (an in-app hash change); Forward returns to Seal with Download proof bundle still offered. |
| Reload with a sealed, undownloaded bundle | Browser "Leave site?" (`beforeunload`) prompt; after dismissing, the job stays in Sealed on this device. |
| Offline within 1 s of the first visit | Reload fails; no warning (F-07). |
| Offline 6 s after the first visit, no Prepare step | Console and sample work. |
| Offline after Prepare offline | Console and sample work. |
| 320 px, dark, reduced motion | No overflow; 0 animated elements; light colours kept (F-13). |
| Keyboard only | No traps, rings on every stop, skip link works. |

## Fix plan

Approaches considered: (a) one large UI pass; (b) small PRs grouped by invariant, each with its failing-first test;
(c) fix only the High item now. **Pick: (b)**, because the owner limits docs/console PRs to two at a time and each
fix needs its own before/after test (AGENTS.md). Goals: every item maps to a council item and an AD; no change to the
format, the C++ core or `docs/verifier.js` verdicts (AD-1). Non-goals: dark theme, registry deployment, new features.

| Order | Change | Maps to | Test that must fail first |
| --- | --- | --- | --- |
| 1 | Add `tests/web/smoke_live.mjs` (not a local gate; base URL from an env var): asset names match `docs/console/index.html`, Wasm MIME, CSP header, Try a sample at 390 and 1440 with no console errors, and the console and sample load offline once the service worker controls the page. | AD-9, C-3 | Run against the Pages URL: the CSP-header check fails today. |
| 2 | CI step that rebuilds the console and diffs it against `docs/console`. (A weak-key refusal in `tools/fseal_py.py` was proposed here, but the Python tools verify no signatures: they hand every signature check to `fseal verify`, which already refuses weak keys. Nothing to add.) | AD-5, AD-7, C-3 | The diff step fails on a hand-edited bundle. |
| 3 | Put "What are you sealing?" directly above the Seal button in both modes, below the files and case details, as decision 25 ([DECISIONS.md:175](DECISIONS.md), from #78: "Seal opens on files, case details and the proof ZIP, with Small file as an option below."). | AD-8, C-1 | Browser test: the radio group precedes the Seal button in DOM and Tab order, and arrow keys keep focus on the chosen radio. |
| 4 | Changed-copy wording: when names are off, say "1 file doesn't match any sealed fingerprint" rather than "missing", or default names on for proof ZIPs (owner choice; names are signed and visible to the reviewer). | AD-4, AD-8, C-2 | `support-case`/manifest unit test with one edited original. |
| 5 | Offline readiness indicator on Seal and Verify: "Preparing offline use…" while the first precache runs, then "Ready offline", from the same state Help already shows. | AD-6, AD-9, C-4 | Browser test: on a fresh profile the indicator reads "preparing" before the service worker controls the page and "ready" after. |
| 6 | Link and route fixes: profile "limits" link to `#/app/guide`; not-found action to Home; map `px4-intact` to `px4`; drop `?record=0` from nav; do not mount the System page's fetches before the redirect. | AD-7, C-5, C-7 | `tests/web/redirect.test.mjs` and `newweb/tests/nav-rules.mjs` cases for each URL. |
| 7 | Copy pass: profile page headings and checklist, "Seal & send" to "Seal", sample header without the internal name and duplicate sample link, title "HashWing" on Home, a note for 0-byte files, and the Small file size check when the file is chosen, not after Seal. | AD-6, AD-8, C-1, C-6, C-8 | `tests/web/copy.test.mjs` strings; a browser test that a 46 MiB file shows the limit before Seal. |
| 8 | Human VoiceOver pass of seal, verify, errors and downloads; record setup and observations. | AD-8, C-9 | Not automatable; owner task. |

**Owner-only (agents may not change repository or Pages settings).** F-01 and C-3 need the owner to pick a canonical
host. On 2026-11-18 the owner chose to stay on `anirudh763.github.io/flightseal`; #74 later added Vercel, and the
README links to it. GitHub Pages cannot send custom headers. The exact options:
(a) disable Pages: repository Settings → Pages → Build and deployment → Source: "None", or
`gh api -X DELETE repos/anirudh763/flightseal/pages`, and keep Vercel canonical;
(b) keep a github.io address but serve it through a host that sets headers, such as Vercel or Amplify with
`customHttp.yml`;
(c) keep Pages as it is and record in writing that its copy can be framed and has only the `<meta>` CSP.
With (a) or (b), also add `Permissions-Policy` to `vercel.json` to match `customHttp.yml`, and update AGENTS.md and
[architecture and readiness](architecture-readiness.md).

## Council second pass (fix/console-usable)

The same four personas re-walked a local build of this branch (390 and 1440 px), backed by `newweb/tests/usable.mjs`
(15 checks; 12 failed before the fixes). No page errors.

- **Priya (C-1, C-6, C-8).** "What are you sealing?" now sits directly above the Seal button, and Seal is
  disabled with the size message as soon as a file over 45 MiB is chosen for Small file. It stays below the files
  because of decision 25 (`handbook/DECISIONS.md:175`). The support-case sample no longer shows the internal
  file name or a second "Try a sample" link. Still open: the PX4 sample keeps its "Try a sample" link, and the empty
  result rows in F-06 are not changed.
- **Marco (C-2, C-4, C-7).** Seal and Verify show "Not ready offline yet" until the service worker holds the offline
  copy, then "Ready offline"; both link to Help. Nav links no longer carry `?record=0`. Without file names, a changed
  copy now reads "1 missing or changed" rather than "1 missing". File names are still not on by default; that is the
  owner's choice.
- **Sam (C-5).** The profile limits link opens Help, not-found offers "Go to Home", and old `?sample=px4-intact` links land on
  the PX4 sample. Keyboard order and the skip link still work at 320 px with reduced motion. The VoiceOver pass
  (C-9) is still an owner task.
- **Lee (C-3, C-7).** `#/app/system` redirects without its four requests. CI now fails if `docs/console` differs
  from a fresh build. `tests/web/smoke_live.mjs` covers a deploy: Vercel passes 5 of 5; Pages fails only the CSP-header
  check until the owner chooses a host.

Where the shipped fix differs from the plan rows above:
- Row 3: first planned as "above the files list"; amended above to match decision 25 (`handbook/DECISIONS.md:175`, #78: "Seal opens on files, case details and the proof ZIP, with Small file as an option below.").
- Row 4: the wording is "N missing or changed", not "doesn't match any sealed fingerprint". File names are still
  not on by default.
- Row 5: the waiting state reads "Not ready offline yet", not "Preparing offline use…". It is shown from the same
  state Help uses, which cannot tell "preparing" from "blocked".
- Row 7: the wording checks live in `newweb/tests/usable.mjs`, not a new `tests/web/copy.test.mjs`.
- F-11: old `#/help` links still open Trust; not fixed here.
