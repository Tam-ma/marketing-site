# Tamma Marketing Website

The tamma.dev site: a static landing page plus the legal pages, served by a small Cloudflare Worker.

**The site collects no personal data.** There is no mailing list, no form, no analytics and no cookies. Fonts are self-hosted. Keep it that way. If that ever has to change, update the privacy policy (`public/privacy.html`) first.

## Layout

```
public/            static pages served as-is (index, privacy, terms, subprocessors)
public/fonts/      self-hosted Space Grotesk and JetBrains Mono (OFL)
src/index.ts       Worker: serves public/ and redirects /github/callback
wrangler.toml      Worker config (no bindings; invocation logs off)
.github/workflows  ci.yml (typecheck + no third-party resources) and deploy.yml
```

## Develop and deploy

```bash
npm ci
npm run dev        # wrangler dev
npx tsc --noEmit   # typecheck
```

A push to `main` deploys with `npx wrangler deploy` (see `.github/workflows/deploy.yml`, using the org Cloudflare secrets).

## Legal pages

`/privacy`, `/terms` and `/subprocessors` are drafts pending legal review and are marked `noindex`. `{{PLACEHOLDERS}}` are owner decisions. `<!-- LEGAL REVIEW -->` comments mark spots for counsel.

Older design notes (`*_SUMMARY.md`, `*_GUIDE.md`, `QUICK*.md`, `design-archive/`) are historical. They describe a sign-up form and analytics that no longer exist.
