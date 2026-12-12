/**
 * Sidebar UI of the dsh-usage-panel plugin.
 *
 * Client slots:
 *  - sidebar.panellist + main -> price comparison and saved offers
 *  - shell.overlay  -> the always-on usage block at the sidebar foot (fixed position)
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
.up-layer { pointer-events: none; }
.up-anchor {
  position: fixed; left: var(--up-x, 9px); bottom: var(--up-bottom, 96px);
  width: var(--up-w, 214px); z-index: 30;
  pointer-events: auto; font-size: 11px; line-height: 15px;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
}
.up-block {
  position: relative;
  background: var(--up-plate, var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base)));
  border: 0; padding: 2px 0;
  cursor: default; outline: none;
  transition: background-color .18s ease;
}
.up-anchor::before {
  content: ''; position: absolute; left: 0; right: 0; bottom: 100%; height: 18px;
  background: linear-gradient(to bottom, transparent, var(--up-plate, var(--dsw-specific-sidebar-fill, var(--dsw-alias-base))));
  pointer-events: none;
}
/* Embedded mode: the card is moved into the sidebar's own chip stack, so it is
   laid out by the host instead of floating above it. Nothing can be painted
   underneath it any more, which is what the overlay could never guarantee. */
/* Slot mode: the card still floats (the host's chip stack is not ours to fill
   with a React node), but a spacer inside that footer reserves exactly its
   height, so the chips are laid out below it instead of under it. No border:
   it has to read like the neighbouring chips, not like a panel on top of them. */
.up-anchor.is-slotted::before { display: none; }
.up-anchor.is-detached { visibility: hidden; pointer-events: none; }
.up-anchor.is-slotted .up-block { border: 0; border-radius: 6px; }
/* Text inset is matched to the neighbouring chip's own glyph box, measured at
   runtime, so the card's first character lines up with the 记忆 label instead
   of the column edge. */
.up-anchor.is-slotted .up-face,
.up-anchor.is-slotted .up-foot {
  padding-left: var(--up-pad, 9px);
  padding-right: var(--up-pad, 9px);
}
.up-anchor.is-embedded {  position: static; left: auto; bottom: auto;
  width: 100%; max-width: none; z-index: auto;
  margin: 0 0 4px;
}
.up-anchor.is-embedded::before { display: none; }
.up-anchor.is-embedded .up-block {
  border-radius: 7px;
  padding: 1px 0;
  background: transparent;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-label-secondary) 15%, transparent);
}
.up-anchor.is-embedded .up-face { padding: 4px 8px 2px; }
.up-anchor.is-embedded .up-foot { padding: 0 8px 4px; }
.up-block.is-error .up-balance { color: var(--dsw-alias-label-secondary); }
.up-face {
  display: flex; align-items: center; justify-content: space-between;
  gap: 6px; padding: 6px 9px 5px; min-width: 0;
}
.up-who { display: flex; align-items: center; gap: 4px; min-width: 0; flex: 0 1 auto; }
.up-badge {
  flex: none; font-size: 10px; line-height: 13px; font-weight: 600; letter-spacing: .04em;
  padding: 0 3px; border-radius: 3px;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 12%, transparent);
}
.up-badge.is-peak {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 86%, var(--dsw-alias-label-primary));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, transparent);
}
.up-badge.is-off {
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 82%, var(--dsw-alias-label-primary));
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 15%, transparent);
}
.up-name {
  font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; min-width: 0;
}
.up-flag {
  flex: none; font-size: 11px; line-height: 13px; padding: 0 3px; border-radius: 3px;
  color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
}
.up-figures { display: flex; align-items: baseline; gap: 6px; flex: none; }
.up-balance {
  font-size: 15px; line-height: 20px; font-weight: 500; letter-spacing: -.01em;
  font-variant-numeric: tabular-nums;
}
.up-spent { font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.up-spent b { color: var(--dsw-alias-label-primary); font-weight: 500; }
.up-foot {
  display: flex; align-items: center; gap: 6px; padding: 0 8px 5px 9px; min-width: 0;
}
.up-dots { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.up-dots button { width: 20px; height: 16px; display: inline-flex; align-items: center; justify-content: center; border: 0; padding: 0; border-radius: 3px; background: none; cursor: pointer; }
.up-dots button::after { content: ''; width: 14px; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l2); }
.up-dots button.on::after, .up-dots button:hover::after, .up-dots button:focus-visible::after { background: var(--dsw-alias-brand-primary); }
.up-dots button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.up-when {
  font: inherit; font-size: 11px; line-height: 14px; color: var(--dsw-alias-label-secondary);
  flex: none; background: none; border: 0; padding: 0; cursor: pointer;
}
.up-when:hover { color: var(--dsw-alias-brand-primary); text-decoration: underline; }
.up-when:disabled { cursor: default; text-decoration: none; }
.up-spacer { flex: 1 1 auto; }
.up-btn {
  font: inherit; font-size: 11px; line-height: 14px; padding: 0; border: 0; background: none;
  color: var(--dsw-alias-label-secondary); cursor: pointer; flex: none; text-decoration: none;
}
.up-btn:hover { color: var(--dsw-alias-brand-primary); }
.up-anchor:hover .up-when, .up-anchor:focus-within .up-when { display: none; }

.up-pop {
  position: absolute; left: calc(100% + 12px); bottom: 0; width: 210px;
  background: var(--dsw-alias-bg-overlay); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px; padding: 8px 10px 7px; z-index: 31;
  box-shadow: 0 8px 24px rgba(16,24,40,.12);
  display: none;
}
.up-anchor:hover .up-pop, .up-anchor:focus-within .up-pop { display: block; }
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
        'div',
        { className: 'up-pop' },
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

    /* The card's own 「设置」 button opens a panel this plugin owns outright.
       The host settings dialog is shell chrome with no public "open" call, so
       reaching it meant clicking a DOM node whose label and structure belong to
       someone else — it broke as soon as the trigger row changed. */
    let openOverlay = null;

    function UsageBlock(props) {
      const { state, error, refresh, refreshing } = useUsage();
      const [index, setIndex] = useState(0);
      const [settingsOpen, setSettingsOpen] = useState(false);
      /* Hovering opens the detail popup, so the rotation has to stop while the
         pointer (or keyboard focus) is on the block — otherwise the popup would
         swap sites underneath the reader. */
      const [paused, setPaused] = useState(false);

      useEffect(() => {
        ensureStyle();
        measureSidebar();
        // The session list mounts after this overlay, so the first pass can
        // measure a column whose scroll box does not exist yet; retry after it
        // settles, otherwise the card keeps covering the last rows.
        const settleA = setTimeout(measureSidebar, 260);
        const settleB = setTimeout(measureSidebar, 1500);
        // Theme switches and window resizes move the block and change the colours
        // behind it, so geometry is re-measured instead of assumed stable.
        let frame = 0;
        const resample = () => {
          if (frame) return;
          frame = window.requestAnimationFrame(() => {
            frame = 0;
            measureSidebar();
          });
        };
        const observer =
          typeof MutationObserver === 'function' ? new MutationObserver(resample) : null;
        if (observer) {
          observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['style', 'class', 'data-theme', 'data-color-scheme'],
          });
          if (document.body) {
            observer.observe(document.body, {
              attributes: true,
              attributeFilter: ['style', 'class'],
            });
          }
        }
        const scheme =
          typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
        if (scheme && scheme.addEventListener) scheme.addEventListener('change', resample);

        window.addEventListener('resize', resample, { passive: true });
        /* A window resize is not the only thing that moves the sidebar: the
         * UI scale setting and the sidebar drag handle change its width with no
         * resize event at all. Watching the sidebar's own box (and the root, for
         * scale changes) is what turns those into a re-measure. */
        let boxObserver = null;
        if (typeof ResizeObserver === 'function') {
          boxObserver = new ResizeObserver(resample);
          try {
            /* Only the root: observing body would fire on every streaming
             * message as the conversation column grows. The sidebar's own width
             * change is caught by the drift check below instead. */
            boxObserver.observe(document.documentElement);
          } catch (err) {
            console.error('[usage-panel] resize observe failed', err);
          }
        }
        /* Keep the card glued to its reserved slot.
         *
         * One-shot measurement is not enough: the footer re-lays out for a few
         * frames after the spacer is inserted (and again on every UI-scale or
         * rail-width change), so a bottom offset captured mid-flight leaves the
         * card a dozen pixels off — visible as overlap with whatever sits below.
         * Copying the slot's rectangle on a short tick makes the card follow the
         * slot instead of a snapshot of where the slot used to be. */
        let syncTick = 0;
        let lastColumnWidth = 0;
        const keep = setInterval(() => {
          syncTick += 1;
          const anchor = document.querySelector('.up-anchor');
          const slotted = Boolean(anchor && anchor.classList.contains('is-slotted'));
          if (slotted && slotEl && slotEl.isConnected) {
            const rect = slotEl.getBoundingClientRect();
            if (rect.height > 0) {
              const bottom = Math.max(4, Math.round(window.innerHeight - rect.bottom));
              document.documentElement.style.setProperty('--up-bottom', `${bottom}px`);
              /* Width and left come from the sidebar column, never from the
               * spacer's own box: in fullscreen the footer container can span
               * the whole window, and copying its width stretched the card over
               * the composer. Only the vertical offset is the spacer's job. */
              if (boxGeom) {
                const width = Math.max(160, Math.min(boxGeom.width, Math.round(rect.width) || boxGeom.width));
                document.documentElement.style.setProperty('--up-w', `${width}px`);
                document.documentElement.style.setProperty('--up-x', `${boxGeom.left}px`);
              }
              anchor.classList.remove('is-detached');
            }
          } else if (anchor) {
            /* No slot: rather than float at a guessed offset (which lands on the
             * composer at some window sizes), hide until placement is possible
             * again. */
            anchor.classList.add('is-detached');
          }
          if (syncTick % 5 !== 0) return;
          const stale = !slotEl || !slotEl.isConnected;
          const drifted =
            slotted &&
            slotEl &&
            Math.abs(
              (document.querySelector('.up-block')?.getBoundingClientRect().height || 0) -
                slotEl.getBoundingClientRect().height,
            ) > 2;
          const column = sidebarEl ? sidebarEl.getBoundingClientRect().width : 0;
          const resized = lastColumnWidth > 0 && Math.abs(column - lastColumnWidth) > 2;
          /* Hidden because the column collapsed, or because no slot was found:
           * as soon as the column is wide enough, try to place the card again. */
          const hidden = anchor && anchor.classList.contains('is-detached');
          const canRecover = hidden && (column === 0 || column >= MIN_CARD_WIDTH);
          if (stale || drifted || resized || canRecover) measureSidebar();
          lastColumnWidth = column;
        }, 200);
        return () => {
          clearInterval(keep);
          if (boxObserver) boxObserver.disconnect();
          clearTimeout(settleA);
          clearTimeout(settleB);
          if (frame) window.cancelAnimationFrame(frame);
          if (observer) observer.disconnect();
          if (scheme && scheme.removeEventListener) scheme.removeEventListener('change', resample);
          window.removeEventListener('resize', resample);
          dropSlot();
        };
      }, []);

      /* Every shown site takes a turn, including one that has no key yet: the
         card is the only place that tells the user which sites exist, so
         hiding the unconfigured one would make "no data" look like a bug. */
      const providers = state ? state.providers.filter((p) => p.show) : [];

      useEffect(() => {
        if (providers.length <= 1 || paused) return undefined;
        const id = setInterval(() => setIndex((i) => (i + 1) % providers.length), 20000);
        return () => clearInterval(id);
      }, [providers.length, paused]);

      useEffect(() => {
        openOverlay = () => setSettingsOpen(true);
        return () => {
          openOverlay = null;
        };
      }, []);

      if (!state) {
        if (!error) return null;
        return h(
          'div',
          { className: 'up-layer' },
          h(
            'div',
            { className: 'up-anchor' },
            h(
              'div',
              { className: 'up-block is-error' },
              h(
                'div',
                { className: 'up-face' },
                h('div', { className: 'up-who' }, h('span', { className: 'up-name' }, 'Usage')),
                h('div', { className: 'up-figures' }, h('span', { className: 'up-balance' }, '—')),
              ),
              h(
                'div',
                { className: 'up-foot' },
                h('span', { className: 'up-when' }, error),
                h('span', { className: 'up-spacer' }),
                h('button', { className: 'up-btn', type: 'button', onClick: refresh }, '重试'),
              ),
            ),
          ),
        );
      }

      if (!providers.length) {
        return h(
          'div',
          { className: 'up-layer' },
          h(
            'div',
            { className: 'up-anchor' },
            h(
              'div',
              { className: 'up-block is-empty' },
              h(
                'div',
                { className: 'up-face' },
                h('div', { className: 'up-who' }, h('span', { className: 'up-name' }, 'API 用量')),
                h('div', { className: 'up-figures' }, h('span', { className: 'up-balance' }, '未配置')),
              ),
              h(
                'div',
                { className: 'up-foot' },
                h('span', { className: 'up-when' }, '填入密钥后显示余额'),
                h('span', { className: 'up-spacer' }),
                h(
                  'button',
                  {
                    className: 'up-btn',
                    type: 'button',
                    onClick: (event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openSettings();
                    },
                  },
                  '去设置',
                ),
              ),
            ),
          ),
          settingsOpen ? h(SettingsOverlay, { onClose: () => setSettingsOpen(false) }) : null,
        );
      }

      const current = providers[index % providers.length];
      /* Peak pricing is a DeepSeek-official concept: a reseller bills its own
         rates, so the warm mask, the dot and the price hint must not leak onto
         a new-api site even when the wall clock says it is peak time. */
      const isOfficial = current.kind === 'official';
      const isPeak = isOfficial && Boolean(state.peak && state.peak.window === 'peak');
      const failed = current.status === 'error' || current.status === 'unconfigured';
      /* Retrying an unconfigured site cannot succeed — it needs a key, so that
         state sends the user to the settings page instead. */
      const needsSetup = current.status === 'unconfigured' || current.configured === false;
      const flag = statusLine(current);
      const classes = ['up-block', failed ? 'is-error' : ''].filter(Boolean).join(' ');

      return h(
        'div',
        { className: 'up-layer' },
        h(
          'div',
          {
            className: 'up-anchor',
            tabIndex: 0,
            'aria-label': '各平台余额与今日消耗',
            onMouseEnter: () => setPaused(true),
            onMouseLeave: () => setPaused(false),
            onFocus: () => setPaused(true),
            onBlur: () => setPaused(false),
          },
          h(
            'div',
            { className: classes },
            h(
              'div',
              { className: 'up-face' },
              h(
                'div',
                { className: 'up-who' },
                h('span', { className: 'up-name', title: current.name }, current.shortName || current.name),
                isOfficial
                  ? h(
                      'span',
                      {
                        className: `up-badge ${isPeak ? 'is-peak' : 'is-off'}`,
                        title: isPeak ? '高峰时段，单价为空闲的 2 倍' : '空闲时段，单价为高峰的一半',
                      },
                      isPeak ? '峰' : '闲',
                    )
                  : null,
                flag ? h('span', { className: 'up-flag' }, flag) : null,
              ),
              h(
                'div',
                { className: 'up-figures' },
                h('span', { className: 'up-balance' }, failed ? '—' : money(current.balance, current.symbol)),
                h(
                  'span',
                  { className: 'up-spent' },
                  '今日 ',
                  h('b', null, failed ? '—' : money(current.spentToday, current.symbol)),
                ),
              ),
            ),
            h(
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
                    if (needsSetup) openSettings();
                    else if (failed) refresh();
                    else openSettings();
                  },
                },
                needsSetup ? '去设置' : failed ? '重试' : '设置',
              ),
            ),
          ),
          h(UsagePop, { provider: current, peak: state.peak || { window: 'offpeak' }, state }),
          settingsOpen ? h(SettingsOverlay, { onClose: () => setSettingsOpen(false) }) : null,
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

    /* --------------------------------------------------------- layout probe */

    /**
     * The block lives in the frame-wide overlay layer, so its column has to be
     * measured from the sidebar: the leftmost element that spans the viewport
     * height and looks like a rail. Falls back to the desktop frame's published
     * width, then to the CSS defaults.
     */
    let sidebarEl = null;
    let reserved = null;

    /**
     * Keeps the sidebar's own scroll area clear of the block. The overlay layer
     * floats above every column, so without this the block sits on top of the
     * conversation rows and swallows their clicks.
     */
    function restoreReserved() {
      if (!reserved) return;
      const { el, original } = reserved;
      try {
        if (original && typeof original === 'object') {
          el.style.paddingBottom = original.paddingBottom || '';
          el.style.scrollPaddingBottom = original.scrollPaddingBottom || '';
          el.style.marginBottom = original.marginBottom || '';
        } else {
          el.style.paddingBottom = original || '';
        }
      } catch (err) {
        console.error('[usage-panel] cannot restore sidebar list', err);
      }
      reserved = null;
    }

    function reserveScrollSpace(column, height) {
      try {
        if (!column) return;
        const columnWidth = column.getBoundingClientRect().width || 0;
        const candidates = [];
        const all = [column, ...column.querySelectorAll('*')];
        for (const el of all) {
          if (el.closest && el.closest('.up-anchor')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < columnWidth * 0.5) continue;
          const style = getComputedStyle(el);
          const oy = String(style.overflowY || '');
          if (!/auto|scroll|overlay/.test(oy)) continue;
          const ch = el.clientHeight;
          const sh = el.scrollHeight;
          if (ch < 160) continue;
          candidates.push({ el, ch, delta: sh - ch });
        }
        if (!candidates.length) return;
        // The genuinely scrollable list is the one hiding the most content.
        candidates.sort((a, b) => b.delta - a.delta || b.ch - a.ch);
        const target = candidates[0].el;
        if (reserved && reserved.el === target && reserved.height === height) return;
        restoreReserved();
        reserved = {
          el: target,
          height,
          original: {
            paddingBottom: target.style.paddingBottom,
            scrollPaddingBottom: target.style.scrollPaddingBottom,
            marginBottom: target.style.marginBottom,
          },
        };
        // Shrink the scroll box itself so no row ever paints under the block;
        // the padding is only breathing room at the very end of the list.
        target.style.marginBottom = `${Math.round(height)}px`;
        target.style.paddingBottom = '4px';
        target.style.scrollPaddingBottom = '4px';
      } catch (err) {
        console.error('[usage-panel] cannot reserve sidebar space', err);
      }
    }

    /**
     * Locates the sidebar column by probing near the left edge and walking up
     * until an ancestor is tall, narrow and anchored to the left. Several probe
     * points are tried because the shell insets the frame and the column's own
     * left edge is not at x = 0.
     */
    /**
     * Top edge of the sidebar's footer stack (the `记忆` label and the account
     * chip below it). Found by its own label text rather than by class name,
     * because the column's internals are not part of any public contract.
     */
    function findFooterTop(column) {
      if (!column || typeof column.querySelectorAll !== 'function') return null;
      const viewportH = window.innerHeight;
      const labels = ['记忆', 'Memory', 'Memories'];
      let top = null;
      for (const el of column.querySelectorAll('*')) {
        if (el.children.length > 0) continue;
        const text = (el.textContent || '').trim();
        if (!labels.includes(text)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) continue;
        if (rect.top < viewportH * 0.5 || rect.top > viewportH) continue;
        if (top === null || rect.top < top) top = rect.top;
      }
      return top;
    }

    /* ---------------------------------------------------- chip stack slot */

    /**
     * The sidebar's foot is a stack of chips: `记忆` from the auto-memory
     * plugin, the import entry, the account row, and whatever else a plugin
     * registers. This block used to float above them, anchored on the `记忆`
     * label alone — so every chip above that label sat underneath the card and
     * could not be clicked.
     *
     * The fix is to stop guessing an anchor and reserve real space instead:
     * find the container the chips live in, insert a zero-content spacer as its
     * first child, and park the card exactly on that spacer. The stack is then
     * pushed down by the card's own height, so nothing can be painted under it.
     *
     * The host owns that container, so every step is defensive: no container or
     * no chip means the caller falls back to the old anchor.
     */

    /** Chip labels used to locate the stack. They are never rendered. */
    const STACK_LABELS = ['记忆', 'Memory', 'Memories'];

    /* Below this width the sidebar is a rail (~56px) rather than a column.
     * Two lines of text cannot fit, and shrinking the card to that width only
     * garbles it, so it is hidden until the column is wide again. */
    const MIN_CARD_WIDTH = 150;

    /** Spacer reserved inside the chip stack (null = not embedded). */
    let slotEl = null;

    /* The box the card should occupy, measured from the sidebar column. The
     * spacer may be wider than that (a full-width footer container), so width
     * and left are kept here and reused by the sync loop. */
    let boxGeom = null;

    function chipLabelNodes(column) {
      const scope = column || document.body;
      if (!scope || typeof scope.querySelectorAll !== 'function') return [];
      const out = [];
      for (const el of scope.querySelectorAll('*')) {
        if (el.children.length > 0) continue;
        const text = (el.textContent || '').trim();
        if (!STACK_LABELS.includes(text)) continue;
        out.push(el);
      }
      return out;
    }

    function chipsOf(host) {
      if (!host) return [];
      return Array.from(host.children).filter(
        (child) => child !== slotEl && !(child.classList && child.classList.contains('up-anchor')),
      );
    }

    /**
     * Is this element the container that stacks the chips?
     *
     * A container qualifies when it spans the column, is short (a footer, not
     * the whole sidebar), holds few children, and at least one of them is a
     * card-wide row rather than a square icon.
     */
    function scoreStack(el, columnWidth, viewportH) {
      const rect = el.getBoundingClientRect();
      if (rect.width < columnWidth * 0.55 || rect.width > columnWidth * 1.2) return null;
      if (rect.height > viewportH * 0.6) return null;
      const chips = chipsOf(el);
      if (chips.length === 0 || chips.length > 8) return null;
      const cardish = chips.filter((child) => {
        const r = child.getBoundingClientRect();
        return r.height >= 14 && r.width >= rect.width * 0.5;
      });
      if (cardish.length === 0) return null;
      const tops = cardish.map((child) => Math.round(child.getBoundingClientRect().top));
      return { el, chips, cardish, vertical: new Set(tops).size > 1, rect };
    }

    /**
     * Walks up from a chip label to the first container that stacks chips.
     * The nearest qualifying ancestor wins, so a footer column is preferred
     * over the whole sidebar column (which is rejected for being tall).
     */
    /**
     * Chips in the left column's lower half.
     *
     * The scoped lookup only works while the footer sits inside the element the
     * probe picked as "the sidebar". A host upgrade can split that column into
     * several subtrees (2.0.24 turns it into a session-tree region plus a
     * footer rendered elsewhere), and the scoped lookup then finds nothing at
     * all. Falling back to a document-wide sweep restricted to the left band and
     * the lower half keeps this working whichever subtree the footer lives in.
     */
    function labelsInLeftBand() {
      const vh = window.innerHeight;
      return chipLabelNodes(null).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.left < 360 && rect.top > vh * 0.4 && rect.width >= 4 && rect.height >= 4;
      });
    }

    function labelsAnywhere(column) {
      const scoped = chipLabelNodes(column);
      if (scoped.length > 0) return scoped;
      return labelsInLeftBand();
    }

    function findChipStack(column) {
      const labels = labelsAnywhere(column);
      if (!labels.length) return { hit: null, why: 'no-chip-label' };
      const columnWidth = (column || document.documentElement).getBoundingClientRect().width || 280;
      const viewportH = window.innerHeight;
      for (const label of labels) {
        let node = label.parentElement;
        for (let depth = 0; node && depth < 8; depth += 1) {
          if (node === document.body || node === document.documentElement) break;
          const scored = scoreStack(node, columnWidth, viewportH);
          if (scored) return { hit: scored, why: 'ok' };
          node = node.parentElement;
        }
      }
      return { hit: null, why: 'no-stack-container' };
    }

    /**
     * Finds the account row at the very bottom of the column (avatar plus user
     * name). It is the most stable anchor the sidebar offers: it is always the
     * last thing in the column, so chips plugins add later push in ABOVE it and
     * this card keeps its place.
     *
     * Identified by shape, not by text or class: a short full-width row in the
     * lower quarter of the column that contains a round image (the avatar).
     */
    function findAccountRow(column, columnWidth) {
      const viewportH = window.innerHeight;
      /**
       * Scans one scope for a short full-width row holding an avatar. Used twice:
       * first inside the probed sidebar element, then — when the host split the
       * footer into a different subtree — across the document's left band.
       */
      const scan = (scope, minLeft, maxRight) => {
        if (!scope || typeof scope.querySelectorAll !== 'function') return null;
        let found = null;
        for (const el of scope.querySelectorAll('*')) {
          if (el.closest && el.closest('.up-anchor')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.height < 24 || rect.height > 72) continue;
          if (rect.width < columnWidth * 0.6) continue;
          if (rect.top < viewportH * 0.7) continue;
          /* It has to be on screen. The document-wide pass used to accept any
           * wide row holding an avatar, which in a long conversation matched a
           * message row a thousand pixels below the fold — the spacer then went
           * into the transcript and the card floated at the viewport bottom. */
          if (rect.top > viewportH - 8) continue;
          if (rect.bottom < 0) continue;
          if (minLeft !== undefined && rect.left < minLeft) continue;
          if (maxRight !== undefined && rect.left > maxRight) continue;
          if (maxRight !== undefined && rect.right > maxRight + 60) continue;
          const hasAvatar =
            el.querySelector('img, [class*="avatar" i], [role="img"]') !== null ||
            /* Fallback for a CSS-only avatar: a small square with a round radius. */
            Array.from(el.querySelectorAll('*')).some((node) => {
              const r = node.getBoundingClientRect();
              if (r.width < 16 || r.width > 40) return false;
              if (Math.abs(r.width - r.height) > 6) return false;
              const radius = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0;
              return radius >= r.width * 0.35;
            });
          if (!hasAvatar) continue;
          if (found === null || rect.top > found.rect.top) found = { el, rect };
        }
        return found;
      };
      const scoped = column ? scan(column) : null;
      if (scoped) return scoped;
      return scan(document.body, 0, 360);
    }

    /** Inserts the spacer directly before `ref`, keeping its parent's order. */
    function ensureSlotBefore(ref) {
      if (!ref || !ref.parentElement) return null;
      if (!slotEl) {
        slotEl = document.createElement('div');
        slotEl.className = 'up-slot';
        slotEl.setAttribute('aria-hidden', 'true');
        slotEl.style.cssText =
          'flex:none;width:100%;height:0;margin:0;padding:0;pointer-events:none;';
      }
      if (slotEl.parentElement === ref.parentElement && slotEl.nextElementSibling === ref) return slotEl;
      try {
        ref.parentElement.insertBefore(slotEl, ref);
      } catch {
        return null;
      }
      return slotEl;
    }

    /** Inserts (or re-attaches) the spacer as the stack's first child. */
    function ensureSlot(host) {
      if (!host) return null;
      if (slotEl && slotEl.parentElement === host) return slotEl;
      if (!slotEl) {
        slotEl = document.createElement('div');
        slotEl.className = 'up-slot';
        slotEl.setAttribute('aria-hidden', 'true');
        slotEl.style.cssText = 'flex:none;width:100%;height:0;margin:0;padding:0;pointer-events:none;';
      }
      try {
        host.insertBefore(slotEl, host.firstElementChild || null);
      } catch {
        return null;
      }
      return slotEl;
    }

    function dropSlot() {
      if (slotEl && slotEl.parentElement) slotEl.parentElement.removeChild(slotEl);
    }

    /**
     * Resolves the colour the sidebar actually paints behind the block.
     *
     * Themes may define `--dsw-specific-sidebar-fill` as a translucent tint, in
     * which case an opaque plate built from that token would let the list rows
     * bleed through again. The nearest ancestor that paints an opaque background
     * is the honest answer, whatever theme is loaded.
     */
    function measureSidebar() {
      try {
        if (typeof document === 'undefined' || !document.documentElement) return null;
        const root = document.documentElement;
        const viewportH = window.innerHeight;
        const xs = [4, 10, 18, 26, 34];
        const ys = [0.3, 0.5, 0.7].map((f) => Math.round(viewportH * f));
        const nearby = (el) => !el.closest || !el.closest('.up-anchor');
        let hit = null;

        outer: for (const y of ys) {
          for (const x of xs) {
            let el = document.elementFromPoint(x, y);
            while (el && el !== document.body && el !== root) {
              if (nearby(el)) {
                const rect = el.getBoundingClientRect();
                if (
                  rect.left <= 44 &&
                  rect.width >= 140 &&
                  rect.width <= 480 &&
                  rect.height >= viewportH * 0.5
                ) {
                  sidebarEl = el;
                  hit = {
                    left: Math.round(rect.left),
                    width: Math.round(rect.width),
                    height: Math.round(rect.height),
                  };
                  break outer;
                }
              }
              el = el.parentElement;
            }
          }
        }

        if (!hit) {
          const published = parseFloat(
            getComputedStyle(root).getPropertyValue('--dsh-windows-sidebar-width'),
          );
          if (Number.isFinite(published) && published >= 140 && published <= 480) {
            hit = { left: 0, width: Math.round(published), height: viewportH };
          }
        }

        if (!hit) return;

        // Narrower than the column and centred in it, so the block reads as a
        // card sitting in the rail rather than a full-width list row.
        const blockW = Math.max(180, Math.min(238, Math.round(hit.width - 28)));
        root.style.setProperty('--up-w', `${blockW}px`);
        root.style.setProperty('--up-x', `${Math.round(hit.left + (hit.width - blockW) / 2)}px`);

        // The plate is the theme's own sidebar token: it already resolves per
        // colour scheme, so sampling the DOM only ever second-guessed it. Clear
        // any leftover override from an older run.
        root.style.removeProperty('--up-plate');

        const blockEl = document.querySelector('.up-block');
        const blockH = blockEl ? Math.round(blockEl.getBoundingClientRect().height) : 0;
        const anchorEl = document.querySelector('.up-anchor');

        /* Preferred placement: reserve a slot in the host's own footer, directly
         * above the account row (avatar + user name). That row is the last thing
         * in the column, so chips added by other plugins land ABOVE this card
         * instead of pushing it around — the position stays put. */
        const columnWidth = Math.max(160, Math.round(hit.width));
        const account = findAccountRow(sidebarEl, columnWidth);
        const stack = findChipStack(sidebarEl);
        let slot = null;
        if (account) {
          slot = ensureSlotBefore(account.el);
        }
        if (!slot && stack.hit) {
          slot = ensureSlot(stack.hit.el);
        }
        if (slot && slot.parentElement) {
          /* A hidden card (is-detached) still needs to be measured, otherwise
           * placement can never recover: no height -> no spacer -> stays hidden. */
          const cardH = blockH > 0 ? blockH : 54;
          /* Two passes, because the card's height depends on its own width.
           * After a UI scale-down the first pass sets a narrower width, the
           * text wraps, the card grows taller — but the spacer was sized from
           * the pre-wrap height, so the card overflowed the row above it.
           * Pass 1 applies width/padding, pass 2 measures the wrapped card and
           * sizes the spacer to that. */
          slot.style.height = `${cardH}px`;
          const anchorNode = account ? account.el : stack.hit ? stack.hit.el : null;
          const anchorRect = anchorNode ? anchorNode.getBoundingClientRect() : null;
          const boxLeft = anchorRect && anchorRect.width >= 100 ? anchorRect.left : hit.left;
          const boxWidth =
            anchorRect && anchorRect.width >= 100 ? anchorRect.width : columnWidth;

          /* Rail mode (UI scale-down / sidebar collapsed): the column is ~56px,
           * the two-line card cannot fit, and squeezing it there only garbles
           * the text. Hide it instead, and let the sync loop bring it back when
           * the column is wide enough again. */
          if (boxWidth < MIN_CARD_WIDTH) {
            dropSlot();
            if (anchorEl) anchorEl.classList.add('is-detached');
            restoreReserved();
            return;
          }
          boxGeom = { left: Math.round(boxLeft), width: Math.round(boxWidth) };
          root.style.setProperty('--up-w', `${Math.round(boxWidth)}px`);
          root.style.setProperty('--up-x', `${Math.round(boxLeft)}px`);
          root.style.setProperty('--up-bottom', '4px');

          const labelLeaf = labelsAnywhere(sidebarEl).find((node) => {
            const r = node.getBoundingClientRect();
            return r.width > 4 && r.height > 4;
          });
          if (labelLeaf && boxLeft) {
            const labelX = labelLeaf.getBoundingClientRect().left;
            const pad = Math.max(4, Math.min(28, Math.round(labelX - boxLeft)));
            root.style.setProperty('--up-pad', `${pad}px`);
          }

          /* Pass 2: measure the card as it now renders, then give the spacer
           * exactly that height and pin the card's bottom to the spacer. */
          const measured = Math.ceil(
            (anchorEl?.querySelector('.up-block') || anchorEl || slot).getBoundingClientRect()
              .height || cardH,
          );
          if (measured > 0) slot.style.height = `${measured}px`;
          const slotRect = slot.getBoundingClientRect();
          /* Last line of defence: if the slot itself is off screen, the anchor
           * was wrong (a scrolled-away row). Hiding beats parking the card at
           * the viewport edge, which is what produced the drifting block. */
          if (slotRect.bottom < 24 || slotRect.top > window.innerHeight - 24) {
            dropSlot();
            if (anchorEl) anchorEl.classList.add('is-detached');
            restoreReserved();
            return;
          }
          root.style.setProperty(
            '--up-bottom',
            `${Math.max(4, Math.round(window.innerHeight - slotRect.bottom))}px`,
          );
          if (anchorEl) anchorEl.classList.add('is-slotted');
          restoreReserved();
          return;
        }

        /* Fallback: no account row and no chip stack found. Keep the old
         * footer-top anchor and the scroll reservation so the card still avoids
         * the one label it knows. */
        if (anchorEl) anchorEl.classList.remove('is-slotted');
        dropSlot();
        const footerTop = findFooterTop(sidebarEl);
        const bottom = footerTop ? Math.max(24, Math.round(viewportH - footerTop + 10)) : 96;
        root.style.setProperty('--up-bottom', `${bottom}px`);
        reserveScrollSpace(sidebarEl, Math.max(56, blockH + 10));
        return;
      } catch (err) {
        console.error('[usage-panel] layout probe failed', err);
        return null;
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

    /*
     * The Client service catalogue has no "open settings" API — the host
     * settings panel is shell-owned chrome whose trigger row belongs to
     * ui-settings. Reaching it by clicking a DOM node worked only while that
     * row happened to carry a matching label, so the card opens a panel this
     * plugin renders itself; the host settings page stays as a second entry.
     */
    let openSettings = () => {
      if (typeof openOverlay === 'function') openOverlay();
      else console.error('[usage-panel] settings overlay is not mounted yet');
    };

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
                restoreReserved();
              } catch (err) {
                console.error('[usage-panel] style cleanup failed', err);
              }
            };
          });

          ctx.slots.inject('shell.overlay', () =>
            ctx.slots.register({ name: 'shell.overlay', id: 'usage-panel', order: 18 }, UsageBlock),
          );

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
