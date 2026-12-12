import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('price page migrates old rates and sites, stars only one offer, restores after remount', async () => {
  const code = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  const origin = 'https://example.org';
  const legacy = { urls: [origin], rates: { ['public:' + origin]: ['1', '10'] } };
  let disk = { revision: 0, urls: [], rates: {}, favorites: [] };
  async function api(path, options) {
    if (path === '/config')
      return { providers: [{ kind: 'newapi', baseUrl: 'https://other.org', id: '1', name: 'other' }] };
    if (path === '/prices')
      return {
        currency: 'USD',
        credit: 1,
        rows: [
          ['x', 0, 100],
          ['x', 101, null],
          ['y', 0, 100],
        ].map(([group, min, max]) => ({
          model: 'A',
          group,
          min,
          max,
          input: 10 + disk.revision,
          unit: 'USD',
        })),
      };
    assert.equal(path, '/price-settings');
    if (options.method === 'POST') {
      const p = JSON.parse(options.body);
      assert.equal(p.revision, disk.revision);
      disk = { ...p, revision: p.revision + 1 };
    }
    return disk;
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  function mount() {
    const hooks = [];
    let i = 0;
    let effect;
    function useState(init) {
      const k = i++;
      if (!(k in hooks)) hooks[k] = init;
      return [hooks[k], (v) => (hooks[k] = typeof v === 'function' ? v(hooks[k]) : v)];
    }
    const page = vm.runInNewContext(
      code.slice(
        code.indexOf('function quoteRows('),
        code.indexOf('/* ---------------------------------------------------------- registration'),
      ) + ';PricesPage',
      {
        api,
        URL,
        AbortController,
        priceKey: 'old',
        localStorage: { getItem: () => JSON.stringify(legacy) },
        useState,
        useRef: (v) => useState({ current: v })[0],
        useEffect: (fn) => {
          effect ??= fn;
        },
        React: { useMemo: (f) => f() },
        h: (tag, props, ...children) => ({ tag, props, children: children.flat() }),
      },
    );
    function render() {
      i = 0;
      const nodes = [];
      function visit(x) {
        if (!x?.tag) return;
        nodes.push(x);
        x.children.forEach(visit);
      }
      visit(page());
      return nodes;
    }
    render();
    effect();
    return render;
  }
  const star = (nodes) => nodes.filter((n) => n.props?.className === 'up-star');
  const folder = (nodes) => nodes.find((n) => String(n.children[0]).startsWith('★ 收藏夹'));
  let view = mount();
  await tick();
  assert.deepEqual(disk.urls, legacy.urls);
  assert.deepEqual(disk.rates, legacy.rates);
  disk.favorites = ['A'];
  view = mount();
  await tick();
  const selected = () => star(view()).filter((n) => n.props['aria-pressed']).length;
  assert.equal(star(view()).length, 6);
  assert.equal(selected(), 0);
  star(view())[0].props.onClick();
  await tick();
  assert.equal(selected(), 1);
  assert.equal(disk.favorites.length, 1);
  view = mount();
  await tick();
  folder(view()).props.onClick();
  assert.equal(star(view()).length, 1);
  star(view())[0].props.onClick();
  await tick();
  assert.equal(star(view()).length, 0);
  assert.deepEqual(disk.favorites, []);
});
