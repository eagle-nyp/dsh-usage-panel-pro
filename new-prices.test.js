import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newPrices } from './new-prices.js';

const base = {
  model_name: 'demo',
  enable_groups: ['default'],
  quota_type: 0,
  model_ratio: 1.25,
  completion_ratio: 4,
};
const load = (item, body = {}) =>
  newPrices(async () => ({
    success: true,
    group_ratio: { default: 0.5 },
    data: [{ ...base, ...item }],
    ...body,
  }));

test('requests account-aware pricing once and applies each usable group exactly once', async () => {
  const calls = [];
  const rows = await newPrices(async (...args) => {
    calls.push(args);
    return {
      success: true,
      group_ratio: { a: 0.5, b: 2, hidden: 1 },
      usable_group: { a: 'A', b: 'B' },
      data: [{ ...base, enable_groups: ['all'], cache_ratio: 0.1, create_cache_ratio: 1.25 }],
    };
  });
  assert.deepEqual(calls, [['/api/pricing', true]]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    model: 'demo',
    group: 'a',
    ratio: 0.5,
    input: 1.25,
    output: 5,
    read: 0.125,
    write: 1.5625,
    min: null,
    max: null,
    note: '',
    source: '/api/pricing',
    unit: 'USD',
  });
  assert.equal(rows[1].input, 5);
});

test('missing or invalid prices stay null; explicit zero survives', async () => {
  const [a, b] = await load({
    enable_groups: ['default', 'default', 'other'],
    completion_ratio: null,
    cache_ratio: '0',
    create_cache_ratio: -1,
  });
  assert.deepEqual([a.output, a.read, a.write], [null, 0, null]);
  assert.deepEqual([b.ratio, b.input, b.output, b.read], [null, null, null, null]);
  assert.match(b.note, /分组/);
  assert.equal((await load({}, { group_ratio: { default: 0 } }))[0].input, 0);
  assert.deepEqual(await load({}, { usable_group: {} }), []);
});

test('tier coefficients replace legacy ratios, including nested closed boundaries', async () => {
  const rows = await load({
    billing_mode: 'tiered_expr',
    billing_expr: `v1: len <= 128000 ? tier("standard", p * 1.1 + c * 4.4 + cr * 0.1 + cc * 1.5 + cc1h * 2.4)
    : (len < 1000000 ? tier("medium", p * 2.2 + c * 8.8) : tier("long", p * 4.4 + c * 17.6))`,
  });
  assert.deepEqual(
    rows.map((r) => [r.min, r.max, r.input, r.output, r.read, r.write]),
    [
      [0, 128000, 0.55, 2.2, 0.05, 0.75],
      [128001, 999999, 1.1, 4.4, null, null],
      [1000000, null, 2.2, 8.8, null, null],
    ],
  );
  assert.match(rows[0].note, /长时/);
});

test('descending tiers, with and without tier labels', async () => {
  const rows = await load({ billing_expr: `len >= 200 ? tier('long',p*8) : len > 99 ? p*4 : p*2` });
  assert.deepEqual(
    rows.map((r) => [r.min, r.max, r.input]),
    [
      [0, 99, 1],
      [100, 199, 2],
      [200, null, 4],
    ],
  );
});

test('per-call and unsupported billing cannot leak legacy token prices', async () => {
  for (const item of [
    { quota_type: 1, model_price: 2 },
    { billing_mode: 'tiered_expr' },
    { billing_mode: 'other' },
    { billing_expr: 'len <= 100 ? tier("x",p*1) : fixed(0.5)' },
    { billing_expr: 'tier("x",p*2) * 3' },
    { billing_expr: 'p*1 + p*2' },
    { billing_expr: 'hour("UTC") < 5 ? p*2 : p*4' },
  ]) {
    const [r] = await load(item);
    assert.deepEqual([r.input, r.output, r.read, r.write], [null, null, null, null]);
    assert.ok(r.note);
  }
});

test('failed response differs from valid empty catalog', async () => {
  await assert.rejects(load({}, { success: false }), /New API/);
  await assert.rejects(load({}, { data: {} }), /New API/);
  assert.deepEqual(await load({}, { data: [] }), []);
});
