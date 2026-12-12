import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { newPrices } from './new-prices.js';
import { subPrices } from './sub-prices.js';

// Resolve once, then pin this request to a public IPv4 address. Never follow redirects.
export function publicAddress(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && [0, 2].includes(c)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

function jsonRequest(url, address, headers, signal) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers, signal, agent: false, family: 4, lookup: (_, opts, done) => done(null, address, 4) },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        const chunks = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) res.destroy(new Error('目录过大'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            reject(new Error('非 JSON 目录'));
          }
        });
      },
    );
    req.on('error', reject);
  });
}

export async function queryPrices(body, providers, headersFor, resolve = lookup, request = jsonRequest) {
  const saved = body.id != null;
  const site = saved
    ? providers.find((p) => p.id === body.id && ['sub2api', 'newapi'].includes(p.kind))
    : null;
  if (saved && !site) return { error: '站点已变化，请重新打开比价' };
  let url;
  try {
    const base = String(saved ? site.baseUrl : body.url || '').trim();
    url = new URL(base.includes('://') ? base : `https://${base}`);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      (!saved && url.pathname !== '/') ||
      (saved && body.origin !== url.origin)
    )
      throw new Error();
  } catch {
    return { error: '请使用 HTTPS 官网根地址（不含路径、端口或参数）' };
  }
  const signal = AbortSignal.timeout(16000);
  let address;
  try {
    ({ address } = await Promise.race([
      resolve(url.hostname, { family: 4 }),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error()), { once: true })),
    ]));
  } catch {
    return { error: '官网解析失败，请检查网址或网络' };
  }
  if (!publicAddress(address)) return { error: '仅支持公网 IPv4 官网' };
  const cache = new Map();
  const errors = new Set();
  const get = (path, auth = false) => {
    if (!/^\/api\//.test(path)) throw new Error('无效目录');
    const target = new URL(path, url.origin);
    const useAccount = auth && site?.token && url.pathname === '/';
    if (errors.has('HTTP 429') || signal.aborted) throw new Error('查价暂停');
    if (!useAccount && !['/api/status', '/api/pricing', '/api/v1/model-plaza'].includes(path))
      throw new Error('仅限登录');
    const key = `${!!useAccount}:${path}`;
    if (!cache.has(key)) {
      const headers = useAccount ? headersFor(site) : { Accept: 'application/json' };
      cache.set(
        key,
        request(target, address, headers, signal).catch((e) => {
          errors.add(e.message);
          throw e;
        }),
      );
    }
    return cache.get(key);
  };
  for (const kind of site ? [site.kind] : ['newapi', 'sub2api']) {
    try {
      const rows = await (kind === 'newapi' ? newPrices : subPrices)(get);
      if (rows.length) {
        const status = kind === 'newapi' ? (await get('/api/status').catch(() => null))?.data : null;
        const currency = kind === 'sub2api' ? 'USD' : status?.quota_display_type || 'UNKNOWN';
        const scale = currency === 'CNY' ? Number(status.usd_exchange_rate) : 1;
        const walletScale = Number.isFinite(scale) && scale > 0 ? scale : null;
        return { origin: url.origin, kind, rows, currency, walletScale, at: Date.now() };
      }
    } catch {
      /* Unsupported catalogs may return an HTML landing page. */
    }
    if (errors.has('HTTP 429') || signal.aborted) break;
  }
  const error = errors.has('HTTP 429')
    ? '站点限流，请稍后再查'
    : signal.aborted
      ? '查价超时'
      : errors.has('HTTP 401') || errors.has('HTTP 403')
        ? '目录需要登录或访问受限，请检查余额账号'
        : '未获取可解析价目，请核对官网、登录状态或站点版本';
  return { error };
}
