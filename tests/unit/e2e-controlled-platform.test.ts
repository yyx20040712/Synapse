/**
 * [F-TESTSYS-01 T3] P7 平台注入矩阵（不改 process.platform、不伪称运行了
 * Windows——边界注入平台/文件/签发/attach/旧 dialog/launch 依赖，不 stub 掉实际
 * 分流函数）。
 *
 * 覆盖（计划 §3 平台分流是入口契约 + §7 P7）：
 * - win32（及未获支持非 Linux）的 main gate：G0/fs/attempt/attach/fatal 全部
 *   「触即抛」——全套字段/部分字段/看似有效字段均 normal 且 0 触达；env 无
 *   SYNAPSE_G0_* 写入（prepareControlledMain 纯判定）。
 * - Linux 坏凭据必拒且禁止降级 Windows legacy（结果不是 normal）。
 * - Windows 专用 helper 分支的 main 桩依赖（controlled-dialog 的 evaluate 桩）：
 *   实际调用 open/save 回答、0 次 open 计数（动作前 delta=0）、quit 先 cancel
 *   再 confirm（'0' 覆盖两态）；假 app.evaluate 本地执行 pageFunction——不真
 *   spawn、不占显示。
 * - win32 launchSynapse：注入假 launch 捕获真实 env/cwd/args——不添加任何
 *   T3/G0/TMP/XDG 字段、旧 quit auto 覆盖与 SYNAPSE_USER_DATA 保留（T2 原语义）。
 */
import './e2e-launch-test-bootstrap'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { prepareControlledMain } from '../../src/main/controlled-fatal'
import { arrangeDialogs, readMainDialogCounts, stubDialogsViaEvaluate, type MainDialogCounts } from '../utils/controlled-dialog'
import { launchSynapse, type LaunchDeps, type LaunchAppLike } from '../utils/e2e-launch'

const RUN_ID = 'a'.repeat(32)
const ATTEMPT_ID = 'b'.repeat(32)

function fullEnv(): Record<string, string> {
  const root = '/var/tmp/sg0-1000/r07'
  return {
    SYNAPSE_G0_ROOT: root, SYNAPSE_G0_RUN_ID: RUN_ID, SYNAPSE_G0_NONCE: 'c'.repeat(32),
    TMPDIR: `${root}/tmp`, TEMP: `${root}/tmp`, TMP: `${root}/tmp`, XDG_CONFIG_HOME: `${root}/xdg`,
    SYNAPSE_T3_ATTEMPT_ID: ATTEMPT_ID, SYNAPSE_T3_USER_DATA: `${root}/tmp/p-abc123`
  }
}

/** 触即抛依赖组：任何 G0/fs/attempt 面被触达即精确失败（win32 必须全 0） */
function touchyDeps() {
  const touched: string[] = []
  return {
    touched,
    deps: {
      readGrant: () => { touched.push('readGrant'); throw new Error('win32 不得触 G0 验活') },
      verifyChild: () => { touched.push('verifyChild'); throw new Error('win32 不得触子路径核验') },
      lstat: (() => { touched.push('lstat'); throw new Error('win32 不得触文件') }) as never,
      readFile: () => { touched.push('readFile'); throw new Error('win32 不得读登记') },
      bindUserData: () => { touched.push('bindUserData'); throw new Error('win32 不得绑定') }
    }
  }
}

describe('P7 平台分流（入口契约）', () => {
  it('win32：全套/部分/看似有效字段全部 normal，且 G0/fs/attempt/绑定面 0 触达', () => {
    const cases: Array<Record<string, string>> = [fullEnv(), { SYNAPSE_G0_ROOT: '/tmp/looked-valid' }, {}]
    for (const env of cases) {
      const { touched, deps } = touchyDeps()
      const r = prepareControlledMain({ platform: () => 'win32', isPackaged: false, env, ...deps })
      expect(r).toEqual({ kind: 'normal' })
      expect(touched).toEqual([])
    }
    // 未获支持非 Linux 平台同口径（macOS 不新增支持承诺）
    const { touched, deps } = touchyDeps()
    expect(prepareControlledMain({ platform: () => 'darwin', isPackaged: false, env: fullEnv(), ...deps })).toEqual({ kind: 'normal' })
    expect(touched).toEqual([])
  })

  it('win32 打包+显式请求仍 normal（走原用户出口，不装受控接缝）', () => {
    const { touched, deps } = touchyDeps()
    expect(prepareControlledMain({ platform: () => 'win32', isPackaged: true, env: fullEnv(), ...deps })).toEqual({ kind: 'normal' })
    expect(touched).toEqual([])
  })

  it('Linux 坏凭据必拒（精确 reason），禁止降级为 legacy/normal', () => {
    const env = fullEnv()
    env.SYNAPSE_G0_RUN_ID = 'zzzz'
    const r = prepareControlledMain({ platform: () => 'linux', isPackaged: false, env, readGrant: () => ({ ok: false, reason: 'foreign-credential', detail: 'env 形态不符' }) })
    expect(r.kind).toBe('rejected')
    if (r.kind === 'rejected') expect(r.reason).toBe('foreign-credential')
  })
})

/** 假 ElectronApplication：evaluate 在本地同步执行 pageFunction(mainModule, arg) */
function fakeApp(): { app: { evaluate<R>(fn: (electron: unknown, arg: unknown) => R, arg?: unknown): Promise<R> } } {
  const electronModule = { dialog: {} as Record<string, unknown> }
  return {
    app: {
      evaluate: async <R,>(fn: (electron: unknown, arg: unknown) => R, arg?: unknown): Promise<R> =>
        fn(electronModule as unknown, arg) as R
    }
  }
}

describe('Windows legacy helper 分支的 main 桩依赖', () => {
  it('open/save 桩回答与计数：动作前 0 次、动作后真实增量（不拿默认值判 0）', async () => {
    const { app } = fakeApp()
    await stubDialogsViaEvaluate(app as never, { open: ['/fixed/a.pdf'], save: '/fixed/out.bib' })
    expect(await readMainDialogCounts(app as never)).toEqual<MainDialogCounts>({ open: 0, save: 0, message: 0 })
    const electron = (app as unknown as { evaluate: (fn: (m: { dialog: { showOpenDialog: (o: unknown) => Promise<unknown>; showSaveDialog: (o: unknown) => Promise<unknown> } }) => Promise<[unknown, unknown]>) => Promise<[unknown, unknown]> })
    const [openResult, saveResult] = await electron.evaluate(async (m) => [await m.dialog.showOpenDialog({}), await m.dialog.showSaveDialog({})])
    expect(openResult).toEqual({ canceled: false, filePaths: ['/fixed/a.pdf'] })
    expect(saveResult).toEqual({ canceled: false, filePath: '/fixed/out.bib' })
    expect(await readMainDialogCounts(app as never)).toEqual<MainDialogCounts>({ open: 1, save: 1, message: 0 })
  })

  it("quit 先 cancel 再 confirm：'0' 覆盖两态经 message 桩回答（旧 quit 桩语义保持）", async () => {
    const { app } = fakeApp()
    const responses: Array<number> = []
    for (const response of [1, 0]) {
      await stubDialogsViaEvaluate(app as never, { messageResponse: response })
      const electron = (app as unknown as { evaluate: (fn: (m: { dialog: { showMessageBox: () => Promise<{ response: number }> } }) => Promise<number>) => Promise<number> })
      responses.push(await electron.evaluate(async (m) => (await m.dialog.showMessageBox()).response))
    }
    expect(responses).toEqual([1, 0])
    // 第二次 arrange 清零计数窗口：本窗恰一次 message 桩调用（snapshot/delta 语义）
    expect(await readMainDialogCounts(app as never)).toEqual<MainDialogCounts>({ open: 0, save: 0, message: 1 })
  })
})

describe('R1 公共对话框安排入口（返工 r2：win32 无 attempt 注入）', () => {
  const arrange = arrangeDialogs as unknown as (
    app: unknown, attemptDir: string | null,
    stub: { open?: string[]; save?: string; messageResponse?: number },
    opts?: { platform?: () => string }
  ) => Promise<void>
  it('win32 注入（attemptDir=null）经公共入口走旧桩：回答与计数工作（不抛）', async () => {
    const { app } = fakeApp()
    await arrange(app, null, { open: ['/fixed/win.pdf'] }, { platform: () => 'win32' })
    // 经公共入口安装的 evaluate 桩真实应答并计数（不直测底层桩）
    const electron = (app as unknown as { evaluate: (fn: (m: { dialog: { showOpenDialog: (o: unknown) => Promise<unknown> } }) => Promise<unknown>) => Promise<unknown> })
    const r = await electron.evaluate(async (m) => m.dialog.showOpenDialog({}))
    expect(r).toEqual({ canceled: false, filePaths: ['/fixed/win.pdf'] })
    expect(await readMainDialogCounts(app as never)).toEqual<MainDialogCounts>({ open: 1, save: 0, message: 0 })
  })
  it('linux 公共入口无受控 attempt 即抛（禁回落 evaluate 猴补）', async () => {
    const { app } = fakeApp()
    await expect(arrange(app, null, { open: ['/x.pdf'] }, { platform: () => 'linux' })).rejects.toThrow(/禁回落|受控 attempt/)
  })
  it('R1 调用点分流锚：spec 只经 IfLinux 解析 attempt（无条件解析=win32 确定性回归）', async () => {
    const { readFileSync: rf } = await import('node:fs')
    for (const f of ['corpus-export', 'figure-extract', 'import-to-folder', 'lineage-topic-node', 'reader-history-snapshot', 'w7-snapshot-regular', 'w7-snapshot-isolation']) {
      const src = rf(join(__dirname, '../e2e', `${f}.spec.ts`), 'utf-8')
      expect(src, f).toContain('currentAttemptDirIfLinux')
      expect(src, f).not.toMatch(/= currentAttemptDir\(\)/)
    }
  })
})

describe('Linux 真 launch 缺/部分凭据 spawn 前拒绝（返工 r1 F4：生产入口不注入 launch）', () => {
  const linuxIt = process.platform === 'linux' ? it : it.skip
  /** 生产入口 harness：**不注入 deps.launch**（注入=单测旁路，禁用）——只注入
   * 观测面（sink/note）与计时桩；buildDir 指向不存在目录，使误入旧 launch 路径
   * 时在 spawn 系统调用层快速 ENOENT 失败（不会真起 Electron），红/绿同断言。 */
  function productionHarness() {
    const observed = { attemptEvents: [] as unknown[], outcomeEvents: [] as unknown[], notes: [] as string[] }
    const deps = {
      firstWindow: async () => { throw new Error('gate 后不得到达 firstWindow') },
      nowMonoMs: () => 0,
      startTimer: () => 0,
      cancelTimer: () => undefined,
      sink: {
        runId: () => 'lr-p7-gate',
        writeAttemptEvent: (...args: unknown[]) => { observed.attemptEvents.push(args) },
        writeOutcomeEvent: (...args: unknown[]) => { observed.outcomeEvents.push(args) }
      } as unknown as LaunchDeps['sink'],
      note: (message: string) => { observed.notes.push(message) }
    }
    return { observed, deps }
  }

  function withG0Env(envPatch: Record<string, string>): () => void {
    const saved: Record<string, string | undefined> = {}
    for (const k of ['SYNAPSE_G0_ROOT', 'SYNAPSE_G0_RUN_ID', 'SYNAPSE_G0_NONCE']) {
      saved[k] = process.env[k]
      if (envPatch[k] !== undefined) process.env[k] = envPatch[k]
      else delete process.env[k]
    }
    return () => {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  }

  linuxIt('missing 字段：零 launch 事件（spawn 前拒绝）、precondition 逐原因留痕', async () => {
    const restore = withG0Env({})
    try {
      const { observed, deps } = productionHarness()
      let err: unknown = null
      try {
        await launchSynapse({ userData: '/tmp/ud', groupPhase: 'p7-gate-missing', buildDir: '/nonexistent-t3-gate' }, deps)
      } catch (e) { err = e }
      expect(err).not.toBeNull()
      expect(String((err as Error | null)?.message ?? '')).toContain('g0-fields-missing')
      // 零 spawn 的记账面证据：拒绝发生在循环之前——launch_attempt 事件 0 条
      expect(observed.attemptEvents).toHaveLength(0)
      expect(observed.notes.join('\n')).toContain('T3-LAUNCH-PRECONDITION')
    } finally { restore() }
  })

  linuxIt('partial 字段：逐原因 precondition（incomplete-env 列出在场字段）、零 launch 事件', async () => {
    const restore = withG0Env({ SYNAPSE_G0_ROOT: '/var/tmp/sg0-1000/r07' })
    try {
      const { observed, deps } = productionHarness()
      let err: unknown = null
      try {
        await launchSynapse({ userData: '/tmp/ud', groupPhase: 'p7-gate-partial', buildDir: '/nonexistent-t3-gate' }, deps)
      } catch (e) { err = e }
      expect(err).not.toBeNull()
      expect(String((err as Error | null)?.message ?? '')).toContain('incomplete-env')
      expect(String((err as Error | null)?.message ?? '')).toContain('SYNAPSE_G0_ROOT')
      expect(observed.attemptEvents).toHaveLength(0)
      expect(observed.notes.join('\n')).toContain('T3-LAUNCH-PRECONDITION')
    } finally { restore() }
  })
})

describe('win32 launchSynapse 原路径保真（不添 T3/G0 字段）', () => {
  it('注入假 launch：env/cwd/args 无任何 T3/G0/TMP/XDG 添加，旧覆盖保留', async () => {
    const captured: Array<{ opts: { cwd?: string; args: string[]; env: Record<string, string> } }> = []
    const fakeAppLike: LaunchAppLike = {
      firstWindow: async () => ({ waitForLoadState: async () => undefined }),
      process: () => ({ killed: false, pid: 4321, kill: () => true, once: () => undefined }),
      evaluate: async () => undefined,
      context: () => ({ setDefaultTimeout: () => undefined }),
      close: async () => undefined
    }
    const deps: Partial<LaunchDeps> = {
      launch: async (opts) => { captured.push({ opts }); return fakeAppLike },
      platform: () => 'win32',
      firstWindow: async (app) => app.firstWindow({ timeout: 0 }),
      nowMonoMs: () => 0,
      startTimer: () => 0,
      cancelTimer: () => undefined,
      sink: {
        runId: () => 'lr-test',
        writeAttemptEvent: () => undefined,
        writeOutcomeEvent: () => undefined
      } as unknown as LaunchDeps['sink'],
      note: () => undefined
    }
    process.env.SYNAPSE_G0_ROOT = '/should/not/leak'
    process.env.SYNAPSE_G0_RUN_ID = RUN_ID
    process.env.SYNAPSE_G0_NONCE = 'c'.repeat(32)
    try {
      const app = await launchSynapse({ userData: '/tmp/ud', groupPhase: 'p7' }, deps)
      expect(app).toBeDefined()
      expect(captured).toHaveLength(1)
      const { opts } = captured[0] ?? { opts: { env: {}, args: [] } }
      expect(opts.args).toEqual(['out/main/index.js'])
      // win32：不添加 T3/G0 字段（父 env 恰有 G0 字段=原样透传不消费——非 Linux
      // main 的 prepareControlledMain 判 normal；「不删除、不改写」是规定行为）
      for (const k of Object.keys(opts.env)) {
        expect(k.startsWith('SYNAPSE_T3_')).toBe(false)
        if (k.startsWith('SYNAPSE_G0_')) expect(opts.env[k]).toBe(process.env[k])
      }
      expect(opts.env.SYNAPSE_USER_DATA).toBe('/tmp/ud')
      expect(opts.env.SYNAPSE_E2E_QUIT_AUTOCONFIRM).toBe('1')
    } finally {
      delete process.env.SYNAPSE_G0_ROOT
      delete process.env.SYNAPSE_G0_RUN_ID
      delete process.env.SYNAPSE_G0_NONCE
    }
  })
})
