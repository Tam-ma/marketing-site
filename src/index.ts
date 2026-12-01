/**
 * Tamma Marketing Site - Cloudflare Worker
 * Serves static assets (public/) and the mailing-list endpoints.
 */

import { handleSignup, handleUnsubscribe, sweepSignups, type SignupEnv } from './signup';

export type Env = SignupEnv;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // GitHub App installation callback — redirect to API server preserving query params
    if (url.pathname === '/github/callback') {
      const apiUrl = `https://api.tamma.dev/api/github/callback${url.search}`;
      return Response.redirect(apiUrl, 302);
    }

    if (url.pathname === '/signup') return handleSignup(request, env);
    if (url.pathname === '/api/unsubscribe') return handleUnsubscribe(request, env);

    // All other requests are served from public/ by the [assets] binding.
    return new Response('Asset not found', { status: 404 });
  },

  /** Daily: enforce mailing-list retention and strip legacy IP/user-agent fields. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      sweepSignups(env).then(
        (r) => console.log(`signup sweep: migrated=${r.migrated} deleted=${r.deleted}`),
        (e: unknown) => console.error('signup sweep failed:', e instanceof Error ? e.name : 'unknown'),
      ),
    );
  },
};
