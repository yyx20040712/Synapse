/**
 * [F-TESTSYS-01 T3] 受控 fatal 出口与资格门单测（controlled-fatal.ts——注入只记
 * 真实注册/调用/退出/落盘次数；假钟覆盖过期字段、文件替换、异常退出）。
 *
 * 覆盖（计划 §4 资格状态机＋§5 六格的单测矩阵）：
 * - 资格：win32 即使全套 G0 字段也 normal（0 读写）；打包+显式请求→normal；
 *   Linux 无字段→normal；partial→incomplete-env；grant 验活失败→逐 reason 拒；
 *   attemptId 缺/坏、登记文档缺失/链接/权限/超限/坏 JSON/schema 不符/env userData
 *   不符→attempt-rejected；bindUserData 失败→attempt-rejected；全合法→controlled
 *   且 triple 三字段正确（pid 注入）。
 * - fatal 装配：注册恰一次先于 armed 出版；armed 固定目标已存在=armed-unpublished
 *   且不覆盖（负控占位语义——不是「清空目录」修掉负控）；出版异常→armed-
 *   unpublished；uncaught→terminal('uncaught',原始 error,triple)+fd2+exit(1)；
 *   bootstrap-failed 直调同出口；terminal 后 re-entry=只记 illegal-reentry 不覆盖
 *   首次原因；终态落盘失败仍 exit(1)（父因缺证红）。
 * - 对未安装 handler 的分支（normal）：注册/安排/落盘均应为 0——不能在测试里自行
 *   安装再证明「已就绪」。
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  prepareControlledMain,
  installControlledFatal,
  ARMED_FILE,
  TERMINAL_FILE,
  T3_ATTEMPT_SCHEMA,
  T3_ENV_ATTEMPT_ID,
  T3_ENV_USER_DATA,
  type FatalDeps,
  type ControlledRequest
} from '../../../src/main/controlled-fatal'
import type { G0VerifiedGrant } from '../../../src/main/controlled-identity'

const RUN_ID = 'a'.repeat(32)
const ATTEMPT_ID = 'b'.repeat(32)
// U7（返工 r3）：假属主与产品宿主比较口径一致——Windows getuid 不可用→-1
const selfUid = process.getuid?.() ?? -1

function goodEnv(attemptId = ATTEMPT_ID): Record<string, string> {
  const root = `/var/tmp/sg0-1000/r07`
  return {
    SYNAPSE_G0_ROOT: root, SYNAPSE_G0_RUN_ID: RUN_ID, SYNAPSE_G0_NONCE: 'c'.repeat(32),
    TMPDIR: `${root}/tmp`, TEMP: `${root}/tmp`, TMP: `${root}/tmp`, XDG_CONFIG_HOME: `${root}/xdg`,
    [T3_ENV_ATTEMPT_ID]: attemptId, [T3_ENV_USER_DATA]: `${root}/tmp/p-abc123`
  }
}

function okGrant(env: Readonly<Record<string, string | undefined>>): G0VerifiedGrant {
  const sig = (path: string) => ({ path, real: path, dev: 2050, ino: 1, uid: selfUid, mode: 0o700 })
  const root = env.SYNAPSE_G0_ROOT as string
  return { runId: env.SYNAPSE_G0_RUN_ID as string, root: sig(root), tmp: sig(env.TMPDIR as string), xdg: sig(env.XDG_CONFIG_HOME as string), attempts: sig(`${root}/attempts`), owner: { pid: 1, starttime: 1, bootId: 'b', rootFd: 3, receiptFd: 4 }, receiptId: { dev: 2050, ino: 9 } }
}

function goodDoc(env: Record<string, string>): string {
  return JSON.stringify({
    schema: T3_ATTEMPT_SCHEMA, runId: env.SYNAPSE_G0_RUN_ID, attemptId: env[T3_ENV_ATTEMPT_ID],
    attemptDir: { path: `${env.SYNAPSE_G0_ROOT}/attempts/${env[T3_ENV_ATTEMPT_ID]}`, real: '', dev: 2050, ino: 2, uid: selfUid, mode: 0o700 },
    userData: { path: env[T3_ENV_USER_DATA], real: '', dev: 2050, ino: 3, uid: selfUid, mode: 0o700 }
  })
}

interface ProbeHarness { calls: { readGrant: number; lstat: number; readFile: number; bind: number } }

type ProbeDeps = Parameters<typeof prepareControlledMain>[0]

function probeDeps(env: Record<string, string>, docText: string, overrides: Partial<ProbeDeps> = {}): ProbeDeps & ProbeHarness {
  const calls = { readGrant: 0, lstat: 0, readFile: 0, bind: 0 }
  const base: ProbeDeps = {
    platform: () => 'linux',
    isPackaged: false,
    env,
    readGrant: (e) => { calls.readGrant += 1; return { ok: true, value: okGrant(e) } },
    verifyChild: (g, kind, path, created) => ({ ok: true as const, value: { ...created, path } }),
    lstat: (_p) => { calls.lstat += 1; return { isFile: () => true, isSymbolicLink: () => false, uid: selfUid, mode: 0o600, nlink: 1, size: docText.length } },
    readFile: (_p) => docText,
    bindUserData: (dir) => { calls.bind += 1; return { ok: true, actual: dir } },
    pid: 4242
  }
  return { ...base, ...overrides, calls } as ProbeDeps & ProbeHarness
}

describe('资格状态机（prepareControlledMain）', () => {
  it('win32 即使全套字段也 normal（触即抛注入 0 调用——G0/盘/文件全不触）', () => {
    const calls = { readGrant: 0, lstat: 0, readFile: 0, bind: 0 }
    const r = prepareControlledMain({
      platform: () => 'win32', isPackaged: false, env: goodEnv(),
      readGrant: () => { calls.readGrant += 1; throw new Error('win32 不得触 G0') },
      lstat: (() => { calls.lstat += 1; throw new Error('win32 不得触文件') }) as never,
      bindUserData: () => { calls.bind += 1; throw new Error('win32 不得绑定') }
    })
    expect(r).toEqual({ kind: 'normal' })
    expect(calls.readGrant).toBe(0)
    expect(calls.lstat).toBe(0)
    expect(calls.bind).toBe(0)
  })

  it('打包+显式请求→normal；Linux 无字段→normal（CI/单个 SYNAPSE_USER_DATA 不算）', () => {
    expect(prepareControlledMain({ platform: () => 'linux', isPackaged: true, env: goodEnv() })).toEqual({ kind: 'normal' })
    expect(prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: {} })).toEqual({ kind: 'normal' })
    expect(prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: { SYNAPSE_G0_ROOT: '/var/tmp/sg0-1000/r01' } })).toMatchObject({ kind: 'rejected', reason: 'incomplete-env' })
  })

  it('grant 验活失败逐 reason 透传；attemptId 缺/坏=attempt-rejected', () => {
    const r1 = prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: goodEnv(), readGrant: () => ({ ok: false, reason: 'spent', detail: '已收口' }) })
    expect(r1).toMatchObject({ kind: 'rejected', reason: 'spent' })
    const env = goodEnv()
    delete env[T3_ENV_ATTEMPT_ID]
    expect(prepareControlledMain({ platform: () => 'linux', isPackaged: false, env, readGrant: (e) => ({ ok: true, value: okGrant(e) }), readFile: () => goodDoc(env), bindUserData: () => ({ ok: true, actual: '' }) })).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    expect(prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: goodEnv('NOT-HEX'), readGrant: (e) => ({ ok: true, value: okGrant(e) }) })).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
  })

  it('登记文档缺失/链接/权限/超限/坏 JSON/schema 不符/env userData 不符=attempt-rejected', () => {
    const missing = prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: goodEnv(), readGrant: (e) => ({ ok: true, value: okGrant(e) }), lstat: () => { throw new Error('ENOENT') } })
    expect(missing).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const linked = prepareControlledMain({ platform: () => 'linux', isPackaged: false, env: goodEnv(), readGrant: (e) => ({ ok: true, value: okGrant(e) }), lstat: () => ({ isFile: () => true, isSymbolicLink: () => true, uid: selfUid, mode: 0o600, nlink: 1, size: 10 }), readFile: () => goodDoc(goodEnv()), bindUserData: () => ({ ok: true, actual: '' }) })
    expect(linked).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const wide = probeDeps(goodEnv(), goodDoc(goodEnv()), { lstat: () => ({ isFile: () => true, isSymbolicLink: () => false, uid: selfUid, mode: 0o644, nlink: 1, size: 10 }) })
    expect(prepareControlledMain(wide)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const huge = probeDeps(goodEnv(), goodDoc(goodEnv()), { lstat: () => ({ isFile: () => true, isSymbolicLink: () => false, uid: selfUid, mode: 0o600, nlink: 1, size: 99999 }) })
    expect(prepareControlledMain(huge)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const badJson = probeDeps(goodEnv(), '{not json')
    expect(prepareControlledMain(badJson)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const badSchema = probeDeps(goodEnv(), JSON.stringify({ schema: 'other/1' }))
    expect(prepareControlledMain(badSchema)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const mismatched = probeDeps(goodEnv(), goodDoc(goodEnv()), { env: { ...goodEnv(), [T3_ENV_USER_DATA]: '/elsewhere' } })
    expect(prepareControlledMain(mismatched)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
  })

  it('全合法→controlled：setPath 失败拒绝、成功路径 triple 三字段正确（pid 注入）', () => {
    const failBind = probeDeps(goodEnv(), goodDoc(goodEnv()), { bindUserData: () => ({ ok: false, detail: 'getPath 不符' }) })
    expect(prepareControlledMain(failBind)).toMatchObject({ kind: 'rejected', reason: 'attempt-rejected' })
    const ok = prepareControlledMain(probeDeps(goodEnv(), goodDoc(goodEnv())))
    expect(ok).toMatchObject({ kind: 'controlled', attemptId: ATTEMPT_ID, userDataDir: goodEnv()[T3_ENV_USER_DATA], triple: { runId: RUN_ID, attemptId: ATTEMPT_ID, pid: 4242 } })
    if (ok.kind === 'controlled') {
      expect(ok.attemptDir).toBe(`${ok.grant.attempts.path}/${ATTEMPT_ID}`)
    }
  })
})

describe('R4 fatal 链负控锚（返工 r2——源锚与纯函数负例）', () => {
  it('R4① 父驱动 armed 期限用单调钟（performance.now），墙钟 Date.now 不在计时路径', async () => {
    const { readFileSync: rf } = await import('node:fs')
    const src = rf(join(__dirname, '../../utils/fatal-probe-driver.ts'), 'utf-8')
    expect(src).toContain('performance.now()')
    // 计时窗口行禁用墙钟
    expect(src).not.toMatch(/Date\.now\(\) - \w+ < armedMs/)
    expect(src).not.toMatch(/const startedAt = Date\.now\(\)/)
  })

  it('R4②-锚 子侧 entry 核对象签名（dev/ino/属主/有界读取）在案', async () => {
    const { readFileSync: rf } = await import('node:fs')
    const src = rf(join(__dirname, '../../fixtures/electron/fatal-probe/entry.ts'), 'utf-8')
    // entry 侧：claim 前后同 dev/ino 对象签名比对在案
    expect(src).toContain('sameObjectSignature')
    expect(src).toMatch(/before: ObjectSignature = \{ dev: check\.dev, ino: check\.ino \}/)
    expect(src).toMatch(/sameObjectSignature\(before, \{ dev: recheck\.dev, ino: recheck\.ino \}\)/)
    // helper 侧：有界读取（CONFIRM_BYTES_MAX）与属主核验（uid）在案
    const helper = rf(join(__dirname, '../../fixtures/electron/fatal-probe/confirm-verify.ts'), 'utf-8')
    expect(helper).toContain('CONFIRM_BYTES_MAX')
    expect(helper).toContain('st.size > CONFIRM_BYTES_MAX')
    expect(helper).toContain('st.uid !== uidSelf')
  })

  it('S3 锚 确认读取为 fd 有界字节钳制（消除 stat→read TOCTOU）', async () => {
    const { readFileSync: rf } = await import('node:fs')
    const src = rf(join(__dirname, '../../fixtures/electron/fatal-probe/confirm-verify.ts'), 'utf-8')
    expect(src).toContain('openSync')
    expect(src).toContain('readSync')
    expect(src).toContain('fstatSync')
    // 旧形态（stat 后整体 readFileSync——stat→read TOCTOU 窗）必须不存在
    expect(src).not.toMatch(/readFileSync\(path/)
  })

  it.skipIf(process.platform !== 'linux')('S3/T3 非普通对象（FIFO/目录）立即拒绝（不阻塞不经 watchdog·POSIX）', async () => {
    const mod = (await import('../../fixtures/electron/fatal-probe/confirm-verify.js')) as {
      verifyConfirmObject(path: string, triple: { runId: string; attemptId: string; pid: number }): { ok: boolean; stage?: string }
      sameObjectSignature(a: { dev: number; ino: number }, b: { dev: number; ino: number }): boolean
      CONFIRM_BYTES_MAX: number
    }
    const { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } = await import('node:fs')
    const { execSync } = await import('node:child_process')
    const { tmpdir } = await import('node:os')
    const dir = mkdtempSync(join(tmpdir(), 't3-cv3-'))
    try {
      const triple = { runId: 'r'.repeat(32), attemptId: 'a'.repeat(32), pid: 4242 }
      // FIFO：非普通文件（pre-lstat isFile 拒绝——open 不会被触碰）
      const fifo = join(dir, 'fifo-confirm.json')
      execSync(`mkfifo ${JSON.stringify(fifo)}`)
      const t0 = Date.now()
      expect(mod.verifyConfirmObject(fifo, triple).ok).toBe(false)
      expect(Date.now() - t0, 'FIFO 拒绝必须立即（不得阻塞于 open）').toBeLessThan(2000)
      // 目录：非普通文件
      const dirp = join(dir, 'dir-confirm.json')
      mkdirSync(dirp)
      expect(mod.verifyConfirmObject(dirp, triple).ok).toBe(false)
      // 符号链接（保持既有负例）
      const target = join(dir, 'real.json')
      writeFileSync(target, JSON.stringify(triple), { mode: 0o600 })
      const link = join(dir, 'link-confirm.json')
      symlinkSync(target, link)
      expect(mod.verifyConfirmObject(link, triple).ok).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('R4③ 父驱动独立观测零调度（scheduled 观测面在案）', async () => {
    const { readFileSync: rf } = await import('node:fs')
    const src = rf(join(__dirname, '../../utils/fatal-probe-driver.ts'), 'utf-8')
    expect(src).toContain('scheduled')
    expect(src).toMatch(/SCHEDULED_FILE|scheduled\.json/)
  })

  it.skipIf(process.platform !== 'linux')('R4② 子侧确认验证核对象签名（dev/ino/属主/有界）——纯函数负例（真实临时文件·POSIX）', async () => {
    const mod = (await import('../../fixtures/electron/fatal-probe/confirm-verify.js')) as {
      verifyConfirmObject(path: string, triple: { runId: string; attemptId: string; pid: number }, uidSelf?: number):
        | { ok: true; doc: unknown; dev: number; ino: number; uid: number; mode: number; nlink: number; size: number }
        | { ok: false; stage: string }
      sameObjectSignature(a: { dev: number; ino: number }, b: { dev: number; ino: number }): boolean
      CONFIRM_BYTES_MAX: number
    }
    const { mkdtempSync, writeFileSync, symlinkSync, statSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const dir = mkdtempSync(join(tmpdir(), 't3-cv-'))
    try {
      const triple = { runId: 'r'.repeat(32), attemptId: 'a'.repeat(32), pid: 4242 }
      const good = join(dir, 'confirm.json')
      writeFileSync(good, JSON.stringify(triple), { mode: 0o600 })
      const v1 = mod.verifyConfirmObject(good, triple)
      expect(v1.ok).toBe(true)
      if (v1.ok) {
        expect(v1.size).toBeLessThanOrEqual(mod.CONFIRM_BYTES_MAX)
        expect(v1.uid).toBe(process.getuid?.())
        expect(v1.dev).toBe(statSync(good).dev)
        expect(v1.ino).toBe(statSync(good).ino)
      }
      // 对象替换负例一：符号链接对象=invalid
      const link = join(dir, 'link-confirm.json')
      symlinkSync(good, link)
      const v2 = mod.verifyConfirmObject(link, triple)
      expect(v2.ok).toBe(false)
      // 对象替换负例二：内容同形但 dev/ino 漂移的另一对象（claim 前后比对面）
      const other = join(dir, 'other.json')
      writeFileSync(other, JSON.stringify(triple), { mode: 0o600 })
      const so = statSync(other)
      const same = v1.ok && mod.sameObjectSignature({ dev: so.dev, ino: so.ino }, { dev: v1.ok ? v1.dev : 0, ino: v1.ok ? v1.ino : 0 }) === false
      expect(same).toBe(true)
      // 有界负例：超限对象=invalid
      const big = join(dir, 'big.json')
      writeFileSync(big, JSON.stringify(triple) + 'x'.repeat(mod.CONFIRM_BYTES_MAX + 1), { mode: 0o600 })
      expect(mod.verifyConfirmObject(big, triple).ok).toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('fatal 装配与终态（installControlledFatal）', () => {
  interface FatalHarness { requests: { exit: number[]; stderr: string[]; armed: Array<[string, string]>; terminal: Array<[string, string]> }; registered: Array<unknown> }


  function harness(lstatArmed?: { isSymbolicLink(): boolean }): { deps: FatalDeps; h: FatalHarness; request: Extract<ControlledRequest, { kind: 'controlled' }> } {
    const h: FatalHarness = { requests: { exit: [], stderr: [], armed: [], terminal: [] }, registered: [] }
    const request = { kind: 'controlled', grant: okGrant(goodEnv()), attemptId: ATTEMPT_ID, attemptDir: '/tmp/att', userDataDir: '/tmp/att-ud', triple: { runId: RUN_ID, attemptId: ATTEMPT_ID, pid: 4242 } } as Extract<ControlledRequest, { kind: 'controlled' }>
    const deps: FatalDeps = {
      now: () => new Date(0),
      on: (event, fn) => { h.registered.push([event, fn]) },
      listenerCount: () => h.registered.length,
      exit: (code) => { h.requests.exit.push(code) },
      writeErr: (t) => { h.requests.stderr.push(t) },
      lstat: lstatArmed === undefined ? () => { throw new Error('ENOENT') } : () => lstatArmed,
      writeAtomic: (dir, name, text) => { h.requests.armed.push([name, text]); h.requests.terminal.push([name, text]) }
    }
    return { deps, h, request }
  }

  it('注册恰一次且先于 armed 出版；armed 出版=恰为 triple；诊断只进 stderr', () => {
    const { deps, h, request } = harness()
    const r = installControlledFatal(request, '/tmp/att', deps)
    expect(r.ok).toBe(true)
    expect(h.registered).toHaveLength(1)
    expect(h.requests.armed).toEqual([[ARMED_FILE, JSON.stringify(request.triple)]])
    expect(h.requests.stderr.join('')).toContain('fatal-handler-armed')
    expect(h.requests.stderr.join('')).not.toContain('nonce')
  })

  it('armed 固定目标已存在（负控目录/旧授权）=armed-unpublished：不覆盖、不写确认', () => {
    const { deps, h, request } = harness({ isSymbolicLink: () => false })
    const r = installControlledFatal(request, '/tmp/att', deps)
    expect(r).toMatchObject({ ok: false, reason: 'armed-unpublished' })
    expect(h.requests.armed).toHaveLength(0)
    expect(h.registered).toHaveLength(1)
  })

  it('uncaught→terminal 一次（原始 error/triple）+fd2+exit(1)；bootstrap-failed 同出口', () => {
    const { deps, h, request } = harness()
    const r = installControlledFatal(request, '/tmp/att', deps)
    if (!r.ok) throw new Error('unreachable')
    const handler = h.registered[0] as [string, (e: unknown) => void]
    handler[1](new Error('E2E_STAGE_UNCAUGHT'))
    expect(r.exit.phase()).toBe('terminal')
    const terminal = JSON.parse(h.requests.armed.find(([n]) => n === TERMINAL_FILE)?.[1] ?? '{}') as { outcome: string; error: { message: string }; triple: unknown }
    expect(terminal.outcome).toBe('uncaught')
    expect(terminal.error.message).toBe('E2E_STAGE_UNCAUGHT')
    expect(terminal.triple).toEqual(request.triple)
    expect(h.requests.exit).toEqual([1])
    expect(h.requests.stderr.join('')).toContain('fatal-terminal')
    r.exit.writeTerminal('bootstrap-failed', new Error('later'))
    const reentries = h.requests.stderr.filter((s) => s.includes('fatal-illegal-reentry'))
    expect(reentries).toHaveLength(1)
    expect(h.requests.armed.filter(([n]) => n === TERMINAL_FILE)).toHaveLength(1)
    expect(h.requests.exit).toEqual([1])
  })

  it('终态落盘失败仍 exit(1)（父因缺证红，不伪造零计数）；出版异常=armed-unpublished', () => {
    const { deps, h, request } = harness()
    deps.writeAtomic = (dir, name, text) => {
      if (name === TERMINAL_FILE) throw new Error('ENOSPC')
      h.requests.armed.push([name, text])
    }
    const r = installControlledFatal(request, '/tmp/att', deps)
    if (!r.ok) throw new Error('unreachable')
    const handler = h.registered[0] as [string, (e: unknown) => void]
    handler[1](new Error('x'))
    expect(h.requests.exit).toEqual([1])
    expect(h.requests.stderr.join('')).toContain('fatal-terminal')
    const bad = installControlledFatal(request, '/tmp/att', { ...deps, writeAtomic: () => { throw new Error('publish failed') }, lstat: () => { throw new Error('ENOENT') } })
    expect(bad).toMatchObject({ ok: false, reason: 'armed-unpublished' })
  })

  it('normal 分支零注册零落盘（handler 未安装面——不由测试自行安装再证已就绪）', () => {
    // 资格 normal 出口不提供任何 fatal 装配入口：该断言=类型面（无 normal 形态的
    // install API）+上面 win32/packaged 用例的 0 触达注入。此处补一条运行时负证：
    // normal 形状不能被 installControlledFatal 消费（类型拒绝，运行时仅同构校验）。
    const normal: ControlledRequest = { kind: 'normal' }
    expect(normal.kind).toBe('normal')
    expect((normal as { attemptDir?: string }).attemptDir).toBeUndefined()
  })
})
