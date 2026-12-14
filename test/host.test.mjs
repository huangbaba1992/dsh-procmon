/**
 * dsh-procmon Host 回归测试（v0.4）。
 *
 * 覆盖：
 * - parseProcessTable 列语义：state 在第 7 列（回归 tokens[5] 误读 rss 的老 bug）、
 *   系统/用户分类、多词进程名、坏行容错。
 * - buildState 实机采样：拓扑字段、state 取值域、计数守恒、内存口径。
 * - readOneProcess 定点采样：存在/缺失两种结局。
 * - killProcess 四道闸：pid 非法、主进程、系统进程、同名校验（防 PID 复用），
 *   以及对真实 sleep 子进程的 SIGTERM 全流程。
 *
 * 运行：npm test（node --test test/host.test.mjs）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { __internals } from '../index.js'

const { buildState, killProcess, processSnapshot, systemSample, readOneProcess, parseProcessTable } = __internals

function httpErrorKind(error) {
  if (error === undefined || error === null) return null
  const status = typeof error.status === 'number' ? error.status : 0
  const code = typeof error.code === 'string' ? error.code : ''
  return `${status}/${code}`
}

function spawnSleep(seconds) {
  return spawn('/bin/sleep', [String(seconds)], { stdio: 'ignore' })
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

test('parseProcessTable: state 列在第 7 位（回归 rss 误读 bug）', () => {
  const table =
    '  900     1 huanglong   12.3  4.5  76543 R+   /usr/bin/one two three\n' +
    '  901     1 root        0.0  0.2   9999 S    /sbin/launchd\n' +
    '  902     1 _windowserver 3.1 0.6 55555 U   /System/Lib/ws\n'
  const rows = parseProcessTable(table)
  assert.equal(rows.length, 3)

  assert.equal(rows[0].pid, 900)
  assert.equal(rows[0].ppid, 1)
  assert.equal(rows[0].user, 'huanglong')
  assert.equal(rows[0].isSystem, false)
  assert.equal(rows[0].cpu, 12.3)
  assert.equal(rows[0].mem, 4.5)
  assert.equal(rows[0].rss, 76543 * 1024)
  assert.equal(rows[0].state, 'running')
  assert.equal(rows[0].name, '/usr/bin/one two three')

  assert.equal(rows[1].isSystem, true)
  assert.equal(rows[1].state, 'sleeping')

  assert.equal(rows[2].state, 'sleeping') // 'U' 不在 R/D 名单里，按惯例归为 sleeping
  assert.equal(rows[2].isSystem, true)
})

test('parseProcessTable: 僵尸/停止/坏行', () => {
  const table =
    ' 903     1 huanglong 0 0 1 Z  /bin/zombie\n' +
    ' 904     1 huanglong 0 0 2 T  /bin/stopped\n' +
    '   short line\n' +
    '   1 1 huanglong 0 0 3 S\n' + // 名字为空 → 丢弃
    '  01 1 huanglong 0 0 4 X /bin/ok\n'
  const rows = parseProcessTable(table)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].state, 'zombie')
  assert.equal(rows[1].state, 'stopped')
  assert.equal(rows[2].pid, 1)
})

test('processSnapshot 实机：计数守恒且 ≥1 进程', async () => {
  const snapshot = await processSnapshot(Date.now())
  assert.ok(snapshot.procs.length > 0)
  assert.equal(snapshot.counts.total, snapshot.procs.length)
  assert.equal(snapshot.counts.user + snapshot.counts.system, snapshot.counts.total)
  for (const proc of snapshot.procs) {
    assert.ok(proc.pid > 0)
    assert.ok(['running', 'zombie', 'stopped', 'sleeping'].includes(proc.state))
    assert.ok(proc.rss >= 0)
    assert.ok(typeof proc.name === 'string' && proc.name !== '')
  }
  // 第二次在 TTL 内应命中缓存，counts 不再重算（直接复用同一对象）。
  const again = await processSnapshot(Date.now())
  assert.equal(again, snapshot)
})

test('processSnapshot 实机：排序为 CPU 降序', async () => {
  const snapshot = await processSnapshot(Date.now())
  for (let index = 1; index < snapshot.procs.length; index += 1) {
    const left = snapshot.procs[index - 1]
    const right = snapshot.procs[index]
    assert.ok(left.cpu >= right.cpu, `row ${index}: ${left.cpu} < ${right.cpu}`)
  }
})

test('buildState 实机：字段齐全、口径合法', async () => {
  const state = await buildState()
  assert.equal(state.ok, true)
  assert.ok(Number.isFinite(Date.parse(state.sampledAt)))
  assert.ok(state.cores > 0)
  assert.ok(state.cpu.usagePercent >= 0 && state.cpu.usagePercent <= 100)
  assert.ok(state.memory.usedBytes >= 0 && state.memory.usedBytes <= state.memory.totalBytes)
  assert.ok(Number.isFinite(state.memory.usedPercent))
  assert.ok(state.swap.usedBytes >= 0)
  assert.ok(state.hostname.length > 0)
  assert.ok(state.procs.length > 0)
})

test('readOneProcess：存在与缺失', async () => {
  const known = await readOneProcess(process.pid)
  assert.ok(known?.startedAt)
  const row = await readOneProcess(known.pid)
  assert.ok(row !== null)
  assert.equal(row.pid, known.pid)

  // 不存在的 PID：ps 无输出 → null
  const missing = await readOneProcess(999999)
  assert.equal(missing, null)
})

test('killProcess 闸一：pid 非法直接拒绝', async () => {
  await assert.rejects(killProcess({ pid: 1, name: '/sbin/launchd' }), error => {
    assert.equal(httpErrorKind(error), '400/invalid-input')
    return true
  })
  await assert.rejects(killProcess({ pid: 12.5, name: 'x' }), error => {
    assert.equal(httpErrorKind(error), '400/invalid-input')
    return true
  })
  await assert.rejects(killProcess({ pid: 2, name: '' }), error => {
    assert.equal(httpErrorKind(error), '400/invalid-input')
    return true
  })
})

test('killProcess 闸二：主进程拒绝', async () => {
  await assert.rejects(killProcess({ pid: process.pid, name: 'self' }), error => {
    assert.equal(httpErrorKind(error), '403/protected-process')
    return true
  })
})

test('killProcess 闸三：系统进程拒绝（不发送信号）', async () => {
  const snapshot = await processSnapshot(Date.now())
  const candidate = snapshot.procs.find(
    proc => proc.isSystem && proc.name.startsWith('/usr/libexec') && proc.state !== 'zombie',
  )
  if (candidate === undefined) return // 实机没有此类进程时跳过
  const fresh = await readOneProcess(candidate.pid)
  if (fresh === null || fresh.name !== candidate.name) return // 竞争竞态：进程刚消失
  await assert.rejects(killProcess({ pid: candidate.pid, name: candidate.name }), error => {
    assert.equal(httpErrorKind(error), '403/system-process')
    return true
  })
})

test('killProcess 闸四：同名校验拦截错误名字（防 PID 复用）', async () => {
  const child = spawnSleep(30)
  try {
    await wait(80)
    const row = await readOneProcess(child.pid)
    assert.ok(row !== null, 'sleep 子进程应能在定点采样里出现')
    const wrongName = row.name.replace(/[^/]*$/, 'not-the-same-bin')
    await assert.rejects(killProcess({ pid: child.pid, name: wrongName }), error => {
      assert.equal(httpErrorKind(error), '409/process-reused')
      return true
    })
    for (const startedAt of [undefined, 'old']) {
      await assert.rejects(killProcess({ pid: child.pid, name: row.name, startedAt }), { code: 'process-reused' })
    }
    // 错误名字和过期时间都不应结束进程。
    const still = await readOneProcess(child.pid)
    assert.ok(still !== null)
  } finally {
    child.kill('SIGKILL')
  }
})

test('killProcess 闸五：已退出/复用 PID → process-reused', async () => {
  await assert.rejects(killProcess({ pid: 999999, name: 'nobody' }), error => {
    assert.equal(httpErrorKind(error), '409/process-reused')
    return true
  })
})

test('killProcess 全流程：SIGTERM 真结束一个 sleep', async () => {
  const child = spawnSleep(30)
  try {
    await wait(80)
    const row = await readOneProcess(child.pid)
    assert.ok(row !== null)
    const result = await killProcess({ pid: child.pid, name: row.name, startedAt: row.startedAt })
    assert.equal(result.ok, true)
    assert.equal(result.killed, true)
    await wait(120)
    const after = await readOneProcess(child.pid)
    assert.equal(after, null, 'sleep 收到 SIGTERM 后应退出且不在 ps 中')
  } finally {
    child.kill('SIGKILL')
  }
})

test('killProcess 收尾复查：SIGTERM 后仍存活 → killed=false 带原因', async () => {
  // 用一个忽略 SIGTERM 的进程：node -e 挂 SIGTERM 处理器并睡眠 5 秒。
  const child = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setTimeout(() => {}, 5000);'], {
    stdio: 'ignore',
  })
  try {
    await wait(300)
    const row = await readOneProcess(child.pid)
    assert.ok(row !== null)
    const result = await killProcess({ pid: child.pid, name: row.name, startedAt: row.startedAt })
    assert.equal(result.ok, true)
    assert.equal(result.killed, false)
    assert.ok(typeof result.reason === 'string' && result.reason !== '')
  } finally {
    child.kill('SIGKILL')
    await wait(50)
  }
})

test('超过 800 行仍可查到低 CPU 的大内存进程，启动时间和多词路径不串列', () => {
  const rows = Array.from({ length: 901 }, (_, i) =>
    `${i + 1} 1 alice ${900 - i} 0.2 ${i + 1} S Sun Dec  6 12:00:00 2026 /Applications/Some App`)
  const snapshot = __internals.summarizeProcesses(rows.join('\n'), Date.now())
  assert.equal(snapshot.procs.length, 901)
  assert.equal(snapshot.procs.at(-1).pid, 901)
  assert.equal(snapshot.procs.at(-1).name, '/Applications/Some App')
  assert.equal(snapshot.procs.at(-1).startedAt, 'Sun Dec 6 12:00:00 2026')
})

test('同时采样合并，失败可重试，过期请求不污染新缓存', async () => {
  let calls = 0
  let finish
  const read = __internals.createSampler(50, async () => {
    calls += 1
    if (calls === 1) throw new Error('retry')
    if (calls === 2) return new Promise(resolve => { finish = resolve })
    return calls
  })
  await assert.rejects(read(1), /retry/)
  const pending = read(2)
  assert.equal(read(3), pending)
  await Promise.resolve()
  read.invalidate()
  assert.equal(await read(4), 3)
  finish(2)
  assert.equal(await pending, 2)
  assert.equal(await read(5), 3)
  assert.equal(await read(54), 4)
})
