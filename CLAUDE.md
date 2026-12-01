# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Marketing / "Coming Soon" site for **Tamma** ("the autonomous development platform that maintains itself"), deployed on Cloudflare. Vanilla HTML/CSS frontend in `public/`, TypeScript edge code for an email-signup API backed by Cloudflare KV. No frontend framework, no build step for the HTML — pages are hand-authored and served as static assets.

This directory was **subtree-split out of the `meywd/tamma` monorepo**. Paths like `../LICENSE` and `../docs/stories/1-12-initial-marketing-website.md` (referenced in `package.json` and `README.md`) point at the old monorepo root and do **not** resolve here. Don't trust relative `../` references.

## Commands

```bash
npm run build        # tsx scripts/generate-sitemap.ts && tsc  — regenerate sitemap, then TYPECHECK
npm run dev          # wrangler dev — local server (Worker entry src/index.ts)
npm run deploy:prod  # wrangler deploy --env production  — deploys the WORKER
npm run preview      # wrangler deploy --env preview
npm run logs         # wrangler tail — live production logs
npm run kv:list      # list signup KV keys (binding=SIGNUPS)
```

- `npm test` runs the mailing-list tests (node:test via tsx). There is no linter; `npm run validate*` are `echo` placeholders. `tsc` (via `npm run build`) is the typecheck — `outDir` is `dist/` but nothing serves `dist/`, so in practice `tsc` is a typecheck. tsconfig is strict (`noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, full `strict`); unused vars/params will fail the build.
- To typecheck without regenerating the sitemap, run `npx tsc` directly.

## Deployment

`.github/workflows/deploy.yml` runs `npx wrangler deploy` on push to `main`: the **Worker** in `src/index.ts` is live. It serves `public/` via `[assets]`, redirects `/github/callback`, and handles `/signup` and `/api/unsubscribe`. A daily cron runs the mailing-list retention sweep.

`functions/signup.ts` (Pages Function) is not deployed; it is a thin wrapper over `src/signup.ts`, so the two can't drift.

## Mailing list (privacy rules — keep them)

All logic is in `src/signup.ts`, tested by `npm test` (`test/signup.test.ts`).

- Store only: email, sign-up time, consent record (exact text, version, time, source), unsubscribe-token **hash**, expiry. **Never** store or log IP addresses, user agents, or emails in logs.
- Consent wording lives in `CONSENT_TEXT`/`CONSENT_VERSION` and must match the checkbox label in `public/index.html`; bump the version (in both) whenever the wording changes.
- Every record expires after `SIGNUP_RETENTION_DAYS` (wrangler.toml). The cron also migrates legacy records (drops `ip`/`userAgent`).
- `/api/unsubscribe`: GET never deletes (redirects to the `/unsubscribe` page, `public/unsubscribe.html`); POST deletes, RFC 8058 one-click with `?e=&t=`. Keep endpoints off paths that match a static asset (assets are served first).

KV key conventions (binding `SIGNUPS`): `email:<normalized-email>` (JSON record), `ratelimit:<scope>:<salted ip hash>` (counter, 1h TTL).

## Legal pages

`public/privacy.html`, `terms.html`, `dpa.html`, `subprocessors.html` (style: `legal.css`) are drafts pending legal review. `{{PLACEHOLDERS}}` are owner decisions; `<!-- LEGAL REVIEW -->` comments mark spots for counsel. The privacy policy at `tamma.dev/privacy` is the single policy for all Tamma products.

## Frontend (`public/`)

- `index.html` is the live landing page. Its "Notify me" form POSTs to `/signup` with an explicit consent checkbox.
- Fonts are self-hosted in `public/fonts/` (OFL). Do not add Google Fonts or other third-party requests: they send visitors' IPs to third parties.
- Sibling `redesign-*.html`, `*-badges.html`, `*-logos.html`, `golden-stamps.html`, etc. are design prototypes/explorations, not routed pages. Don't assume edits there affect the live site.
- The explainer video is hosted on Bunny.net Stream and embedded via iframe using the `padding-bottom: 56.25%` aspect-ratio trick. Per README: do **not** put `display: grid` on the iframe's parent — it breaks iframe sizing.

## Scripts

- `scripts/generate-sitemap.ts` — rewrites `public/sitemap.xml` with today's date (single homepage URL). Runs as part of `npm run build`.
- `scripts/optimize-og-image.ts` — one-off `sharp` utility to compress `public/assets/og-image.png` below 300KB; backs up the original first. Not part of any automated flow.

## Notes

- The numerous `*_SUMMARY.md` / `*_GUIDE.md` / `QUICK*.md` files at the root are historical design/implementation write-ups. Treat them as background, not as current source of truth — verify against the actual files (e.g. README describes a working signup form and analytics that the live `index.html` doesn't currently have).
