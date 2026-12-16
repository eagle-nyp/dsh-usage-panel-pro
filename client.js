/**
 * Sidebar UI of the dsh-usage-panel plugin.
 *
 * Client slots:
 *  - sidebar.panellist + main -> price comparison and saved offers
 *  - settings.launcher -> native account menu and balance; shell.bottom fallback
 *  - settings.section -> the configuration page
 *
 * All numbers come from the plugin backend over /plugin/usage-panel/*.
 */

window.__ModuleLoader__.load({
  id: 'dsh-usage-panel-pro',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    const API = '/plugin/usage-panel';

    /* ------------------------------------------------------------ helpers */

    async function api(path, init) {
      const res = await fetch(`${API}${path}`, {
        cache: 'no-store',
        ...init,
        headers: { 'Content-Type': 'application/json', ...(init && init.headers) },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error((body && body.error) || `HTTP ${res.status}`);
      return body;
    }

    function money(value, symbol) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
      const n = Math.abs(Number(value));
      const text = n >= 1000 ? n.toFixed(0) : n.toFixed(2);
      return `${symbol || '¥'}${text}`;
    }

    function statusLine(provider) {
      if (provider.status === 'error') return provider.error || '读取失败';
      if (provider.status === 'unconfigured') return '未配置';
      if (provider.status === 'pending') return '读取中';
      return '';
    }

    /* -------------------------------------------------------------- styles */

    const CSS = `
.up-ticker {
  display: flex; align-items: center; gap: 12px; overflow: hidden;
  width: 100%; min-width: 0; height: 24px; box-sizing: border-box;
  padding: 0 14px; border: 0; border-top: 1px solid var(--dsw-alias-border-l1);
  background: transparent; color: var(--dsw-alias-label-primary); cursor: pointer;
  font: inherit; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap;
  -webkit-app-region: no-drag;
}
.up-ticker:hover, .up-ticker[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); }
.up-ticker:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.up-reading { display: flex; align-items: baseline; min-width: 0; gap: 10px; }
.up-site, .up-today, .up-amount { overflow: hidden; text-overflow: ellipsis; }
.up-site { max-width: 28vw; }
.up-amount { flex: none; font-weight: 600; }
.up-today, .up-counter { color: var(--dsw-alias-label-secondary); }
.up-counter { margin-inline-start: auto; flex: none; font-size: 11px; }
.up-account-row { display: flex; align-items: center; width: 100%; min-width: 0; gap: 4px; }
.up-native-account { display: flex; flex: 1 1 0; min-width: 0; }
.up-ticker.up-compact {
  flex: 0 1 108px; max-width: 47%; height: 34px; padding: 0 6px;
  border: 0; border-radius: 7px; justify-content: flex-end;
}
.up-compact .up-reading { width: 100%; justify-content: flex-end; gap: 5px; }
.up-compact .up-site { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.up-compact .up-amount { max-width: calc(100% - 5px); }
@keyframes up-slide-in { from { transform: translateX(32px); opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  .up-reading.is-rotating { animation: up-slide-in 420ms ease-out; }
}
@media (max-width: 420px) { .up-today, .up-stamp { display: none; } }
.up-message { overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary); }
.up-foot {
  display: flex; align-items: center; gap: 6px; padding-top: 8px; min-width: 0;
}
.up-dots { display: inline-flex; align-items: center; gap: 2px; min-width: 20px; overflow-x: auto; scrollbar-width: none; }
.up-dots button { flex: none; width: 20px; height: 16px; display: inline-flex; align-items: center; justify-content: center; border: 0; padding: 0; border-radius: 3px; background: none; cursor: pointer; }
.up-dots button::after { content: ''; width: 14px; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l2); }
.up-dots button.on::after, .up-dots button:hover::after, .up-dots button:focus-visible::after { background: var(--dsw-alias-brand-primary); }
.up-dots button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.up-when {
  font: inherit; font-size: 11px; line-height: 14px; color: var(--dsw-alias-label-secondary);
  min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  background: none; border: 0; padding: 0; cursor: pointer;
}
.up-when:hover { color: var(--dsw-alias-brand-primary); text-decoration: underline; }
.up-when:disabled { cursor: default; text-decoration: none; }
.up-spacer { flex: 1 1 auto; }
.up-btn {
  font: inherit; font-size: 11px; line-height: 14px; padding: 0; border: 0; background: none;
  color: var(--dsw-alias-label-secondary); cursor: pointer; flex: none; text-decoration: none;
}
.up-btn:hover { color: var(--dsw-alias-brand-primary); }
.up-pop {
  position: fixed; inset: auto; margin: 0; box-sizing: border-box;
  bottom: 30px; left: 8px; white-space: normal; text-align: start; -webkit-app-region: no-drag;
  width: min(260px, 100vw - 16px); max-height: calc(100vh - 38px); overflow: auto;
  bottom: calc(anchor(top, 24px) + 6px);
  font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; padding: 8px 10px 7px; z-index: 31;
  box-shadow: 0 8px 24px rgba(16,24,40,.12);
}
.up-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding-bottom: 5px; }
.up-pop-title { font-size: 12px; line-height: 18px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.up-pop-tag {
  flex: none; font-size: 11px; line-height: 16px; padding: 0 5px; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2);
}
.up-pop-tag.peak { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.up-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums; }
.up-row .k { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.up-row .v { color: var(--dsw-alias-label-primary); }
.up-row.sub { font-size: 11px; line-height: 17px; padding-left: 8px; }
.up-row.sub .k, .up-row.sub .v { color: var(--dsw-alias-label-secondary); }
.up-pop-foot { padding-top: 6px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary); text-wrap: pretty; }

.up-set { display: flex; flex-direction: column; gap: 14px; max-width: none; width: 100%; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.up-set h3 { margin: 0; font-size: 13px; font-weight: 600; }
.up-set p { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.up-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 10px 12px; background: var(--dsw-alias-bg-layer-1); display: flex; flex-direction: column; gap: 8px; }
.up-line { display: flex; align-items: center; gap: 8px; }
.up-line label { font-size: 12px; color: var(--dsw-alias-label-secondary); min-width: 68px; }
.up-input {
  flex: 1 1 auto; min-width: 0; font: inherit; font-size: 12px; line-height: 18px;
  padding: 4px 7px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
}
.up-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.up-act {
  font: inherit; font-size: 12px; line-height: 18px; padding: 4px 10px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary); cursor: pointer;
}
.up-act.primary { background: var(--dsw-alias-brand-primary); border-color: transparent; color: #fff; }
.up-act:disabled { opacity: .5; cursor: default; }
.up-hint { margin: 4px 0 0; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.up-modal {
  position: fixed; top: 0; left: 0; right: 0; bottom: 0;
  width: 100vw; height: 100vh; box-sizing: border-box; padding: 28px;
  z-index: 70; pointer-events: auto;
  display: flex; align-items: center; justify-content: center;
}
.up-modal-scrim { position: absolute; inset: 0; background: color-mix(in srgb, #000 42%, transparent); }
.up-modal-panel {
  position: relative;
  margin: 0 auto;
  width: min(820px, calc(100vw - 56px));
  max-height: calc(100vh - 56px);
  box-sizing: border-box;
  overflow: auto;
  padding: 20px 24px 24px;
  border-radius: 12px;
  background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1));
  border: 1px solid var(--dsw-alias-border-l1);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
}
.up-modal-x {
  position: absolute; top: 8px; right: 10px;
  font: inherit; font-size: 18px; line-height: 1;
  padding: 4px 7px; border: 0; border-radius: 6px;
  background: none; color: var(--dsw-alias-label-secondary); cursor: pointer;
}
.up-modal-x:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.up-note { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.up-note.ok { color: var(--dsw-alias-state-success-primary); }
.up-note.bad { color: var(--dsw-alias-state-error-primary); }
.up-kv { display: flex; gap: 8px; font-size: 12px; line-height: 18px; }
.up-kv .k { color: var(--dsw-alias-label-secondary); min-width: 68px; }
`;

    /* --------------------------------------------------------------- state */

    function useUsage() {
      const [state, setState] = useState(null);
      const [error, setError] = useState('');
      const [refreshing, setRefreshing] = useState(false);
      const timer = useRef(null);
      const inflight = useRef(false);
      /* When the last successful fetch finished, used to skip redundant wake-ups. */
      const lastRefreshAt = useRef(0);

      const load = useCallback(async () => {
        try {
          const next = await api('/state');
          setState(next);
          setError('');
          return next;
        } catch (err) {
          setError(err.message || '读取失败');
          return null;
        }
      }, []);

      useEffect(() => {
        load();
        const id = setInterval(load, 30000);
        const onFocus = () => load();
        window.addEventListener('focus', onFocus);
        return () => {
          clearInterval(id);
          window.removeEventListener('focus', onFocus);
          if (timer.current) clearTimeout(timer.current);
        };
      }, [load]);

      const refresh = useCallback(async () => {
        if (inflight.current) return;
        inflight.current = true;
        setRefreshing(true);
        try {
          const next = await api('/refresh', { method: 'POST' });
          lastRefreshAt.current = Date.now();
          setState(next);
          setError('');
        } catch (err) {
          setError(err.message || '刷新失败');
        } finally {
          inflight.current = false;
          setRefreshing(false);
        }
      }, []);

      /* Wake-ups: a cold start, a resume from sleep, or coming back to the
       * window. The host only re-fetches on its own interval (5 min by default),
       * so without this the card sits on stale numbers after a laptop wakes —
       * which is exactly when the balances just changed. */
      useEffect(() => {
        let cancelled = false;
        const wake = async () => {
          if (cancelled) return;
          if (document.visibilityState === 'hidden') return;
          if (Date.now() - lastRefreshAt.current < 60_000) {
            load();
            return;
          }
          await refresh();
        };
        load().then((next) => {
          if (cancelled) return;
          if (next && next.stale) wake();
        });
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('focus', wake);
        return () => {
          cancelled = true;
          document.removeEventListener('visibilitychange', wake);
          window.removeEventListener('focus', wake);
        };
      }, [load, refresh]);

      return { state, error, load, refresh, refreshing };
    }

    /* ----------------------------------------------------------------- UI */

    function UsagePop({ provider, peak, state }) {
      const isOfficial = provider.kind === 'official';
      const peakTag =
        peak.window === 'peak'
          ? h('span', { className: 'up-pop-tag peak' }, '高峰时段')
          : h('span', { className: 'up-pop-tag' }, '空闲时段');
      const rows = [
        h(
          'div',
          { className: 'up-row', key: 'bal' },
          h('span', { className: 'k' }, '余额'),
          h('span', { className: 'v' }, money(provider.balance, provider.symbol)),
        ),
        h(
          'div',
          { className: 'up-row', key: 'today' },
          h('span', { className: 'k' }, '今日消耗'),
          h('span', { className: 'v' }, money(provider.spentToday, provider.symbol)),
        ),
      ];
      if (isOfficial) {
        rows.push(
          h(
            'div',
            { className: 'up-row sub', key: 'peak' },
            h('span', { className: 'k' }, '高峰时段'),
            h('span', { className: 'v' }, money(provider.spentPeak, provider.symbol)),
          ),
          h(
            'div',
            { className: 'up-row sub', key: 'off' },
            h('span', { className: 'k' }, '空闲时段'),
            h('span', { className: 'v' }, money(provider.spentOffpeak, provider.symbol)),
          ),
        );
      } else {
        rows.push(
          h(
            'div',
            { className: 'up-row', key: 'month' },
            h('span', { className: 'k' }, '本月已用'),
            h('span', { className: 'v' }, money(provider.monthUsed, provider.symbol)),
          ),
          h(
            'div',
            { className: 'up-row sub', key: 'since' },
            h('span', { className: 'k' }, '本月起算'),
            h('span', { className: 'v' }, provider.monthStartLabel || '—'),
          ),
        );
      }
      const foot = isOfficial
        ? `高峰 09:00-12:00 · 14:00-18:00，单价为空闲的 2 倍 · ${provider.updatedAt || state.refreshedAt || '—'} 读数`
        : `今日与本月均来自站点统计 · ${provider.updatedAt || state.refreshedAt || '—'} 读数`;

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'up-pop-head' },
          h('span', { className: 'up-pop-title' }, provider.shortName || provider.name),
          isOfficial ? peakTag : h('span', { className: 'up-pop-tag' }, provider.symbol === '$' ? '美元' : '人民币'),
        ),
        ...rows,
        h('div', { className: 'up-pop-foot' }, foot),
      );
    }

    // The account launcher is a single seat, not an HOC. Only compose the
    // known, stateless registration; never copy account data or edit host DOM.
    function installBalance(slots) {
      const key = 'settings.launcher';
      const fallback = () => slots.inject('shell.bottom', () =>
        slots.register({ name: 'shell.bottom' }, BalanceTicker));
      if (!['entries', 'entriesOfSlot', 'subscribe'].every((k) => typeof slots[k] === 'function')) return fallback();
      let native, rejected, disposeRow, disposeBar, stopped = false, queued = false;
      function AccountRow(props) {
        if (!native) return null;
        const menu = h(native.component, props);
        if (!props.wide) return menu;
        return h('div', { className: 'up-account-row' },
          h('div', { className: 'up-native-account' }, menu),
          h(BalanceTicker, { compact: true, useDocumentPortal: props.useDocumentPortal }));
      }
      function sync() {
        queued = false;
        if (stopped) return;
        const others = slots.entries(key).filter((entry) => entry.component !== AccountRow);
        const candidate = others.length === 1 ? others[0] : null;
        const compatible = candidate?.locale === 'settings.account' && typeof candidate.inject === 'function'
          && typeof candidate.component === 'function' && !candidate.children && !candidate.store
          && (candidate.options.priority ?? 0) === 0;
        const active = slots.entriesOfSlot(key)[0];
        if (disposeRow && compatible && native === candidate && active?.component === AccountRow) return;
        if (disposeRow && native === candidate && active?.component !== AccountRow) rejected = candidate;
        disposeRow?.();
        disposeRow = undefined;
        if (compatible && candidate !== rejected && slots.entriesOfSlot(key)[0] === candidate) {
          native = candidate;
          try {
            disposeRow = slots.register({ name: key, priority: -1, locale: native.locale, inject: native.inject }, AccountRow);
          } catch {
            rejected = candidate;
            console.warn('[usage-panel] Account integration unavailable; using bottom bar.');
          }
        }
        if (disposeRow) {
          disposeBar?.();
          disposeBar = undefined;
        } else {
          native = undefined;
          disposeBar ??= fallback();
        }
      }
      const unsubscribe = slots.subscribe(key, () => {
        if (!queued && !stopped) { queued = true; queueMicrotask(sync); }
      });
      sync();
      return () => { stopped = true; unsubscribe(); disposeRow?.(); disposeBar?.(); };
    }

    function BalanceTicker(props) {
      const { state, error, refresh, refreshing } = useUsage();
      const [index, setIndex] = useState(0);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [expanded, setExpanded] = useState(false);
      const [hovered, setHovered] = useState(false);
      const [focused, setFocused] = useState(false);
      const Portal = props.useDocumentPortal();
      const trigger = useRef(null);
      const panel = useRef(null);
      const providers = state ? state.providers.filter((p) => p.show) : [];
      const current = providers.length ? providers[index % providers.length] : null;
      const paused = expanded || hovered || focused || settingsOpen;

      // Native popovers handle Escape and outside clicks.
      useEffect(() => {
        const pop = panel.current;
        trigger.current.popoverTargetElement = pop;
        const sync = () => setExpanded(pop.matches(':popover-open'));
        pop.addEventListener('toggle', sync);
        return () => pop.removeEventListener('toggle', sync);
      }, []);

      useEffect(() => {
        if (providers.length <= 1 || paused) return undefined;
        const id = setInterval(() => setIndex((i) => (i + 1) % providers.length), 8000);
        return () => clearInterval(id);
      }, [providers.length, paused]);

      const openSettings = () => {
        panel.current.hidePopover();
        setSettingsOpen(true);
      };
      const failed = current && (current.status === 'error' || current.status === 'unconfigured');
      const needsSetup = current && (current.status === 'unconfigured' || current.configured === false);
      const site = current ? current.shortName || current.name : '余额';
      const amount = current ? (failed ? '—' : money(current.balance, current.symbol))
        : state ? '未配置' : error ? '失败' : '…';
      const label = current ? `${current.name} ${amount} · ${statusLine(current) || '今日 ' + money(current.spentToday, current.symbol)}`
        : `余额 ${amount}`;
      return h(
        React.Fragment,
        null,
        h('button', {
          ref: trigger, type: 'button', className: props.compact ? 'up-ticker up-compact' : 'up-ticker', title: label,
          'aria-label': `${label}，查看用量和设置`, 'aria-expanded': expanded,
          onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false),
          onFocus: (event) => setFocused(event.currentTarget.matches(':focus-visible')),
          onBlur: () => setFocused(false),
        },
          h('span', { key: current?.id, className: providers.length > 1 ? 'up-reading is-rotating' : 'up-reading' },
            h('span', { className: 'up-site' }, site),
            h('span', { className: 'up-amount' }, amount),
            current && !props.compact ? h('span', { className: 'up-today' }, failed ? (needsSetup ? '未配置' : '读取失败')
              : `今日 ${money(current.spentToday, current.symbol)}`) : null),
          !props.compact && h('span', { className: 'up-counter' },
            state?.refreshedAt ? h('span', { className: 'up-stamp' }, `${state.refreshedAt} 更新　`) : null,
            providers.length > 1 ? `${index % providers.length + 1} / ${providers.length}　` : null, '详情 ↑')),
        h(
          'div',
          { ref: panel, className: 'up-pop', popover: 'auto', role: 'group', 'aria-label': '用量详情' },
          current && !failed
            ? h(UsagePop, { provider: current, peak: state.peak || { window: 'offpeak' }, state })
            : h('div', { className: 'up-message' }, current ? `${current.name} · ${statusLine(current)}`
              : state ? '配置站点后显示余额' : error || '读取中…'),
          current ? h(BalanceActions, { providers, current, index, setIndex, state, refresh, refreshing, failed, needsSetup, openSettings })
            : h('div', { className: 'up-foot' },
                !state && error ? h('button', { className: 'up-btn', type: 'button', onClick: refresh }, '重试') : null,
                h('button', { className: 'up-btn', type: 'button', onClick: openSettings }, '去设置')),
        ),
        settingsOpen ? h(Portal, null, h(SettingsOverlay, { onClose: () => setSettingsOpen(false) })) : null,
      );
    }

    function BalanceActions({ providers, current, index, setIndex, state, refresh, refreshing, failed, needsSetup, openSettings }) {
      return h(
        'div',
        { className: 'up-foot' },
        h(
          'span',
          { className: 'up-dots' },
          ...providers.map((p, i) =>
            h('button', {
              key: p.id,
              type: 'button',
              className: i === index % providers.length ? 'on' : '',
              title: `显示 ${p.name} 的余额`,
              'aria-label': `显示 ${p.name} 的余额`,
              'aria-pressed': i === index % providers.length,
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                setIndex(i);
              },
            }),
          ),
        ),
        h(
          'button',
          {
            className: 'up-when',
            type: 'button',
            title: '点击立即刷新',
            onClick: (event) => {
              event.preventDefault();
              event.stopPropagation();
              refresh();
            },
          },
          refreshing ? '刷新中' : state.refreshedAt || '—',
        ),
        h('span', { className: 'up-spacer' }),
        current.website
          ? h(
              'a',
              {
                className: 'up-btn',
                href: current.website,
                target: '_blank',
                rel: 'noopener noreferrer',
                title: `打开 ${current.name} 官网`,
                onClick: (event) => event.stopPropagation(),
              },
              '官网',
            )
          : null,
        h(
          'button',
          {
            className: 'up-btn',
            type: 'button',
            onClick: (event) => {
              event.preventDefault();
              event.stopPropagation();
              if (failed && !needsSetup) refresh();
              else openSettings();
            },
          },
          needsSetup ? '去设置' : failed ? '重试' : '设置',
        ),
      );
    }

    /* ------------------------------------------------------------ settings */

    function SettingsOverlay({ onClose }) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [onClose]);
      return h(
        'div',
        { className: 'up-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Usage 面板设置' },
        h('div', { className: 'up-modal-scrim', onClick: onClose }),
        h(
          'div',
          { className: 'up-modal-panel' },
          h(
            'button',
            { className: 'up-modal-x', type: 'button', onClick: onClose, 'aria-label': '关闭设置' },
            '×',
          ),
          h(SettingsPage, { close: onClose }),
        ),
      );
    }

    function SettingsPage(props) {
      const [config, setConfig] = useState(null);
      const [draft, setDraft] = useState(null);
      const [note, setNote] = useState({ text: '', kind: '' });
      const noteTimer = useRef(0);
      function flashNote(next) {
        setNote(next);
        if (noteTimer.current) clearTimeout(noteTimer.current);
        noteTimer.current = setTimeout(() => setNote({ text: '', kind: '' }), next.kind === 'bad' ? 8000 : 2400);
      }
      useEffect(
        () => () => {
          if (noteTimer.current) clearTimeout(noteTimer.current);
        },
        [],
      );
      const [busy, setBusy] = useState(false);
      const [testResult, setTestResult] = useState({});

      useEffect(() => {
        ensureStyle();
      }, []);

      useEffect(() => {
        api('/config')
          .then((next) => {
            setConfig(next);
            setDraft(JSON.parse(JSON.stringify(next)));
          })
          .catch((err) => setNote({ text: err.message, kind: 'bad' }));
      }, []);

      if (!draft) return h('div', { className: 'up-set' }, h('p', null, '读取配置…'));

      function patchProvider(id, patch) {
        setDraft((prev) => ({
          ...prev,
          providers: prev.providers.map((p) => (p.id === id ? { ...p, ...patch } : p)),
        }));
      }

      function patchRoot(patch) {
        setDraft((prev) => ({ ...prev, ...patch }));
      }

      function addProvider(kind) {
        const id = `p${Date.now().toString(36)}`;
        setDraft((prev) => ({
          ...prev,
          providers: [
            ...prev.providers,
            {
              id,
              kind,
              source: kind === 'official' ? 'key' : '',
              name: kind === 'official' ? '官方 key' : kind === 'sub2api' ? 'Sub2API 站点' : '新站点',
              shortName: '',
              baseUrl: '',
              show: true,
              key: '',
              token: '',
              refreshToken: '',
              username: '',
              password: '',
            },
          ],
        }));
      }

      function removeProvider(id) {
        setDraft((prev) => ({ ...prev, providers: prev.providers.filter((p) => p.id !== id) }));
      }

      async function save() {
        setBusy(true);
        try {
          const next = await api('/config', { method: 'POST', body: JSON.stringify(draft) });
          setConfig(next);
          setDraft(JSON.parse(JSON.stringify(next)));
          flashNote({ text: '已保存 · 立即生效', kind: 'ok' });
        } catch (err) {
          flashNote({ text: err.message, kind: 'bad' });
        } finally {
          setBusy(false);
        }
      }

      async function test(provider) {
        setBusy(true);
        try {
          const result = await api('/test', { method: 'POST', body: JSON.stringify(provider) });
          setTestResult((prev) => ({ ...prev, [provider.id]: result }));
        } catch (err) {
          setTestResult((prev) => ({ ...prev, [provider.id]: { status: 'error', error: err.message } }));
        } finally {
          setBusy(false);
        }
      }

      const rows = draft.providers.map((provider) => {
        const isOfficial = provider.kind === 'official';
        const result = testResult[provider.id];
        return h(
          'div',
          { className: 'up-card', key: provider.id },
          h(
            'div',
            { className: 'up-line' },
            h('label', null, isOfficial ? '名称' : '站点地址'),
            h('input', {
              className: 'up-input',
              value: isOfficial ? provider.name : provider.baseUrl,
              placeholder: isOfficial ? 'DeepSeek 官方' : 'https://example.com（不带 /v1）',
              onChange: (event) =>
                patchProvider(provider.id, isOfficial ? { name: event.target.value } : { baseUrl: event.target.value }),
            }),
          ),
          h(
            'div',
            { className: 'up-line' },
            h('label', null, isOfficial ? '短名' : '显示短名'),
            h('input', {
              className: 'up-input',
              value: provider.shortName || '',
              placeholder: isOfficial ? '侧栏里显示的短名，如 DeepSeek' : '侧栏里显示的短名',
              onChange: (event) => patchProvider(provider.id, { shortName: event.target.value }),
            }),
          ),
          !isOfficial
            ? h(
                'div',
                { className: 'up-line' },
                h('label', null, '站点类型'),
                h(
                  'select',
                  {
                    className: 'up-input',
                    value: provider.kind === 'sub2api' ? 'sub2api' : 'newapi',
                    onChange: (event) => patchProvider(provider.id, { kind: event.target.value }),
                  },
                  h('option', { value: 'newapi' }, 'New API'),
                  h('option', { value: 'sub2api' }, 'Sub2API（邮箱密码自动登录）'),
                ),
              )
            : null,
          isOfficial
            ? h(
                'div',
                { className: 'up-line' },
                h('label', null, '数据来源'),
                h(
                  'select',
                  {
                    className: 'up-input',
                    value: provider.source === 'key' ? 'key' : 'account',
                    onChange: (event) => patchProvider(provider.id, { source: event.target.value }),
                  },
                  h('option', { value: 'account' }, 'DSH 已登录账号（不用填 key）'),
                  h('option', { value: 'key' }, '手填 API key'),
                ),
              )
            : null,
          isOfficial && provider.source !== 'key'
            ? h(
                'p',
                { className: 'up-hint' },
                '余额直接读 DSH 已登录的官方账号；要单独记某个 key 的余额，把来源改成「手填 API key」。',
              )
            : h(
                'div',
                { className: 'up-line' },
                h('label', null, isOfficial ? 'API key' : provider.kind === 'sub2api' ? 'Access token（可选，留空则自动登录获取）' : '访问令牌'),
            h('input', {
              className: 'up-input',
              type: 'password',
              value: isOfficial ? provider.key || '' : provider.token || '',
              placeholder: isOfficial
                ? provider.hasKey
                  ? `已保存 ${provider.keyHint}`
                  : 'sk-…（只存在本机）'
                : provider.hasToken
                  ? `已保存 ${provider.tokenHint}`
                  : provider.kind === 'sub2api' ? '初始 access token（可选）' : '系统访问令牌（只存在本机）',
              onChange: (event) =>
                patchProvider(provider.id, isOfficial ? { key: event.target.value } : { token: event.target.value }),
            }),
          ),
          !isOfficial && provider.kind === 'sub2api'
            ? h(
                'div',
                { className: 'up-card' },
                h('div', { className: 'up-line' },
                  h('label', null, '登录邮箱'),
                  h('input', {
                    className: 'up-input',
                    type: 'email',
                    autoComplete: 'off',
                    value: provider.username || '',
                    placeholder: '站点登录邮箱',
                    onChange: (event) => patchProvider(provider.id, { username: event.target.value }),
                  }),
                ),
                h('div', { className: 'up-line' },
                  h('label', null, '登录密码'),
                  h('input', {
                    className: 'up-input',
                    type: 'password',
                    autoComplete: 'new-password',
                    value: provider.password || '',
                    placeholder: provider.hasPassword ? '已保存（不会显示）' : '站点登录密码（只存在本机）',
                    onChange: (event) => patchProvider(provider.id, { password: event.target.value }),
                  }),
                ),
                h('p', { className: 'up-hint' }, 'access token 失效时自动登录一次并保存新令牌，之后用 refresh token 续期。密码用 Windows 账户加密保存在本机，不会返回给页面。站点要求两步验证或验证码时无法自动登录。'),
              )
            : null,
          !isOfficial && provider.kind === 'sub2api'
            ? h(
                'div',
                { className: 'up-card' },
                h('div', { className: 'up-line' },
                  h('label', null, 'Refresh token（可选）'),
                  h('input', { className: 'up-input', type: 'password', value: provider.refreshToken || '', placeholder: provider.hasRefreshToken ? '已保存（不会显示）' : '留空则用邮箱密码登录获取（只存在本机）', onChange: (event) => patchProvider(provider.id, { refreshToken: event.target.value }) }),
                ),
                h('p', { className: 'up-hint' }, 'access token 返回 401 时，先用 refresh token 换新令牌；refresh token 无效时再用邮箱密码登录一次。成功后的新令牌会加密保存在本机。'),
              )
            : null,
          isOfficial
            ? provider.source === 'key'
              ? h(
                  'p',
                  { className: 'up-hint' },
                  '手填 key 的站点只读该 key 的余额；今日消耗仍由本机采样推算。',
                )
              : null
            : provider.kind === 'newapi' ? h(
                'div',
                { className: 'up-line' },
                h('label', null, '用户 ID'),
                h('input', {
                  className: 'up-input',
                  value: provider.userId || '',
                  placeholder: '站点要求 New-Api-User 时填数字 id（可不填）',
                  onChange: (event) => patchProvider(provider.id, { userId: event.target.value }),
                }),
              ) : null,
          h(
            'div',
            { className: 'up-actions' },
            h(
              'label',
              { className: 'up-kv' },
              h('input', {
                type: 'checkbox',
                checked: provider.show !== false,
                onChange: (event) => patchProvider(provider.id, { show: event.target.checked }),
              }),
              h('span', null, '在侧栏轮播中显示'),
            ),            h(
              'button',
              { className: 'up-act', type: 'button', disabled: busy, onClick: () => test(provider) },
              '测试连接',
            ),
            h(
              'button',
              { className: 'up-act', type: 'button', onClick: () => removeProvider(provider.id) },
              '移除',
            ),
            result
              ? h(
                  'span',
                  { className: `up-note ${result.status === 'ok' ? 'ok' : 'bad'}` },
                  result.status === 'ok'
                    ? `连接正常 · 余额 ${money(result.balance, result.symbol)}${
                        result.spentToday !== null && result.spentToday !== undefined
                          ? ` · 今日 ${money(result.spentToday, result.symbol)}`
                          : ''
                      }`
                    : result.error || '连接失败',
                )
              : null,
          ),
        );
      });

      return h(
        'div',
        { className: 'up-set' },
        h('h3', null, 'Usage 面板'),
        h(
          'p',
          null,
          '左栏轮播各站点余额与今日消耗。New API 站点的今日与本月用量来自站点统计接口；Sub2API 使用 refresh token 自动续期 access token，今日用量暂不提供。官方今日消耗由本机余额采样推算。',
        ),
        ...rows,
        h(
          'div',
          { className: 'up-actions' },
          h('button', { className: 'up-act', type: 'button', onClick: () => addProvider('newapi') }, '添加 New API 站点'),
          h('button', { className: 'up-act', type: 'button', onClick: () => addProvider('sub2api') }, '添加 Sub2API 站点'),
          h('button', { className: 'up-act', type: 'button', onClick: () => addProvider('official') }, '添加官方 key'),
        ),
        h('h3', null, '刷新与轮播'),
        h(
          'div',
          { className: 'up-card' },
          h(
            'div',
            { className: 'up-line' },
            h('label', null, '刷新间隔'),
            h('input', {
              className: 'up-input',
              type: 'number',
              min: 60,
              value: draft.intervalSeconds,
              onChange: (event) => patchRoot({ intervalSeconds: Number(event.target.value) || 300 }),
            }),
            h('span', { className: 'up-note' }, '秒'),
          ),
          h(
            'div',
            { className: 'up-line' },
            h(
              'label',
              { className: 'up-kv' },
              h('input', {
                type: 'checkbox',
                checked: Boolean(draft.holidayOverride),
                onChange: (event) => patchRoot({ holidayOverride: event.target.checked }),
              }),
              h('span', null, '今天算节假日'),
            ),
            h('span', { className: 'up-note' }, '节假日全天按空闲价（官方规则）'),
          ),
        ),
        h('h3', null, '峰谷规则'),
        h(
          'div',
          { className: 'up-card' },
          h('div', { className: 'up-kv' }, h('span', { className: 'k' }, '高峰'), h('span', null, '周一至周五 09:00-12:00、14:00-18:00（北京时间，法定节假日除外）')),
          h('div', { className: 'up-kv' }, h('span', { className: 'k' }, '空闲'), h('span', null, '其余时间与周末、节假日全天，单价为高峰的一半')),
          h('div', { className: 'up-note' }, '规则为只读：官方定价页给出的窗口，本地据此判断当前处于高峰还是空闲。'),
        ),
        h(
          'div',
          { className: 'up-actions' },
          h('button', { className: 'up-act primary', type: 'button', disabled: busy, onClick: save }, '保存'),
          h(
            'button',
            { className: 'up-act', type: 'button', disabled: busy, onClick: () => api('/refresh', { method: 'POST' }) },
            '立即刷新',
          ),
          note.text ? h('span', { className: `up-note ${note.kind}` }, note.text) : null,
        ),
        h('p', null, 'key 与令牌只写在本机 ~/.dsh/usage-panel-pro/config.json，由当前 Windows 用户账户的目录权限保护（插件另尝试设 600 但 Windows 上不生效）；不写日志、不外发，接口只回传打码后的提示。'),
      );
    }

    /* --------------------------------------------------------- style install */

    const STYLE_ID = 'dsh-usage-panel';

    /**
     * Plugins ship their CSS as a plain `<style>` tag: the client ctx exposes no
     * style service, so the tag is appended once and reused by every mount.
     */
    function ensureStyle() {
      try {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.querySelector(`style[data-plugin="${STYLE_ID}"]`)) return;
        const el = document.createElement('style');
        el.setAttribute('data-plugin', STYLE_ID);
        el.textContent = CSS;
        document.head.appendChild(el);
      } catch (err) {
        console.error('[usage-panel] style install failed', err);
      }
    }

    /* ---------------------------------------------------------- model prices */
    const priceId = 'usage-panel-prices';
    const priceKey = 'usage-panel.price-settings.v1';
    function PriceIcon() {
      return h(
        'svg',
        {
          width: 18,
          height: 18,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
        },
        h('path', { d: 'M3 4v16h18M7 15v-4m5 4V6m5 9V9' }),
      );
    }
    function quoteRows(sites, rates, length, metric, search) {
      const result = [];
      const normalize = (text) => text.toLowerCase().replace(/[-_\s]/g, '');
      const words = search.trim().split(/\s+/).map(normalize);
      for (const site of sites) {
        const [paid, credit] = walletPair(site, rates).map(Number);
        const factor = paid > 0 && credit > 0 ? paid / credit / 100 : null;
        for (const raw of site.rows || []) {
          const text = normalize(`${raw.model} ${site.name} ${raw.group}`);
          if (!words.every((w) => text.includes(w))) continue;
          const row = { ...raw };
          if (site.currency === 'CNY') {
            for (const k of ['input', 'output', 'read', 'write'])
              row[k] =
                raw[k] == null || !site.walletScale
                  ? null
                  : Number((raw[k] * site.walletScale).toPrecision(12));
          }
          if (
            length !== '' &&
            ((row.min != null && length < row.min) || (row.max != null && length > row.max))
          )
            continue;
          const cost = (k) =>
            factor > 0 && row.unit === 'USD' && Number.isFinite(row[k] * factor) && row[k] != null
              ? row[k] * factor
              : null;
          const values = ['input', 'output', 'read', 'write'].map(cost);
          const score =
            metric === 'mix'
              ? values[0] != null && values[1] != null
                ? values[0] * 0.9 + values[1] * 0.1
                : null
              : cost(metric);
          const incomplete = /订阅组|未核实专属倍率|不含分时倍率|未计推理/.test(row.note);
          result.push({ site, row, values, score: incomplete ? null : score });
        }
      }
      return result.sort(
        (a, b) =>
          a.row.model.localeCompare(b.row.model) ||
          (length === '' &&
            ((a.row.min ?? 0) - (b.row.min ?? 0) || (a.row.max ?? Infinity) - (b.row.max ?? Infinity))) ||
          (a.score ?? Infinity) - (b.score ?? Infinity),
      );
    }
    function walletPair(s, rates) {
      const pair = rates[s.key];
      if (pair && pair[1] !== '' && s.currency === 'CNY' && s.walletScale && !pair[2])
        return [pair[0], String(Number(pair[1]) * s.walletScale)];
      return pair || ['1', String(s.credit ?? '')];
    }
    function walletSymbol(s) {
      return s.currency === 'CNY' ? '¥' : '$';
    }
    let priceWrites = Promise.resolve();
    function PricesPage() {
      const [prefs, setPrefs] = useState({ urls: [], rates: {}, favorites: [] });
      const [onlyStars, setOnlyStars] = useState(false);
      const [ready, setReady] = useState(false);
      const [saveState, setSaveState] = useState('正在读取设置…');
      const revision = useRef(0);
      const sequence = useRef(0);
      const [sites, setSites] = useState([]);
      const [message, setMessage] = useState('');
      const [url, setUrl] = useState('');
      const [search, setSearch] = useState('');
      const [length, setLength] = useState('');
      const [metric, setMetric] = useState('input');
      const pageSize = 200;
      const [limit, setLimit] = useState(pageSize);
      const inFlight = useRef(new Map());
      function save(next) {
        setPrefs(next);
        const ticket = ++sequence.current;
        setSaveState('正在保存…');
        priceWrites = priceWrites
          .then(async () => {
            const stored = await api('/price-settings', {
              method: 'POST',
              keepalive: true,
              body: JSON.stringify({ ...next, revision: revision.current }),
            });
            revision.current = stored.revision;
            if (ticket === sequence.current) setSaveState('已保存到本机');
          })
          .catch((e) => {
            if (ticket === sequence.current) setSaveState('未保存：' + e.message);
          });
      }
      function publicSite(origin) {
        return { origin, name: new URL(origin).hostname, key: 'public:' + origin };
      }
      async function load(s) {
        const pending = inFlight.current;
        if (pending.has(s.key)) return;
        const controller = new AbortController();
        pending.set(s.key, controller);
        function patch(change) {
          if (!controller.signal.aborted)
            setSites((old) => old.map((v) => (v.key === s.key ? { ...v, ...change } : v)));
        }
        patch({ busy: true, error: '', rows: [], at: null });
        try {
          const payload = s.id != null ? { id: s.id, origin: s.origin } : { url: s.origin };
          patch(
            await api('/prices', {
              method: 'POST',
              body: JSON.stringify(payload),
              signal: controller.signal,
            }),
          );
        } catch (e) {
          patch({ error: e.message });
        } finally {
          patch({ busy: false });
          if (pending.get(s.key) === controller) pending.delete(s.key);
        }
      }
      useEffect(() => {
        const ac = new AbortController();
        priceWrites
          .then(() =>
            Promise.all([
              api('/config', { signal: ac.signal }),
              api('/price-settings', { signal: ac.signal }),
            ]),
          )
          .then(([cfg, stored]) => {
            if (ac.signal.aborted) return;
            revision.current = stored.revision;
            let initial = stored;
            if (!stored.revision) {
              try {
                const old = JSON.parse(localStorage.getItem(priceKey));
                if (
                  Array.isArray(old?.urls) &&
                  old.rates &&
                  (old.urls.length || Object.keys(old.rates).length)
                ) {
                  initial = { ...stored, urls: old.urls, rates: old.rates };
                }
              } catch {
                setMessage('无法读取旧版浏览器设置，请核对充值比例');
              }
            }
            if (initial !== stored) save(initial);
            else {
              setPrefs(stored);
              setSaveState(stored.revision ? '已保存到本机' : '更改后自动保存');
            }
            setReady(true);
            const list = [];
            for (const p of cfg.providers) {
              if (p.kind === 'official' || !p.baseUrl) continue;
              try {
                const origin = new URL(p.baseUrl).origin;
                list.push({
                  origin,
                  name: p.shortName || p.name,
                  key: `${p.id}:${origin}`,
                  id: p.id,
                  kind: p.kind,
                });
              } catch {
                setMessage('部分站点地址无效，请到余额设置检查');
              }
            }
            for (const origin of initial.urls) list.push(publicSite(origin));
            setSites(list);
            list.forEach(load);
          })
          .catch((e) => {
            if (!ac.signal.aborted) setSaveState('读取失败：' + e.message);
          });
        return () => {
          ac.abort();
          inFlight.current.forEach((c) => c.abort());
          inFlight.current.clear();
        };
      }, []);
      function add(e) {
        e.preventDefault();
        try {
          const u = new URL(url.includes('://') ? url.trim() : 'https://' + url.trim());
          if (
            u.protocol !== 'https:' ||
            u.port ||
            u.username ||
            u.password ||
            u.pathname !== '/' ||
            u.search ||
            u.hash
          )
            throw new Error();
          const s = publicSite(u.origin);
          if (sites.some((v) => v.key === s.key)) return setMessage('该公开站点已添加');
          save({ ...prefs, urls: [...prefs.urls, s.origin] });
          setSites((old) => [...old, s]);
          load(s);
          setUrl('');
        } catch {
          setMessage('请输入官网域名或 HTTPS 根地址，例如 https://example.com');
        }
      }
      function remove(s) {
        inFlight.current.get(s.key)?.abort();
        inFlight.current.delete(s.key);
        const rates = { ...prefs.rates };
        delete rates[s.key];
        save({ ...prefs, rates, urls: prefs.urls.filter((v) => v !== s.origin) });
        setSites((old) => old.filter((v) => v.key !== s.key));
      }
      function rateInput(s, i) {
        const pair = walletPair(s, prefs.rates);
        return h('input', {
          type: 'number',
          min: 0,
          step: 'any',
          disabled: !s.currency,
          value: pair[i],
          placeholder: i ? '到账' : '实付',
          'aria-label': s.name + (i ? '钱包到账 ' + walletSymbol(s) : '实付人民币'),
          onChange: (e) => {
            const next = [...pair];
            next[i] = e.target.value;
            next[2] = s.currency;
            save({ ...prefs, rates: { ...prefs.rates, [s.key]: next } });
          },
        });
      }
      function offerKey(site, row) {
        return 'offer:' + JSON.stringify([site.key, row.model, row.group, row.min ?? null, row.max ?? null]);
      }
      const stars = React.useMemo(
        () => new Set(prefs.favorites.filter((k) => k.startsWith('offer:['))),
        [prefs.favorites],
      );
      const legacy = prefs.favorites.filter((k) => !stars.has(k));
      function offerLabel(key) {
        try {
          const [id, model, group, min, max] = JSON.parse(key.slice(6));
          const name = sites.find((s) => s.key === id)?.name || id;
          return `${name} · ${model} · ${group} · ${min ?? 0}–${max ?? '∞'}`;
        } catch {
          return '未知报价';
        }
      }
      function toggleStar(key, model) {
        const next = new Set(prefs.favorites);
        if (next.has(key)) next.delete(key);
        else {
          next.delete(model);
          next.add(key);
        }
        save({ ...prefs, favorites: [...next] });
      }
      function switchView(starred) {
        setOnlyStars(starred);
        setSearch('');
        setLimit(pageSize);
      }
      const rows = React.useMemo(() => {
        const matches = quoteRows(sites, prefs.rates, length, metric, search);
        return onlyStars ? matches.filter(({ site, row }) => stars.has(offerKey(site, row))) : matches;
      }, [sites, prefs.rates, length, metric, search, onlyStars, stars]);
      if (!ready) return h('section', { style: { padding: 24 }, role: 'status' }, saveState);
      const fmt = (n) => (n == null ? '—' : '¥' + Number(n.toPrecision(6)));
      const btn = (label, onClick, disabled) => h('button', { type: 'button', onClick, disabled }, label);
      return h(
        'section',
        { className: 'up-prices' },
        h(
          'style',
          null,
          `
          .up-prices{height:100%;min-width:0;flex:1;overflow:auto;padding:clamp(10px,1.5vw,22px);box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.6}
          .up-prices :is(header,form,article,nav){display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:10px 0}
          .up-prices :is(input,select,button){font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1);border:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:5px 10px;border-radius:8px;min-width:0}
          .up-prices button{cursor:pointer}.up-prices button:disabled{opacity:.5}.up-prices button:hover,.up-prices form button{background:#087c70;color:white}
          .up-prices input{box-sizing:border-box;max-width:100%;min-height:40px;font-size:15px}.up-prices article input{width:125px}.up-prices form input{width:420px}.up-prices nav input[type=search]{width:300px}.up-prices small{opacity:.75;font-size:12px}.up-prices strong{color:light-dark(#007569,#52d8bc)}
          .up-prices article,.up-prices td{border-bottom:1px solid color-mix(in srgb,currentColor 11%,transparent);padding:8px 0}
          .up-prices table{width:100%;border-spacing:0;font-variant-numeric:tabular-nums;font-size:13px}.up-prices :is(th,td){text-align:right;white-space:nowrap;padding:10px}
          .up-prices .up-star{font-size:21px;line-height:1;border:none;background:transparent;color:inherit;opacity:.65}.up-prices .up-star[aria-pressed=true],.up-prices .up-star:hover{color:#d89412;opacity:1}.up-prices nav button[aria-pressed=true]{background:#087c70;color:white}.up-prices tr>:nth-child(4){text-align:left}
          .up-prices th{position:sticky;top:0;background:var(--dsw-alias-bg-layer-1,Canvas);z-index:1}.up-prices tr>:nth-child(-n+3){text-align:left}.up-prices tbody tr:hover{background:#10998710}
        `,
        ),
        h(
          'header',
          null,
          h('h2', { style: { fontSize: 23, margin: 0 } }, '模型比价'),
          h('small', { style: { flex: 1 } }, '人民币 / 万 Token · 分组倍率已计入'),
          btn(
            '刷新价格',
            () => sites.forEach(load),
            sites.some((s) => s.busy),
          ),
        ),
        h(
          'form',
          { onSubmit: add },
          h('input', {
            required: true,
            value: url,
            placeholder: '输入官网域名，仅查询公开价目',
            onChange: (e) => {
              setMessage('');
              setUrl(e.target.value);
            },
          }),
          h('button', null, '添加并查价'),
        ),
        message && h('p', { role: 'alert' }, message),
        h(
          'details',
          { open: true },
          h('summary', { style: { cursor: 'pointer' } }, `站点与充值换算 · ${sites.length} 站`),
          h(
            'small',
            null,
            '左边填实际支付的人民币，右边按标注币种填到账金额。设置仅保存在本机。未填时只显示原价，不参与人民币排序。',
          ),
          sites.map((s) =>
            h(
              'article',
              { key: s.key },
              h(
                'div',
                { style: { minWidth: 170, flex: 1 } },
                h('b', null, s.name),
                h('br'),
                h(
                  'small',
                  null,
                  `${s.kind || '自动识别'} · ${s.id == null ? '公开' : '余额站点'} · ${s.origin}`,
                ),
              ),
              '实付人民币 ¥',
              rateInput(s, 0),
              s.currency === 'CNY'
                ? '→ 钱包到账 ¥'
                : s.currency === 'USD'
                  ? '→ 钱包到账 $'
                  : s.currency
                    ? '→ 接口额度 $'
                    : '→ 钱包到账',
              rateInput(s, 1),
              h(
                'small',
                { style: { flex: 1, minWidth: 140 } },
                s.busy
                  ? '查询中…'
                  : s.error ||
                      (s.currency === 'CNY' && !s.walletScale
                        ? '缺少人民币显示系数'
                        : `${s.rows?.length || 0} 条报价 ${s.at ? new Date(s.at).toLocaleTimeString() : ''}`),
              ),
              btn('刷新', () => load(s), s.busy),
              s.id == null && btn('移除', () => remove(s)),
            ),
          ),
        ),
        h(
          'nav',
          null,
          h(
            'button',
            { type: 'button', 'aria-pressed': !onlyStars, onClick: () => switchView(false) },
            '全部模型',
          ),
          h(
            'button',
            { type: 'button', 'aria-pressed': onlyStars, onClick: () => switchView(true) },
            `★ 收藏夹 (${stars.size})`,
          ),
          h('small', { role: 'status' }, saveState),
          saveState.startsWith('未保存') && btn('重试保存', () => save(prefs)),
          legacy.length > 0 &&
            h(
              'div',
              { style: { flexBasis: '100%' } },
              '旧收藏待选：点击模型名，再点具体报价的 ☆。',
              legacy.map((model) =>
                h(
                  'span',
                  { key: model },
                  btn(model, () => {
                    switchView(false);
                    setLength('');
                    setSearch(model);
                  }),
                  btn('移除提示', () => toggleStar(model)),
                ),
              ),
            ),
          onlyStars &&
            stars.size > 0 &&
            h(
              'div',
              { style: { flexBasis: '100%' } },
              Array.from(stars, (key) =>
                h(
                  'button',
                  {
                    key,
                    type: 'button',
                    title: '取消收藏 ' + offerLabel(key),
                    onClick: () => toggleStar(key),
                  },
                  offerLabel(key) + ' ×',
                ),
              ),
            ),
        ),
        h(
          'nav',
          null,
          h('input', {
            type: 'search',
            placeholder: '搜索模型、站点或分组',
            value: search,
            onChange: (e) => {
              setSearch(e.target.value);
              setLimit(pageSize);
            },
          }),
          h('input', {
            type: 'number',
            min: 0,
            placeholder: '输入长度（Token）',
            value: length,
            onChange: (e) => setLength(e.target.value),
          }),
          h(
            'select',
            { 'aria-label': '同模型排序', value: metric, onChange: (e) => setMetric(e.target.value) },
            Object.entries({
              input: '输入价',
              output: '输出价',
              read: '缓存读',
              write: '缓存写',
              mix: '90% 输入 + 10% 输出',
            }).map(([k, v]) => h('option', { key: k, value: k }, v)),
          ),
          h(
            'small',
            null,
            `${rows.length} 条 · ${length === '' ? '同模型按区间分别排序，填入长度可跨档比价' : '同模型低价优先'}`,
          ),
        ),
        h(
          'div',
          { style: { overflow: 'auto', maxHeight: '84vh' } },
          h(
            'table',
            null,
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                [
                  '收藏',
                  '模型 / 输入区间',
                  '站点',
                  '分组 × 倍率',
                  '输入',
                  '输出',
                  '缓存读',
                  '缓存写',
                  '排序价',
                  '说明',
                ].map((k) => h('th', { key: k }, k)),
              ),
            ),
            h(
              'tbody',
              null,
              rows
                .slice(0, limit)
                .map(({ site: s, row: r, values, score }, i) =>
                  h(
                    'tr',
                    { key: i },
                    h(
                      'td',
                      null,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'up-star',
                          'aria-pressed': stars.has(offerKey(s, r)),
                          'aria-label':
                            (stars.has(offerKey(s, r)) ? '取消收藏 ' : '收藏 ') + offerLabel(offerKey(s, r)),
                          title: '只收藏这条报价',
                          onClick: () => toggleStar(offerKey(s, r), r.model),
                        },
                        stars.has(offerKey(s, r)) ? '★' : '☆',
                      ),
                    ),
                    h(
                      'td',
                      null,
                      h('b', null, r.model),
                      h('br'),
                      h(
                        'small',
                        null,
                        r.min == null && r.max == null ? '未分档' : `${r.min ?? 0} – ${r.max ?? '∞'}`,
                      ),
                    ),
                    h('td', null, s.name, h('br'), h('small', null, r.source)),
                    h('td', null, `${r.group} × ${r.ratio ?? '—'}`),
                    ...values.map((v, j) => h('td', { key: j }, fmt(v))),
                    h('td', null, h('strong', null, fmt(score))),
                    h(
                      'td',
                      null,
                      r.note,
                      h('br'),
                      h(
                        'small',
                        null,
                        `站内 ${walletSymbol(s)}/百万 · 入 ${r.input ?? '—'} / 出 ${r.output ?? '—'}`,
                      ),
                    ),
                  ),
                ),
            ),
          ),
        ),
        !rows.length &&
          h(
            'p',
            null,
            onlyStars && !stars.size
              ? '收藏夹为空。去「全部模型」点击 ☆，只收藏所选站点、分组和输入区间的报价。'
              : sites.some((s) => s.busy)
                ? '正在读取站点价目…'
                : '暂无匹配报价，请检查站点状态或筛选条件。',
          ),
        rows.length > limit &&
          btn(`再显示 ${Math.min(pageSize, rows.length - limit)} 条`, () => setLimit(limit + pageSize)),
      );
    }

    /* ---------------------------------------------------------- registration */

    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          ctx.effect(() => {
            ensureStyle();
            return () => {
              try {
                const el = document.querySelector(`style[data-plugin="${STYLE_ID}"]`);
                if (el && el.parentNode) el.parentNode.removeChild(el);
              } catch (err) {
                console.error('[usage-panel] style cleanup failed', err);
              }
            };
          });

          ctx.slots.inject('settings.launcher', () => installBalance(ctx.slots));

          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({ name: 'sidebar.panellist', id: priceId, order: 8, label: '模型比价' }, PriceIcon),
          );
          ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: priceId }, PricesPage));
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              { name: 'settings.section', id: 'usage-panel', order: 55, label: 'Usage 面板' },
              SettingsPage,
            ),
          );
        } catch (err) {
          console.error('[usage-panel] apply failed', err);
        }
      },
    };
  },
});
