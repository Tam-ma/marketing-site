/**
 * Tamma Marketing Site - Cloudflare Worker
 * Serves static assets (public/). The site collects no personal data: there is
 * no mailing list, no form and no analytics.
 */

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // GitHub App installation callback — redirect to API server preserving query params
    if (url.pathname === '/github/callback') {
      const apiUrl = `https://api.tamma.dev/api/github/callback${url.search}`;
      return Response.redirect(apiUrl, 302);
    }

    // All other requests are served from public/ by the [assets] binding.
    return new Response('Asset not found', { status: 404 });
  },
};
