/**
 * dsh-procmon — Client 渲染冒烟测试（桩 API + React 钩子垫片，v0.6）。
 *
 * 不依赖运行中的 Harness 与真实 ps：本地桩 /state /kill 返回确定性进程数据，
 * 用最小 React/window/document 垫片渲染真实 client.js，断言：
 * 样式表注入、状态徽标（僵尸/系统）、排序切换、过滤、搜索、
 * 选中态与结束进程全流程（pid/name 传参、成功 toast、行即时移除）。
 * Host 侧行为回归在 test/host.test.mjs。
 * 运行：node test/client.test.mjs
 */
import http from 'node:http'
import vm from 'node:vm'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'

const SRC_PATH = new URL('../client.js', import.meta.url)

/* ---------------- minimal React（与 rss-feeds client.test 同套思路，补 memo） ---------------- */

const instances = new Map()
let current = null
let dirty = false

function sameDeps(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) if (!Object.is(left[index], right[index])) return false
  return true
}

function slotAt(index) {
  if (!(index in current.hooks)) current.hooks[index] = {}
  return current.hooks[index]
}

const React = {
  createElement(type, config, ...children) {
    const props = {}
    let ref = null
    if (config) {
      for (const key of Object.keys(config)) {
        if (config[key] === undefined) continue
        if (key === 'ref') ref = config[key]
        else if (key !== 'key') props[key] = config[key]
      }
    }
    const flat = []
    const push = value => {
      if (value === null || value === undefined || typeof value === 'boolean') return
      if (Array.isArray(value)) value.forEach(push)
      else flat.push(value)
    }
    children.forEach(push)
    if (flat.length > 0) props.children = flat.length === 1 ? flat[0] : flat
    if (typeof type === 'string' && ref && typeof ref === 'object') {
      ref.current = { tagName: String(type).toUpperCase(), props, focused: false, focus() { this.focused = true } }
    }
    return { type, props }
  },
  memo(fn) {
    // 冒烟环境不做协调：透传渲染函数即可让 typeof type === 'function' 便于遍历。
    return fn
  },
  useState(initial) {
    const slot = slotAt(current.index++)
    if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial
    const set = next => {
      const value = typeof next === 'function' ? next(slot.value) : next
      if (Object.is(value, slot.value)) return
      slot.value = value
      dirty = true
    }
    return [slot.value, set]
  },
  useRef(initial) {
    const slot = slotAt(current.index++)
    if (!('current' in slot)) slot.current = initial
    return slot
  },
  useMemo(factory, deps) {
    const slot = slotAt(current.index++)
    if (!('deps' in slot) || !sameDeps(slot.deps, deps)) {
      slot.deps = deps
      slot.value = factory()
    }
    return slot.value
  },
  useCallback(fn, deps) {
    const slot = slotAt(current.index++)
    if (!('deps' in slot) || !sameDeps(slot.deps, deps)) {
      slot.deps = deps
      slot.fn = fn
    }
    return slot.fn
  },
  useEffect(fn, deps) {
    const slot = slotAt(current.index++)
    current.pending.push({ slot, fn, deps })
  },
}

function withComponent(id, fn, props) {
  let instance = instances.get(id)
  if (!instance) {
    instance = { hooks: [], index: 0, pending: [] }
    instances.set(id, instance)
  }
  current = instance
  instance.index = 0
  instance.pending = []
  const output = fn(props)
  current = null
  for (const entry of instance.pending) {
    if (Array.isArray(entry.slot.deps) && sameDeps(entry.slot.deps, entry.deps)) continue
    if (typeof entry.slot.cleanup === 'function') entry.slot.cleanup()
    entry.slot.deps = entry.deps
    const cleanup = entry.fn()
    entry.slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
  }
  return output
}

/* ---------------- stub API server（确定性进程数据） ---------------- */

const BASE_PROC = [
  { pid: 101, ppid: 1, user: 'huanglong', isSystem: false, cpu: 12.3, mem: 4.5, rss: 52428800, state: 'running', name: '/Applications/Sleepy.app/Contents/MacOS/sleepy-runner' },
  { pid: 102, ppid: 1, user: 'root', isSystem: true, cpu: 5.1, mem: 0.9, rss: 20971520, state: 'zombie', name: '/usr/libexec/zombied' },
  { pid: 103, ppid: 1, user: '_windowserver', isSystem: true, cpu: 3.2, mem: 5.5, rss: 104857600, state: 'sleeping', name: '/System/Library/WindowServer' },
  { pid: 104, ppid: 1, user: 'huanglong', isSystem: false, cpu: 0.9, mem: 21.1, rss: 419430400, state: 'sleeping', name: '/usr/bin/some-helpful-daemon' },
]

const killCalls = []

/** 扩展模式：多 220 条 sleeping 用户进程，用于验证 200 行窗口与显示全部/收起。 */
let stubMode = 0
const EXTRA_COUNT = 220

const apiServer = http.createServer((request, response) => {
  const pathname = String(request.url ?? '/').split('?')[0]
  let body = ''
  request.on('data', chunk => (body += chunk))
  request.on('end', () => {
    if (pathname === '/api/dsh-procmon/state') {
      const procs = stubMode === 0 ? BASE_PROC.map(proc => ({ startedAt: 'Sun Dec 13 22:11:37 2026', ...proc })) : [
        ...BASE_PROC.map(proc => ({ startedAt: 'Sun Dec 13 22:11:37 2026', ...proc })),
        ...Array.from({ length: EXTRA_COUNT }, (_, index) => ({
          pid: 900 + index,
          ppid: 1,
          user: 'huanglong',
          isSystem: false,
          cpu: 0.1,
          mem: 0.4,
          rss: 4 * 1024 * 1024,
          state: 'sleeping',
          name: `/usr/bin/extra-proc-${String(index).padStart(3, '0')}`,
        })),
      ]
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          ok: true,
          sampledAt: '2026-11-07T20:00:00.000Z',
          cores: 10,
          uptime: 123456,
          hostname: 'tester-mac',
          cpu: { usagePercent: 23.4 },
          memory: { usedBytes: 10 * 1024 * 1024 * 1024, totalBytes: 32 * 1024 * 1024 * 1024, usedPercent: 31.3 },
          swap: { usedBytes: 1024 * 1024 * 1024, totalBytes: 4 * 1024 * 1024 * 1024, usedPercent: 25 },
          load: { one: 1.2, five: 2.34, fifteen: 3.45 },
          procs,
          counts: { total: procs.length, user: procs.filter(proc => !proc.isSystem).length, system: procs.filter(proc => proc.isSystem).length },
        }),
      )
      return
    }
    if (pathname === '/api/dsh-procmon/kill' && request.method === 'POST') {
      let payload = {}
      try {
        payload = JSON.parse(body)
      } catch {}
      killCalls.push(payload)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ ok: true, killed: true, signal: 'SIGTERM', reason: '' }))
      return
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('no route')
  })
})

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

/* ---------------- browser stubs ---------------- */

const styleTags = []
const documentStub = {
  visibilityState: 'visible',
  getElementById: () => null,
  createElement: tag => ({ tagName: String(tag).toUpperCase(), id: '', textContent: '' }),
  head: { appendChild: child => styleTags.push(child.textContent) },
  addEventListener() {},
  removeEventListener() {},
}
const windowStub = {
  __ModuleLoader__: { load: definition => (globalThis.__procmonDefinition = definition) },
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms)
    if (handle && typeof handle.unref === 'function') handle.unref()
    return handle
  },
  clearInterval: handle => clearInterval(handle),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
  addEventListener() {},
  removeEventListener() {},
}

/* ---------------- module load + plugin context ---------------- */

const apiPort = await listen(apiServer)

const sandbox = {
  window: windowStub,
  document: documentStub,
  fetch: async (input, init) => fetch(`http://127.0.0.1:${apiPort}${String(input)}`, init),
  require: name => {
    if (name === 'react') return React
    throw new Error(`unexpected require: ${name}`)
  },
  URL,
  URLSearchParams,
  AbortController,
  Event,
  console,
  setTimeout,
  clearTimeout,
  Date,
  Math,
  JSON,
  Number,
  String,
  Object,
  Array,
  Set,
  Map,
  Error,
  Boolean,
  Promise,
  RegExp,
}
const source = await fs.readFile(SRC_PATH, 'utf8')
vm.runInNewContext(source, sandbox, { filename: SRC_PATH.pathname })
const definition = globalThis.__procmonDefinition

let dictionaries = null
const registrations = []
const pluginCtx = {
  effect(fn) {
    const dispose = fn()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  locale: {
    register(namespace, dicts) {
      dictionaries = dicts
      return () => {}
    },
    bind() {
      return key => {
        const dict = dictionaries ? dictionaries.zh ?? {} : {}
        return typeof dict[key] === 'string' ? dict[key] : key
      }
    },
  },
  slots: {
    inject(name, fn) {
      fn()
      return () => {}
    },
    register(meta, render) {
      registrations.push({ meta, render })
      return () => {}
    },
  },
}

const client = definition.factory(sandbox.require)
const disposeClient = client.apply(pluginCtx)
const main = registrations.find(entry => entry.meta.name === 'main')
const sidebar = registrations.find(entry => entry.meta.name === 'sidebar.panellist')
assert.ok(main, 'main slot 注册')
assert.ok(sidebar, 'sidebar.panellist 注册')

/* ---------------- helpers ---------------- */

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function collect(node, out) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.texts.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    node.forEach(child => collect(child, out))
    return out
  }
  const props = node.props ?? {}
  if (typeof node.type === 'function') {
    collect(node.type(props), out)
    return out
  }
  out.elements.push({ tag: node.type, props })
  collect(props.children, out)
  return out
}

function inspect(tree) {
  const out = { texts: [], elements: [] }
  collect(tree, out)
  return out
}

function renderPanel() {
  const element = main.render()
  return element && typeof element.type === 'function' ? withComponent('panel', element.type, element.props) : element
}

async function settle() {
  for (let round = 0; round < 40; round += 1) {
    renderPanel()
    await sleep(round < 5 ? 10 : 15)
    dirty = false
    renderPanel()
    if (!dirty) {
      await sleep(10)
      dirty = false
      renderPanel()
      if (!dirty) break
    }
  }
  return inspect(renderPanel())
}

const textOf = view => view.texts.join(' ')
const elementText = entry => {
  const out = { texts: [], elements: [] }
  collect(entry.props.children, out)
  return out.texts.join(' ')
}
const buttonByText = (view, label) =>
  view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes(label))
const rowEls = view =>
  view.elements.filter(
    entry =>
      entry.tag === 'div' &&
      typeof entry.props.className === 'string' &&
      entry.props.className.split(' ').includes('dsh-procmon-row') &&
      entry.props.role === 'option',
  )

async function typeSearch(view, value) {
  const input = view.elements.find(entry => entry.tag === 'input' && entry.props['aria-label'] === '搜索进程名、用户或 PID')
  assert.ok(input, '搜索输入框存在')
  input.props.onChange({ target: { value } })
  await settle() // 触发防抖 effect 的排期
  await sleep(300) // 让 200ms 真实防抖定时器落地
  return settle() // 拿到 q 生效后的稳定视图
}

/* ---------------- assertions ---------------- */

let view = await settle()

assert.ok(styleTags.length > 0, '样式表已注入')
assert.ok(styleTags[0].includes('.dsh-procmon-row'), '样式表含行网格规则')
assert.ok(styleTags[0].includes(':nth-child(2n)'), '样式表含斑马纹规则')
assert.ok(!styleTags[0].includes('--head--'), 'sanity: 无占位规则')
assert.equal(sidebar && typeof sidebar.render === 'function', true, '侧栏入口可调用')
assert.ok(textOf(view).includes('进程监视'), '面板标题')
assert.ok(textOf(view).includes('每 2 秒自动刷新'), '自动刷新状态文案')
assert.ok(textOf(view).includes('tester-mac'), '主机名展示')
assert.ok(textOf(view).includes('23.4 %'), 'CPU 卡片数值')
assert.ok(textOf(view).includes('31.3 %'), '内存百分比')
assert.ok(styleTags[0].includes('@container procmon'), '按容器宽度适配')
assert.equal(view.elements.filter(entry => entry.props['aria-label'] === '立即刷新').length, 1)
assert.ok(textOf(view).includes('僵尸'), '僵尸徽标文案')
assert.ok(textOf(view).includes('10.0 GB') || textOf(view).includes('10 GB'), '内存卡数值')

assert.equal(rowEls(view).length, 4, '渲染 4 条进程行')
const firstRow = rowEls(view)[0]
assert.ok(String(firstRow.props.className).startsWith('dsh-procmon-row'), '首行带基础类')
assert.ok(elementText(firstRow).includes('sleepy-runner'), '按 CPU 降序首行是 101')

// 结束按钮未选中时禁用
const killToolbar = view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes('结束进程'))
assert.ok(killToolbar, '结束进程按钮存在')
assert.equal(killToolbar.props.disabled, true, '未选中时禁用')

// 排序切换：按内存排序后 104（rss 400MB）排第一
const memSort = view.elements.find(entry => entry.tag === 'button' && entry.props['aria-label'] === '按内存占用排序')
assert.ok(memSort, '内存排序表头按钮')
memSort.props.onClick()
view = await settle()
assert.ok(elementText(rowEls(view)[0]).includes('some-helpful-daemon'), '内存降序首行为 104')

memSort.props.onClick()
view = await settle()
assert.ok(elementText(rowEls(view)[0]).includes('zombied'), '再次点击内存列，切换升序')
memSort.props.onClick()
view = await settle()
assert.ok(elementText(rowEls(view)[0]).includes('some-helpful-daemon'), '再次点击切回降序')

// 系统过滤
const systemTab = view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes('系统进程'))
assert.ok(systemTab, '系统过滤 tab')
systemTab.props.onClick()
view = await settle()
assert.equal(rowEls(view).length, 2, '系统过滤后 2 行')
assert.ok(rowEls(view).every(row => elementText(row).includes('系统')), '系统行带徽标')

assert.equal(rowEls(view).filter(row => row.props.tabIndex === 0).length, 1)
rowEls(view)[0].props.onKeyDown({ key:' ', preventDefault() {} })
view = await settle()
assert.ok(buttonByText(view, '系统保护').props.disabled)
assert.ok(rowEls(view).some(row => row.props['aria-selected'] === 'true'))
view.elements.find(entry => entry.props['aria-label'] === '取消选中').props.onClick()
view = await settle()

// 搜索
const allTab = view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes('全部'))
assert.ok(allTab, '全部过滤 tab')
allTab.props.onClick()
view = await settle()
view = await typeSearch(view, 'no_match')
assert.ok(textOf(view).includes('没有匹配的进程'))
buttonByText(view, '清除筛选').props.onClick()
view = await settle()
assert.equal(rowEls(view).length, 4)
await typeSearch(view, 'helpful')
view = await settle()
assert.equal(rowEls(view).length, 1, '搜索命中 1 行')
assert.ok(elementText(rowEls(view)[0]).includes('some-helpful-daemon'), '搜索筛选正确')

// 选中 + 结束进程全流程
view = await typeSearch(view, 'sleepy')
const sleepyRow = rowEls(view)[0]
assert.ok(sleepyRow, 'sleepy 行可见')
sleepyRow.props.onClick()
view = await settle()
const killEnabled = view.elements.find(
  entry => entry.tag === 'button' && elementText(entry).includes('结束进程') && !entry.props.disabled,
)
assert.ok(killEnabled, '选中用户进程后结束按钮可用')
killEnabled.props.onClick()
view = await settle()
assert.ok(textOf(view).includes('确认结束进程？'), '确认框打开')
assert.ok(textOf(view).includes('sleepy-runner'), '确认框含进程名')
const confirmButton = view.elements.find(
  entry => entry.tag === 'button' && elementText(entry).trim() === '结束进程' && entry.props.className === 'pm-confirm',
)
assert.ok(confirmButton, '危险色确认按钮')
confirmButton.props.onClick()
for (let round = 0; round < 60; round += 1) {
  if (killCalls.length === 1) break
  await sleep(20)
}
assert.equal(killCalls.length, 1, 'kill 请求已发出')
assert.equal(killCalls[0].startedAt, 'Sun Dec 13 22:11:37 2026')
assert.equal(killCalls[0].pid, 101, 'kill 携带 pid')
assert.equal(killCalls[0].name, '/Applications/Sleepy.app/Contents/MacOS/sleepy-runner', 'kill 携带完整 name')
view = await settle()
assert.ok(textOf(view).includes('已结束'), '成功 toast 文案')
assert.ok(!textOf(view).includes('确认结束进程？'), '确认框已关闭')
assert.ok(!rowEls(view).some(row => elementText(row).includes('sleepy-runner')), '被结束的行已从列表移除')

// 立即刷新按钮存在且可点（轮询防重叠由宿主页实机行为兜底）
view = await settle()
const refreshButton = view.elements.find(entry => entry.tag === 'button' && entry.props['aria-label'] === '立即刷新')
assert.ok(refreshButton, '立即刷新按钮存在')
refreshButton.props.onClick()
await sleep(60)

/* ---------- 200 行窗口：显示全部 / 收起 ---------- */

clearSearch: {
  await typeSearch(view, '')
  view = await settle()
  stubMode = 1
  refreshButton.props.onClick()
  for (let round = 0; round < 60; round += 1) {
    view = await settle()
    if (textOf(view).includes('显示全部')) break
    await sleep(40)
  }
  assert.equal(rowEls(view).length, 200, '默认窗口 200 行')
  assert.ok(textOf(view).includes('显示全部 224 个进程'), '显示全部按钮带总数')
  const showAll = view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes('显示全部'))
  assert.ok(showAll, '显示全部按钮存在')
  showAll.props.onClick()
  view = await settle()
  assert.equal(rowEls(view).length, 224, '展开后 224 行全渲染')
  const collapse = view.elements.find(entry => entry.tag === 'button' && elementText(entry).includes('收起'))
  assert.ok(collapse, '收起按钮存在')
  collapse.props.onClick()
  view = await settle()
  assert.equal(rowEls(view).length, 200, '收起回到 200 行窗口')
}

/* ---------- 暂停 / 恢复刷新 ---------- */

pauseToggle: {
  const pauseButton = view.elements.find(
    entry => entry.tag === 'button' && (entry.props['aria-label'] === '暂停刷新' || entry.props['aria-label'] === '恢复刷新'),
  )
  assert.ok(pauseButton, '暂停按钮存在')
  pauseButton.props.onClick()
  view = await settle()
  assert.ok(textOf(view).includes('已暂停'), '暂停态文案')
  assert.ok(textOf(view).includes('恢复刷新'), '暂停后显示恢复按钮')
  const resumeButton = view.elements.find(entry => entry.tag === 'button' && entry.props['aria-label'] === '恢复刷新')
  assert.ok(resumeButton, '恢复按钮存在')
  resumeButton.props.onClick()
  view = await settle()
  assert.ok(textOf(view).includes('每 2 秒自动刷新'), '恢复后回到自动刷新')
}

/* ---------- 确认框取消路径（不发 kill） ---------- */

dialogCancel: {
  const target = rowEls(view).find(row => elementText(row).includes('some-helpful-daemon'))
  assert.ok(target, '104 行在窗口内')
  target.props.onClick()
  view = await settle()
  const killEnabled = view.elements.find(
    entry => entry.tag === 'button' && elementText(entry).includes('结束进程') && !entry.props.disabled,
  )
  assert.ok(killEnabled, '选中后结束按钮可用')
  killEnabled.props.onClick()
  view = await settle()
  const dialog = view.elements.find(entry => entry.tag === 'dialog')
  assert.ok(dialog, '原生模态框存在')
  assert.ok(buttonByText(view, '取消').props.autoFocus, '默认聚焦到取消')
  assert.ok(textOf(view).includes('/usr/bin/some-helpful-daemon'), '确认框展示完整路径')
  dialog.props.onCancel({ preventDefault() {} })
  view = await settle()
  assert.ok(!textOf(view).includes('确认结束进程？'), '取消后确认框关闭')
  assert.ok(killCalls.length === 1, '取消路径不发 kill 请求')
}

assert.equal(view.elements.filter(entry => entry.tag === 'svg' && entry.props.role === 'img').length, 3)
const interval = view.elements.find(entry => entry.tag === 'select' && entry.props['aria-label'] === '刷新间隔')
interval.props.onChange({ target: { value: '5' } })
view = await settle()
assert.ok(textOf(view).includes('每 5 秒自动刷新'))
assert.ok(textOf(view).includes('最近 1 次采样'), '缓存命中不重复画点')
// 列表项的 PID 和名称相同，启动时间变化时必须取消原来的选中。
assert.ok(rowEls(view).some(row => row.props['aria-selected'] === 'true'))
BASE_PROC[3].startedAt = 'Sun Dec 13 22:12:01 2026'
await refreshButton.props.onClick()
view = await settle()
assert.ok(!rowEls(view).some(row => row.props['aria-selected'] === 'true'))
assert.equal(buttonByText(view, '结束进程').props.disabled, true)
assert.equal(killCalls.length, 1)
// 模拟发送后没有响应。加快测试计时器，确认只重读列表，绝不重复提交结束请求。
let posts = 0
let reads = 0
const originalFetch = sandbox.fetch
sandbox.fetch = async (url, init) => {
  if (!url.endsWith('/kill')) {
    reads++
    return originalFetch(url, init)
  }
  posts++
  return new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
  })
}
const originalTimer = windowStub.setTimeout
windowStub.setTimeout = (fn, ms) => originalTimer(fn, ms === 12000 ? 5 : ms)
rowEls(view).find(row => elementText(row).includes('some-helpful-daemon')).props.onClick()
view = await settle()
buttonByText(view, '结束进程').props.onClick()
view = await settle()
await view.elements.find(entry => entry.props.className === 'pm-confirm').props.onClick()
view = await settle()
assert.ok(!view.elements.some(entry => entry.tag === 'dialog'))
assert.ok(textOf(view).includes('未收到结束确认'))
assert.equal(posts, 1)
assert.ok(reads >= 1)
console.log('✔ dsh-procmon client 冒烟：全部断言通过，超时只刷新不重发')
apiServer.closeAllConnections?.()
apiServer.close()
void disposeClient
process.exit(0)
