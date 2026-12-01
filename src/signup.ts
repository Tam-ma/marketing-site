/**
 * "Notify me" mailing list — privacy-first.
 *
 * What we store per address (KV key `email:<normalized>`):
 *   - the email address;
 *   - when the person signed up;
 *   - the consent they gave: the exact wording, its version, when, and where;
 *   - a hash of a random unsubscribe token (the token itself is never stored).
 *
 * What we do NOT store or log: IP address, user agent, or the email in logs.
 * The rate limiter keys on a salted hash of the IP that expires after 1 hour.
 *
 * Every record expires automatically after the retention period
 * (`SIGNUP_RETENTION_DAYS`, default 730 days). A daily cron (`sweepSignups`)
 * also strips IP/user-agent fields from records written by older code and
 * gives them the same expiry.
 *
 * Unsubscribe: `POST /api/unsubscribe` removes the address. With a valid token
 * (from the link in an email) it is RFC 8058 one-click; without a token
 * anyone can still ask to be removed by typing their address — the response
 * is identical whether or not the address was on the list.
 */

export interface SignupEnv {
  SIGNUPS: KVNamespace;
  /** Optional secret salt for the rate-limit IP hash. */
  RATE_LIMIT_SALT?: string;
  /** Days a signup is kept before it is deleted. Default 730. */
  SIGNUP_RETENTION_DAYS?: string;
}

/** Consent wording shown next to the form. Bump the version when the text changes. */
export const CONSENT_VERSION = 'notify-2026-12-01';
export const CONSENT_TEXT =
  'Email me when Tamma SaaS opens. I can unsubscribe at any time. See the privacy policy at https://tamma.dev/privacy.';

export const DEFAULT_RETENTION_DAYS = 730;
const RATE_LIMIT_PER_HOUR = 5;
export const RECORD_SCHEMA = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SignupRecord {
  email: string;
  signupDate: string;
  consent: {
    version: string;
    text: string | null;
    givenAt: string | null;
    source: string;
  };
  unsubscribeTokenHash: string | null;
  expiresAt: string;
}

export function retentionDays(env: SignupEnv): number {
  const n = Number.parseInt(env.SIGNUP_RETENTION_DAYS ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_RETENTION_DAYS;
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function rateLimitKey(env: SignupEnv, request: Request, scope: string): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const salt = env.RATE_LIMIT_SALT ?? 'tamma-marketing-rate-limit';
  return `ratelimit:${scope}:${(await sha256Hex(`${salt}:${ip}`)).slice(0, 32)}`;
}

/** Returns false when the caller is over the limit; otherwise counts this request. */
async function takeRateLimit(env: SignupEnv, request: Request, scope: string): Promise<boolean> {
  const key = await rateLimitKey(env, request, scope);
  const count = Number.parseInt((await env.SIGNUPS.get(key)) ?? '0', 10) || 0;
  if (count >= RATE_LIMIT_PER_HOUR) return false;
  await env.SIGNUPS.put(key, String(count + 1), { expirationTtl: 3600 });
  return true;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function redirect(to: string, status: number): Response {
  return new Response(null, { status, headers: { Location: to } });
}

export async function handleSignup(request: Request, env: SignupEnv, now: () => number = Date.now): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== 'POST') return text('Method not allowed', 405);

  let body: { email?: unknown; consent?: unknown; consentVersion?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return text('Invalid request', 400);
  }
  if (typeof body.email !== 'string' || !body.email) return text('Email address is required', 400);
  // Consent must be an explicit, affirmative act for the wording we showed.
  if (body.consent !== true || body.consentVersion !== CONSENT_VERSION) {
    return text('Please tick the box to agree to be emailed', 400);
  }
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return text('Invalid email address format', 400);

  try {
    if (!(await takeRateLimit(env, request, 'signup'))) return text('Too many requests. Please try again later.', 429);

    const key = `email:${email}`;
    // Silently succeed on duplicates so the endpoint can't be used to test addresses.
    if (await env.SIGNUPS.get(key)) return text('Success', 200);

    const nowMs = now();
    const days = retentionDays(env);
    const expiresMs = nowMs + days * DAY_MS;
    const record: SignupRecord = {
      email,
      signupDate: new Date(nowMs).toISOString(),
      consent: {
        version: CONSENT_VERSION,
        text: CONSENT_TEXT,
        givenAt: new Date(nowMs).toISOString(),
        source: 'tamma.dev#notify',
      },
      // Tokens are issued later (issueUnsubscribeToken) when an email is sent.
      unsubscribeTokenHash: null,
      expiresAt: new Date(expiresMs).toISOString(),
    };
    await env.SIGNUPS.put(key, JSON.stringify(record), {
      expiration: Math.floor(expiresMs / 1000),
      metadata: { schema: RECORD_SCHEMA, signupDate: record.signupDate },
    });
    return text('Success', 200);
  } catch (error) {
    // Never log the address or the request; the error type is enough.
    console.error('signup failed:', error instanceof Error ? error.name : 'unknown');
    return text('Internal server error. Please try again later.', 500);
  }
}

/**
 * Issue a fresh unsubscribe token for an address, for whoever sends an email
 * to build the one-click link:
 *   https://tamma.dev/api/unsubscribe?e=<email>&t=<token>
 * plus the headers `List-Unsubscribe: <that URL>` and
 * `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
 * Returns null if the address is not subscribed.
 */
export async function issueUnsubscribeToken(env: SignupEnv, rawEmail: string): Promise<string | null> {
  const key = `email:${normalizeEmail(rawEmail)}`;
  const value = await env.SIGNUPS.get(key);
  if (!value) return null;
  const record = JSON.parse(value) as SignupRecord;
  const token = randomToken();
  record.unsubscribeTokenHash = await sha256Hex(token);
  const expiresMs = Date.parse(record.expiresAt);
  await env.SIGNUPS.put(key, JSON.stringify(record), {
    ...(Number.isFinite(expiresMs) ? { expiration: Math.floor(expiresMs / 1000) } : {}),
    metadata: { schema: RECORD_SCHEMA, signupDate: record.signupDate },
  });
  return token;
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const ct = request.headers.get('Content-Type') ?? '';
  if (ct.includes('application/json')) {
    const json = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(json)) if (typeof v === 'string') p.set(k, v);
    return p;
  }
  return new URLSearchParams(await request.text());
}

export const UNSUBSCRIBE_DONE =
  'If that address was on the Tamma mailing list, it has been removed. We will not email it again.';

/**
 * `/api/unsubscribe` (the page itself is public/unsubscribe.html, served at /unsubscribe)
 *   - GET: redirects to a page with one button (a GET never deletes, so mail
 *     link scanners can't unsubscribe people by accident).
 *   - POST one-click (RFC 8058): `?e=<email>&t=<token>`, body `List-Unsubscribe=One-Click`.
 *   - POST form: body `email=<email>` (and `token=<token>` when present).
 * The response never reveals whether the address was subscribed.
 */
export async function handleUnsubscribe(request: Request, env: SignupEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === 'GET') return redirect(`/unsubscribe${url.search}`, 302);
  if (request.method !== 'POST') return text('Method not allowed', 405);

  const form = await readForm(request);
  const email = normalizeEmail(form.get('email') ?? url.searchParams.get('e') ?? '');
  const token = form.get('token') ?? url.searchParams.get('t') ?? '';
  const wantsHtml = (request.headers.get('Accept') ?? '').includes('text/html');
  const done = (): Response => (wantsHtml ? redirect('/unsubscribe?done=1', 303) : text(UNSUBSCRIBE_DONE, 200));

  if (!isValidEmail(email)) return text('Please enter a valid email address', 400);

  const key = `email:${email}`;
  let tokenOk = false;
  if (token) {
    const value = await env.SIGNUPS.get(key);
    if (!value) return done();
    const record = JSON.parse(value) as Partial<SignupRecord>;
    tokenOk = !!record.unsubscribeTokenHash && constantTimeEqual(await sha256Hex(token), record.unsubscribeTokenHash);
  }
  // Without a valid token, limit how fast one network can remove addresses.
  if (!tokenOk && !(await takeRateLimit(env, request, 'unsubscribe'))) {
    return text('Too many requests. Please try again later.', 429);
  }
  await env.SIGNUPS.delete(key);
  return done();
}

/**
 * Daily retention sweep. Enforces the expiry on every signup record and
 * removes IP address / user agent from records written before this change.
 */
export async function sweepSignups(
  env: SignupEnv,
  now: () => number = Date.now,
): Promise<{ migrated: number; deleted: number }> {
  let cursor: string | undefined;
  let migrated = 0;
  let deleted = 0;
  const days = retentionDays(env);
  do {
    const page = await env.SIGNUPS.list<{ schema?: number }>({ prefix: 'email:', cursor });
    for (const k of page.keys) {
      if (k.metadata?.schema === RECORD_SCHEMA && k.expiration) continue;
      const value = await env.SIGNUPS.get(k.name);
      if (!value) continue;
      const old = JSON.parse(value) as Record<string, unknown>;
      const signupMs = Date.parse(typeof old.signupDate === 'string' ? old.signupDate : '') || now();
      const expiresMs = signupMs + days * DAY_MS;
      if (expiresMs <= now()) {
        await env.SIGNUPS.delete(k.name);
        deleted++;
        continue;
      }
      const consent = (old.consent as SignupRecord['consent'] | undefined) ?? {
        // Signed up before any consent wording was shown or recorded.
        version: 'unrecorded-before-2026-12-01',
        text: null,
        givenAt: null,
        source: 'tamma.dev#notify',
      };
      const record: SignupRecord = {
        email: typeof old.email === 'string' ? old.email : k.name.slice('email:'.length),
        signupDate: new Date(signupMs).toISOString(),
        consent,
        unsubscribeTokenHash: typeof old.unsubscribeTokenHash === 'string' ? old.unsubscribeTokenHash : null,
        expiresAt: new Date(expiresMs).toISOString(),
      };
      // `ip` and `userAgent` from the old record are intentionally not copied.
      await env.SIGNUPS.put(k.name, JSON.stringify(record), {
        expiration: Math.floor(expiresMs / 1000),
        metadata: { schema: RECORD_SCHEMA, signupDate: record.signupDate },
      });
      migrated++;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return { migrated, deleted };
}
