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
const ME = 'https://example.com/api/v1/auth/me';
const REFRESH = 'https://example.com/api/v1/auth/refresh';
const LOGIN = 'https://example.com/api/v1/auth/login';

function fixture(initialProviders = []) {
  const home = mkdtempSync(join(tmpdir(), 'dsh-usage-panel-login-test-'));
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
    /* A POST with no body still needs method POST: /refresh only accepts POST. */
    async request(route, body, method) {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
      req.url = `/plugin/usage-panel${route}`;
      req.method = method || (body === undefined ? 'GET' : 'POST');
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
test('price preferences persist separately and reject stale or invalid updates', () => withFixture(async f => {
  const before = f.readConfig();
  const url = 'https://example.com';
  const data = { revision: 0, favorites: ['gpt-6.3-astra'], urls: [url], rates: { ['public:' + url]: ['1','10','USD'] } };
  const get = () => f.request('/price-settings');
  assert.equal((await get()).result.revision, 0);
  assert.equal((await f.request('/price-settings',data)).statusCode, 200);
  const saved = { ...data, revision: 1 };
  assert.deepEqual(JSON.parse(readFileSync(join(f.home,'usage-panel-pro','price-settings.json'),'utf8')), saved);
  assert.equal((await f.request('/price-settings',data)).statusCode, 409);
  assert.equal((await f.request('/price-settings',{...saved,urls:['https://example.com/?private=1']})).statusCode, 400);
  assert.deepEqual((await get()).result, saved);
  assert.deepEqual(f.readConfig(), before);
}));

async function mockedFetch(run, responder) {
  const oldFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url: String(url), options }); return responder(url, options, calls); };
  try { return { ...(await run()), calls }; } finally { globalThis.fetch = oldFetch; }
}

/* ------------------------------------------------------------ access token */

test('Sub2API access token reads USD balance', async () => withFixture(async (f) => {
  const { result, calls } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'access-test-only' }), () => json(200, { success: true, data: { balance: '12.5' } }));
  assert.equal(result.status, 'ok');
  assert.equal(result.balance, 12.5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ME);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer access-test-only');
}));

test('missing credentials and unsafe URLs make no network calls', async () => withFixture(async (f) => {
  for (const patch of [
    {}, { refreshToken: '' }, { password: '' }, { username: 'a@b.c' },
    { baseUrl: 'http://example.com', password: 'test' },
    { baseUrl: 'https://example.com/path', password: 'test' },
  ]) {
    const { calls } = await mockedFetch(() => f.request('/test', { ...baseProvider, ...patch }), () => json(200, { data: { balance: 1 } }));
    assert.equal(calls.length, 0, JSON.stringify(patch));
  }
}));

test('non-401 balance failures never trigger recovery or login', async () => {
  const cipher = await protectPassword('never-login-on-non-401');
  await withFixture(async (f) => {
    for (const status of [403, 429, 500]) {
      const { calls } = await mockedFetch(
        () => f.request('/test', { ...baseProvider, token: 'access-test' }),
        () => json(status, { message: 'redacted' }),
      );
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, ME);
    }
  }, [{ ...baseProvider, token: 'access-test', username: 'a@b.c', passwordCipher: cipher }]);
  assert.ok(cipher.startsWith('win-dpapi:v1:'));
});

/* ---------------------------------------------------------------- refresh */

test('401 refresh rotates and persists pair before retrying balance once', async () => {
  const oldRefresh = 'refresh-old-synthetic';
  const nextRefresh = 'refresh-rotated-synthetic';
  const oldCipher = await protectPassword(oldRefresh);
  await withFixture(async (f) => {
    /* Panel path (saved provider): rotation is persisted. */
    const { calls } = await mockedFetch(() => f.request('/refresh', undefined, 'POST'), (_url, _options, seen) => {
      if (seen.length === 1) return json(401, { message: 'expired' });
      if (seen.length === 2) return json(200, { data: { access_token: 'new-access', refresh_token: nextRefresh } });
      return json(200, { success: true, data: { balance: 8.25 } });
    });
    assert.deepEqual(calls.map((x) => x.url), [ME, REFRESH, ME]);
    assert.deepEqual(JSON.parse(calls[1].options.body), { refresh_token: oldRefresh });
    assert.equal(calls[2].options.headers.Authorization, 'Bearer new-access');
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
    assert.deepEqual(calls.map((x) => x.url), [REFRESH, ME]);
    assert.deepEqual(JSON.parse(calls[0].options.body), { refresh_token: refresh });
    assert.equal(result.status, 'ok');
  }, [{ ...baseProvider, refreshTokenCipher: cipher }]);
});

test('refresh refused, no password stored: stops with re-enter message', async () => {
  const cases = [
    json(400, { reason: 'INVALID_REFRESH_TOKEN' }),
    json(401, { code: 'REFRESH_TOKEN_INVALID' }),
    json(400, { code: 'REFRESH_TOKEN_EXPIRED' }),
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const cipher = await protectPassword(`refresh-refused-${i}`);
    await withFixture(async (f) => {
      const { calls, result } = await mockedFetch(() => f.request('/test', { ...baseProvider, token: 'expired-access' }), (_url, _options, seen) => seen.length === 1 ? json(401, {}) : cases[i]);
      assert.deepEqual(calls.map((x) => x.url), [ME, REFRESH]);
      assert.equal(result.status, 'error');
    }, [{ ...baseProvider, token: 'expired-access', refreshTokenCipher: cipher }]);
  }
});

test('refresh network/stop failures never fall back to password login', async () => {
  const cases = [
    json(403, { reason: 'SESSION_BINDING_MISMATCH' }),
    json(400, { reason: 'TURNSTILE_VERIFICATION_FAILED' }),
    json(503, { message: 'temporary outage' }),
    json(429, { message: 'slow down' }),
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const cipher = await protectPassword(`refresh-stop-${i}`);
    const password = await protectPassword('login-password-synthetic');
    await withFixture(async (f) => {
      const { calls, result } = await mockedFetch(
        () => f.request('/test', { ...baseProvider, token: 'expired-access' }),
        (_url, _options, seen) => seen.length === 1 ? json(401, {}) : cases[i],
      );
      assert.deepEqual(calls.map((x) => x.url), [ME, REFRESH], `case ${i}`);
      assert.equal(result.status, 'error');
      assert.equal(JSON.stringify(calls.map((x) => x.options.body || '')).includes('login-password-synthetic'), false);
    }, [{ ...baseProvider, token: 'expired-access', refreshTokenCipher: cipher, username: 'a@b.c', passwordCipher: password }]);
  }
});

/* ------------------------------------------------------------------ login */

/* Saved-config helpers: the panel polls the SAVED provider, so these stand in
 * for what the sidebar does. "/test" drafts are exercised separately. */
function savedLogin(overrides = {}) {
  return { ...baseProvider, username: "user@example.com", ...overrides };
}

test("login: expired access, no refresh token, password logs in once and persists", async () => {
  const password = "login-password-synthetic";
  const cipher = await protectPassword(password);
  await withFixture(async (f) => {
    /* Panel path: saved token expired, saved password present. */
    const { calls, result: panel } = await mockedFetch(
      () => f.request('/refresh', undefined, 'POST'),
      (url, _options, seen) => {
        if (String(url) === LOGIN) return json(200, { data: { access_token: "login-access", refresh_token: "login-refresh", expires_in: 86400 } });
        return seen.length === 1 ? json(401, { code: "UNAUTHORIZED" }) : json(200, { success: true, data: { balance: 5.5 } });
      },
    );
    assert.deepEqual(calls.map((x) => x.url), [ME, LOGIN, ME]);
    assert.deepEqual(JSON.parse(calls[1].options.body), { email: "user@example.com", password });
    const row = panel.providers.find((p) => p.kind === "sub2api");
    assert.equal(row.status, "ok");
    assert.equal(row.balance, 5.5);
    const saved = f.readConfig().providers[0];
    assert.equal(saved.token, "login-access");
    assert.equal(await unprotectPassword(saved.refreshTokenCipher), "login-refresh");
    assert.equal(await unprotectPassword(saved.passwordCipher), password);
    assert.equal(saved.password, undefined);
    const text = readFileSync(join(f.home, "usage-panel-pro", "config.json"), "utf8");
    assert.equal(text.includes(password), false);
    assert.equal(text.includes("login-refresh"), false);
  }, [{ ...savedLogin(), token: "expired-access", passwordCipher: cipher }]);
});

test("login: refresh refused, password stored: falls back to one login", async () => {
  const cipher = await protectPassword("stale-refresh-synthetic");
  const password = "fallback-password-synthetic";
  await withFixture(async (f) => {
    const { calls, result } = await mockedFetch(
      () => f.request("/test", { ...savedLogin(), token: "expired-access", password }),
      (_url, _options, seen) => {
        if (String(_url) === REFRESH) return json(400, { code: "REFRESH_TOKEN_INVALID" });
        if (String(_url) === LOGIN) return json(200, { data: { access_token: "fb-access", refresh_token: "fb-refresh" } });
        return seen.length === 1 ? json(401, {}) : json(200, { data: { balance: 2 } });
      },
    );
    assert.deepEqual(calls.map((x) => x.url), [ME, REFRESH, LOGIN, ME]);
    assert.deepEqual(JSON.parse(calls[2].options.body), { email: "user@example.com", password });
    assert.equal(result.status, "ok");
    /* A test must not write the saved config. */
    const saved = f.readConfig().providers[0];
    assert.equal(saved.token || "", "", "a test must not write its token into the saved config");
    assert.equal(saved.refreshTokenCipher, cipher);
  }, [{ ...savedLogin(), refreshTokenCipher: cipher }]);
});

test("login: wrong password is refused once, then cooldown blocks immediate retries", async () => {
  const cipher = await protectPassword("wrong-password-synthetic");
  await withFixture(async (f) => {
    let loginCalls = 0;
    const responder = (url) => {
      if (String(url) === LOGIN) { loginCalls += 1; return json(401, { code: "INVALID_CREDENTIALS", message: "invalid email or password" }); }
      return json(401, {});
    };
    const draft = { ...baseProvider, username: "user@example.com", token: "expired-access" };
    const first = await mockedFetch(() => f.request("/test", draft), responder);
    assert.deepEqual(first.calls.map((x) => x.url), [ME, LOGIN]);
    assert.equal(first.result.status, "error");
    assert.match(first.result.error, /邮箱或密码/);
    /* Same provider id again within 60s: the cooldown must stop a second login. */
    const second = await mockedFetch(() => f.request("/test", draft), responder);
    assert.equal(second.calls.length, 1, "cooldown should stop before any recovery call");
    assert.equal(second.calls[0].url, ME);
    assert.equal(loginCalls, 1);
    assert.equal(second.result.status, "error");
    /* Re-saving the config clears the cooldown so a corrected password is tried. */
    await mockedFetch(
      () => f.request("/config", { intervalSeconds: 300, providers: [{ ...savedLogin(), token: "expired-access" }] }),
      () => json(200, { data: { balance: 1 } }),
    );
    const third = await mockedFetch(() => f.request("/test", draft), responder);
    /* Saving schedules a background panel refresh; it hits /me with the saved
     * (expired) token too, so allow that extra leading call. */
    const thirdUrls = third.calls.map((x) => x.url);
    assert.ok(thirdUrls.includes(LOGIN), "save clears the cooldown so the (still wrong) password is tried again");
    assert.equal(loginCalls, 2);
  }, [{ ...savedLogin(), token: "expired-access", passwordCipher: cipher }]);
});

test("login: 2FA or captcha is a stop, not a retry and not a wrong-password report", async () => {
  const cases = [
    json(200, { success: true, data: { requires_2fa: true, temp_token: "temp-synthetic", user_email_masked: "u***@example.com" } }),
    json(400, { reason: "TURNSTILE_VERIFICATION_FAILED" }),
    json(403, { code: "CAPTCHA_REQUIRED" }),
  ];
  for (let i = 0; i < cases.length; i += 1) {
    const cipher = await protectPassword("twofa-password-synthetic");
    await withFixture(async (f) => {
      const { calls, result } = await mockedFetch(
        () => f.request("/test", { ...baseProvider, username: "user@example.com" }),
        (url) => String(url) === LOGIN ? cases[i] : json(401, {}),
      );
      assert.deepEqual(calls.map((x) => x.url), [LOGIN], "case " + i);
      assert.equal(result.status, "error");
      assert.match(result.error, /两步验证|人机验证/);
      assert.equal(JSON.stringify(result).includes("temp-synthetic"), false);
    }, [{ ...savedLogin(), passwordCipher: cipher }]);
  }
});

test("login: rate limit or outage stops without claiming the password is wrong", async () => {
  const cases = [json(429, { message: "too many requests" }), json(503, { message: "unavailable" })];
  for (let i = 0; i < cases.length; i += 1) {
    const cipher = await protectPassword("ratelimit-password-synthetic");
    await withFixture(async (f) => {
      const { result } = await mockedFetch(
        () => f.request("/test", { ...baseProvider, username: "user@example.com" }),
        (url) => String(url) === LOGIN ? cases[i] : json(401, {}),
      );
      assert.equal(result.status, "error");
      assert.doesNotMatch(result.error, /不正确/);
      assert.match(result.error, /稍后重试/);
    }, [{ ...savedLogin(), passwordCipher: cipher }]);
  }
});

/* --------------------------------------------------- concurrency + config */

test("concurrent 401s share one login and the rotated pair is reused", async () => {
  const cipher = await protectPassword("singleflight-password-synthetic");
  await withFixture(async (f) => {
    let logins = 0;
    const oldFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), options });
      if (String(url) === LOGIN) { logins += 1; return json(200, { data: { access_token: "sf-access", refresh_token: "sf-refresh" } }); }
      /* /me accepts only the freshly issued token. */
      return options?.headers?.Authorization === "Bearer sf-access" ? json(200, { data: { balance: 7 } }) : json(401, {});
    };
    try {
      const [a, b] = await Promise.all([
        f.request("/test", { ...baseProvider, username: "user@example.com" }),
        f.request("/test", { ...baseProvider, username: "user@example.com" }),
      ]);
      assert.equal(logins, 1, "one login for both callers");
      assert.deepEqual(calls.map((x) => x.url), [LOGIN, ME, ME]);
      assert.equal(a.result.status, "ok");
      assert.equal(b.result.status, "ok");
      assert.equal(calls[1].options.headers.Authorization, "Bearer sf-access");
      assert.equal(calls[2].options.headers.Authorization, "Bearer sf-access");
    } finally { globalThis.fetch = oldFetch; }
  }, [{ ...savedLogin(), passwordCipher: cipher }]);
});

test("config persists email and encrypted password; plaintext never leaves the process", async () => withFixture(async (f) => {
  const password = "config-password-synthetic";
  const { result, statusCode } = await mockedFetch(
    () => f.request("/config", { intervalSeconds: 300, providers: [{ ...baseProvider, username: "user@example.com", password }] }),
    () => json(200, { data: { balance: 1 } }),
  );
  assert.equal(statusCode, 200);
  const pub = result.providers[0];
  assert.equal(pub.hasPassword, true);
  assert.equal(pub.username, "user@example.com");
  assert.equal(pub.password, undefined);
  assert.equal(pub.passwordCipher, undefined);
  assert.equal(JSON.stringify(result).includes(password), false);
  const savedText = readFileSync(join(f.home, "usage-panel-pro", "config.json"), "utf8");
  assert.equal(savedText.includes(password), false);
  const saved = f.readConfig().providers[0];
  assert.equal(await unprotectPassword(saved.passwordCipher), password);
  assert.equal(saved.password, undefined);
}));

test("saving again without a password keeps the stored one for the same account", async () => {
  const cipher = await protectPassword("keep-password-synthetic");
  await withFixture(async (f) => {
    await mockedFetch(
      () => f.request("/config", { intervalSeconds: 300, providers: [{ ...baseProvider, username: "user@example.com", shortName: "Relay" }] }),
      () => json(200, { data: { balance: 1 } }),
    );
    const saved = f.readConfig().providers[0];
    assert.equal(saved.shortName, "Relay");
    assert.equal(saved.passwordCipher, cipher);
  }, [{ ...savedLogin(), passwordCipher: cipher }]);
});

test("changing the site or the login email drops the stored password", async () => {
  const cipher = await protectPassword("inherit-password-synthetic");
  for (const patch of [{ baseUrl: "https://other.example.org" }, { username: "other@example.com" }]) {
    await withFixture(async (f) => {
      await mockedFetch(
        () => f.request("/config", { intervalSeconds: 300, providers: [{ ...savedLogin(), ...patch }] }),
        () => json(200, { data: { balance: 1 } }),
      );
      const saved = f.readConfig().providers[0];
      assert.equal(saved.passwordCipher, "", JSON.stringify(patch));
    }, [{ ...savedLogin(), passwordCipher: cipher }]);
  }
  /* Same site but a different email: the password must go, the token may stay. */
  await withFixture(async (f) => {
    await mockedFetch(
      () => f.request("/config", { intervalSeconds: 300, providers: [{ ...savedLogin(), username: "other@example.com" }] }),
      () => json(200, { data: { balance: 1 } }),
    );
    const saved = f.readConfig().providers[0];
    assert.equal(saved.passwordCipher, "");
  }, [{ ...savedLogin(), passwordCipher: cipher, token: "old-access" }]);
});

test("panel rotation is persisted only if the saved config is unchanged meanwhile", async () => {
  const cipher = await protectPassword("race-refresh-synthetic");
  await withFixture(async (f) => {
    const oldFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push(String(url));
      if (String(url) === REFRESH) {
        /* The user re-saves the site while the refresh is in flight. */
        const current = f.readConfig();
        current.providers[0].username = "someone-else@example.com";
        writeFileSync(join(f.home, "usage-panel-pro", "config.json"), JSON.stringify(current));
        return json(200, { data: { access_token: "late-access", refresh_token: "late-refresh" } });
      }
      return calls.length <= 1 ? json(401, {}) : json(200, { data: { balance: 1 } });
    };
    try {
      await f.request('/refresh', undefined, 'POST');
    } finally { globalThis.fetch = oldFetch; }
    const saved = f.readConfig().providers[0];
    assert.equal(saved.username, "someone-else@example.com");
    assert.equal(saved.token, "expired-access", "stale rotation must not overwrite the new config");
    assert.equal(saved.refreshTokenCipher, cipher);
  }, [{ ...baseProvider, username: "user@example.com", token: "expired-access", refreshTokenCipher: cipher }]);
});
