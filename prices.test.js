import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { queryPrices, publicAddress } from './prices.js';
const dns = async () => ({ address: '1.1.1.1' });
const sites = [{ id: 'a', baseUrl: 'https://example.org', kind: 'newapi', token: 'fixture' }];
const pricing = {
  data: [{ model_name: 'M', quota_type: 0, model_ratio: 10, completion_ratio: 3, enable_groups: ['g'] }],
  group_ratio: { g: 0.5 },
};
test('public URLs cannot select stored account headers or private destinations', async () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '::1', '192.168.2.1'])
    assert.equal(publicAddress(ip), false);
  const result = await queryPrices(
    { url: 'example.org' },
    sites,
    assert.fail,
    dns,
    async (url, ip, headers) => {
      assert.equal(headers.Authorization, undefined);
      return pricing;
    },
  );
  assert.equal(result.rows[0].input, 10);
  assert.ok(
    (await queryPrices({ id: 'a', origin: 'https://other.org' }, sites, assert.fail, dns, assert.fail)).error,
  );
});
test('saved provider is bound to original URL; stop on rate limit', async () => {
  const result = await queryPrices(
    { id: 'a', origin: sites[0].baseUrl, url: 'bad.org' },
    sites,
    () => ({ Accept: 'application/json' }),
    dns,
    async (url, ip, headers) => {
      if (url.pathname === '/api/status')
        return { data: { quota_display_type: 'CNY', usd_exchange_rate: 1 } };
      assert.equal(url.href, 'https://example.org/api/pricing');
      return pricing;
    },
  );
  assert.equal(result.rows[0].output, 30);
  let calls = 0;
  await queryPrices({ url: 'example.org' }, sites, assert.fail, dns, async () => {
    calls++;
    throw Error('HTTP 429');
  });
  assert.equal(calls, 1);
});
test('actual page ranking follows recharge, missing rate and tier boundary', () => {
  const code = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  const quoteRows = Function(
    code.slice(code.indexOf('function quoteRows('), code.indexOf('function PricesPage(')) +
      ';return quoteRows',
  )();
  const data = ['a', 'b', 'c'].map((key) => ({
    key,
    rows: [{ model: 'M', input: 10, output: 30, unit: 'USD', min: 1, max: 32000 }],
  }));
  const rates = { a: [1, 10], b: [1, 100] };
  const rank = (n) => quoteRows(data, rates, n, 'input', '');
  assert.deepEqual(
    rank('32000').map((r) => r.score),
    [0.001, 0.01, null],
  );
  assert.equal(rank('32001').length, 0);
  assert.equal(rank('')[0].score, 0.001);
  const row = { model: 'gpt-6.3-astra', input: 0.48, output: 2.4, unit: 'USD', max: 272000 };
  const a = { name: 'relay-a', key: 'ld', currency: 'CNY', walletScale: 1, credit: 1, rows: [row] };
  const b = { name: 'relay-b', key: 'gx', currency: 'USD', credit: 10, rows: [{ ...row, input: 4.8 }] };
  const matched = quoteRows([a, b], {}, '', 'input', 'relay-a gpt6.3');
  assert.equal(matched.length, 1);
  assert.equal(matched[0].score, 0.0048);
  assert.equal(quoteRows([b], {}, '', 'input', 'gpt6.3')[0].score, 0.0048);
  assert.equal(
    quoteRows([{ ...a, walletScale: 2 }], { ld: [1, 2, 'CNY'] }, '', 'input', '')[0].score,
    0.0048,
  );
  rates.a = [1, 200];
  assert.equal(rank('2')[0].site.key, 'a');
});
