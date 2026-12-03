/**
 * [F-TESTSYS-01 T1-lock r3 隔离] 专项凭据合约定向测试——launch-free（零 Xvfb/零
 * Electron/零起窗，纯 Node 文件与短命/常驻 node 子进程）。
 *
 * 合约（validateLiveCredential 在 spec 内先于任何 spawn 调用）：对「缺项 env、
 * 旧标记、全部 env 自洽但非本轮（凭据缺失/已失效）、错 DISPLAY、错 DBus、授权
 * 文件缺失或替换（dev/ino 失配）、runner 已死、starttime/bootId 不符、非本轮
 * runner 子树、nonce 形态不符」一律拒绝；对「建轮→签发→本 runner 子树内校验」
 * 放行。签发侧同样先核对会话 env（check 先于任何 spawn——r2 stale-marker 缺口的
 * 改前红证据=仓外 t1-lock-isolation-red-stale-marker.log）。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import {
  CREDENTIAL_FILE,
  HANDOFF_FILE,
  HANDOFF_SPENT_FILE,
  MARKER_FILE,
  SPENT_FILE,
  consumeHandoffForIssue,
  issueCredential,
  readProcStat,
  registerHandoff,
  spendCredential,
  validateLiveCredential,
  writeRoundMarker,
  type LockProbeCredential
} from './profile-lock-credential'

const keptDirs: string[] = []
const keptChildren: ChildProcess[] = []

/** 建一轮真实目录现场（marker+tmp+xdg+auth，0700/0600 同入口口径） */
function makeRound(runId = `run-test-${randomBytes(3).toString('hex')}`): { root: string; tmpDir: string; xdg: string; auth: string; runId: string; env: Record<string, string> } {
  const root = mkdtempSync(join(tmpdir(), 'lock-cred-t-root-'))
  const tmpDir = join(root, 'tmp')
  const xdg = join(root, 'xdg')
  const auth = join(root, 'Xauthority')
  mkdirSync(tmpDir, { mode: 0o700 })
  mkdirSync(xdg, { mode: 0o700 })
  writeFileSync(auth, 'xauth-fixture-bytes', { mode: 0o600 })
  writeRoundMarker({ root, runId, tmpDir, xdgConfigHome: xdg, xauthority: auth })
  const env: Record<string, string> = {
    SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: root,
    SYNAPSE_LOCK_PROBE_RUN_ID: runId,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
    TMP: tmpDir,
    XDG_CONFIG_HOME: xdg,
    XAUTHORITY: auth,
    DISPLAY: ':99',
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(root, 'bus')}`
  }
  keptDirs.push(root)
  return { root, tmpDir, xdg, auth, runId, env }
}

/** 真实签发（runner=本测试进程——祖先链自含，属合法「本轮 runner 子树」） */
function issueOn(round: ReturnType<typeof makeRound>): LockProbeCredential {
  const issued = issueCredential({ root: round.root, runId: round.runId, env: round.env })
  if (!issued.ok) throw new Error(`测试现场签发失败：${issued.reason}`)
  return JSON.parse(readFileSync(join(round.root, CREDENTIAL_FILE), 'utf-8')) as LockProbeCredential
}
/** 回写篡改后的凭据（保持 0600 形态） */
function rewriteCredential(root: string, cred: LockProbeCredential): void {
  writeFileSync(join(root, CREDENTIAL_FILE), `${JSON.stringify(cred, null, 2)}\n`, { mode: 0o600 })
}

afterAll(() => {
  for (const c of keptChildren) {
    try {
      c.kill('SIGKILL')
    } catch {
      /* 收尾尽力；不影响断言 */
    }
  }
  for (const d of keptDirs) rmSync(d, { recursive: true, force: true })
})

// 本组签发和身份核验需要 Linux /proc；不在 Windows 伪造该平台能力。
describe.runIf(process.platform === 'linux')('锁探针专项凭据（launch-free 合约）', () => {
  it('建轮→签发→本 runner 子树内校验：放行且凭据文件 0600', () => {
    const round = makeRound()
    const cred = issueOn(round)
    expect(cred.nonce, 'nonce 为 32 位小写 hex').toMatch(/^[0-9a-f]{32}$/)
    const st = statSync(join(round.root, CREDENTIAL_FILE))
    expect(st.mode & 0o777, '凭据文件 0600').toBe(0o600)
    const v = validateLiveCredential(round.env)
    expect(v.ok, `应放行：${v.ok ? '' : v.reason}`).toBe(true)
    if (v.ok) {
      expect(v.runId).toBe(round.runId)
      expect(v.nonce).toBe(cred.nonce)
      expect(v.tmpDir).toBe(round.tmpDir)
    }
  })

  it('缺 PRIVATE_ROOT/RUN_ID env → 拒绝（须经专项入口）', () => {
    const round = makeRound()
    issueOn(round)
    const v = validateLiveCredential({ ...round.env, SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: undefined, SYNAPSE_LOCK_PROBE_RUN_ID: undefined })
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('专项入口')
  })

  it('旧标记（标记 runId ≠ env runId）→ 拒绝', () => {
    const round = makeRound()
    issueOn(round)
    const markerPath = join(round.root, MARKER_FILE)
    const m = JSON.parse(readFileSync(markerPath, 'utf-8')) as { runId: string }
    m.runId = 'run-20261201T000000-deadbeef'
    writeFileSync(markerPath, JSON.stringify(m, null, 2), { mode: 0o600 })
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('runId 不符')
  })

  it('全部 env 自洽但非本轮（无凭据）→ 拒绝（r2 缺口闭合点）', () => {
    const round = makeRound()
    // 不签发——r2 判定在此放行（仓外红证据），本合约要求拒绝
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('凭据')
  })

  it('错 DISPLAY / 错 DBus → 拒绝', () => {
    const roundA = makeRound()
    issueOn(roundA)
    const vDisplay = validateLiveCredential({ ...roundA.env, DISPLAY: ':1' })
    expect(vDisplay.ok).toBe(false)
    if (!vDisplay.ok) expect(vDisplay.reason).toContain('DISPLAY')
    const roundB = makeRound()
    issueOn(roundB)
    const vDbus = validateLiveCredential({ ...roundB.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/some/other/bus' })
    expect(vDbus.ok).toBe(false)
    if (!vDbus.ok) expect(vDbus.reason).toContain('DBus')
  })

  it('授权文件缺失 / 被替换（新 inode）→ 拒绝', () => {
    const roundMiss = makeRound()
    issueOn(roundMiss)
    rmSync(roundMiss.auth)
    const vMiss = validateLiveCredential(roundMiss.env)
    expect(vMiss.ok).toBe(false)
    if (!vMiss.ok) expect(vMiss.reason).toContain('XAUTHORITY')
    const roundSwap = makeRound()
    issueOn(roundSwap)
    rmSync(roundSwap.auth)
    writeFileSync(roundSwap.auth, 'replaced-xauth', { mode: 0o600 })
    const vSwap = validateLiveCredential(roundSwap.env)
    expect(vSwap.ok).toBe(false)
    if (!vSwap.ok) expect(vSwap.reason).toContain('XAUTHORITY')
  })

  it('凭据已失效（spent）→ 拒绝且 spent 审计印记留存、活凭据移除', () => {
    const round = makeRound()
    issueOn(round)
    const spent = spendCredential({ root: round.root, runId: round.runId, exitCode: 0, signal: null })
    expect(spent.ok, `失效操作应成功：${spent.ok ? '' : spent.reason}`).toBe(true)
    expect(existsSync(join(round.root, CREDENTIAL_FILE))).toBe(false)
    expect(existsSync(join(round.root, SPENT_FILE))).toBe(true)
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('凭据')
  })

  it('runner 已死（真实退出后的 PID）→ 拒绝（死 runner 不放行）', async () => {
    const round = makeRound()
    const cred = issueOn(round)
    const dead = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
    await new Promise<void>((res, rej) => {
      dead.once('exit', () => res())
      dead.once('error', rej)
    })
    cred.runner = { pid: dead.pid ?? -1, ppid: dead.pid ?? -1, starttime: 1, bootId: cred.runner.bootId }
    rewriteCredential(round.root, cred)
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('runner')
  })

  it('runner starttime / bootId 不符 → 拒绝（PID 复用与跨启动面）', () => {
    const roundA = makeRound()
    const credA = issueOn(roundA)
    credA.runner = { ...credA.runner, starttime: credA.runner.starttime + 1 }
    rewriteCredential(roundA.root, credA)
    const vA = validateLiveCredential(roundA.env)
    expect(vA.ok).toBe(false)
    if (!vA.ok) expect(vA.reason).toContain('启动时刻')
    const roundB = makeRound()
    const credB = issueOn(roundB)
    credB.runner = { ...credB.runner, bootId: '00000000-0000-0000-0000-000000000000' }
    rewriteCredential(roundB.root, credB)
    const vB = validateLiveCredential(roundB.env)
    expect(vB.ok).toBe(false)
    if (!vB.ok) expect(vB.reason).toContain('boot id')
  })

  it('非本轮 runner 子树（活进程但非祖先）→ 拒绝', () => {
    const round = makeRound()
    const cred = issueOn(round)
    const outsider = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
    keptChildren.push(outsider)
    const st = readProcStat(outsider.pid ?? -1)
    expect(st, '常驻子进程 /proc 应可读').not.toBeNull()
    cred.runner = {
      pid: outsider.pid ?? -1,
      ppid: st?.ppid ?? 1,
      starttime: st?.starttime ?? 0,
      bootId: cred.runner.bootId
    }
    rewriteCredential(round.root, cred)
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('子树')
  })

  it('nonce 形态不符 → 拒绝', () => {
    const round = makeRound()
    const cred = issueOn(round)
    cred.nonce = 'not-a-nonce'
    rewriteCredential(round.root, cred)
    const v = validateLiveCredential(round.env)
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.reason).toContain('nonce')
  })

  it('签发前置缺 DISPLAY → 拒签且不落凭据（check 先于任何 spawn）', () => {
    const round = makeRound()
    const issued = issueCredential({ root: round.root, runId: round.runId, env: { ...round.env, DISPLAY: undefined } })
    expect(issued.ok).toBe(false)
    if (!issued.ok) expect(issued.reason).toContain('DISPLAY')
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '拒签时不得落凭据').toBe(false)
  })

  it('两轮签发 nonce 互异（本轮唯一）', () => {
    const a = makeRound()
    const b = makeRound()
    expect(issueOn(a).nonce).not.toBe(issueOn(b).nonce)
  })
})

// ── [T1-lock handoff] 一次性交接合约（真实 Node 父/中间/孙进程；不读取无关进程
// 环境——子进程 env 由测试显式构造，不继承测试进程全量 env）──
describe.runIf(process.platform === 'linux')('一次性交接（真实进程链：登记→排他消费→签发）', () => {
  const REPO = resolve(process.cwd())
  const HELPER_URL = pathToFileURL(join(REPO, 'tests', 'diagnostics', 'profile-lock-credential.ts')).href
  let fx: string
  let leafPath: string
  let intermediatePath: string
  let registrarLivePath: string
  let registrarExitPath: string

  beforeAll(() => {
    fx = mkdtempSync(join(tmpdir(), 'lock-handoff-fx-'))
    keptDirs.push(fx)
    leafPath = join(fx, 'leaf-consume.mjs')
    intermediatePath = join(fx, 'intermediate.mjs')
    registrarLivePath = join(fx, 'registrar-live.mjs')
    registrarExitPath = join(fx, 'registrar-exit.mjs')
    // 孙进程：消费交接＋签发；结果落文件、ok=0/拒=3
    writeFileSync(leafPath, [
      `import { consumeHandoffForIssue } from '${HELPER_URL}'`,
      "import { writeFileSync } from 'node:fs'",
      'const root = process.argv[2]',
      'const resultPath = process.argv[3]',
      'const r = consumeHandoffForIssue({ root, runId: process.env.SYNAPSE_LOCK_PROBE_RUN_ID, nonce: process.env.SYNAPSE_LOCK_PROBE_HANDOFF_NONCE, env: process.env })',
      'writeFileSync(resultPath, JSON.stringify(r))',
      'process.exit(r.ok ? 0 : 3)'
    ].join('\n') + '\n', { mode: 0o600 })
    // 中间进程：真实父→中间→孙链的中间层（env 原样传给孙）
    writeFileSync(intermediatePath, [
      "import { spawn } from 'node:child_process'",
      'const leafPath = process.argv[2]',
      'const root = process.argv[3]',
      'const resultPath = process.argv[4]',
      'const c = spawn(process.execPath, [leafPath, root, resultPath], { env: process.env, stdio: "inherit" })',
      'c.on("exit", (code) => process.exit(code ?? 1))',
      'c.on("error", () => process.exit(9))'
    ].join('\n') + '\n', { mode: 0o600 })
    // 活登记者（保持存活直到收尾杀）与退出型登记者（真实「外层灭」）
    const registrarBody = (tail: string): string => [
      `import { registerHandoff } from '${HELPER_URL}'`,
      "import { writeFileSync } from 'node:fs'",
      'const [tag, root, runId, nonceOut, authPath, tmpDir, xdg] = process.argv.slice(2)',
      'const r = registerHandoff({ root, runId, authPath, tmpDir, xdgConfigHome: xdg })',
      'writeFileSync(nonceOut, JSON.stringify(r))',
      tail
    ].join('\n') + '\n'
    writeFileSync(registrarLivePath, registrarBody('setInterval(() => {}, 1000)'), { mode: 0o600 })
    writeFileSync(registrarExitPath, registrarBody('process.exit(r.ok ? 0 : 4)'), { mode: 0o600 })
  })

  /** 显式构造子进程 env（不继承测试进程全量 env） */
  function childEnv(round: ReturnType<typeof makeRound>, nonce?: string): NodeJS.ProcessEnv {
    return {
      PATH: '/usr/bin:/bin',
      SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: round.root,
      SYNAPSE_LOCK_PROBE_RUN_ID: round.runId,
      ...(nonce !== undefined ? { SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: nonce } : {}),
      TMPDIR: round.tmpDir,
      TEMP: round.tmpDir,
      TMP: round.tmpDir,
      XDG_CONFIG_HOME: round.xdg,
      XAUTHORITY: round.auth,
      DISPLAY: ':99',
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(round.root, 'bus')}`
    }
  }

  function runChild(script: string, args: string[], env: NodeJS.ProcessEnv): Promise<number | null> {
    return new Promise((res, rej) => {
      const c = spawn(process.execPath, [script, ...args], { env, stdio: 'ignore' })
      keptChildren.push(c)
      c.on('error', rej)
      c.on('exit', (code) => res(code))
    })
  }

  it('同轮成功：父（本测）登记→中间→孙真实消费＋签发（一次性排他）', async () => {
    const round = makeRound()
    const reg = registerHandoff({ root: round.root, runId: round.runId, authPath: round.auth, tmpDir: round.tmpDir, xdgConfigHome: round.xdg })
    expect(reg.ok, `登记应成功：${reg.ok ? '' : reg.reason}`).toBe(true)
    if (!reg.ok) return
    expect(reg.nonce, '交接 nonce 为 48 位小写 hex').toMatch(/^[0-9a-f]{48}$/)
    const resultPath = join(fx, 'result-t1.json')
    const code = await runChild(intermediatePath, [leafPath, round.root, resultPath], childEnv(round, reg.nonce))
    expect(code, '中间→孙链应成功退出 0').toBe(0)
    const r = JSON.parse(readFileSync(resultPath, 'utf-8')) as { ok: boolean; reason?: string; nonce?: string }
    expect(r.ok, `孙进程应排他消费并签发：${r.reason ?? ''}`).toBe(true)
    expect(r.nonce).toBeTruthy()
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '凭据已签发落盘').toBe(true)
    expect(statSync(join(round.root, CREDENTIAL_FILE)).mode & 0o777, '凭据 0600').toBe(0o600)
    expect(existsSync(join(round.root, HANDOFF_FILE)), '活交接应已排他移除').toBe(false)
    expect(existsSync(join(round.root, HANDOFF_SPENT_FILE)), 'spent 交接印记留存').toBe(true)
  }, 30_000)

  it('未预登记直启内层（伪造 nonce，无交接文件）→ 拒绝且不签发', async () => {
    const round = makeRound()
    const forged = randomBytes(24).toString('hex')
    const resultPath = join(fx, 'result-t2.json')
    const code = await runChild(leafPath, [round.root, resultPath], childEnv(round, forged))
    expect(code, '未预登记应拒绝（exit 3）').toBe(3)
    const r = JSON.parse(readFileSync(resultPath, 'utf-8')) as { ok: boolean; reason: string }
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('交接')
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '不得签发').toBe(false)
    expect(existsSync(join(round.root, HANDOFF_FILE))).toBe(false)
  }, 30_000)

  it('已消费重放与重复签发均拒绝（spent 印记留存，不再授权）', () => {
    const round = makeRound()
    const reg = registerHandoff({ root: round.root, runId: round.runId, authPath: round.auth, tmpDir: round.tmpDir, xdgConfigHome: round.xdg })
    if (!reg.ok) throw new Error(reg.reason)
    const env = { ...round.env, SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: reg.nonce }
    const first = consumeHandoffForIssue({ root: round.root, runId: round.runId, nonce: reg.nonce, env })
    expect(first.ok, `首次消费+签发应成功：${first.ok ? '' : first.reason}`).toBe(true)
    const replay = consumeHandoffForIssue({ root: round.root, runId: round.runId, nonce: reg.nonce, env })
    expect(replay.ok, '已消费重放须拒绝').toBe(false)
    if (!replay.ok) expect(replay.reason).toContain('已消费')
    const reissue = issueCredential({ root: round.root, runId: round.runId, env })
    expect(reissue.ok, '凭据已存在——重复签发须拒绝').toBe(false)
    if (!reissue.ok) expect(reissue.reason).toContain('凭据文件已存在')
    expect(existsSync(join(round.root, HANDOFF_SPENT_FILE)), 'spent 印记留存').toBe(true)
    expect(existsSync(join(round.root, HANDOFF_FILE)), '活交接不复活').toBe(false)
  })

  it('外层灭（真实登记进程退出后消费）→ 拒绝且不签发', async () => {
    const round = makeRound()
    const nonceOut = join(fx, 'nonce-t5.json')
    const code = await runChild(registrarExitPath, ['t5', round.root, round.runId, nonceOut, round.auth, round.tmpDir, round.xdg], { PATH: '/usr/bin:/bin' })
    expect(code, '退出型登记者应成功登记后退出 0').toBe(0)
    const reg = JSON.parse(readFileSync(nonceOut, 'utf-8')) as { ok: boolean; nonce?: string; reason?: string }
    expect(reg.ok).toBe(true)
    const resultPath = join(fx, 'result-t5.json')
    const leafCode = await runChild(leafPath, [round.root, resultPath], childEnv(round, reg.nonce))
    expect(leafCode, '外层已灭的消费应拒绝（exit 3）').toBe(3)
    const r = JSON.parse(readFileSync(resultPath, 'utf-8')) as { ok: boolean; reason: string }
    expect(r.ok).toBe(false)
    expect(r.reason, '拒绝面=外层已死或 PID 复用时刻不符').toMatch(/外层已死|启动时刻不符/)
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '不得签发').toBe(false)
  }, 30_000)

  it('偷 token（活外层但本进程非其后代）→ 祖先链拒绝', async () => {
    const round = makeRound()
    const nonceOut = join(fx, 'nonce-t6.json')
    // 活登记者 M：真实活进程、真实身份，但本测试进程（及 leaf）不是 M 的后代
    const m = spawn(process.execPath, [registrarLivePath, 't6', round.root, round.runId, nonceOut, round.auth, round.tmpDir, round.xdg], { env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore' })
    keptChildren.push(m)
    const deadline = Date.now() + 10_000
    while (!existsSync(nonceOut) && Date.now() < deadline) {
      await new Promise((res) => setTimeout(res, 50))
    }
    expect(existsSync(nonceOut), 'M 应已登记并写 nonce 文件').toBe(true)
    const reg = JSON.parse(readFileSync(nonceOut, 'utf-8')) as { ok: boolean; nonce?: string }
    expect(reg.ok).toBe(true)
    const resultPath = join(fx, 'result-t6.json')
    const leafCode = await runChild(leafPath, [round.root, resultPath], childEnv(round, reg.nonce))
    expect(leafCode, '非后代消费应拒绝（exit 3）').toBe(3)
    const r = JSON.parse(readFileSync(resultPath, 'utf-8')) as { ok: boolean; reason: string }
    expect(r.ok).toBe(false)
    expect(r.reason, '拒绝面=祖先链（不假设直接 PPID）').toContain('真实后代')
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '偷 token 不得签发').toBe(false)
    expect(existsSync(join(round.root, HANDOFF_SPENT_FILE)), '未消费——不得留 spent').toBe(false)
  }, 30_000)

  it('错 path（auth/TMPDIR 与登记不符）→ 拒绝且不消费', () => {
    const round = makeRound()
    const reg = registerHandoff({ root: round.root, runId: round.runId, authPath: round.auth, tmpDir: round.tmpDir, xdgConfigHome: round.xdg })
    if (!reg.ok) throw new Error(reg.reason)
    const otherAuth = join(round.root, 'other-xauth')
    writeFileSync(otherAuth, 'other', { mode: 0o600 })
    const badAuth = consumeHandoffForIssue({ root: round.root, runId: round.runId, nonce: reg.nonce, env: { ...round.env, SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: reg.nonce, XAUTHORITY: otherAuth } })
    expect(badAuth.ok).toBe(false)
    if (!badAuth.ok) expect(badAuth.reason).toContain('XAUTHORITY 与登记的预期独占 auth 路径不一致')
    const badTmp = consumeHandoffForIssue({ root: round.root, runId: round.runId, nonce: reg.nonce, env: { ...round.env, SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: reg.nonce, TMPDIR: '/tmp', TEMP: '/tmp', TMP: '/tmp' } })
    expect(badTmp.ok).toBe(false)
    if (!badTmp.ok) expect(badTmp.reason).toContain('TMPDIR 与登记值不一致')
    expect(existsSync(join(round.root, HANDOFF_FILE)), '校验失败不得消费交接').toBe(true)
    expect(existsSync(join(round.root, CREDENTIAL_FILE)), '校验失败不得签发').toBe(false)
  })
})
