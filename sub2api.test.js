import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from './index.js';
import { protectPassword, unprotectPassword } from './secret-store.js';

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const baseProvider = { id: 'sub-test', kind: 'sub2api', name: 'Test', baseUrl: 'https://example.com' };

function fixture(initialProviders = []) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-usage-panel-refresh-test-'));
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const dir = join(home, 'usage-panel-pro');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ intervalSeconds: 300, holidayOverride: false, providers: initialProviders }));
  let handler;
  apply({
    effect(fn) { if (fn.toString().includes('ctx.webServer.register')) fn(); },
    webServer: { register(options) { handler = options.handler; return () => {}; } },
    logger: { info() {} },
  });
  assert.equal(typeof handler, 'function');
  return {
    home,
    async request(route, body) {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
      req.url = `/plugin/usage-panel${route}`;
      req.method = body === undefined ? 'GET' : 'POST';
      req.headers = { host: 'localhost:46072', origin: 'http://localhost:46072', 'content-type': 'application/json' };
      const res = { statusCode: 0, setHeader() {}, end(text) { this.body = JSON.parse(text); } };
      await handler(req, res);
      return { result: res.body, statusCode: res.statusCode };
    },
    readConfig() { return JSON.parse(readFileSync(join(home, 'usage-panel-pro', 'config.json'), 'utf8')); },
    cleanup() { rmSync(home, { recursive: true, force: true }); if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome; },
  };
}

async function withFixture(fn, providers = []) {
  const f = fixture(providers);
  try { await fn(f); } finally { f.cleanup(); }
}
async function mockedFetch(run, responder) {
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url: String(url), options }); return responder(url, options, calls); };
  try { return { ...(await run()), calls }; } finally { globalThis.fetch = oldFetch; }
}

test('Sub2API access token reads USD balance', async () => withFixture(async (f) => {
  const { result, calls } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'access-test-only' }), () => json(200, { success: true, data: { balance: '12.5' } }));
  assert.equal(result.status, 'ok');
  assert.equal(result.balance, 12.5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.com/api/v1/auth/me');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer access-test-only');
}));

test('missing credentials and unsafe URLs make no network calls', async () => withFixture(async (f) => {
  for (const patch of [{}, { refreshToken: '' }, { baseUrl: 'http://example.com', refreshToken: 'test' }, { baseUrl: 'https://example.com/path', refreshToken: 'test' }]) {
    const { calls } = await mockedFetch(() => f.request('/test', { ...baseProvider, ...patch }), () => json(200, { data: { balance: 1 } }));
    assert.equal(calls.length, 0);
  }
}));

test('401 refresh rotates and persists pair before retrying balance once', async () => {
  const oldRefresh = 'refresh-old-synthetic';
  const nextRefresh = 'refresh-rotated-synthetic';
  const oldCipher = await protectPassword(oldRefresh);
  await withFixture(async (f) => {
    const { calls, result } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'expired-access' }), (_url, _options, seen) => {
      if (seen.length === 1) return json(401, { message: 'expired' });
      if (seen.length === 2) return json(200, { data: { access_token: 'new-access', refresh_token: nextRefresh } });
      return json(200, { success: true, data: { balance: 8.25 } });
    });
    assert.deepEqual(calls.map((x) => x.url), ['https://example.com/api/v1/auth/me', 'https://example.com/api/v1/auth/refresh', 'https://example.com/api/v1/auth/me']);
    assert.deepEqual(JSON.parse(calls[1].options.body), { refresh_token: oldRefresh });
    assert.equal(calls[2].options.headers.Authorization, 'Bearer new-access');
    assert.equal(result.status, 'ok');
    const saved = f.readConfig().providers[0];
    assert.equal(saved.token, 'new-access');
    assert.notEqual(saved.refreshTokenCipher, oldCipher);
    assert.equal(await unprotectPassword(saved.refreshTokenCipher), nextRefresh);
    assert.equal(JSON.stringify(saved).includes(nextRefresh), false);
  }, [{ ...baseProvider, token: 'expired-access', refreshTokenCipher: oldCipher }]);
});

test('401 without access uses refresh token directly and retries once', async () => {
  const refresh = 'initial-refresh-synthetic';
  const cipher = await protectPassword(refresh);
  await withFixture(async (f) => {
    const { calls, result } = await mockedFetch(() => f.request('/test', { ...baseProvider }), (_url, _options, seen) => {
      if (seen.length === 1) return json(200, { data: { access_token: 'initial-access', refresh_token: 'rotated-refresh' } });
      return json(200, { data: { balance: 3 } });
    });
    assert.deepEqual(calls.map((x) => x.url), ['https://example.com/api/v1/auth/refresh', 'https://example.com/api/v1/auth/me']);
    assert.deepEqual(JSON.parse(calls[0].options.body), { refresh_token: refresh });
    assert.equal(result.status, 'ok');
  }, [{ ...baseProvider, refreshTokenCipher: cipher }]);
});

test('refresh failure stops without password login or extra retries', async () => {
  const cases = [
    json(400, { reason: 'INVALID_REFRESH_TOKEN' }),
    json(403, { reason: 'SESSION_BINDING_MISMATCH' }),
    json(400, { reason: 'TURNSTILE_VERIFICATION_FAILED' }),
    json(503, { message: 'temporary outage' }),
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const cipher = await protectPassword(`refresh-failure-${i}`);
    await withFixture(async (f) => {
      const { calls, result } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'expired-access' }), (_url, _options, seen) => seen.length === 1 ? json(401, {}) : cases[i]);
      assert.deepEqual(calls.map((x) => x.url), ['https://example.com/api/v1/auth/me', 'https://example.com/api/v1/auth/refresh']);
      assert.equal(result.status, 'error');
    }, [{ ...baseProvider, token: 'expired-access', refreshTokenCipher: cipher }]);
  }
});

test('non-401 balance failures never trigger refresh', async () => withFixture(async (f) => {
  const cipher = await protectPassword('no-refresh-on-403-synthetic');
  for (const status of [403, 429, 500]) {
    const { calls } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'access-test' }), () => json(status, { message: 'redacted' }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://example.com/api/v1/auth/me');
  }
  assert.ok(cipher.startsWith('win-dpapi:v1:'));
}, [{ ...baseProvider, token: 'access-test' }]));

test('config stores refresh token encrypted and does not return plaintext', async () => withFixture(async (f) => {
  const refresh = 'config-refresh-synthetic';
  const { result, statusCode } = await mockedFetch(() => f.request('/config', { intervalSeconds: 300, providers: [{ ...baseProvider, token: 'configured-access', refreshToken: refresh }] }), () => json(200, { data: { balance: 1 } }));
  assert.equal(statusCode, 200);
  assert.equal(result.providers[0].hasRefreshToken, true);
  assert.equal(JSON.stringify(result).includes(refresh), false);
  const savedText = readFileSync(join(f.home, 'usage-panel-pro', 'config.json'), 'utf8');
  assert.equal(savedText.includes(refresh), false);
  const saved = f.readConfig().providers[0];
  assert.equal(await unprotectPassword(saved.refreshTokenCipher), refresh);
}, [{ ...baseProvider, token: 'configured-access' }]));
