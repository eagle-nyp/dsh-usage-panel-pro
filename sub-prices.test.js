import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subPrices } from './sub-prices.js';

const plaza = '/api/v1/model-plaza';
const channels = '/api/v1/channels/available';
const rates = '/api/v1/groups/rates';
const pricing = { billing_mode: 'token', input_price: 2e-6, output_price: 8e-6, cache_read_price: 0 };
const model = { name: 'example', pricing };
const group = { id: 5, name: 'standard', rate_multiplier: 2 };
const response = (models, extra) => ({ code: 0, data: { groups: [{ ...group, ...extra, models }] } });

test('plaza uses user override instead of multiplying twice, honors explicit zero and missing fields', async () => {
  const calls = [];
  const rows = await subPrices(async (...args) => {
    calls.push(args);
    return response([model], { user_rate_multiplier: 0.5 });
  });
  assert.deepEqual(calls, [[plaza, true]]);
  assert.deepEqual(rows, [
    {
      model: 'example',
      group: 'standard',
      input: 1,
      output: 4,
      read: 0,
      write: null,
      ratio: 0.5,
      unit: 'USD',
      note: '',
      source: plaza,
    },
  ]);
});

test('converts (min,max] to closed ranges, applies absolute before relative prices and inherits base', async () => {
  const intervals = Object.freeze([
    { min_tokens: 32000, max_tokens: null, input_multiplier: 3, output_price: 5e-6, output_multiplier: 4 },
    { min_tokens: 0, max_tokens: 32000, cache_write_price: 1e-6 },
  ]);
  const rows = await subPrices(async () => response([{ ...model, pricing: { ...pricing, intervals } }]));
  assert.deepEqual(
    rows.map((r) => [r.min, r.max, r.input, r.output, r.write]),
    [
      [1, 32000, 4, 16, 2],
      [32001, null, 12, 10, null],
    ],
  );
});

test('marginal surcharge is not a whole-request quote and disabled tiers use the base', async () => {
  const item = {
    ...model,
    long_context_basis: 'marginal',
    pricing: { ...pricing, intervals: [{ min_tokens: 128000, max_tokens: null, input_multiplier: 3 }] },
  };
  const [short, long] = await subPrices(async () => response([item]));
  assert.equal(short.max, 128000);
  assert.equal(long.input, null);
  assert.match(long.note, /超额/);
  const flat = await subPrices(async () => response([item], { long_context_pricing_enabled: false }));
  assert.equal(flat.length, 1);
  assert.equal(flat[0].input, 4);
  assert.equal(flat[0].max, undefined);
});

test('reference-only, unsupported units, malformed prices, intervals and absent group rate are not guessed', async () => {
  const rows = await subPrices(async () =>
    response([
      { ...model, pricing: null, official_pricing: pricing },
      { ...model, pricing: { ...pricing, billing_mode: 'image' } },
      { ...model, pricing: { ...pricing, input_price: -1, output_price: '' } },
      { ...model, pricing: { ...pricing, intervals: [{ min_tokens: 2, max_tokens: 1 }] } },
    ]),
  );
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.input === null && r.output === null));
  const [row] = await subPrices(async () => response([model], { rate_multiplier: null }));
  assert.equal(row.ratio, null);
  assert.equal(row.input, null);
});

test('disabled plaza falls back to account platform sections with group rates joined by ID', async () => {
  const calls = [];
  const rows = await subPrices(async (path, auth) => {
    calls.push([path, auth]);
    if (path === plaza) throw new Error('404');
    if (path === channels)
      return {
        data: [
          { platforms: [{ groups: [group, { ...group, id: 8, name: 'B' }], supported_models: [model] }] },
        ],
      };
    return { data: { 5: 0.25 } };
  });
  assert.deepEqual(calls, [
    [plaza, true],
    [channels, true],
    [rates, true],
  ]);
  assert.deepEqual(
    rows.map((r) => [r.group, r.ratio, r.input, r.source]),
    [
      ['standard', 0.25, 0.5, channels],
      ['B', 2, 4, channels],
    ],
  );
});
