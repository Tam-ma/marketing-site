import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  RECORD_SCHEMA,
  handleSignup,
  handleUnsubscribe,
  issueUnsubscribeToken,
  sweepSignups,
  type SignupEnv,
} from '../src/signup';

interface Entry {
  value: string;
  expiration?: number;
  metadata?: unknown;
}

/** Minimal in-memory KV with the subset of the API the module uses. */
function fakeKv(): { kv: KVNamespace; store: Map<string, Entry> } {
  const store = new Map<string, Entry>();
  const kv = {
    async get(key: string) {
      return store.get(key)?.value ?? null;
    },
    async put(key: string, value: string, opts: { expiration?: number; expirationTtl?: number; metadata?: unknown } = {}) {
      const expiration = opts.expiration ?? (opts.expirationTtl ? Math.floor(Date.now() / 1000) + opts.expirationTtl : undefined);
      store.set(key, { value, expiration, metadata: opts.metadata });
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list({ prefix = '' }: { prefix?: string }) {
      const keys = [...store.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([name, e]) => ({ name, expiration: e.expiration, metadata: e.metadata }));
      return { keys, list_complete: true, cursor: '' };
    },
  } as unknown as KVNamespace;
  return { kv, store };
}

function env(kv: KVNamespace): SignupEnv {
  return { SIGNUPS: kv, SIGNUP_RETENTION_DAYS: '730' };
}

function signupRequest(body: unknown, ip = '203.0.113.7'): Request {
  return new Request('https://tamma.dev/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'User-Agent': 'TestBrowser/1.0' },
    body: JSON.stringify(body),
  });
}

test('signup stores consent and no IP or user agent, with an expiry', async () => {
  const { kv, store } = fakeKv();
  const now = Date.parse('2026-12-01T00:00:00Z');
  const res = await handleSignup(
    signupRequest({ email: ' Jane@Example.com ', consent: true, consentVersion: CONSENT_VERSION }),
    env(kv),
    () => now,
  );
  assert.equal(res.status, 200);
  const entry = store.get('email:jane@example.com');
  assert.ok(entry);
  const record = JSON.parse(entry.value);
  assert.equal(record.consent.version, CONSENT_VERSION);
  assert.equal(record.consent.text, CONSENT_TEXT);
  assert.equal(record.consent.givenAt, '2026-12-01T00:00:00.000Z');
  assert.equal(entry.expiration, Math.floor((now + 730 * 86_400_000) / 1000));
  const everything = JSON.stringify([...store.entries()]);
  assert.ok(!everything.includes('203.0.113.7'), 'IP must not be stored');
  assert.ok(!everything.includes('TestBrowser'), 'user agent must not be stored');
});

test('signup without ticked consent is refused and stores nothing', async () => {
  const { kv, store } = fakeKv();
  for (const body of [
    { email: 'a@example.com' },
    { email: 'a@example.com', consent: false, consentVersion: CONSENT_VERSION },
    { email: 'a@example.com', consent: true, consentVersion: 'old-version' },
  ]) {
    const res = await handleSignup(signupRequest(body), env(kv));
    assert.equal(res.status, 400);
  }
  assert.equal([...store.keys()].filter((k) => k.startsWith('email:')).length, 0);
});

test('unsubscribe without a token removes the address and does not reveal membership', async () => {
  const { kv, store } = fakeKv();
  await handleSignup(signupRequest({ email: 'b@example.com', consent: true, consentVersion: CONSENT_VERSION }), env(kv));
  const form = (email: string) =>
    new Request('https://tamma.dev/api/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email }).toString(),
    });
  const a = await handleUnsubscribe(form('b@example.com'), env(kv));
  const b = await handleUnsubscribe(form('never@example.com'), env(kv));
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(await a.text(), await b.text());
  assert.equal(store.has('email:b@example.com'), false);
});

test('RFC 8058 one-click unsubscribe with a token', async () => {
  const { kv, store } = fakeKv();
  await handleSignup(signupRequest({ email: 'c@example.com', consent: true, consentVersion: CONSENT_VERSION }), env(kv));
  const token = await issueUnsubscribeToken(env(kv), 'c@example.com');
  assert.ok(token);
  assert.ok(!JSON.stringify([...store.values()]).includes(token), 'raw token must not be stored');
  const res = await handleUnsubscribe(
    new Request(`https://tamma.dev/api/unsubscribe?e=c%40example.com&t=${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'List-Unsubscribe=One-Click',
    }),
    env(kv),
  );
  assert.equal(res.status, 200);
  assert.equal(store.has('email:c@example.com'), false);
});

test('GET /unsubscribe never deletes', async () => {
  const { kv, store } = fakeKv();
  await handleSignup(signupRequest({ email: 'd@example.com', consent: true, consentVersion: CONSENT_VERSION }), env(kv));
  const res = await handleUnsubscribe(new Request('https://tamma.dev/api/unsubscribe?e=d%40example.com'), env(kv));
  assert.equal(res.status, 302);
  assert.equal(store.has('email:d@example.com'), true);
});

test('sweep strips IP/user agent from legacy records, sets expiry, and deletes expired ones', async () => {
  const { kv, store } = fakeKv();
  const now = Date.parse('2026-12-01T00:00:00Z');
  store.set('email:old@example.com', {
    value: JSON.stringify({ email: 'old@example.com', signupDate: '2026-06-01T00:00:00.000Z', ip: '198.51.100.1', userAgent: 'UA' }),
  });
  store.set('email:ancient@example.com', {
    value: JSON.stringify({ email: 'ancient@example.com', signupDate: '2023-01-01T00:00:00.000Z', ip: '198.51.100.2' }),
  });
  const result = await sweepSignups(env(kv), () => now);
  assert.deepEqual(result, { migrated: 1, deleted: 1 });
  assert.equal(store.has('email:ancient@example.com'), false);
  const entry = store.get('email:old@example.com');
  assert.ok(entry);
  const record = JSON.parse(entry.value);
  assert.equal(record.ip, undefined);
  assert.equal(record.userAgent, undefined);
  assert.equal(record.consent.version, 'unrecorded-before-2026-12-01');
  assert.equal(entry.expiration, Math.floor((Date.parse('2026-06-01T00:00:00Z') + 730 * 86_400_000) / 1000));
  assert.deepEqual(entry.metadata, { schema: RECORD_SCHEMA, signupDate: '2026-06-01T00:00:00.000Z' });
  // A second sweep leaves migrated records alone.
  assert.deepEqual(await sweepSignups(env(kv), () => now), { migrated: 0, deleted: 0 });
});
