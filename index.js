/**
 * dsh-procmon — Host half (v0.5).
 *
 * 按需采样本机进程与系统负载（ps / vm_stat / sysctl + os 模块），带短 TTL 缓存，
 * 并通过同源 HTTP 路由 /api/dsh-procmon/state 提供给 Web 面板。
 * 不落盘、不常驻定时器：面板关闭后没有事件循环负担。
 *
 * 进程属主区分：root / daemon / 下划线开头的系统服务账号（_windowserver 等）→ 系统进程，
 * 其余 → 用户进程。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'

const execFileAsync = promisify(execFile)

const BASE = '/api/dsh-procmon'
/** 进程快照缓存：2 秒轮询 + 多个消费者共享一次 ps。 */
const SNAPSHOT_TTL_MS = 1400
/** 内存/交换与 CPU 占用快照的独立刷新节律（比进程表轻，可单独更频繁）。 */
const SYSTEM_TTL_MS = 900
const SAMPLE_OPTIONS = { timeout: 3500, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }
/** ps 列格式串：定点采样（kill 复核）与全表采样共用，保证解析语义一致。 */
const PS_FORMAT = 'pid=,ppid=,user=,pcpu=,pmem=,rss=,state=,lstart=,comm='
const PS_ARGS = ['-axww', '-o', PS_FORMAT]

/** 并发请求共享一次采样，失效前启动的旧任务不能回填缓存。 */
function createSampler(ttl, sample) {
  let pending = null
  let cache = null
  const read = now => {
    if (cache && now >= cache.at && now - cache.at < ttl) return Promise.resolve(cache.value)
    if (pending) return pending
    const job = Promise.resolve().then(() => sample(now)).then(value => {
      if (pending === job) cache = { at: now, value }
      return value
    }).finally(() => {
      if (pending === job) pending = null
    })
    pending = job
    return job
  }
  read.invalidate = () => { pending = cache = null }
  return read
}

export const inject = ['webServer']

function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function readJsonBody(request, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    let settled = false
    request.on('data', chunk => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > limit) {
        settled = true
        reject(new HttpError(413, 'body-too-large', '请求内容过大'))
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        resolve(parsed !== null && typeof parsed === 'object' ? parsed : {})
      } catch {
        reject(new HttpError(400, 'invalid-json', '请求体不是合法 JSON'))
      }
    })
    request.on('error', error => {
      if (settled) return
      settled = true
      reject(error instanceof Error ? error : new HttpError(400, 'invalid-input', '读取请求失败'))
    })
  })
}

/** 只接受本机同源请求（面板 POST 的 CSRF 底线）。 */
function sameOrigin(request) {
  const origin = request.headers.origin
  if (origin === undefined || origin === '') return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

/* ---------- system metrics ---------- */

let lastCpu = null // { at, times, usagePercent }

/** 用 os.cpus() 相邻两次快照的 tick 差计算整机 CPU 占用；间隔太短就沿用上次值。 */
function cpuUsagePercent(now, coresArg) {
  const cores = Array.isArray(coresArg) && coresArg.length > 0 ? coresArg : os.cpus()
  if (cores.length === 0) return 0
  // tick 数据在 core.times 里；缺字段的核直接跳过该帧。
  const times = []
  for (const core of cores) {
    const entry = core && typeof core.times === 'object' && core.times !== null ? core.times : null
    if (entry === null || !Number.isFinite(Number(entry.user))) return 0
    times.push({ user: Number(entry.user ?? 0), nice: Number(entry.nice ?? 0), sys: Number(entry.sys ?? 0), irq: Number(entry.irq ?? 0), idle: Number(entry.idle ?? 0), steal: Number(entry.steal ?? 0) })
  }
  const usageBetween = (leftTimes, rightTimes) => {
    let busyAll = 0
    let totalAll = 0
    for (let index = 0; index < Math.min(rightTimes.length, leftTimes.length); index += 1) {
      const right = rightTimes[index]
      const left = leftTimes[index]
      const busy = (right.user - left.user) + (right.nice - left.nice) + (right.sys - left.sys) + (right.irq - left.irq)
      const total = busy + (right.idle - left.idle) + (right.steal - left.steal)
      if (total <= 0) continue
      busyAll += Math.max(0, busy)
      totalAll += total
    }
    return totalAll > 0 ? Math.min(100, Math.round((busyAll / totalAll) * 1000) / 10) : 0
  }
  if (lastCpu !== null) {
    const gap = now - lastCpu.at
    if (gap < 250 && Number.isFinite(lastCpu.usagePercent)) return lastCpu.usagePercent
    if (gap >= 250) {
      const usage = usageBetween(lastCpu.times, times)
      lastCpu = { at: now, times, usagePercent: usage }
      return usage
    }
    return lastCpu.usagePercent
  }
  // 首次调用没有上一帧，按累计 tick 的忙/闲占比先给一帧估值，下一次轮询即为真实差分。
  const busyAll = times.reduce((sum, entry) => sum + entry.user + entry.nice + entry.sys + entry.irq, 0)
  const idleAll = times.reduce((sum, entry) => sum + entry.idle, 0)
  const usage = busyAll + idleAll > 0 ? Math.min(100, Math.round((busyAll / (busyAll + idleAll)) * 1000) / 10) : 0
  lastCpu = { at: now, times, usagePercent: usage }
  return usage
}

/** vm_stat 解析结果（macOS 语义：可用 ≈ free + speculative + purgeable + inactive）。 */
async function vmMemory() {
  const { stdout } = await execFileAsync('/usr/bin/vm_stat', [], SAMPLE_OPTIONS)
  const lines = String(stdout ?? '').split('\n')
  let pageSize = 0
  const pages = { free: 0, speculative: 0, purgeable: 0, inactive: 0 }
  for (const line of lines) {
    const size = /page size of\s+(\d+)\s+bytes/.exec(line)
    if (size !== null) {
      pageSize = Number(size[1])
      continue
    }
    const hit = /^Pages\s+(free|speculative|purgeable|inactive):\s+(\d+)/.exec(line)
    if (hit === null) continue
    pages[hit[1]] = Number(hit[2])
  }
  if (pageSize <= 0) throw new Error('vm_stat output unexpected')
  const availableBytes = pageSize * (pages.free + pages.speculative + pages.purgeable + pages.inactive)
  return {
    usedBytes: Math.max(0, os.totalmem() - availableBytes),
    totalBytes: os.totalmem(),
  }
}

function osFallbackMemory() {
  const total = os.totalmem()
  return { usedBytes: Math.max(0, total - os.freemem()), totalBytes: total }
}

async function swapUsage() {
  try {
    const { stdout } = await execFileAsync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], SAMPLE_OPTIONS)
    // 形如 "total = 1024.00M used = 512.00M free = 512.00M (encrypted)"
    const total = /total =\s*([\d.]+)M/.exec(String(stdout ?? ''))
    const used = /used =\s*([\d.]+)M/.exec(String(stdout ?? ''))
    return {
      totalBytes: total !== null ? Math.round(Number(total[1]) * 1024 * 1024) : 0,
      usedBytes: used !== null ? Math.round(Number(used[1]) * 1024 * 1024) : 0,
    }
  } catch {
    return { totalBytes: 0, usedBytes: 0 }
  }
}

/** 系统级指标（CPU/内存/交换/负载），独立于进程快照做 TTL。 */
const systemSample = createSampler(SYSTEM_TTL_MS, sampleSystem)
/** 主机名基本不变，os.hostname() 每次调用都可能触发系统调用，记住一次即可。 */
let hostnameText = ''

async function sampleSystem(now) {
  const cores = os.cpus()
  const load = os.loadavg()
  const usagePercent = cpuUsagePercent(now, cores)
  // vm_stat 与 sysctl 互相独立，并行跑省一半采样延迟。
  const [swap, memory] = await Promise.all([swapUsage(), vmMemory().catch(() => osFallbackMemory())])
  const value = {
    cores: cores.length,
    uptime: os.uptime(),
    hostname: hostnameText === '' ? (hostnameText = os.hostname()) : hostnameText,
    cpu: { usagePercent },
    memory: {
      usedBytes: memory.usedBytes,
      totalBytes: memory.totalBytes,
      usedPercent: memory.totalBytes > 0 ? Math.round((memory.usedBytes / memory.totalBytes) * 1000) / 10 : 0,
    },
    swap,
    load: { one: load[0], five: load[1], fifteen: load[2] },
  }
  return value
}

/* ---------- process snapshot ---------- */

function stateLabel(raw) {
  const code = String(raw ?? '').charAt(0).toUpperCase()
  if (code === 'R' || code === 'D') return 'running'
  if (code === 'Z') return 'zombie'
  if (code === 'T') return 'stopped'
  return 'sleeping'
}

const processSnapshot = createSampler(SNAPSHOT_TTL_MS, sampleProcesses)

/** ps 输出统一解析器：全表采样与 kill 定点采样共用同一套列语义。 */
function parseProcessTable(stdout, withStart = false) {
  const procs = []
  for (const line of String(stdout ?? '').split('\n')) {
    if (line.trim() === '') continue
    const tokens = line.trim().split(/\s+/)
    if (tokens.length < 8) continue
    const pid = Number(tokens[0])
    const ppid = Number(tokens[1])
    const user = tokens[2]
    const cpu = Number(tokens[3])
    const mem = Number(tokens[4])
    const rssKb = Number(tokens[5])
    if (!Number.isSafeInteger(pid) || pid <= 0) continue
    // LC_ALL=C 下 lstart 固定为五段，例如 Sun Dec 13 22:11:37 2026。
    const startedAt = withStart ? tokens.slice(7, 12).join(' ') : ''
    if (withStart && !/^[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/.test(startedAt)) continue
    const name = tokens.slice(withStart ? 12 : 7).join(' ')
    if (name === '') continue
    procs.push({
      pid,
      startedAt,
      ppid: Number.isFinite(ppid) ? ppid : 0,
      user,
      isSystem: user === 'root' || user === 'daemon' || user.startsWith('_'),
      cpu: Number.isFinite(cpu) ? Math.max(0, Math.round(cpu * 10) / 10) : 0,
      mem: Number.isFinite(mem) ? Math.max(0, Math.round(mem * 10) / 10) : 0,
      rss: Number.isFinite(rssKb) ? Math.max(0, rssKb * 1024) : 0,
      // 列在第 7 位（索引 6）：此前误读索引 5（rss），导致所有行恒为 sleeping、运行/僵尸徽标永不点亮。
      state: stateLabel(tokens[6]),
      name,
    })
  }
  return procs
}

/** 只读一个 PID 的那一行：同格式串、同解析，成本从全表 ~20ms 降到毫秒级。 */
async function readOneProcess(pid) {
  let stdout = ''
  try {
    const result = await execFileAsync('/bin/ps', ['-p', String(pid), '-ww', '-o', PS_FORMAT], SAMPLE_OPTIONS)
    stdout = String(result.stdout ?? '')
  } catch (error) {
    if (error.code === 1 && (!error.stderr?.trim() || /process id too large/i.test(error.stderr))) return null
    throw new HttpError(503, 'verify-failed', '无法复核进程状态，请刷新后重试')
  }
  if (!stdout.trim()) return null
  const row = parseProcessTable(stdout, true).find(proc => proc.pid === pid)
  if (!row) throw new HttpError(503, 'verify-failed', '无法解析进程状态，请刷新后重试')
  return row
}

async function sampleProcesses(now) {
  const { stdout } = await execFileAsync('/bin/ps', PS_ARGS, SAMPLE_OPTIONS)
  return summarizeProcesses(stdout, now)
}

function summarizeProcesses(stdout, now) {
  const procs = parseProcessTable(stdout, true)
  if (!procs.length) throw new Error('未能读取进程列表')
  let userCount = 0
  let systemCount = 0
  for (const proc of procs) {
    if (proc.isSystem) systemCount += 1
    else userCount += 1
  }
  procs.sort((left, right) => right.cpu - left.cpu || right.rss - left.rss || left.pid - right.pid)
  return {
    procs,
    sampledAt: new Date(now).toISOString(),
    counts: {
      total: procs.length,
      user: userCount,
      system: systemCount,
    },
  }
}

/* ---------- builders ---------- */

async function buildState() {
  const now = Date.now()
  const [system, snapshot] = await Promise.all([systemSample(now), processSnapshot(now)])
  return {
    ok: true,
    ...system,
    ...snapshot,
  }
}

/* ---------- kill ---------- */

const KILL_SETTLE_MS = 600

/**
 * 结束一个用户进程（SIGTERM）。
 * 四道闸：pid 合法性/保护名单 → 定点核对名称和启动时间（降低 PID 复用风险）→ 系统进程拒绝 → 发送后复查。
 * 校验用 readOneProcess（同一格式串、同一解析）现读现核，不复用 TTL 缓存里的旧表；
 * 成本也比此前“整表重拉两次”低得多。
 */
async function killProcess(body) {
  const pid = body.pid
  const name = typeof body.name === 'string' ? body.name : ''
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2147483647) throw new HttpError(400, 'invalid-input', '无效的 PID')
  if (name === '') throw new HttpError(400, 'invalid-input', '请求缺少进程名')
  if (pid === process.pid) throw new HttpError(403, 'protected-process', '这是面板所在的主进程，拒绝结束')

  const before = await readOneProcess(pid)
  if (before === null || before.name !== name) throw new HttpError(409, 'process-reused', '进程已退出或 PID 已被其他进程复用')
  if (before.isSystem) throw new HttpError(403, 'system-process', '系统关键进程，拒绝结束')

  if (!before.startedAt || body.startedAt !== before.startedAt) {
    throw new HttpError(409, 'process-reused', '进程启动时间不符，请刷新列表后重新选择')
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch (error) {
    if (error.code === 'ESRCH') throw new HttpError(409, 'process-reused', '目标进程已退出')
    if (error.code === 'EPERM') throw new HttpError(403, 'no-permission', '当前用户没有权限结束该进程')
    throw new HttpError(500, 'kill-failed', errorMessage(error))
  }

  await new Promise(resolve => setTimeout(resolve, KILL_SETTLE_MS))
  processSnapshot.invalidate()
  const after = await readOneProcess(pid)
  const alive = after !== null && after.startedAt === before.startedAt
  return {
    ok: true,
    killed: !alive,
    signal: 'SIGTERM',
    reason: alive ? '进程收到结束信号后仍未退出（可能正在退出中，或需要强制结束）' : '',
  }
}

/* ---------- http helpers ---------- */

function sendJson(response, statusCode, value) {
  if (response.headersSent) {
    response.end()
    return
  }
  const body = JSON.stringify(value)
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(body)
}

/* ---------- plugin entry ---------- */

export function apply(ctx) {
  const disposers = []

  /** 采样态失败时返回 503 让面板显示错误横幅；缓存命中时不打进程子进程。 */
  const handler = async (request, response) => {
    if (String(request.method ?? 'GET').toUpperCase() !== 'GET') {
      response.writeHead(405, { allow: 'GET' })
      response.end()
      return
    }
    try {
      sendJson(response, 200, await buildState())
    } catch (error) {
      sendJson(response, 503, { ok: false, error: errorMessage(error), code: 'sample-failed' })
    }
  }

  disposers.push(ctx.webServer.register({ kind: 'exact', path: `${BASE}/state`, handler: handler }))

  disposers.push(
    ctx.webServer.register({
      kind: 'exact',
      path: `${BASE}/kill`,
      handler: async (request, response) => {
        if (String(request.method ?? 'GET').toUpperCase() !== 'POST') {
          response.writeHead(405, { allow: 'POST' })
          response.end()
          return
        }
        if (!sameOrigin(request)) {
          sendJson(response, 403, { ok: false, error: '只接受本机同源请求', code: 'cross-origin' })
          return
        }
        try {
          sendJson(response, 200, await killProcess(await readJsonBody(request)))
        } catch (error) {
          const status = error instanceof HttpError ? error.status : 500
          const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'kill-failed'
          sendJson(response, status, { ok: false, error: errorMessage(error), code })
        }
      },
    }),
  )

  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* 已在别处释放 */
      }
    }
  }
}

/** 内部测试出口：node -e 直接采样/结束验证，不经 HTTP 路由。 */
export const __internals = { buildState, killProcess, processSnapshot, systemSample, readOneProcess, parseProcessTable, summarizeProcesses, createSampler }
