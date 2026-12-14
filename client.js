/**
 * dsh-procmon — Client half (v0.6).
 *
 * 注册左侧栏入口（sidebar.panellist）与主面板（main）。
 * 数据全部来自 Host 同源路由 /api/dsh-procmon/state；浏览器默认每 2 秒自动轮询一次，
 * 页面隐藏或用户暂停时停止刷新。顶部状态栏展示刷新状态与最近一次刷新时间。
 * 行组件按 pid 记忆化 + 样式表化斑马纹，采样值没变的行不再每轮重新渲染。
 */
window.__ModuleLoader__.load({
  id: 'dsh-procmon',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-procmon'
    const PANEL_ID = 'procmon'
    const PANEL_ORDER = 31
    const BASE = '/api/dsh-procmon'
    const HISTORY_SIZE = 30
    /** 2 秒一轮全表 500 行重排太重：默认只渲染前 200 行，其余走「显示全部」。 */
    const PANEL_PAGE_ROWS = 200

    const DICT = {
      zh: {
        title: '进程监视',
        sleeping: '休眠中',
        running: '{n} 个进程运行中',
        memoryUsed: '已用 {used} · 交换 {swap}',
        oneMinute: '1 分钟',
        swapTotal: '交换空间 {used} / {total}',
        loadHistory: '5 分钟 {five} · 15 分钟 {fifteen}',
        scope: '进程范围',
        clear: '清空搜索',
        reset: '清除筛选',
        deselect: '取消选中',
        ascending: '升序',
        descending: '降序',
        showing: '显示 {shown} / {n} 个进程',
        systemProtected: '系统保护',
        retry: '重试',
        statusAuto: '每 {n} 秒自动刷新',
        interval: '刷新间隔',
        seconds: '{n} 秒',
        history: '{name} · 最近 {n} 次采样',
        stopped: '已停止',
        statusPaused: '已暂停',
        statusLoading: '正在读取…',
        lastRefresh: '上次刷新 {t}',
        refreshNow: '立即刷新',
        pause: '暂停刷新',
        resume: '恢复刷新',
        cpuLabel: 'CPU',
        memLabel: '内存',
        loadLabel: '系统负载',
        coresCount: '{n} 核',
        uptime: '运行时长 {t}',
        procsCount: '{n} 个进程',
        colProcess: '进程',
        colUser: '用户',
        colPid: 'PID',
        colMem: '内存',
        colCpu: 'CPU',
        sortByCpu: '按 CPU 占用排序',
        sortByMem: '按内存占用排序',
        filterAll: '全部',
        filterUser: '用户进程',
        filterSystem: '系统进程',
        badgeSystem: '系统',
        badgeRunning: '运行中',
        badgeZombie: '僵尸',
        searchPlaceholder: '搜索进程名、用户或 PID',
        loading: '加载中…',
        empty: '没有匹配的进程。',
        showAll: '显示全部 {n} 个进程',
        showTop: '收起，只看前 {n} 行',
        errorLabel: '采样失败',
        dismiss: '关闭',
        requestFailed: '加载失败，请稍后重试。',
        unknownUser: '未知',
        killProcess: '结束进程',
        killTitle: '确认结束进程？',
        killTip: '请先保存工作。发送结束请求后，未保存的更改可能丢失。',
        cancel: '取消',
        confirmKill: '结束进程',
        killing: '正在结束…',
        systemNoKill: '系统关键进程，不可结束',
        killSuccess: '已结束 {name}（PID {pid}）',
        killStillRunning: '{name} 收到信号但未退出：{reason}',
        killUnknown: '未收到结束确认，正在刷新进程列表。请核对结果。',
        killFailed: '结束失败：{reason}',
        metaLine: 'PID {pid} · {user} · CPU {cpu} · 内存 {mem}',
        noRowSelected: '先在列表中选中一行进程',
      },
      en: {
        title: 'Process Monitor',
        sleeping: 'Sleeping',
        running: '{n} running processes',
        memoryUsed: '{used} used · {swap} swap',
        oneMinute: '1 min',
        swapTotal: 'Swap {used} / {total}',
        loadHistory: '5 min {five} · 15 min {fifteen}',
        scope: 'Process type',
        clear: 'Clear search',
        reset: 'Clear filters',
        deselect: 'Clear selection',
        ascending: 'Ascending',
        descending: 'Descending',
        showing: 'Showing {shown} of {n}',
        systemProtected: 'Protected',
        retry: 'Retry',
        statusAuto: 'Auto-refresh every {n} s',
        interval: 'Refresh interval',
        seconds: '{n} s',
        history: '{name} · Last {n} samples',
        stopped: 'Stopped',
        statusPaused: 'Paused',
        statusLoading: 'Reading…',
        lastRefresh: 'Last refresh {t}',
        refreshNow: 'Refresh now',
        pause: 'Pause refresh',
        resume: 'Resume refresh',
        cpuLabel: 'CPU',
        memLabel: 'Memory',
        loadLabel: 'Load avg.',
        coresCount: '{n} cores',
        uptime: 'Uptime {t}',
        procsCount: '{n} processes',
        colProcess: 'Process',
        colUser: 'User',
        colPid: 'PID',
        colMem: 'Memory',
        colCpu: 'CPU',
        sortByCpu: 'Sort by CPU usage',
        sortByMem: 'Sort by memory usage',
        filterAll: 'All',
        filterUser: 'User',
        filterSystem: 'System',
        badgeSystem: 'System',
        badgeRunning: 'running',
        badgeZombie: 'zombie',
        searchPlaceholder: 'Search name, user, or PID',
        loading: 'Loading…',
        empty: 'No matching processes.',
        showAll: 'Show all {n} processes',
        showTop: 'Collapse to top {n}',
        errorLabel: 'Sampling failed',
        dismiss: 'Dismiss',
        requestFailed: 'Failed to load. Please retry.',
        unknownUser: 'unknown',
        killProcess: 'End process',
        killTitle: 'End this process?',
        killTip: 'Save your work first. Ending this process may discard unsaved changes.',
        cancel: 'Cancel',
        confirmKill: 'End process',
        killing: 'Ending…',
        systemNoKill: 'Critical system process, cannot end',
        killSuccess: 'Ended {name} (PID {pid})',
        killStillRunning: '{name} got the signal but is still running: {reason}',
        killUnknown: 'No confirmation received. Refreshing the list to check the result.',
        killFailed: 'Ending failed: {reason}',
        metaLine: 'PID {pid} · {user} · CPU {cpu} · mem {mem}',
        noRowSelected: 'Select a row first',
      },
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    function fallbackT(key) {
      const text = DICT.zh[key]
      return typeof text === 'string' ? text : key
    }

    function makeT(ctx) {
      const locale = ctx && ctx.locale
      if (locale && typeof locale.bind === 'function') {
        try {
          const bound = locale.bind(NS)
          if (typeof bound === 'function') return bound
        } catch {
          /* fall through to the built-in dictionary */
        }
      }
      return fallbackT
    }

    function fill(template, params) {
      if (typeof template !== 'string') return ''
      return template.replace(/\{(\w+)\}/g, (match, key) =>
        params && params[key] !== undefined && params[key] !== null ? String(params[key]) : match,
      )
    }

    function text(value) {
      return typeof value === 'string' ? value : ''
    }

    function uptimeText(seconds) {
      const total = Number(seconds)
      if (!Number.isFinite(total) || total <= 0) return '—'
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      return (days > 0 ? days + 'd ' : '') + hours + 'h'
    }

    function formatBytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '0 B'
      const mb = value / (1024 * 1024)
      if (mb < 1024) return (mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)) + ' MB'
      return (Math.round((mb / 1024) * 100) / 100) + ' GB'
    }

    function percentText(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return '—'
      return (Math.round(number * 10) / 10).toFixed(1) + '%'
    }

    function nameParts(fullName) {
      const raw = text(fullName)
      if (raw === '') return { name: '—', full: '' }
      const slash = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'))
      const short = slash >= 0 ? raw.slice(slash + 1) : raw
      return { name: short === '' ? raw : short, full: raw }
    }

    function requestError(status, message, code) {
      const cleaned = typeof message === 'string' ? message.trim() : ''
      const error = new Error(cleaned)
      error.status = status
      error.code = typeof code === 'string' ? code : ''
      error.network = status === undefined
      return error
    }

    async function api(path, options) {
      const opts = options && typeof options === 'object' ? options : {}
      const init = {
        method: typeof opts.method === 'string' ? opts.method : 'GET',
        credentials: 'same-origin',
        signal: opts.signal,
        headers: { accept: 'application/json' },
      }
      if (opts.body !== undefined) {
        init.headers['content-type'] = 'application/json'
        init.body = JSON.stringify(opts.body)
      }
      let response
      try {
        response = await fetch(BASE + path, init)
      } catch {
        throw requestError(undefined, 'network')
      }
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || payload === null || payload.ok === false) {
        throw requestError(
          response.status,
          payload && typeof payload.error === 'string' ? payload.error : '',
          payload && typeof payload.code === 'string' ? payload.code : '',
        )
      }
      return payload
    }

    // ── icons ────────────────────────────────────────────────────────────────

    function PulseGlyph(props) {
      const size = props && typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          'aria-hidden': true,
          focusable: 'false',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M2.5 12.6h3.6l2.4-6 4 11 3-7.2 1.9 2.2h4.1',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    const SVG_BOX = {
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.9,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': true,
      focusable: 'false',
      style: { display: 'block' },
    }

    function Icon(props) {
      const name = props && typeof props.name === 'string' ? props.name : ''
      const size = props && typeof props.size === 'number' && props.size > 0 ? props.size : 14
      const box = Object.assign({}, SVG_BOX, { width: size, height: size })
      let children = null
      if (name === 'refresh') {
        children = h('path', {
          d: 'M20 11.6A8 8 0 0 0 6.4 6.4L4 8.8M4 4.8v4h4M4 12.4a8 8 0 0 0 13.6 5.2l2.4-2.4M20 19.2v-4h-4',
        })
      } else if (name === 'pause') {
        children = [h('path', { key: 'l', d: 'M9 6v12' }), h('path', { key: 'r', d: 'M15 6v12' })]
      } else if (name === 'play') {
        children = h('path', { d: 'M8.5 6.5l10 5.5-10 5.5z', fill: 'currentColor', stroke: 'none' })
      } else if (name === 'close') {
        children = h('path', { d: 'M6.5 6.5l11 11M17.5 6.5l-11 11' })
      } else if (name === 'search') {
        children = [h('circle', { key: 'c', cx: 10.6, cy: 10.6, r: 6.1 }), h('path', { key: 'p', d: 'M15.2 15.2L20 20' })]
      } else if (name === 'check') {
        children = h('path', { d: 'M4.5 12.6l5 4.9L19.5 7.3' })
      } else if (name === 'alert') {
        children = [
          h('path', { key: 'p', d: 'M12 3.8L21 20H3z' }),
          h('path', { key: 'a', d: 'M12 9.4v4.3' }),
          h('path', { key: 'b', d: 'M12 16.3v.2' }),
        ]
      }
      return h('svg', box, children)
    }

    // ── styles ───────────────────────────────────────────────────────────────

    const ROW_CLASS = NS + '-row'
    const STYLE_ID = NS + '-styles'
    // 所有断点均基于 DSH 主面板宽度，侧栏展开和分屏也会触发重排。
    const SHEET = `
.dsh-procmon-panel {
  --ink: var(--dsw-alias-label-primary, #20212a);
  --weak: var(--dsw-alias-label-secondary, #666976);
  --line: var(--dsw-alias-border-l2, #e0e2ea);
  --surface: var(--dsw-alias-bg-layer-1, #fff);
  --wash: color-mix(in srgb, var(--ink) 4%, var(--surface));
  --cpu: color-mix(in srgb, #6660e8 83%, var(--ink));
  --mem: color-mix(in srgb, #089f91 84%, var(--ink));
  --live: color-mix(in srgb, #05c789 77%, var(--ink));
  --load: color-mix(in srgb, #ec9333 79%, var(--ink));
  --danger: color-mix(in srgb, var(--dsw-alias-state-error-primary, #c84247) 82%, var(--ink));
  --accent: var(--dsw-alias-state-business-primary, var(--cpu));
  --tint: color-mix(in srgb, var(--accent) 10%, var(--surface));
  --cols: minmax(0,1fr) minmax(84px,14%) 64px minmax(122px,17%) minmax(126px,17%);
  container: procmon / inline-size;
  box-sizing: border-box; height: 100%; min-height: 0; overflow: auto; overscroll-behavior: contain;
  color: var(--ink); font: 13px/1.5 var(--dsw-font-family,-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif);
  font-variant-numeric: tabular-nums; scrollbar-width: thin;
}
body[data-ds-dark-theme] .dsh-procmon-panel { --live: #23d69b; --mem: #29caba; --cpu: #9d96ff; --load: #f2af55 }
.dsh-procmon-panel * { box-sizing: border-box }
.dsh-procmon-panel :is(button,select,input) {
  font: inherit; color: inherit; border: 0; padding: 0; margin: 0; background: transparent; min-width: 0;
}
.dsh-procmon-panel :is(button,select) {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; cursor: pointer;
  white-space: nowrap; min-height: 32px; padding: 0 11px; font-size: 12px; border-radius: 8px;
  transition: background-color .13s ease, color .13s ease;
}
.dsh-procmon-panel button:disabled { cursor: default; opacity: .5 }
.dsh-procmon-panel button:hover:not(:disabled), .dsh-procmon-panel select:hover { background: var(--wash) }
.dsh-procmon-panel :is(button,select,[role="option"]):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
.dsh-procmon-panel svg { flex: none }
.dsh-procmon-panel .pm-inner { max-width: 1152px; margin: 0 auto; padding: 26px clamp(16px,3.6cqi,44px) 24px }
.dsh-procmon-panel .pm-header,.dsh-procmon-panel .pm-inline,.dsh-procmon-panel .pm-toolbar,
.dsh-procmon-panel .pm-footer,.dsh-procmon-panel .pm-alert { display: flex; align-items: center; gap: 10px; min-width: 0 }
.dsh-procmon-panel .pm-header,.dsh-procmon-panel .pm-toolbar,.dsh-procmon-panel .pm-footer { justify-content: space-between }
.dsh-procmon-panel .pm-truncate { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.dsh-procmon-panel .pm-heading { min-width: 0; flex: 1 }
.dsh-procmon-panel h1 { font-size: 21px; font-weight: 650; line-height: 1.45; letter-spacing: -.5px; margin: 0 }
.dsh-procmon-panel .pm-meta { font-size: 12px; color: var(--weak); margin-top: 4px }
.dsh-procmon-panel .pm-status { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--weak) }
.dsh-procmon-panel .pm-status::before { content:""; width: 6px; height: 6px; border-radius: 50%; background: var(--signal); box-shadow: 0 0 0 3px color-mix(in srgb,var(--signal) 12%,transparent) }
.dsh-procmon-panel .pm-controls { gap: 3px; background: var(--surface); border: 1px solid var(--line); padding: 2px; border-radius: 10px }
.dsh-procmon-panel .pm-controls select { padding: 0 6px; font-weight: 500; min-height: 30px; border-radius: 7px }
.dsh-procmon-panel .pm-controls button { min-height: 30px; border-radius: 7px; padding: 0 8px }
.dsh-procmon-panel .pm-controls .pm-divider { height: 16px; border-left: 1px solid var(--line) }
.dsh-procmon-panel .pm-controls button[aria-pressed=true] { background: var(--tint); color: var(--accent) }
.dsh-procmon-panel .pm-grid { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; margin: 22px 0 24px }
.dsh-procmon-panel .pm-card { border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px 13px; background: var(--surface); min-width: 0 }
.dsh-procmon-panel .pm-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11.5px; color: var(--weak) }
.dsh-procmon-panel .pm-label { display: flex; align-items: center; gap: 7px; font-weight: 550; color: var(--ink); font-size: 13px; white-space: nowrap }
.dsh-procmon-panel .pm-label::before { content: ""; display: block; width: 8px; height: 8px; border-radius: 3px; background: var(--metric) }
.dsh-procmon-panel .pm-reading { display:flex; align-items:center; gap: 12px; margin: 9px 0 6px; min-height: 40px }
.dsh-procmon-panel .pm-number { font-weight: 600; font-size: clamp(22px,3cqi,30px); letter-spacing: -.7px; line-height: 1.35; white-space: nowrap }
.dsh-procmon-panel .pm-unit { font-size: .59em; letter-spacing: 0; padding-left: 3px; font-weight: 500 }
.dsh-procmon-panel .pm-trend { display: block; color: var(--metric); width: 100%; min-width: 48px; height: 40px; flex: 1; overflow: visible }
.dsh-procmon-panel .pm-toolbar { flex-wrap: wrap; margin: 0 0 12px }
.dsh-procmon-panel .pm-group { display: flex; gap: 2px; border-radius: 10px; padding: 3px; background: var(--wash); max-width: 100% }
.dsh-procmon-panel .pm-group button { min-height: 29px; color: var(--weak); border-radius: 7px; padding: 0 12px }
.dsh-procmon-panel .pm-group button[aria-pressed=true] { background: var(--surface); color: var(--ink); box-shadow: 0 1px 3px #00000014, 0 0 0 1px var(--line); font-weight: 600 }
body[data-ds-dark-theme] .dsh-procmon-panel .pm-group button[aria-pressed=true] { background: color-mix(in srgb,var(--ink) 15%,var(--surface)); color: var(--ink) }
.dsh-procmon-panel .pm-group button[aria-pressed=true] .pm-count { color: inherit }
.dsh-procmon-panel .pm-count { color: var(--weak); font-size: 11px; font-weight: 450 }
.dsh-procmon-panel .pm-search { gap: 7px; min-height: 35px; flex: 0 1 270px; padding: 0 9px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface); color: var(--weak) }
.dsh-procmon-panel .pm-search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb,var(--accent) 13%,transparent) }
.dsh-procmon-panel input[type=search] { width: 100%; color: var(--ink); outline: none; font-size: 12.5px; appearance: none; height: 30px }
.dsh-procmon-panel input[type=search]::-webkit-search-cancel-button { display:none }
.dsh-procmon-panel input::placeholder { color: var(--weak) }
.dsh-procmon-panel .pm-icon { flex: none; padding: 0; width: 26px; min-height: 26px }
.dsh-procmon-panel .pm-table { border: 1px solid var(--line); border-radius: 12px; background: var(--surface) }
.dsh-procmon-panel .dsh-procmon-row { display: grid; grid-template-columns:var(--cols); gap: 12px; padding: 0 16px; min-height: 40px; align-items: center; font-size: 12.5px; font-variant-numeric: tabular-nums; cursor: pointer; scroll-margin: 46px 0 80px }
.dsh-procmon-panel .pm-head { position: sticky; top: 0; z-index: 1; border-radius: 11px 11px 0 0; background: var(--wash); border-bottom: 1px solid var(--line); min-height: 36px; font-size: 12px; font-weight: 500; color: var(--weak); cursor: default }
.dsh-procmon-panel .pm-head button { justify-content: flex-end; gap: 5px; padding: 0 }
.dsh-procmon-panel .pm-head button:hover:not(:disabled), .dsh-procmon-panel .pm-head button[aria-pressed=true] { color: var(--accent) }
.dsh-procmon-panel .pm-sort { width: 6px; height: 6px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); margin: 0 2px 3px }
.dsh-procmon-panel .pm-up { transform: rotate(225deg); margin: 3px 2px 0 }
.dsh-procmon-panel .pm-list > :nth-child(2n) { background: color-mix(in srgb,var(--ink) 2%,transparent) }
.dsh-procmon-panel .pm-list > :hover { background: var(--wash) }
.dsh-procmon-panel .pm-list > [aria-selected=true] { background: var(--tint); box-shadow: inset 3px 0 var(--accent) }
.dsh-procmon-panel .pm-name { font-weight: 500; gap: 8px }
.dsh-procmon-panel .pm-state { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--weak); opacity: .35 }
.dsh-procmon-panel .pm-state[data-state=running] { background: var(--live); opacity: 1; box-shadow: 0 0 0 2px color-mix(in srgb,var(--live) 13%,transparent) }
.dsh-procmon-panel .pm-state:is([data-state=zombie],[data-state=stopped]) { background: var(--load); opacity: 1 }
.dsh-procmon-panel .pm-badge { font-weight: 400; color: var(--weak); background: color-mix(in srgb,var(--ink) 6%,transparent); font-size: 10.5px; line-height: 1.6; padding: 0 5px; border-radius: 5px; white-space: nowrap }
.dsh-procmon-panel .pm-user,.dsh-procmon-panel .pm-pid { font-size: 12px; color: var(--weak) }
.dsh-procmon-panel .pm-pid { text-align: right }
.dsh-procmon-panel .pm-inline-meta { display: none }
.dsh-procmon-panel .pm-cell { display:flex; align-items: center; justify-content: flex-end; gap: 10px; white-space: nowrap }
.dsh-procmon-panel .pm-track { height: 4px; flex: 1; max-width: 56px; border-radius: 2px; background: color-mix(in srgb,var(--ink) 8%,transparent); overflow: hidden }
.dsh-procmon-panel .pm-track i { display: block; height: 100%; border-radius: inherit; background: var(--metric) }
.dsh-procmon-panel .pm-value { text-align: right; min-width: 64px }
.dsh-procmon-panel .pm-sticky { position: sticky; bottom: 0; z-index: 1; background: var(--surface); border-top: 1px solid var(--line); border-radius: 0 0 11px 11px }
.dsh-procmon-panel .pm-footer { padding: 10px 14px; color: var(--weak); font-size: 12px }
.dsh-procmon-panel .pm-info { flex: 1; min-width: 0 }
.dsh-procmon-panel .pm-info strong { color: var(--ink); font-weight: 600 }
.dsh-procmon-panel .pm-button { background: var(--surface); border: 1px solid var(--line); color: var(--ink) }
.dsh-procmon-panel .pm-end { color: var(--danger); border-color: color-mix(in srgb,var(--danger) 28%,var(--surface)) }
.dsh-procmon-panel .pm-end:disabled { color: var(--weak); border-color: var(--line); opacity: .78 }
.dsh-procmon-panel .pm-end:hover:not(:disabled) { background: color-mix(in srgb,var(--danger) 8%,var(--surface)) }
.dsh-procmon-panel .pm-alert { padding: 10px 12px; border-radius: 9px; background: var(--wash); margin: 10px 12px 0; overflow-wrap: anywhere; max-height: 20vh; overflow: auto }
.dsh-procmon-panel .pm-alert[role=alert] { color: var(--danger) }
.dsh-procmon-panel .pm-empty { text-align: center; padding: 32px 12px; color: var(--weak) }
.dsh-procmon-panel .pm-empty button,.dsh-procmon-panel .pm-text { color: var(--accent); padding: 0 6px }
.dsh-procmon-panel .pm-dialog { margin: auto; width: min(400px, calc(100vw - 32px)); max-height: 90vh; padding: 22px; background: var(--surface); color: var(--ink); font: inherit; border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 10px 60px #0003 }
.dsh-procmon-panel .pm-dialog::backdrop { background: #14162266 }
.dsh-procmon-panel .pm-dialog h2 { margin: 0; font-size: 17px; font-weight: 600 }
.dsh-procmon-panel .pm-dialog p { margin: 9px 0 14px; color: var(--weak) }
.dsh-procmon-panel .pm-target { border-radius: 9px; padding: 12px; background: var(--wash); overflow-wrap: anywhere; margin-bottom: 20px }
.dsh-procmon-panel .pm-target strong { display: block; font-size: 14px }
.dsh-procmon-panel .pm-dialog-actions { justify-content: flex-end }
.dsh-procmon-panel .pm-dialog .pm-confirm { background: #c93842; color: white }
.dsh-procmon-panel .pm-dialog .pm-confirm:hover:not(:disabled) { background: #b52732 }
@container procmon (max-width: 830px) {
  .dsh-procmon-panel .pm-inner { --cols: minmax(0,1fr) 90px 55px 92px 102px; padding: 20px 18px }
  .dsh-procmon-panel .pm-grid { gap: 9px }
  .dsh-procmon-panel .pm-card { padding: 12px }
  .dsh-procmon-panel .pm-reading { gap: 8px }
  .dsh-procmon-panel .pm-search { flex-basis: 225px }
  .dsh-procmon-panel .dsh-procmon-row { gap: 9px; padding: 0 12px }
  .dsh-procmon-panel .pm-track { display: none }
}
@container procmon (max-width: 680px) {
  .dsh-procmon-panel .pm-inner { --cols: minmax(0,1fr) 68px 82px 78px; padding: 16px 13px }
  .dsh-procmon-panel .pm-user,.dsh-procmon-panel .pm-last { display: none }
  .dsh-procmon-panel .pm-reading { flex-wrap: wrap; gap: 3px; margin: 6px 0 0 }
  .dsh-procmon-panel .pm-trend { flex-basis: 100%; height: 30px }
  .dsh-procmon-panel .pm-card-head { flex-wrap: wrap; gap: 1px }
  .dsh-procmon-panel .pm-grid { margin: 16px 0 }
  .dsh-procmon-panel .pm-group button { padding: 0 7px }
  .dsh-procmon-panel .pm-search { flex: 1 1 170px }
  .dsh-procmon-panel .pm-toolbar { gap: 8px }
}
@container procmon (max-width: 540px) {
  .dsh-procmon-panel .pm-inner { --cols: minmax(0,1fr) 74px 66px; padding: 14px 10px }
  .dsh-procmon-panel .pm-header { flex-wrap: wrap; gap: 8px }
  .dsh-procmon-panel .pm-heading { flex-basis: 100% }
  .dsh-procmon-panel h1 { font-size: 18px }
  .dsh-procmon-panel .pm-grid { gap: 6px }
  .dsh-procmon-panel .pm-card { padding: 9px }
  .dsh-procmon-panel .pm-label { font-size: 12px; gap: 4px }
  .dsh-procmon-panel .pm-number { font-size: clamp(17px,5.3cqi,22px) }
  .dsh-procmon-panel .pm-card-head { flex-direction: column; align-items: start; font-size: 11px }
  .dsh-procmon-panel .pm-card > .pm-meta,.dsh-procmon-panel .pm-pid,.dsh-procmon-panel .pm-system { display: none }
  .dsh-procmon-panel .pm-card-head > :last-child { max-width: 100% }
  .dsh-procmon-panel .pm-controls { flex: none }
  .dsh-procmon-panel .pm-last { font-size: 11px; overflow-wrap: anywhere }
  .dsh-procmon-panel .pm-toolbar { flex-direction: column; align-items: stretch }
  .dsh-procmon-panel .pm-group button { flex: 1; padding: 0 3px; gap: 4px; font-size: 11.5px }
  .dsh-procmon-panel .pm-search { flex: none }
  .dsh-procmon-panel .pm-inline-meta { display: block; color: var(--weak); font-size: 10.5px; margin-left: 14px }
  .dsh-procmon-panel .dsh-procmon-row { min-height: 48px; gap: 5px; padding: 0 8px; font-size: 12px }
  .dsh-procmon-panel .pm-head { min-height: 34px }
  .dsh-procmon-panel .pm-name { gap: 6px }
  .dsh-procmon-panel .pm-footer { padding: 8px; gap: 6px }
  .dsh-procmon-panel .pm-extra { display: none }
  .dsh-procmon-panel .pm-footer .pm-button { padding: 0 7px }
  .dsh-procmon-panel .pm-controls { margin-left: auto }
  .dsh-procmon-panel .pm-last { display: block; flex: 1 }
}
@media (prefers-reduced-motion:reduce) {
  .dsh-procmon-panel :is(button,select) { transition: none }
}
`

    function ensureStyles() {
      const previous = document.getElementById(STYLE_ID)
      if (previous) {
        if (previous.textContent !== SHEET) previous.textContent = SHEET
        return
      }
      const tag = document.createElement('style')
      tag.id = STYLE_ID
      tag.textContent = SHEET
      document.head.appendChild(tag)
    }

    function moveFocus(event) {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const row = event.currentTarget
      const target = {
        ArrowDown: row.nextElementSibling,
        ArrowUp: row.previousElementSibling,
        Home: row.parentElement.firstElementChild,
        End: row.parentElement.lastElementChild,
      }[event.key]
      event.preventDefault()
      event.stopPropagation?.()
      target?.focus()
    }

    function Usage({ field, amount, label, title }) {
      const ratio = Math.max(0, Math.min(100, Number(amount) || 0))
      return h('span', { className: 'pm-cell', title },
        h('span', { className: 'pm-track', 'aria-hidden': true },
          h('i', { style: { width: ratio + '%', '--metric': 'var(--' + field + ')' } })),
        h('span', { className: 'pm-value' }, label))
    }

    const MemoProcRow = React.memo(function ProcRow(props) {
      const { t, state, user, selected } = props
      const parts = nameParts(props.name)
      const status = t(({ running: 'badgeRunning', zombie: 'badgeZombie', stopped: 'stopped' })[state] || 'sleeping')
      const owner = user || t('unknownUser')
      const toggle = () => props.onToggle(props)
      return h('div', {
        className: ROW_CLASS, role: 'option', tabIndex: props.tabbable ? 0 : -1,
        'aria-selected': selected ? 'true' : 'false', onClick: toggle,
        onKeyDown: event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation?.()
            if (!event.repeat) toggle()
          } else moveFocus(event)
        },
      },
        h('div', { style: { minWidth: 0 }, title: parts.full },
          h('div', { className: 'pm-name pm-inline' },
            h('span', { className: 'pm-state', 'data-state': state, title: status, role: 'img', 'aria-label': status }),
            h('span', { className: 'pm-truncate' }, parts.name),
            (state === 'stopped' || state === 'zombie') && h('span', { className: 'pm-badge' }, status),
            props.isSystem && h('span', { className: 'pm-badge pm-system' }, t('badgeSystem'))),
          h('span', { className: 'pm-inline-meta pm-truncate' }, props.pid + ' · ' + owner)),
        h('span', { className: 'pm-user pm-truncate', title: owner }, owner),
        h('span', { className: 'pm-pid' }, props.pid),
        h(Usage, { field: 'mem', amount: props.mem, title: percentText(props.mem), label: formatBytes(props.rss) }),
        h(Usage, { field: 'cpu', amount: props.cpu, label: percentText(props.cpu) }))
    })

    function Trend({ history, field, label, t }) {
      const values = history.map(sample => sample[field])
      const max = field === 'load' ? Math.max(1, ...values) : 100
      const yFor = value => 36 - Math.min(1, Math.max(0, value / max)) * 32
      const points = values.map((value, index) => {
        const x = 157 - (values.length - index - 1) * 154 / Math.max(1, values.length - 1)
        return x.toFixed(2) + ',' + yFor(value).toFixed(2)
      }).join(' ')
      const title = fill(t('history'), { name: label, n: values.length })
      return h('svg', {
        className: 'pm-trend', viewBox: '0 0 160 40', preserveAspectRatio: 'none', role: 'img', 'aria-label': title,
      },
        h('title', null, title),
        h('path', { d: 'M0 36H160 M0 20H160 M0 4H160', stroke: 'currentColor', opacity: 0.18, strokeDasharray: '2 3' }),
        values.length > 1 && h('polygon', { points: '3,40 ' + points + ' 157,40', fill: 'currentColor', opacity: .09 }),
        values.length > 1 && h('polyline', { points, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' }),
        values.length > 0 && h('circle', { cx: 157, cy: yFor(values.at(-1)), r: 2.8, fill: 'currentColor' }))
    }

    function sameProcess(a, b) {
      return !!a && !!b && a.pid === b.pid && a.name === b.name && a.startedAt === b.startedAt
    }

    function Panel(props) {
      const t = props.t
      const aliveRef = useRef(true)
      const inFlightRef = useRef(null)
      const seqRef = useRef(0)

      const [interval, setIntervalSeconds] = useState(2)
      const [history, setHistory] = useState([])
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [paused, setPaused] = useState(false)
      const [lastRefresh, setLastRefresh] = useState(0)
      const [sort, setSort] = useState({ column: 'cpu', asc: false })
      const [refreshing, setRefreshing] = useState(false)
      const [filter, setFilter] = useState('all')
      const [qInput, setQInput] = useState('')
      const [q, setQ] = useState('')
      const [rowsLimit, setRowsLimit] = useState(PANEL_PAGE_ROWS)
      const [selected, setSelected] = useState(null)
      const [killTarget, setKillTarget] = useState(null)
      const [killBusy, setKillBusy] = useState(false)
      const [toast, setToast] = useState(null) // { kind: 'ok' | 'err', text }
      const toastTimerRef = useRef(0)
      const cancelRef = useRef(null)

      const useStyles = React.useInsertionEffect ?? useEffect
      useStyles(ensureStyles, [])
      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          seqRef.current += 1
          inFlightRef.current?.abort()
          inFlightRef.current = null
        }
      }, [])

      useEffect(
        () => () => {
          if (toastTimerRef.current !== 0) window.clearTimeout(toastTimerRef.current)
        },
        [],
      )

      useEffect(() => {
        const debounced = window.setTimeout(() => setQ(qInput.trim()), 200)
        return () => window.clearTimeout(debounced)
      }, [qInput])

      const applyState = useCallback(payload => {
        if (!aliveRef.current) return
        if (!payload || payload.ok !== true || !Array.isArray(payload.procs)) throw new Error(t('requestFailed'))
        setData(payload)
        const at = Date.parse(payload.sampledAt) || Date.now()
        setLastRefresh(at)
        setHistory(previous => {
          if (previous.at(-1)?.at === at) return previous
          const sample = {
            at, cpu: Number(payload.cpu?.usagePercent) || 0,
            memory: Number(payload.memory?.usedPercent) || 0, load: Number(payload.load?.one) || 0,
          }
          return [...previous.slice(1 - HISTORY_SIZE), sample]
        })
        setError('')
      }, [t])

      const load = useCallback(async manual => {
        // 轮询防重叠：上一发还没回来就不再排队新请求（手动刷新可越过，仍由序号兜底）。
        if (!manual && inFlightRef.current) return
        inFlightRef.current?.abort()
        if (manual) setRefreshing(true)
        const controller = new AbortController()
        inFlightRef.current = controller
        const timeout = window.setTimeout(() => controller.abort(), 8000)
        const seq = (seqRef.current += 1)
        try {
          const payload = await api('/state', { signal: controller.signal })
          // 只认最后一次响应，慢响应不能覆盖新一轮的显示。
          if (seq === seqRef.current) applyState(payload)
        } catch (failure) {
          if (!aliveRef.current || seq !== seqRef.current) return
          const message =
            failure && typeof failure.message === 'string' && failure.message.trim() !== '' ? failure.message : ''
          setError(message !== '' && failure.status === 503 ? t('errorLabel') + ' · ' + message : message !== '' ? message : t('requestFailed'))
        } finally {
          window.clearTimeout(timeout)
          if (seq === seqRef.current) {
            inFlightRef.current = null
            if (aliveRef.current) {
              setLoading(false)
              setRefreshing(false)
            }
          }
        }
      }, [applyState, t])

      // 按所选间隔自动轮询：暂停或页面隐藏时不打请求；恢复/回到页面时立即补一次。
      useEffect(() => {
        const tick = () => {
          if (paused || document.visibilityState !== 'visible') return
          load()
        }
        tick()
        const timer = paused ? null : window.setInterval(tick, interval * 1000)
        const onVisible = () => {
          if (document.visibilityState === 'visible') tick()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          if (timer !== null) window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [load, paused, interval])

      const stats = data && typeof data.cpu === 'object' && data.cpu !== null ? data : null
      const cpuPercent = stats ? Number(stats.cpu.usagePercent) || 0 : 0
      const memory = stats && typeof stats.memory === 'object' ? stats.memory : { usedBytes: 0, totalBytes: 0, usedPercent: 0 }
      const swap = stats && typeof stats.swap === 'object' ? stats.swap : { usedBytes: 0, totalBytes: 0 }
      const loadAvg = stats && typeof stats.load === 'object' ? stats.load : { one: 0, five: 0, fifteen: 0 }
      const counts = stats && typeof stats.counts === 'object' ? stats.counts : { total: 0, user: 0, system: 0 }

      const procs = useMemo(() => (data && Array.isArray(data.procs) ? data.procs : []), [data])

      const visibleProcs = useMemo(() => {
        const needle = q.toLowerCase()
        const matched = procs.filter(item => {
          if (filter === 'user' && item.isSystem) return false
          if (filter === 'system' && !item.isSystem) return false
          if (needle !== '') {
            const haystack = `${item.name} ${item.user} ${item.pid}`
            if (!haystack.toLowerCase().includes(needle)) return false
          }
          return true
        })
        const field = sort.column === 'mem' ? 'rss' : 'cpu'
        matched.sort((left, right) => {
          const delta = right[field] - left[field]
          return (sort.asc ? -delta : delta) || left.pid - right.pid
        })
        return matched
      }, [procs, filter, q, sort])

      // 列表已经滚过首行时，切换排序或筛选后将表头与第一项带回视口。
      const panelRef = useRef(null)
      const tableRef = useRef(null)
      useEffect(() => {
        setRowsLimit(PANEL_PAGE_ROWS)
        const panel = panelRef.current
        const table = tableRef.current
        if (!panel?.getBoundingClientRect || !table?.getBoundingClientRect) return
        const offset = table.getBoundingClientRect().top - panel.getBoundingClientRect().top
        if (offset < 0) panel.scrollTop += offset
      }, [filter, q, sort])

      const toggledSort = useCallback(column => setSort(previous => ({ column, asc: previous.column === column && !previous.asc })), [])

      const rowWindow = useMemo(() => visibleProcs.slice(0, rowsLimit), [visibleProcs, rowsLimit])
      const selectedRow = selected ? rowWindow.find(item => sameProcess(selected, item)) ?? null : null
      const canKill = Boolean(selectedRow && !selectedRow.isSystem && selectedRow.startedAt && !error)
      useEffect(() => {
        if (selected && !selectedRow) setSelected(null)
        if (killTarget && !killBusy && (!canKill || !sameProcess(killTarget, selectedRow))) setKillTarget(null)
      }, [selected, selectedRow, killTarget, killBusy, canKill])

      const showToast = useCallback((kind, toastText) => {
        setToast({ kind, text: toastText })
        if (toastTimerRef.current !== 0) window.clearTimeout(toastTimerRef.current)
        toastTimerRef.current = window.setTimeout(() => {
          toastTimerRef.current = 0
          setToast(null)
        }, 5000)
      }, [])

      const toggleRow = useCallback(item => {
        setSelected(previous => sameProcess(previous, item) ? null : item)
      }, [])

      const openKillDialog = useCallback(() => {
        if (!canKill) return
        setKillTarget(selectedRow)
      }, [selectedRow, canKill])

      const closeKillDialog = useCallback(() => {
        if (killBusy) return
        setKillTarget(null)
      }, [killBusy])

      const confirmKill = useCallback(async () => {
        const target = killTarget
        if (!canKill || !sameProcess(target, selectedRow) || killBusy) return
        setKillBusy(true)
        // 结束操作不能自动重试。网络异常时关闭模态框，重新读取进程列表。
        const controller = new AbortController()
        const timeout = window.setTimeout(() => controller.abort(), 12000)
        try {
          const payload = await api('/kill', { method: 'POST', signal: controller.signal, body: { pid: target.pid, name: target.name, startedAt: target.startedAt } })
          if (!aliveRef.current) return
          const killed = payload !== null && typeof payload === 'object' && payload.killed === true
          // 就地刷新：死掉的行直接从当前列表里消失，不用等下一轮轮询。
          if (killed) {
            seqRef.current += 1
            inFlightRef.current?.abort()
            inFlightRef.current = null
            setRefreshing(false)
            setData(previous => {
              if (!previous?.procs?.some(item => sameProcess(item, target))) return previous
              const procs = previous.procs.filter(item => !sameProcess(item, target))
              const user = procs.filter(item => !item.isSystem).length
              return { ...previous, procs, counts: { total: procs.length, user, system: procs.length - user } }
            })
            setSelected(null)
            showToast('ok', fill(t('killSuccess'), { name: target.name, pid: target.pid }))
          } else {
            const reason = payload && typeof payload.reason === 'string' && payload.reason.trim() !== '' ? payload.reason.trim() : ''
            showToast('err', fill(t('killStillRunning'), { name: target.name, reason }))
          }
        } catch (failure) {
          if (!aliveRef.current) return
          if (controller.signal.aborted || failure?.network || failure?.code === 'verify-failed') {
            setSelected(null)
            showToast('err', t('killUnknown'))
            void load(true)
            return
          }
          const message = failure && typeof failure.message === 'string' && failure.message.trim() !== '' ? failure.message.trim() : t('requestFailed')
          showToast('err', fill(t('killFailed'), { reason: message }))
        } finally {
          window.clearTimeout(timeout)
          setKillBusy(false)
          setKillTarget(null)
        }
      }, [killTarget, killBusy, showToast, t, selectedRow, canKill, load])

      const initialState = loading && data === null

      const statusLabel = error ? t('errorLabel') : initialState ? t('statusLoading') : paused ? t('statusPaused') : fill(t('statusAuto'), { n: interval })
      const statusTime = lastRefresh > 0 ? fill(t('lastRefresh'), { t: new Date(lastRefresh).toLocaleTimeString('zh-CN', { hour12: false }) }) : ''

      const toggleRefresh = useCallback(() => {
        setPaused(previous => !previous)
      }, [])

      const dialogRef = useRef(null)
      const endButtonRef = useRef(null)
      const searchRef = useRef(null)
      useEffect(() => {
        const dialog = dialogRef.current
        if (!killTarget || !dialog) return
        dialog.showModal?.()
        cancelRef.current?.focus()
        return () => {
          dialog.close?.()
          const endButton = endButtonRef.current
          const next = endButton && !endButton.disabled ? endButton : searchRef.current
          next?.focus({ preventScroll: true })
        }
      }, [killTarget])

      const busy = initialState || refreshing
      const header = h('div', { className: 'pm-header' },
        h('div', { className: 'pm-heading' },
          h('div', { className: 'pm-inline' },
            h('h1', null, t('title')),
            h('span', { role: 'status', className: 'pm-status', style: {
              '--signal': error ? 'var(--danger)' : paused || initialState ? 'var(--load)' : 'var(--live)',
            } }, statusLabel)),
          h('div', { className: 'pm-meta pm-truncate' }, stats
            ? [stats.hostname, fill(t('procsCount'), { n: counts.total }), fill(t('uptime'), { t: uptimeText(stats.uptime) })].join(' · ')
            : '—')),
        h('span', { className: 'pm-meta pm-last' }, statusTime),
        h('div', { className: 'pm-controls pm-inline' },
          h('select', { 'aria-label': t('interval'), title: t('interval'), value: interval, onChange: event => setIntervalSeconds(Number(event.target.value)) },
            [2, 5, 10].map(n => h('option', { key: n, value: n }, fill(t('seconds'), { n })))),
          h('span', { className: 'pm-divider' }),
          h('button', { type: 'button', onClick: toggleRefresh, 'aria-pressed': paused, 'aria-label': paused ? t('resume') : t('pause') },
            h(Icon, { name: paused ? 'play' : 'pause', size: 15 }), paused ? t('resume') : t('pause')),
          h('button', { type: 'button', onClick: () => load(true), 'aria-label': t('refreshNow'), title: t('refreshNow'), disabled: busy },
            h(Icon, { name: 'refresh', size: 15 }))))

      const metric = (field, label, value, unit, hint, detail, extra) =>
        h('div', { className: 'pm-card', style: { '--metric': 'var(--' + (field === 'memory' ? 'mem' : field) + ')' }, title: stats ? [hint, detail, extra].filter(Boolean).join(' · ') : undefined },
          h('div', { className: 'pm-card-head' },
            h('span', { className: 'pm-label' }, label), h('span', { className: 'pm-truncate' }, stats ? hint : '—')),
          h('div', { className: 'pm-reading' },
            h('span', { className: 'pm-number' }, stats ? value : '—', stats && unit && h('span', { className: 'pm-unit' }, unit)),
            h(Trend, { history, field, label, t })),
          h('div', { className: 'pm-meta pm-truncate' }, stats ? detail : '—'))
      const grid = h('div', { className: 'pm-grid' },
        metric('cpu', t('cpuLabel'), cpuPercent.toFixed(1), '%', fill(t('coresCount'), { n: stats?.cores }),
          fill(t('running'), { n: procs.filter(item => item.state === 'running').length })),
        metric('memory', t('memLabel'), Number(memory.usedPercent).toFixed(1), '%', formatBytes(memory.totalBytes),
          fill(t('memoryUsed'), { used: formatBytes(memory.usedBytes), swap: formatBytes(swap.usedBytes) }),
          fill(t('swapTotal'), { used: formatBytes(swap.usedBytes), total: formatBytes(swap.totalBytes) })),
        metric('load', t('loadLabel'), Number(loadAvg.one).toFixed(2), '', t('oneMinute'),
          fill(t('loadHistory'), { five: Number(loadAvg.five).toFixed(2), fifteen: Number(loadAvg.fifteen).toFixed(2) })))

      const sectionButton = (value, label, total) =>
        h('button', {
          type: 'button', 'aria-pressed': filter === value, onClick: () => setFilter(value),
        }, label, h('span', { className: 'pm-count' }, total))
      const clearSearch = () => {
        setQInput('')
        setQ('')
        searchRef.current?.focus()
      }
      const toolbar = h('div', { className: 'pm-toolbar' },
        h('div', { className: 'pm-group', role: 'group', 'aria-label': t('scope') },
          sectionButton('all', t('filterAll'), counts.total),
          sectionButton('user', t('filterUser'), counts.user),
          sectionButton('system', t('filterSystem'), counts.system)),
        h('div', { className: 'pm-search pm-inline' },
          h(Icon, { name: 'search', size: 16 }),
          h('input', {
            type: 'search', ref: searchRef, value: qInput, placeholder: t('searchPlaceholder'),
            'aria-label': t('searchPlaceholder'), spellCheck: false, autoComplete: 'off',
            onChange: event => setQInput(event.target.value),
            onKeyDown: event => {
              if (event.key === 'Escape' && qInput && !event.nativeEvent?.isComposing) {
                event.stopPropagation()
                event.preventDefault()
                clearSearch()
              }
            },
          }),
          qInput && h('button', { type: 'button', className: 'pm-icon', onClick: clearSearch, 'aria-label': t('clear') },
            h(Icon, { name: 'close' }))))

      const sortHead = (column, label) => {
        const active = sort.column === column
        const title = column === 'cpu' ? t('sortByCpu') : t('sortByMem')
        return h('button', {
          type: 'button', onClick: () => toggledSort(column), 'aria-label': title, 'aria-pressed': active,
          title: active ? title + ' · ' + t(sort.asc ? 'ascending' : 'descending') : title,
        }, label, active && h('span', { className: sort.asc ? 'pm-sort pm-up' : 'pm-sort', 'aria-hidden': true }))
      }
      const tableHead = h('div', { className: ROW_CLASS + ' pm-head' },
        h('span', null, t('colProcess')),
        h('span', { className: 'pm-user' }, t('colUser')),
        h('span', { className: 'pm-pid' }, t('colPid')),
        sortHead('mem', t('colMem')), sortHead('cpu', t('colCpu')))

      const tableBody = rowWindow.length
        ? h('div', { role: 'listbox', 'aria-label': t('colProcess'), className: 'pm-list' },
            rowWindow.map((item, index) =>
              h(MemoProcRow, {
                key: item.pid + '/' + item.startedAt, pid: item.pid, startedAt: item.startedAt, state: item.state,
                name: item.name, user: item.user, cpu: item.cpu, mem: item.mem, rss: item.rss, isSystem: item.isSystem,
                selected: selectedRow === item, tabbable: selectedRow ? selectedRow === item : index === 0,
                onToggle: toggleRow, t,
              })))
        : h('div', { className: 'pm-empty', role: 'status' },
            initialState ? t('loading') : error ? t('errorLabel') : t('empty'),
            (q || filter !== 'all') && h('button', { type: 'button', onClick: () => { clearSearch(); setFilter('all') } }, t('reset')))

      const expanded = rowsLimit === Infinity
      const details = item => fill(t('metaLine'), {
        pid: item.pid, user: item.user || t('unknownUser'), cpu: percentText(item.cpu), mem: formatBytes(item.rss),
      })
      const selectedInfo = selectedRow && h('div', { className: 'pm-info', title: selectedRow.name },
        h('strong', { className: 'pm-truncate' }, nameParts(selectedRow.name).name),
        h('span', { className: 'pm-truncate', title: details(selectedRow) },
          'PID ' + selectedRow.pid + ' · ' + (selectedRow.user || t('unknownUser')),
          h('span', { className: 'pm-extra' }, ' · CPU ' + percentText(selectedRow.cpu) + ' · ' + t('memLabel') + ' ' + formatBytes(selectedRow.rss))))
      const footer = h('div', { className: 'pm-footer' },
        selectedInfo || h('span', { className: 'pm-info' }, fill(t('showing'), { shown: rowWindow.length, n: visibleProcs.length })),
        !selectedRow && visibleProcs.length > PANEL_PAGE_ROWS &&
          h('button', { type: 'button', className: 'pm-text', onClick: () => setRowsLimit(expanded ? PANEL_PAGE_ROWS : Infinity) },
            fill(t(expanded ? 'showTop' : 'showAll'), { n: expanded ? PANEL_PAGE_ROWS : visibleProcs.length })),
        selectedRow && h('button', { type: 'button', className: 'pm-icon', onClick: () => setSelected(null), 'aria-label': t('deselect') }, h(Icon, { name: 'close' })),
        h('button', {
          type: 'button', className: 'pm-button pm-end', ref: endButtonRef,
          onClick: openKillDialog, disabled: !canKill || killBusy,
          title: !selectedRow ? t('noRowSelected') : selectedRow.isSystem ? t('systemNoKill') : details(selectedRow),
        }, selectedRow?.isSystem ? t('systemProtected') : t('killProcess')))

      const notice = (message, alert, dismiss) => h('div', { className: 'pm-alert', role: alert ? 'alert' : 'status' },
        h(Icon, { name: alert ? 'alert' : 'check' }),
        h('span', { className: 'pm-info' }, message),
        dismiss
          ? h('button', { type: 'button', className: 'pm-icon', onClick: dismiss, 'aria-label': t('dismiss') }, h(Icon, { name: 'close' }))
          : h('button', { type: 'button', className: 'pm-button', disabled: busy, onClick: () => load(true) }, t('retry')))

      const killDialog = killTarget && h('dialog', {
        className: 'pm-dialog', ref: dialogRef, 'aria-label': t('killTitle'),
        onCancel: event => { event.preventDefault(); closeKillDialog() },
        onClick: event => {
          if (event.target !== event.currentTarget) return
          const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect()
          if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) closeKillDialog()
        },
      },
        h('h2', null, t('killTitle')),
        h('p', null, t('killTip')),
        h('div', { className: 'pm-target' },
          h('strong', null, nameParts(killTarget.name).name),
          h('div', { className: 'pm-meta' }, details(killTarget)),
          h('div', { className: 'pm-meta' }, killTarget.name)),
        h('div', { className: 'pm-inline pm-dialog-actions' },
          h('button', {
            ref: cancelRef, autoFocus: true, type: 'button', className: 'pm-button', disabled: killBusy, onClick: closeKillDialog,
          }, t('cancel')),
          h('button', {
            type: 'button', className: 'pm-confirm', disabled: killBusy || !canKill || !sameProcess(killTarget, selectedRow), onClick: confirmKill,
          }, killBusy ? t('killing') : t('confirmKill'))))

      return h('div', { className: NS + '-panel', ref: panelRef },
        h('div', { className: 'pm-inner' },
          header, grid, toolbar,
          h('div', { className: 'pm-table', ref: tableRef }, tableHead, tableBody,
            h('div', { className: 'pm-sticky' },
              error && notice(error, true),
              toast && notice(toast.text, toast.kind === 'err', () => setToast(null)),
              footer))),
        killDialog)
    }

    // ── registration ─────────────────────────────────────────────────────────

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = makeT(ctx)
        const disposers = []

        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'dsh-procmon: dictionaries')

        disposers.push(
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: PANEL_ORDER,
                label: () => t('title'),
                locale: NS,
              },
              ownerProps => h(PulseGlyph, ownerProps && typeof ownerProps === 'object' ? ownerProps : {}),
            ),
          ),
        )

        disposers.push(
          ctx.slots.inject('main', () =>
            ctx.slots.register(
              {
                name: 'main',
                key: PANEL_ID,
                locale: NS,
              },
              () => h(Panel, { t }),
            ),
          ),
        )

        return () => {
          for (const dispose of disposers) {
            try {
              if (typeof dispose === 'function') dispose()
            } catch {
              /* already disposed */
            }
          }
        }
      },
    }
  },
})
