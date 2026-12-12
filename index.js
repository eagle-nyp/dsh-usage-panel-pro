/**
 * Backend of the dsh-usage-panel plugin.
 *
 * Responsibilities:
 *  - keep the on-disk config (providers + credentials + refresh interval) in ~/.dsh/usage-panel-pro/
 *  - poll each provider (DeepSeek official key, new-api style relays) on a timer
 *  - derive "spent today" for the official key from balance samples (the official API
 *    exposes balance only, so spend is the drop between samples)
 *  - query relay pricing and persist local comparison preferences
 *  - expose it all to the sidebar UI through a small HTTP surface under /plugin/usage-panel
 */

import fs from 'node:fs';
import { queryPrices } from './prices.js';
import path from 'node:path';
import os from 'node:os';
import { protectPassword, unprotectPassword } from './secret-store.js';

const ROUTE_PREFIX = '/plugin/usage-panel';
const DEFAULT_INTERVAL_SECONDS = 300;
const SAMPLE_KEEP_MS = 4 * 24 * 60 * 60 * 1000;
const OFFICIAL_BALANCE_URL = 'https://api.deepseek.com/user/balance';

/* ------------------------------------------------------------------ paths */

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

function dataDir() {
  return path.join(dshHome(), 'usage-panel-pro');
}

function ensureDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    /* ignore */
  }
}

function readJson(file, fallback) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
}

/* --------------------------------------------------------------- defaults */

function defaultConfig() {
  return {
    intervalSeconds: DEFAULT_INTERVAL_SECONDS,
    holidayOverride: false,
    providers: [
      {
        id: 'official',
        kind: 'official',
        source: 'account',
        name: 'DeepSeek 官方',
        shortName: 'DeepSeek',
        key: '',
        show: true,
      },
    ],
  };
}

function normalizeConfig(raw) {
  const base = defaultConfig();
  const input = raw && typeof raw === 'object' ? raw : {};
  const interval = Number(input.intervalSeconds);
  const providers = Array.isArray(input.providers) ? input.providers : base.providers;
  return {
    intervalSeconds:
      Number.isFinite(interval) && interval >= 60 ? Math.round(interval) : base.intervalSeconds,
    holidayOverride: Boolean(input.holidayOverride),
    providers: providers
      .filter((p) => p && typeof p === 'object')
      .map((p, index) => {
        const kind = p.kind === 'official' || p.kind === 'sub2api' ? p.kind : 'newapi';
        const baseUrl = typeof p.baseUrl === 'string' ? p.baseUrl.trim().replace(/\/+$/, '') : '';
        return {
          id: String(p.id || `p${index}`),
          kind,
          source: kind === 'official' ? (p.source === 'key' ? 'key' : 'account') : '',
          name: providerName(kind, p.name, baseUrl, index),
          shortName: p.shortName ? String(p.shortName) : '',
          key: typeof p.key === 'string' ? p.key : '',
          baseUrl,
          token: typeof p.token === 'string' ? p.token : '',
          refreshTokenCipher: typeof p.refreshTokenCipher === 'string' ? p.refreshTokenCipher : '',
          passwordCipher: typeof p.passwordCipher === 'string' ? p.passwordCipher : '',
          /* `username` holds the login email. */
          username: typeof p.username === 'string' ? p.username.trim() : '',
          userId:
            typeof p.userId === 'string'
              ? p.userId.trim()
              : typeof p.userId === 'number'
                ? String(p.userId)
                : '',
          show: p.show !== false,
        };
      }),
  };
}

/* A brand-new relay gets a placeholder name; showing 「新站点」 in the pop card
 * says nothing about which site it is. Fall back to the host it points at. */
const PLACEHOLDER_NAME = /^(新站点|新\s*API\s*站点|站点\s*\d+|new site|new station)$/i;

function hostLabel(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname.replace(/^www\./i, '');
    return host ? host : '';
  } catch {
    return '';
  }
}

function providerName(kind, name, baseUrl, index) {
  const given = typeof name === 'string' ? name.trim() : '';
  if (kind === 'official') return given || 'DeepSeek 官方';
  if (given && !PLACEHOLDER_NAME.test(given)) return given;
  return hostLabel(baseUrl) || given || `站点 ${index + 1}`;
}

function providerWebsite(provider) {
  if (provider.kind === 'official') return 'https://platform.deepseek.com/';
  try {
    const url = new URL(provider.baseUrl);
    return url.protocol === 'https:' && !url.username && !url.password
      ? `${url.origin}/`
      : '';
  } catch {
    return '';
  }
}

/* ------------------------------------------------------------------- time */

const BEIJING = 'Asia/Shanghai';
const PEAK_WINDOWS = [
  [540, 720],
  [840, 1080],
];

function beijingParts(at = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: BEIJING,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = {};
  for (const p of fmt.formatToParts(at)) parts[p.type] = p.value;
  const hour = Number(parts.hour === '24' ? '0' : parts.hour);
  const minute = Number(parts.minute);
  const weekdayMap = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    month: `${parts.year}-${parts.month}`,
    hour,
    minute,
    minuteOfDay: hour * 60 + minute,
    weekday: weekdayMap[parts.weekday] ?? 1,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function peakState(config, at = new Date()) {
  const parts = beijingParts(at);
  const weekend = parts.weekday >= 6;
  const holiday = Boolean(config && config.holidayOverride);
  const workday = !weekend && !holiday;
  const inWindow =
    workday && PEAK_WINDOWS.some(([a, b]) => parts.minuteOfDay >= a && parts.minuteOfDay < b);
  return {
    window: inWindow ? 'peak' : 'offpeak',
    workday,
    weekend,
    holiday,
    hhmm: parts.hhmm,
    date: parts.date,
    month: parts.month,
  };
}

/* ------------------------------------------------------------------ fetch */

async function fetchJson(url, init, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body, text: text.slice(0, 400) };
  } finally {
    clearTimeout(timer);
  }
}

function friendlyError(status, body, text) {
  const message = body && typeof body.message === 'string' ? body.message : '';
  // new-api 部分部署要求额外的 New-Api-User 请求头（用户数字 id）。
  if (/New-Api-User/i.test(message)) {
    return /不匹配/.test(message) ? '用户 ID 与令牌不匹配' : '该站点要求填写用户 ID';
  }
  if (status === 401 || status === 403) return message || '令牌无效';
  if (status === 404) return '接口不存在';
  if (status === 429) return '请求过多';
  if (status >= 500) return `服务端错误 ${status}`;
  if (message) return message;
  return `HTTP ${status}`;
}

/* --------------------------------------------------------- official key */

async function fetchOfficial(provider) {
  if (!provider.key) return { status: 'unconfigured', error: '未填写 key' };
  const { ok, status, body, text } = await fetchJson(OFFICIAL_BALANCE_URL, {
    headers: { Authorization: `Bearer ${provider.key}`, Accept: 'application/json' },
  });
  if (!ok || !body) return { status: 'error', error: friendlyError(status, body, text) };
  const infos = Array.isArray(body.balance_infos) ? body.balance_infos : [];
  const pick = infos.find((i) => i && i.currency === 'CNY') || infos[0];
  if (!pick) return { status: 'error', error: '余额为空' };
  const balance = Number(pick.total_balance);
  if (!Number.isFinite(balance)) return { status: 'error', error: '余额格式异常' };
  return {
    status: 'ok',
    balance,
    currency: pick.currency === 'CNY' ? 'CNY' : pick.currency || 'CNY',
    symbol: pick.currency === 'USD' ? '$' : '¥',
    available: body.is_available !== false,
  };
}

/* ------------------------------------------- official via signed-in account */

function accountClientMetadata() {
  return {
    version: '0.1.0',
    locale: 'zh-CN',
    // JS getTimezoneOffset() is minutes behind UTC; the account API wants the
    // offset from UTC in seconds (Beijing = +28800).
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  };
}

/**
 * Read the official balance from the account the Harness has already signed in
 * with, so an API key is not required. Returns null when the service is absent,
 * the account is signed out, or the read fails — callers then fall back to the
 * manually configured key.
 */
async function fetchOfficialFromAccount(account) {
  if (!account || typeof account.getBalance !== 'function') return null;
  try {
    const view = typeof account.getState === 'function' ? await account.getState() : null;
    if (!view || view.status !== 'credential-stored') return null;
  } catch {
    return null;
  }
  try {
    const result = await account.getBalance(accountClientMetadata());
    if (!result || result.status !== 'ready') return null;
    const wallets = [
      ...(Array.isArray(result.value) ? result.value : []),
      ...(Array.isArray(result.bonusWallets) ? result.bonusWallets : []),
    ].filter((w) => w && (w.currency === 'CNY' || w.currency === 'USD'));
    if (!wallets.length) return null;
    const cny = wallets.filter((w) => w.currency === 'CNY');
    const use = cny.length ? cny : wallets;
    const currency = cny.length ? 'CNY' : 'USD';
    const total = use.reduce((sum, w) => sum + (Number(w.balance) || 0), 0);
    if (!Number.isFinite(total)) return null;
    return {
      status: 'ok',
      balance: round(total),
      currency,
      symbol: currency === 'USD' ? '$' : '¥',
      source: 'account',
    };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------- new-api */

function newApiHeaders(provider) {
  const headers = { Accept: 'application/json' };
  if (provider.token) headers.Authorization = `Bearer ${provider.token}`;
  // 新版 new-api 用访问令牌调用 /api/* 时要求回传令牌所属用户的数字 id。
  if (provider.userId) headers['New-Api-User'] = String(provider.userId);
  return headers;
}

function startOfTodaySeconds() {
  const now = Date.now();
  const parts = beijingParts();
  const [y, m, d] = parts.date.split('-').map(Number);
  // Beijing midnight expressed in epoch seconds.
  const utcMidnight = Date.UTC(y, m - 1, d);
  return Math.floor((utcMidnight - 8 * 60 * 60 * 1000) / 1000 + 0.001) || Math.floor(now / 1000);
}

function startOfMonthSeconds() {
  const parts = beijingParts();
  const [y, m] = parts.date.split('-').map(Number);
  const utcMidnight = Date.UTC(y, m - 1, 1);
  return Math.floor((utcMidnight - 8 * 60 * 60 * 1000) / 1000);
}

async function fetchNewApiStatus(provider) {
  if (!provider.baseUrl) return null;
  const url = `${provider.baseUrl}/api/status`;
  const { ok, body } = await fetchJson(url, { headers: { Accept: 'application/json' } }, 8000);
  if (!ok || !body) return null;
  const data = body.data && typeof body.data === 'object' ? body.data : body;
  const perUnit = Number(data.quota_per_unit);
  const rate = Number(data.usd_exchange_rate);
  return {
    quotaPerUnit: Number.isFinite(perUnit) && perUnit > 0 ? perUnit : 500000,
    displayInCurrency: Boolean(data.display_in_currency),
    exchangeRate: Number.isFinite(rate) && rate > 0 ? rate : 7,
    siteName: typeof data.system_name === 'string' ? data.system_name : '',
  };
}

function toMoney(quota, status) {
  const value = Number(quota);
  if (!Number.isFinite(value)) return null;
  const unit = status ? status.quotaPerUnit : 500000;
  let amount = value / unit;
  if (status && status.displayInCurrency) amount *= status.exchangeRate;
  return amount;
}

async function fetchNewApiConsumed(provider, startSeconds) {
  const headers = newApiHeaders(provider);
  const base = provider.baseUrl;
  const now = Math.floor(Date.now() / 1000);
  const candidates = [
    {
      source: 'data/self',
      url: `${base}/api/data/self?start_timestamp=${startSeconds}&end_timestamp=${now}`,
      pick: (b) => (b && b.data && typeof b.data === 'object' ? b.data.quota : undefined),
    },
    {
      source: 'log/self/stat',
      url: `${base}/api/log/self/stat?type=2&start_timestamp=${startSeconds}&end_timestamp=${now}`,
      pick: (b) => (b && b.data ? b.data.quota : undefined),
    },
    {
      source: 'log/self',
      url: `${base}/api/log/self?p=0&page_size=100&type=2&start_timestamp=${startSeconds}&end_timestamp=${now}`,
      pick: (b) => {
        const items = b && Array.isArray(b.data) ? b.data : null;
        if (!items) return undefined;
        if (items.length >= 100) return undefined; // page cap reached, treat as unreliable
        return items.reduce((sum, item) => sum + (Number(item && item.quota) || 0), 0);
      },
    },
  ];
  for (const candidate of candidates) {
    try {
      const { ok, body } = await fetchJson(candidate.url, { headers }, 12000);
      if (!ok || !body) continue;
      const value = candidate.pick(body);
      if (value === undefined || value === null) continue;
      const num = Number(value);
      if (!Number.isFinite(num)) continue;
      return { quota: num, source: candidate.source };
    } catch {
      /* try next */
    }
  }
  return null;
}

async function fetchNewApi(provider) {
  if (!provider.baseUrl) return { status: 'unconfigured', error: '未填写站点地址' };
  const status = await fetchNewApiStatus(provider);
  const headers = newApiHeaders(provider);
  const selfUrl = `${provider.baseUrl}/api/user/self`;
  const self = await fetchJson(selfUrl, { headers }, 12000);
  if (!self.ok || !self.body) {
    return { status: 'error', error: friendlyError(self.status, self.body, self.text) };
  }
  const user = self.body.data && typeof self.body.data === 'object' ? self.body.data : self.body;
  const remaining = Number(user.quota);
  if (!Number.isFinite(remaining)) return { status: 'error', error: '余额格式异常' };

  const todayStart = startOfTodaySeconds();
  const monthStart = startOfMonthSeconds();
  const today = await fetchNewApiConsumed(provider, todayStart);
  const month = todayStart === monthStart ? today : await fetchNewApiConsumed(provider, monthStart);

  const symbol = status && status.displayInCurrency ? '¥' : '$';
  const currency = status && status.displayInCurrency ? 'CNY' : 'USD';

  return {
    status: 'ok',
    balance: toMoney(remaining, status),
    symbol,
    currency,
    spentToday: today ? toMoney(today.quota, status) : null,
    spentSource: today ? today.source : '',
    monthUsed: month ? toMoney(month.quota, status) : null,
    monthStartLabel: beijingParts().date.slice(5, 7) + '-01',
    siteName: status ? status.siteName : '',
  };
}

/* --------------------------------------------------------------- sub2api */

async function fetchSub2ApiRefresh(provider, refreshToken) {
  if (!refreshToken) return { kind: 'none' };
  const base = new URL(provider.baseUrl);
  const response = await fetchJson(new URL('/api/v1/auth/refresh', base), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
    redirect: 'error',
  }, 12000);
  const data = response.body?.data && typeof response.body.data === 'object' ? response.body.data : response.body;
  const token = data && (data.access_token || data.accessToken || data.token);
  const nextRefresh = data && (data.refresh_token || data.refreshToken);
  const reason = [response.body?.reason, response.body?.error, data?.reason, data?.error].filter((value) => typeof value === 'string').join(' ');
  if (/SESSION_BINDING_MISMATCH|CAPTCHA|TURNSTILE/i.test(reason) || data?.requires_2fa || data?.temp_token) return { kind: 'stop', reason: 'requires_2fa SESSION_BINDING_MISMATCH' };
  if (response.ok && response.body?.success !== false && typeof token === 'string' && token.trim()) {
    return { kind: 'success', token: token.trim(), refreshToken: String(nextRefresh || refreshToken).trim() };
  }
  if (response.status >= 500 || response.status === 0) return { kind: 'network', status: response.status };
  if (response.status === 400 || response.status === 401) return { kind: 'invalid', status: response.status };
  return { kind: 'stop', status: response.status, reason: data?.reason || data?.message || '' };
}

/**
 * Email + password login. Sub2API returns the same token-pair shape as /auth/refresh.
 *
 * A `requires_2fa` answer carries only a short-lived temp token: it proves the
 * password is right but the site wants an interactive code, which this plugin
 * cannot supply, so it is reported as a stop rather than retried.
 */
async function fetchSub2ApiLogin(base, email, password) {
  const response = await fetchJson(new URL('/api/v1/auth/login', base), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    redirect: 'error',
  }, 12000);
  const data = response.body?.data && typeof response.body.data === 'object' ? response.body.data : response.body;
  const token = data && (data.access_token || data.accessToken || data.token);
  const nextRefresh = data && (data.refresh_token || data.refreshToken);
  if (response.ok && response.body?.success !== false && typeof token === 'string' && token.trim()) {
    return { kind: 'success', token: token.trim(), refreshToken: String(nextRefresh || '').trim() };
  }
  const reason = [response.body?.reason, response.body?.error, data?.reason, data?.error, response.body?.code, data?.code].filter((value) => typeof value === 'string').join(' ');
  if (data?.requires_2fa || data?.temp_token || /CAPTCHA|TURNSTILE/i.test(reason)) {
    return { kind: 'stop', reason: 'requires_2fa or captcha' };
  }
  if (response.status === 401 || response.status === 403) return { kind: 'invalid', status: response.status };
  if (response.status >= 500 || response.status === 0) return { kind: 'network', status: response.status };
  if (response.status === 429) return { kind: 'network', status: response.status };
  return { kind: 'stop', status: response.status, reason: data?.reason || data?.message || '' };
}

/**
 * Balance for a Sub2API relay.
 *
 * Auth recovery only runs on an explicit 401 from /auth/me, and at most one
 * recovery is attempted per call: refresh with the stored refresh token when
 * there is one, otherwise (or if that is refused) a single email+password
 * login when a password is stored. Anything that is not a plain refusal —
 * network errors, 5xx, rate limiting, 2FA, captcha, session-binding mismatch —
 * stops without trying the next method, so a wrong password is never hammered
 * against the site's login rate limit.
 */
async function fetchSub2Api(provider, { authFlights, authCooldowns, persistAuth }) {
  if (!provider.baseUrl) return { status: 'unconfigured', error: '未填写站点地址' };
  if (!provider.token && !provider.refreshTokenCipher && !provider.passwordCipher) {
    return { status: 'unconfigured', error: '请填写邮箱和密码，或网页登录令牌' };
  }
  let base;
  try {
    base = new URL(provider.baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') {
      throw new Error('invalid base URL');
    }
  } catch {
    return { status: 'error', error: '站点地址须为 HTTPS 根地址' };
  }
  const url = new URL('/api/v1/auth/me', base);
  let token = provider.token;
  let response = token ? await fetchJson(url, {
    redirect: 'error',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  }, 12000) : { ok: false, status: 401, body: null };
  if (response.status === 401) {
    /* One key per provider: the side panel, "test connection" and the polling
     * loop must share one flight and one cooldown. Keying on the credentials
     * (as earlier versions did) let a rotated token mint a fresh key and slip
     * past a cooldown that was still in force for the same site. */
    const flightKey = String(provider.id);
    let flight = authFlights.get(flightKey);
    if (!flight && (authCooldowns.get(flightKey) || 0) > Date.now()) {
      return { status: 'error', error: '认证恢复冷却中，请稍后重试' };
    }
    if (!flight) {
      flight = (async () => {
        let token = '';
        let refreshTokenCipher = '';
        const decrypt = async (cipher) => {
          try { return await unprotectPassword(cipher); } catch { return ''; }
        };

        if (provider.refreshTokenCipher) {
          const refreshToken = await decrypt(provider.refreshTokenCipher);
          if (!refreshToken) {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: '凭据解密失败，请重新保存 refresh token 或密码' };
          }
          const next = await fetchSub2ApiRefresh(provider, refreshToken);
          if (next.kind === 'success') {
            token = next.token;
            refreshTokenCipher = next.refreshToken ? await protectPassword(next.refreshToken) : '';
          } else if (next.kind === 'network' || next.kind === 'stop') {
            /* Not a refusal: the refresh token may well still be valid, so
             * logging in again would only add a second session. Stop here. */
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: 'refresh token 暂时不可用或站点要求重新验证；请稍后重试或重新填写' };
          }
        }

        if (!token) {
          if (!provider.passwordCipher) {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: 'refresh token 无效或已过期，请重新填写或配置邮箱密码' };
          }
          const password = await decrypt(provider.passwordCipher);
          const email = typeof provider.username === 'string' ? provider.username.trim() : '';
          if (!password || !email) {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: '邮箱或密码解密失败，请重新保存' };
          }
          const login = await fetchSub2ApiLogin(base, email, password);
          if (login.kind === 'success') {
            token = login.token;
            /* Keep the previous refresh cipher unless the login issued a new
             * one: the login already opened a fresh session family. */
            refreshTokenCipher = login.refreshToken ? await protectPassword(login.refreshToken) : '';
          } else if (login.kind === 'stop') {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: '站点要求两步验证或人机验证，无法自动登录；请改用 refresh token' };
          } else if (login.kind === 'network') {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: '登录请求暂时不可用或过于频繁；请稍后重试' };
          } else {
            authCooldowns.set(flightKey, Date.now() + 60_000);
            return { error: '邮箱或密码不正确，请重新填写' };
          }
        }

        if (refreshTokenCipher) {
          await persistAuth?.(provider, token, refreshTokenCipher);
        }
        authCooldowns.delete(flightKey);
        return { token, refreshTokenCipher };
      })();
      authFlights.set(flightKey, flight);
      flight.then(() => {
        if (authFlights.get(flightKey) === flight) authFlights.delete(flightKey);
      }, () => {
        if (authFlights.get(flightKey) === flight) authFlights.delete(flightKey);
        authCooldowns.set(flightKey, Date.now() + 60_000);
      });
    }
    const recovered = await flight;
    if (recovered.error) return { status: 'error', error: recovered.error };
    token = recovered.token;
    response = await fetchJson(url, {
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }, 12000);
  }
  const { ok, status, body } = response;
  if (!ok || !body || body.success === false || body.code && body.code !== 0 && body.code !== 200) {
    return { status: 'error', error: status === 401 || status === 403 ? '网页登录令牌无效或已过期' : `账户接口返回错误（HTTP ${status}）` };
  }
  const user = body.data && typeof body.data === 'object' ? body.data : body;
  if (user.balance === null || user.balance === undefined || user.balance === '') {
    return { status: 'error', error: '账户接口未返回余额' };
  }
  const balance = Number(user.balance);
  if (!['number', 'string'].includes(typeof user.balance) || !String(user.balance).trim() || !Number.isFinite(balance) || balance < 0) {
    return { status: 'error', error: '余额格式异常' };
  }
  return { status: 'ok', balance, currency: 'USD', symbol: '$', spentToday: null };
}

/* --------------------------------------------------------------- samples */

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function recordOfficialSample(providerId, balance, at = Date.now()) {
  const file = path.join(dataDir(), 'samples.json');
  const store = readJson(file, {});
  const rows = Array.isArray(store[providerId]) ? store[providerId] : [];
  const cutoff = at - SAMPLE_KEEP_MS;
  const kept = rows.filter((r) => r && r.t > cutoff);
  const last = kept[kept.length - 1];
  if (!last || Math.abs(last.b - balance) > 1e-9 || at - last.t > 10 * 60 * 1000) {
    kept.push({ t: at, b: balance });
  }
  store[providerId] = kept;
  writeJson(file, store);
  return kept;
}

function deriveOfficialSpend(providerId, balance, config) {
  const file = path.join(dataDir(), 'samples.json');
  const store = readJson(file, {});
  const rows = (Array.isArray(store[providerId]) ? store[providerId] : []).filter(
    (r) => r && Number.isFinite(r.b),
  );
  const parts = beijingParts();
  const todayRows = rows.filter((r) => beijingParts(new Date(r.t)).date === parts.date);
  if (!todayRows.length) return { spentToday: null, spentPeak: null, spentOffpeak: null };

  const firstToday = todayRows[0];
  let spentToday = firstToday.b - balance;
  if (spentToday < 0) spentToday = 0;
  if (Date.now() - firstToday.t < 60000) spentToday = null;

  let peak = 0;
  let offpeak = 0;
  const series = [...todayRows, { t: Date.now(), b: balance }];
  for (let i = 1; i < series.length; i += 1) {
    const prev = series[i - 1];
    const delta = prev.b - series[i].b;
    if (!(delta > 0)) continue;
    const state = peakState(config, new Date(prev.t));
    if (state.window === 'peak') peak += delta;
    else offpeak += delta;
  }
  return {
    spentToday: spentToday === null ? null : round(spentToday),
    spentPeak: round(peak),
    spentOffpeak: round(offpeak),
  };
}

/* ----------------------------------------------------------------- store */

/* The account service is registered asynchronously (sign-in restore), and a hard
 * dependency would keep this host fiber PENDING — fatal at the boot gate. So it is
 * bound dynamically: `apply` uses ctx.inject() and parks the service here. */
let accountService = null;

function createHostState(ctx) {
  const configFile = () => path.join(dataDir(), 'config.json');
  let config = normalizeConfig(readJson(configFile(), defaultConfig()));
  let state = { providers: {}, refreshedAt: null, refreshing: false, lastError: null, stale: true };

  /* Seed from the last good snapshot so the card has numbers before the first
   * network round-trip finishes. Marked stale; the first refresh replaces it. */
  {
    const cached = readJson(path.join(dataDir(), 'last-state.json'), null);
    if (cached && cached.providers && typeof cached.providers === 'object') {
      state.providers = cached.providers;
      state.refreshedAt = Number(cached.at) || null;
    }
  }
  let accountInfo = { available: false, signedIn: false, name: '' };
  /* When accountInfo was last read. The snapshot endpoint serves this cached
   * value, so a boot-time read that lands before the harness restores the stored
   * credential would keep reporting "signed out" until the next interval tick. */
  let accountReadAt = 0;
  const authFlights = new Map();
  const authCooldowns = new Map();

  function getAccount() {
    if (accountService) return accountService;
    try {
      return typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : undefined;
    } catch {
      return undefined;
    }
  }

  async function readAccountInfo() {
    accountReadAt = Date.now();
    const account = getAccount();
    if (!account || typeof account.getState !== 'function') {
      accountInfo = { available: false, signedIn: false, name: '' };
      return accountInfo;
    }
    try {
      const view = await account.getState();
      const signedIn = Boolean(view && view.status === 'credential-stored');
      let name = '';
      if (signedIn && typeof account.getProfile === 'function') {
        try {
          const profile = await account.getProfile(accountClientMetadata());
          if (profile && profile.status === 'ready' && profile.value) name = profile.value.name || '';
        } catch {
          name = '';
        }
      }
      accountInfo = { available: true, signedIn, name };
    } catch {
      accountInfo = { available: false, signedIn: false, name: '' };
    }
    return accountInfo;
  }

  /**
   * Re-read the account state when the cached value is older than `maxAgeMs`.
   *
   * The snapshot endpoint serves the cached `accountInfo`, and the only other
   * writer is `refreshAll()` on the polling interval. So any read that happens
   * before the harness has restored the stored credential (typical right after a
   * restart) would otherwise be shown as "未登录 DSH 官方账号" for a whole
   * interval. Calling this from the state endpoint closes that window, and a
   * flip back to signed-in re-runs the provider refresh so the official card
   * fills in immediately instead of waiting for the next tick.
   *
   * @param {number} [maxAgeMs] how stale the cached value may be before re-reading
   * @returns {Promise<{available:boolean,signedIn:boolean,name:string}>}
   */
  async function syncAccount(maxAgeMs = 10_000) {
    if (accountReadAt !== 0 && Date.now() - accountReadAt < maxAgeMs) return accountInfo;
    const before = accountInfo.signedIn;
    const next = await readAccountInfo();
    if (next.signedIn && !before) refreshAll().catch(() => {});
    return next;
  }

  /* Inner writer; the public `saveConfig` below wraps it to also clear cooldowns. */
  function persistConfig(next) {
    config = normalizeConfig(next);
    writeJson(configFile(), config);
    return config;
  }

  function loadConfig() {
    config = normalizeConfig(readJson(configFile(), defaultConfig()));
    return config;
  }

  function persistRotatedAuth(provider, expected, token, refreshTokenCipher) {
    const current = normalizeConfig(readJson(configFile(), defaultConfig()));
    const target = current.providers.find((item) => item.id === provider.id);
    if (!target || target.kind !== 'sub2api' || target.baseUrl !== expected.baseUrl ||
        target.username !== expected.username || target.token !== expected.token ||
        target.refreshTokenCipher !== expected.refreshTokenCipher ||
        target.passwordCipher !== expected.passwordCipher) return false;
    target.token = token;
    target.refreshTokenCipher = refreshTokenCipher;
    writeJson(configFile(), current);
    config = current;
    return true;
  }

  async function refreshProvider(provider, { draft = false } = {}) {
    const at = Date.now();
    let result;
    try {
      if (provider.kind === 'official') {
        // source=account reads the account the Harness already signed in with;
        // source=key reads the key stored on this provider only.
        if (provider.source === 'key') {
          result = await fetchOfficial(provider);
        } else {
          result = await fetchOfficialFromAccount(getAccount());
          if (!result) {
            /* The account service binds late (it waits for the stored credential
             * to be restored). Reporting that as an error replaced a perfectly
             * good cached balance with a message, which is what made the official
             * row feel slower than the relay rows. Keep the last known numbers
             * and let the next refresh replace them. */
            const cached = state.providers[provider.id];
            if (!accountInfo.available && !accountInfo.signedIn && cached && cached.status === 'ok') {
              result = {
                status: 'ok',
                balance: cached.balance,
                currency: cached.currency,
                symbol: cached.symbol,
                spentToday: cached.spentToday,
                spentPeak: cached.spentPeak,
                spentOffpeak: cached.spentOffpeak,
                spentSource: cached.spentSource,
                pending: true,
              };
            } else {
              result = {
                status: 'error',
                error: accountInfo.signedIn
                  ? '官方账号没有返回余额'
                  : accountInfo.available
                    ? '未登录 DSH 官方账号'
                    : '账号服务尚未就绪，稍后自动重试',
              };
            }
          }
        }
      } else if (provider.kind === 'sub2api') {
        result = await fetchSub2Api(provider, {
          authFlights,
          authCooldowns,
          /* `draft`: "test connection" runs an unsaved form. It must not write
           * its tokens into the saved config — that would turn a test into a
           * save and let a half-edited site replace the panel's credentials. */
          persistAuth: draft
            ? undefined
            : (source, token, refreshTokenCipher) =>
            persistRotatedAuth(source, { baseUrl: source.baseUrl, username: source.username, token: source.token, refreshTokenCipher: source.refreshTokenCipher, passwordCipher: source.passwordCipher }, token, refreshTokenCipher),
        });
      } else {
        result = await fetchNewApi(provider);
      }
    } catch (error) {
      result = { status: 'error', error: provider.kind === 'sub2api' ? '账户请求或凭据保护失败，请稍后重试' : shortError(error) };
    }
    if (provider.kind === 'official' && result.status === 'ok') {
      recordOfficialSample(provider.id, result.balance, at);
      const spend = deriveOfficialSpend(provider.id, result.balance, config);
      result = { ...result, ...spend, spentSource: spend.spentToday === null ? '' : 'sampled' };
    }
    return { ...result, id: provider.id, kind: provider.kind, at };
  }

  async function refreshAll() {
    if (state.refreshing) return state.providers;
    state.refreshing = true;
    try {
      await readAccountInfo();
      const results = await Promise.all(config.providers.map((p) => refreshProvider(p)));
      const byId = {};
      for (const row of results) byId[row.id] = row;
      state.providers = byId;
      state.refreshedAt = Date.now();
      state.lastError = null;
      state.stale = false;
      /* Keep the last good numbers on disk: the first fetch after a cold start
       * or a resume from sleep takes seconds (TLS + DNS), and showing blanks
       * during that window is what made the panel feel slow. */
      try {
        writeJson(path.join(dataDir(), 'last-state.json'), {
          at: state.refreshedAt,
          providers: byId,
        });
      } catch {
        /* cache is an optimisation, never a reason to fail a refresh */
      }
    } catch (error) {
      state.lastError = shortError(error);
    } finally {
      state.refreshing = false;
    }
    return state.providers;
  }

  function snapshot() {
    const parts = beijingParts();
    const peak = peakState(config);
    const providers = config.providers.map((provider) => {
      const row = state.providers[provider.id] || {};
      return {
        id: provider.id,
        kind: provider.kind,
        name: provider.name,
        shortName: provider.shortName || provider.name,
        website: providerWebsite(provider),
        show: provider.show,
        configured:
          provider.kind === 'official'
            ? provider.source === 'key'
              ? Boolean(provider.key)
              : accountInfo.signedIn
            : Boolean(provider.baseUrl && (provider.token || provider.refreshTokenCipher || provider.passwordCipher)),
        status: provider.show === false ? 'hidden' : row.status || 'pending',
        balance: row.balance ?? null,
        symbol: row.symbol || (provider.kind === 'official' ? '¥' : '$'),
        currency: row.currency || 'CNY',
        spentToday: row.spentToday ?? null,
        spentPeak: row.spentPeak ?? null,
        spentOffpeak: row.spentOffpeak ?? null,
        spentSource: row.spentSource || '',
        monthUsed: row.monthUsed ?? null,
        monthStartLabel: row.monthStartLabel || '',
        error: row.error || '',
        updatedAt: row.at ? beijingParts(new Date(row.at)).hhmm : '',
      };
    });
    const refreshed = state.refreshedAt ? beijingParts(new Date(state.refreshedAt)) : null;
    return {
      date: parts.date,
      weekdayLabel: weekdayLabel(parts.weekday),
      peak,
      peakWindows: PEAK_WINDOWS,
      intervalSeconds: config.intervalSeconds,
      holidayOverride: config.holidayOverride,
      refreshedAt: refreshed ? refreshed.hhmm : '',
      refreshing: state.refreshing,
      stale: state.stale === true,
      lastError: state.lastError,
      account: accountInfo,
      providers,
    };
  }

  return {
    get config() { return config; },
    loadConfig,
    saveConfig(next) {
      const saved = persistConfig(next);
      /* Credentials changed: whatever cooldown the old ones earned no longer applies. */
      for (const p of saved.providers) authCooldowns.delete(String(p.id));
      return saved;
    },
    refreshAll,
    refreshProvider,
    syncAccount,
    snapshot,
  };
}

function weekdayLabel(n) {
  return ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][n - 1] || '';
}

function shortError(error) {
  if (!error) return '未知错误';
  if (error.name === 'AbortError') return '请求超时';
  const message = String(error.message || error);
  return message.length > 80 ? `${message.slice(0, 80)}…` : message;
}

/* ---------------------------------------------------------------- routes */

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 512 * 1024) throw new Error('payload too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Same-origin check for the plugin's own routes.
 *
 * `Sec-Fetch-Site` is the reliable signal where the browser sends it; `Origin`
 * covers the rest. Requests without either (curl, the plugin's own fetch in
 * some engines) are allowed — they cannot be forged by a web page.
 */
/**
 * Asks the host whether it already rejects this request.
 *
 * `connection` is a service: reading it without declaring it in `inject` throws
 * ("cannot get property without inject"), which surfaced as a blanket 400 on
 * every route once this guard landed. The access stays inside try/catch and the
 * service is optional, so a host without it simply falls through to the checks
 * below.
 */
function hostRejects(ctx, req) {
  try {
    /* `ctx.get` resolves a service without declaring it as a hard dependency,
     * which is the same pattern used for the account service. The property read
     * stays as a fallback for hosts whose context has no `get`. */
    const conn =
      typeof ctx.get === 'function' ? ctx.get('connection') : ctx.connection;
    if (!conn || typeof conn.requestRejection !== 'function') return false;
    return Boolean(conn.requestRejection(req));
  } catch {
    return false;
  }
}

function sameOriginRequest(req) {
  const headers = req.headers || {};
  const site = String(headers['sec-fetch-site'] || '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === headers.host;
  } catch {
    return false;
  }
}

function sendJson(res, status, value) {
  const text = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}

function validPricePrefs(p) {
  if (!Array.isArray(p?.urls) || !Array.isArray(p.favorites) || !p.rates ||
      typeof p.rates !== 'object' || Array.isArray(p.rates)) return false;
  return p.urls.every(v => {
    try { const u = new URL(v); return u.protocol === 'https:' && !u.port && u.origin === v; }
    catch { return false; }
  }) && p.favorites.every(v => typeof v === 'string' && v.trim() && v.length <= (v.startsWith('offer:[') ? 4096 : 512)) &&
    Object.entries(p.rates).every(([key,pair]) => key.includes(':https://') && Array.isArray(pair) &&
      [2,3].includes(pair.length) && pair.slice(0,2).every(n => ['string','number'].includes(typeof n) && Number.isFinite(Number(n))) &&
      (pair.length === 2 || typeof pair[2] === 'string'));
}

function publicConfig(config) {
  return {
    intervalSeconds: config.intervalSeconds,
    holidayOverride: config.holidayOverride,
    providers: config.providers.map((p) => ({
      id: p.id,
      kind: p.kind,
      source: p.source || '',
      name: p.name,
      shortName: p.shortName,
      baseUrl: p.baseUrl || '',
      userId: p.userId || '',
      show: p.show,
      hasKey: Boolean(p.key),
      hasToken: Boolean(p.token),
      hasRefreshToken: Boolean(p.refreshTokenCipher),
      hasPassword: Boolean(p.passwordCipher),
      username: p.kind === 'sub2api' ? p.username || '' : '',
      keyHint: hint(p.key),
      tokenHint: hint(p.token),
    })),
  };
}

function hint(secret) {
  if (!secret) return '';
  if (secret.length <= 8) return '已保存';
  return `${secret.slice(0, 3)}…${secret.slice(-4)}`;
}

async function mergeSecrets(next, current) {
  const incoming = Array.isArray(next && next.providers) ? next.providers : [];
  const byId = new Map(current.providers.map((p) => [p.id, p]));
  return {
    ...next,
    providers: await Promise.all(incoming.map(async (p, index) => {
      const prev = byId.get(p.id);
      const normalizedUrl = (value) => typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
      const normalizedEmail = (value) => typeof value === 'string' ? value.trim() : '';
      const sameEndpoint = prev && normalizedUrl(prev.baseUrl) === normalizedUrl(p.baseUrl) && prev.kind === p.kind;
      /* The saved password belongs to one account on one site. A new site or a
       * different login email must never inherit it and have it sent there. */
      const sameAccount = sameEndpoint && normalizedEmail(prev.username) === normalizedEmail(p.username);
      const key = typeof p.key === 'string' && p.key ? p.key : prev ? prev.key : '';
      const token = typeof p.token === 'string' && p.token ? p.token : sameEndpoint ? prev.token : '';
      const refreshTokenCipher = typeof p.refreshToken === 'string' && p.refreshToken
        ? await protectPassword(p.refreshToken)
        : sameEndpoint ? prev.refreshTokenCipher : '';
      const passwordCipher = typeof p.password === 'string' && p.password
        ? await protectPassword(p.password)
        : sameAccount ? prev.passwordCipher : '';
      return { ...p, id: p.id || `p${index}`, key, token, refreshTokenCipher, passwordCipher, refreshToken: undefined, password: undefined };
    })),
  };
}

export const inject = ['webServer'];

export function apply(ctx) {
  const store = createHostState(ctx);

  /* The account service is registered asynchronously (it waits for the stored
   * credential to be restored), and hard-injecting it would keep this fiber in
   * PENDING — which the boot gate treats as a failure. Bind it when it shows up,
   * then re-read the providers so the official card fills in. */
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['deepseekAccount'], (scope) => {
        accountService = scope.deepseekAccount || null;
        /* The service is registered before it finishes restoring the stored
         * credential, so one immediate read can still say "signed out". Retry
         * with backoff until it flips (or the sign-out turns out to be real),
         * then refresh the providers so the official card fills in at boot. */
        let cancelled = false;
        const wait = (ms) =>
          new Promise((resolve) => {
            const timer = setTimeout(resolve, ms);
            if (timer && typeof timer.unref === 'function') timer.unref();
          });
        (async () => {
          for (const delayMs of [0, 500, 1500, 4000, 10000]) {
            if (cancelled) return;
            if (delayMs > 0) await wait(delayMs);
            if (cancelled) return;
            const info = await store.syncAccount(0);
            if (info && info.signedIn) break;
          }
          if (!cancelled) store.refreshAll().catch(() => {});
        })();
        return () => {
          cancelled = true;
          accountService = null;
        };
      });
    } catch (error) {
      ctx.logger?.warn?.(`[usage-panel] account binding failed: ${shortError(error)}`);
    }
  }

  ctx.effect(() => {
    let cancelled = false;
    let timer = null;

    const loop = async () => {
      if (cancelled) return;
      try {
        await store.refreshAll();
      } catch {
        /* state carries the error */
      }
      if (cancelled) return;
      const delay = Math.max(60, store.config.intervalSeconds) * 1000;
      timer = setTimeout(loop, delay);
      if (timer && typeof timer.unref === 'function') timer.unref();
    };

    loop();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  });

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: async (req, res) => {
        /* These routes read balances and can rewrite provider config, and the
         * web server is reachable from ordinary pages. Without a check, a page
         * open in the browser could POST a config whose baseUrl points at the
         * attacker while the stored token is kept — which turns "read a number"
         * into "send the user's relay token to a third party". Three gates:
         * the host's own rejection hook when available, a same-origin test, and
         * JSON-only writes (a cross-site form cannot send that content type). */
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const sub = url.pathname.slice(ROUTE_PREFIX.length) || '/';
        if (hostRejects(ctx, req)) {
          sendJson(res, 403, { error: 'forbidden' });
          return;
        }
        if (!sameOriginRequest(req)) {
          sendJson(res, 403, { error: 'cross-site request blocked' });
          return;
        }
        const method = (req.method || 'GET').toUpperCase();
        try {
          if (method === 'GET' && sub === '/state') {
            await store.syncAccount();
            sendJson(res, 200, store.snapshot());
            return;
          }
          if (method === 'POST' && !String(req.headers['content-type'] || '').toLowerCase().includes('application/json')) {
            sendJson(res, 415, { error: '需要 application/json' });
            return;
          }
          if (sub === '/price-settings' && ['GET','POST'].includes(method)) {
            const file = path.join(dataDir(), 'price-settings.json');
            const body = method === 'POST' ? await readBody(req) : null;
            const current = fs.existsSync(file) ? readJson(file, null) : { revision: 0, urls: [], rates: {}, favorites: [] };
            if (!current || !Number.isSafeInteger(current.revision) || !validPricePrefs(current)) {
              return sendJson(res, 500, { error: '比价设置读取失败，已保留原文件' });
            }
            if (method === 'GET') return sendJson(res, 200, current);
            if (!validPricePrefs(body)) return sendJson(res, 400, { error: '比价设置格式无效' });
            if (body.revision !== current.revision) return sendJson(res, 409, { error: '其他窗口已更新设置，请重新打开比价页' });
            const next = { revision: current.revision + 1, urls: [...new Set(body.urls)], rates: body.rates, favorites: [...new Set(body.favorites)] };
            try { writeJson(file, next); } catch { return sendJson(res, 500, { error: '比价设置写入失败，请检查本机存储' }); }
            return sendJson(res, 200, next);
          }
          if (method === 'POST' && sub === '/prices') {
            const body = await readBody(req);
            const result = await queryPrices(body, store.config.providers, newApiHeaders);
            if (!result.error) {
              const defaults = path.join(dataDir(), 'price-defaults.json');
              if (fs.existsSync(defaults)) {
                try {
                  const entry = JSON.parse(fs.readFileSync(defaults, 'utf8'))[result.origin];
                  if (entry?.currency === result.currency && Number.isFinite(entry.credit) && entry.credit > 0) result.credit = entry.credit;
                } catch { /* optional per-machine recharge defaults */ }
              }
            }
            sendJson(res, result.error ? 422 : 200, result);
            return;
          }
          if (method === 'POST' && sub === '/refresh') {
            await store.refreshAll();
            sendJson(res, 200, store.snapshot());
            return;
          }
          if (method === 'GET' && sub === '/config') {
            sendJson(res, 200, publicConfig(store.config));
            return;
          }
          if (method === 'POST' && sub === '/config') {
            const body = await readBody(req);
            const original = store.config;
            const merged = await mergeSecrets(body, original);
            if (original !== store.config) { sendJson(res, 409, { error: '配置已更改，请重新保存' }); return; }
            store.saveConfig(merged);
            sendJson(res, 200, publicConfig(store.config));
            setTimeout(() => {
              store.refreshAll().catch(() => {});
            }, 0);
            return;
          }
          if (method === 'POST' && sub === '/test') {
            const body = await readBody(req);
            const merged = await mergeSecrets({ providers: [body] }, store.config);
            const provider = normalizeConfig(merged).providers[0];
            const result = await store.refreshProvider(provider, { draft: true });
            sendJson(res, 200, result);
            return;
          }
          sendJson(res, 404, { error: 'not found' });
        } catch (error) {
          sendJson(res, 500, { error: sub === '/test' || sub === '/config' ? '配置或凭据处理失败' : shortError(error) });
        }
      },
    }),
  );

  ctx.logger?.info?.('[usage-panel] host ready');
}
