# Hosting migration: GitHub Pages to Vercel

The public link is now <https://flightseal.vercel.app/> (it redirects to `/flightseal/console/`). The older GitHub
Pages copy at <https://anirudh763.github.io/flightseal/> is built from the same `main /docs` and still runs. This page
lists what still points at the old address, what a user leaves behind when they switch, and how to move or roll back.
Nothing here changes GitHub Pages, any Vercel project or any GitHub setting: those are owner steps.

Checked on 2026-12-02 with `curl -sI`: `flightseal.vercel.app/` answers 307 (to the console),
`flightseal.vercel.app/flightseal/` and `/flightseal/console/` answer 200, and both GitHub Pages addresses
(`/flightseal/` and `/flightseal/console/`) still answer 200.

## Inventory of `anirudh763.github.io/flightseal` references

From `git grep -n "github\.io"` on this branch. "Moved" means this change points it at Vercel.

| Where | What | Status |
|---|---|---|
| `README.md`, `newweb/index.html` (canonical, `og:url`, `og:image`, `twitter:image`, JSON-LD), `docs/trial/hw-trial-001/README.md` | Public links and share tags | Already on Vercel on `main` at 9edb8a4, before this change |
| `docs/index.html` | Root redirect page | Moved: now has `<link rel="canonical">` to the Vercel console |
| `handbook/overview.md:12` | Live demo link | Moved |
| `handbook/operator-guide.md:69`, `:119` | "Open the sandbox", "Open HashWing" | Moved |
| `handbook/THREAT_MODEL.md:51` | Where trusted-company pins live | Rewritten to name both origins |
| `docs/manifest.webmanifest`, `newweb/manifest.webmanifest` | `start_url`, `scope`, `id` | No change needed: relative or path-only, so they work on either origin. An absolute Vercel `start_url` would break install on Pages |
| `infra/lib/stack.ts:84`, `infra/bin/app.ts:22`, `infra/test/stack.test.ts:265` | Registry CORS default origin | Not changed: deployed-infra default; an owner migration step below |
| `registry/tests/test_registry_contract_fixes.py:11-69` | CORS test fixtures | Not changed: test data for the allowlist, not links |
| `docs/aws/ARCHITECTURE_AWS.md:277` | Describes the CORS default | Not changed: documents the current default; update with the infra step |
| `handbook/AUDIT.md:36`, `:159`, `:163` | Dated audit findings | Not changed: a dated record |
| `newweb/tests/console.mjs:1283` | An old receipt message used as test input | Not changed: fixture text |
| `_bmad-output/…` (9 lines) | Planning notes | Not edited (repository rule for agents) |
| `newweb/src/mavlink/msgdefs.js` | `dronecan.github.io` | Unrelated domain |

Receipt messages written by the console carry a check link built from the page's own origin
(`newweb/src/main.jsx:1268`). Receipts sent from the Pages copy keep pointing at Pages; that is one reason not to
switch Pages off abruptly.

## Browser data a user loses when switching

Browsers keep all of this per origin. `flightseal.vercel.app` and `anirudh763.github.io` are different origins, so
none of it moves on its own. On the new site the user starts empty.

| Data | Where (code) | Effect on the new origin |
|---|---|---|
| Trusted company keys | `localStorage` `flightseal_trusted_keys_v1` (`newweb/src/trusted-keys.mjs:7`) | Every signer reads as not confirmed until the reviewer re-confirms the fingerprint through their known channel |
| Compromised marks | `localStorage` `hashwing_compromised_fingerprints_v1` (`trusted-keys.mjs:254`) | A key marked compromised is no longer marked. Re-mark it before checking anything from that signer |
| Local profiles and session | `localStorage` `flightseal_profiles_v1`, `flightseal_session_v1`, `flightseal_logout_v1`, `flightseal_logouts_v1`, legacy `hashwing:*` keys (`newweb/src/local-auth.mjs:12-21`) | Profiles are absent. The encrypted profile backup (`newweb/src/profile-backup.mjs`) exports from the old site and restores into the current site's storage; a restore across these two origins has not been tested |
| Registry outbox | IndexedDB `hashwing-outbox-v1-<sha256(scope)>` (`newweb/src/outbox.mjs:217`) | Unsent registry submissions stay on the old origin. Only on a registry-enabled build; the public build has the registry off |
| Registry sign-in | `sessionStorage` `hashwing-registry-token` (`newweb/src/registry-ui.jsx:11`) | Signed out (tab-scoped anyway) |
| Jobs | IndexedDB `hashwing-jobs-v1-<sha256(scope)>` (`newweb/src/jobs-store.mjs:27`) | Job history is empty |
| Pending outputs | IndexedDB `hashwing-pending-v1-<sha256(scope)>` (`newweb/src/pending-store.mjs:38`) | Not in the public console build (AGENTS.md checks `docs/console` holds no `hashwing-pending`), so nothing to carry today |
| Offline copy | Cache Storage `flightseal-<VERSION>` and the service worker (`docs/sw.js:8-9`) | Not offline-ready until the user opens the site online once (or uses Help, Prepare offline) |
| Theme and first-run hints | `localStorage` `flightseal-theme`, `flightseal_quickstart_*` | Cosmetic |
| `navigator.storage.persist()` | Not called anywhere in `newweb/src` or `docs/` | Nothing to carry. On both origins the data above is best-effort storage the browser may evict |

Signing private keys are not kept in browser storage: the console holds a loaded or generated key in page memory
only (`newweb/src/main.jsx:261`, `useState(null)`; an imported key reads "Imported for this tab only") and offers a
`.pem` download (`newweb/src/signing-keys.mjs`). A sender's key moves with that file, on either origin.

## The Vercel project "wt": not HashWing's

HashWing deploys through the Vercel project `flightseal` (`vercel.com/ani-ee0e/flightseal`): that is the project
whose deployment check appears on HashWing pull requests, for example #81. A second project, `wt`
(`vercel.com/ani-ee0e/wt`), is linked by the Vercel Git integration to a different repository: on 2026-12-02 a
read-only check found it posting deployment checks on `talkback-triage-pilot` pull requests, not on HashWing's. No
file in this repository names it, and no `.vercel/` folder is committed (`.gitignore`, `.vercelignore`).

For HashWing it is a stray project linked to another repository. Nothing here depends on it, so moving off GitHub
Pages needs no step involving it. Whether to keep, rename or remove it is an owner decision in the Vercel dashboard,
and it belongs to that other repository's hosting. This change did not touch it.

## Migration steps (owner)

1. Keep both sites up. Pages and Vercel deploy the same `main /docs`, so they stay in step.
2. Announce the new link to current users with the list above: re-confirm trusted keys, re-mark compromised keys,
   and export a profile backup on the old site first.
3. Registry (only when a registry-enabled build goes live): add `https://flightseal.vercel.app` to the HTTP API's
   `corsOrigins` (`cdk deploy -c corsOrigins=…`) and the Lambda's `CORS_ORIGINS`, then update the default in
   `infra/lib/stack.ts:84`, its test and `docs/aws/ARCHITECTURE_AWS.md:277` in one change.
4. No step for `wt`: it is not HashWing's project (above).
5. After a notice period, optionally replace the Pages copy with a page linking to Vercel. Do not turn Pages off while
   receipts in circulation still carry Pages check links.

## Rollback

1. Revert the link edits this change made: `handbook/overview.md`, `handbook/operator-guide.md`,
   `handbook/THREAT_MODEL.md`, `handbook/README.md` (the link to this page) and the canonical tag in `docs/index.html`.
   README, `newweb/index.html` and the trial README's Vercel links predate this change; reverting those as well means
   reverting their own earlier commits and rebuilding `docs/console` by the repository's rule.
2. Pages keeps serving throughout, so users who stayed there lose nothing. Data a user created on Vercel stays on
   Vercel, and the reverse; tell anyone who switched to repeat step 2 above in the other direction.
3. No server state, DNS or Vercel setting is changed by this migration, so there is nothing else to roll back.
