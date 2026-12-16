import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function load(registry = {}) {
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  let plugin;
  const slots = new Map();
  const loader = { load: ({ factory }) => { plugin = factory(() => ({})); } };
  vm.runInNewContext(source, { queueMicrotask, window: { __ModuleLoader__: loader } });
  plugin.apply({
    effect() {},
    slots: {
      inject(name, register) { return register(); },
      register(options, component) {
        slots.set(options.name, { ...options, component });
        return () => slots.delete(options.name);
      },
      ...registry,
    },
  });
  return { slots, source };
}

test('reuse the account registration and withdraw when it disappears', async () => {
  const native = { locale: 'settings.account', inject: () => ({}), component() {}, options: {} };
  let entries = [native], notify;
  const { slots } = load({
    entries: () => entries, entriesOfSlot: () => entries,
    subscribe(key, fn) { notify = fn; return () => {}; },
  });
  await Promise.resolve();
  const row = slots.get('settings.launcher');
  assert.equal(row?.priority, -1);
  assert.equal(row.inject, native.inject);
  assert.equal(row.locale, native.locale);
  assert.equal(slots.has('shell.bottom'), false);
  entries = [];
  notify();
  await Promise.resolve();
  assert.equal(slots.has('settings.launcher'), false);
  assert.equal(slots.has('shell.bottom'), true);
});

test('a competing registration leaves the existing account menu alone', () => {
  const native = { locale: 'settings.account', inject: () => ({}), component() {}, options: {} };
  const { slots } = load({ entries: () => [native, {}], entriesOfSlot: () => [native], subscribe: () => () => {} });
  assert.equal(slots.has('settings.launcher'), false);
  assert.equal(slots.has('shell.bottom'), true);
});

test('unknown registry keeps the safe bottom layout', () => {
  const { slots, source } = load();
  assert.equal(typeof slots.get('shell.bottom')?.component, 'function');
  assert.equal(slots.get('shell.bottom').id, undefined);
  for (const name of ['sidebar.session.action', 'sidebar.footer.action', 'settings.launcher', 'shell.overlay']) {
    assert.equal(slots.has(name), false, name);
  }
  assert.doesNotMatch(source, /document\.elementFromPoint\(|\.insertBefore\(slotEl/);
});
