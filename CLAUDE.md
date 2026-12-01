# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Marketing / "Coming Soon" site for **Tamma** ("the autonomous development platform that maintains itself"), deployed on Cloudflare. Vanilla HTML/CSS frontend in `public/`, served by a tiny TypeScript Worker. **The site collects no personal data**: no mailing list, no forms, no analytics, no KV/D1. No frontend framework, no build step for the HTML — pages are hand-authored and served as static assets.

This directory was **subtree-split out of the `meywd/tamma` monorepo**. Paths like `../LICENSE` and `../docs/stories/1-12-initial-marketing-website.md` (referenced in `package.json` and `README.md`) point at the old monorepo root and do **not** resolve here. Don't trust relative `../` references.

## Commands

```bash
npm run build        # tsx scripts/generate-sitemap.ts && tsc  — regenerate sitemap, then TYPECHECK
npm run dev          # wrangler dev — local server (Worker entry src/index.ts)
npm run logs         # wrangler tail — live production logs
```

- There are no tests. `tsc` (via `npm run build`, or `npx tsc --noEmit`) is the typecheck; tsconfig is strict (`noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`).
- CI (`.github/workflows/ci.yml`) typechecks and fails if a public page loads third-party fonts/trackers or adds a form that collects data.

## Deployment

`.github/workflows/deploy.yml` runs `npx wrangler deploy` on push to `main` with the org Cloudflare secrets. The Worker (`src/index.ts`) serves `public/` via `[assets]` and redirects `/github/callback`. Per-request invocation logs are off (`[observability.logs] invocation_logs = false`).

The deploy also runs "Delete the retired mailing-list store": the old `SIGNUPS` KV namespace is emptied and deleted (logs counts only). It is idempotent and can be removed once a run reports nothing found.

## Privacy rules (keep them)

- No mailing list (owner decision, 2026-12-01). Don't add forms, email capture, analytics or third-party requests (fonts, CDNs, trackers): they send visitors' IPs to third parties and would need the privacy policy changed first.
- Legal pages: `public/privacy.html`, `terms.html`, `subprocessors.html` (style: `legal.css`) are drafts pending legal review (`noindex` until final). `{{PLACEHOLDERS}}` are owner decisions; `<!-- LEGAL REVIEW -->` comments mark spots for counsel. `tamma.dev/privacy` is the single policy for Tamma Desktop, Tamma AI, desktop.tamma.dev and the websites. Tamma SaaS is not offered yet and will get its own terms.

## Frontend (`public/`)

- `index.html` is the live landing page. The "Tamma SaaS · Coming soon" card has no form.
- Fonts are self-hosted in `public/fonts/` (OFL). Do not add Google Fonts or other third-party requests: they send visitors' IPs to third parties.
- Sibling `redesign-*.html`, `*-badges.html`, `*-logos.html`, `golden-stamps.html`, etc. are design prototypes/explorations, not routed pages. Don't assume edits there affect the live site.
- The explainer video is hosted on Bunny.net Stream and embedded via iframe using the `padding-bottom: 56.25%` aspect-ratio trick. Per README: do **not** put `display: grid` on the iframe's parent — it breaks iframe sizing.

## Scripts

- `scripts/generate-sitemap.ts` — rewrites `public/sitemap.xml` with today's date (single homepage URL). Runs as part of `npm run build`.
- `scripts/optimize-og-image.ts` — one-off `sharp` utility to compress `public/assets/og-image.png` below 300KB; backs up the original first. Not part of any automated flow.

## Notes

- The numerous `*_SUMMARY.md` / `*_GUIDE.md` / `QUICK*.md` files at the root are historical design/implementation write-ups. Treat them as background, not as current source of truth — verify against the actual files (e.g. README describes a working signup form and analytics that the live `index.html` doesn't currently have).
