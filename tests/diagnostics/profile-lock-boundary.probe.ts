/**
 * [F-TESTSYS-01 T1-lock] 单实例锁边界探针——真实产品锁回执（计划 plan-v3.md:60–62；
 * 观测法=仓外 t1-lifecycle-design.md §4＋t1-lock-observer-descriptor 实证：Electron
 * 44.4.3 的 requestSingleInstanceLock 在同一 app 对象上 own/configurable/writable，
 * CJS require 与 ESM import 同见委托）。
 *
 * [T1-lock r3 隔离] 本件自 tests/e2e/profile-lock-boundary.spec.ts 物理迁出至
 * tests/diagnostics/（独立配置=tests/diagnostics/playwright.profile-lock.config.ts；
 * 默认 tests/e2e 门与 npm run test:e2e 不收集本件——双侧 `--list` 实证在仓外
 * t1-lock-isolation-pw-list-*）。唯一受支持 Linux 入口=scripts/run-profile-lock-probe.mjs：
 * 清外层显示/总线/凭据/临时目录 env→建本轮私有短目录→登记一次性交接→独占
 * Xvfb+DBus→内层受控 runner（tests/diagnostics/profile-lock-runner.mjs）排他消费
 * 交接并签发本轮活凭据。合法专项条件判定单源=tests/diagnostics/profile-lock-credential.ts
 * （定向 Vitest=同名 .test.ts＋profile-lock-chain.test.ts，launch-free）：静态标记＋
 * 本轮活凭据（绑定实际 DISPLAY、DBus、授权文件/TMP/XDG 真实对象 dev/ino、runner
 * 活身份 PID＋starttime＋bootId＋祖先链、本轮唯一 nonce）。缺项、旧标记、错 DISPLAY、
 * 错 DBus、授权文件不存在/替换、runner 已死、全部 env 自洽但非本轮——launch 前拒绝
 * （check 先于任何 spawn）。r2 判定对「旧标记＋自洽 env」放行的缺口反例=仓外
 * t1-lock-isolation-red-stale-marker.log（改前红）。
 *
 * 协议：固定夹具（tests/fixtures/electron/profile-lock-probe/entry.cjs）在产品加载前
 * 安装锁观测委托并核两种导入同见；委托在实际请求处核对当前 userData 与父进程计算的
 * 预期物理目录，不符则**绝不 Reflect.apply 原函数**并 exit 2（真实锁请求未发生）；
 * 相符则先发布调用帧、`Reflect.apply(original, app, args)` 恰一次、同步记录实际
 * boolean 原样返回。**lockResult 是回执实测值，不由窗口/退出码/hasSingleInstanceLock
 * 反推。**
 *
 * 联合断言（任何一项不符即失败）：A/B 异私有目录分别 lockResult=true（恰一次）＋真窗
 * wordmark='Synapse'，A 唤起 0；负控实际=a/预期=b（两物理路径预建且互不等价）→
 * delegate=0、result=null、code 2/signal null、importedMain=false、A/B 唤起不变；A′
 * spawn 直启同目录（实际 ChildProcess 自 spawn 起持有）→ lockResult=false 恰一次、
 * 零新窗（自证）、产品 quit、code 0/signal null、A 唤起 0→1 且 argv 含 A′ attempt
 * 标记、B 恒 0。四份回执 runId/attemptId/PID 逐一绑定、读终帧；错 run/PID/attempt、
 * 残留旧回执、任意非零、超时杀均不通过。[T1-lock r3] 负控回执 PID 补对账
 * （=neg.child.pid）；同一父测以同一 runId＋四 attempt/PID 输出一份联合小清单
 * （joint-manifest-<runId>.json）到本次 testInfo 输出目录，内含 A 观察到的 A′ argv
 * 与本轮实际传参的逐一对账；每份回执复制件按 runId 命名——证据按 runId/测试输出
 * 目录隔离，不复用跨轮固定文件名。
 *
 * [T1-lock handoff·证据/退出如实变红] 每次启动以四态记录（未启动 not-started／已
 * 发起无句柄 initiated-no-handle／已取得句柄 handle-obtained／真实退出 exit-proven，
 * 单源=profile-lock-exit-evidence.ts）；已发起无句柄、关闭失败或未知一律不许
 * allProvenExited=true；回执与清单逐份独立归档（一份失败不阻断其余、原件保留），
 * 必需件归档失败或退出未证实=本用例判负；用例体原始失败恒居 AggregateError 首位
 * （收尾失败追加其后，最后失败不得抹第一）；常规入口 finally 的 close 失败不吞。
 * 正常/异常均不删探针目录。
 *
 * Windows（not_run——无安全凭据入口）：posix /proc 凭据不可移植，validateLiveCredential
 * 对 win32 一律拒绝；r2 的 SYNAPSE_LOCK_PROBE_WINDOWS_OPTIN 通道随隔离退役（opt-in
 * 也不起窗）。候选参数设计（--user-data-dir=实际私有目录＋子进程内 APPDATA/
 * LOCALAPPDATA；负控=实际 argv=a、预期=b——r1 的「实际/预期同为 b」构造是确定
 * 错误，已修）保留于 instanceEnv/instanceArgv 作未来 Windows 入口立项底稿；未实证
 * 不得声称可用（docs/DEV-SETUP.md §5）。
 *
 * 纪律：只关本轮自有子进程；kill 信号后仍等真实退出事件（不以 proc.killed 当退
 * 出；已发信号但没真实 exit 只能报未知，不新增宽泛 kill 或后台轮询）；回执先落
 * mkdtemp 私有真实磁盘路径（0600、本轮独占、不共享），断言后复制到本次 testInfo
 * 输出目录。[T1-lock r3 保据] 探针目录（回执/profile/临时目录）全部记名保留——
 * 成功与失败同规则，不自动删除 probe profile 或回执，不因 A/B 无句柄、close 阻塞
 * 或部分复制删数据；仅凭据由 runner 受控退出时失效（spent 审计印记留存）。路径
 * 长度以实际字节校验（sun_path 108 含 NUL，实测 114 bytes 即 FATAL——见仓外
 * t1-w7c-navigation-probe.log）。
 */
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir } from 'node:fs/promises'
import { existsSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateLiveCredential } from './profile-lock-credential'
import {
  archiveReceipts,
  ReceiptArchiveError,
  BARE_APP_NAME,
  ELECTRON_BIN,
  ensureRealExit,
  FIXTURE,
  judgeAllProvenExited,
  MAIN_ENTRY,
  POSIX_TMPDIR_BYTES_MAX,
  spawnProbe,
  stateOfExitedChild,
  toError,
  type ArchiveEntry,
  type LaunchExitState
} from './profile-lock-exit-evidence'
import { pollReport, readReport, type ProbeReport } from './profile-lock-probe-lib'

/** G0 接线下的凭据校验 env 重建（返工 r2 终裁接线——两合约零改动解法）：
 * runner 以 SYNAPSE_LOCK_PROBE_BOUND_* 下发其私有 run 目录绑定（G0 patch 已将
 * process.env 的 TMP/XDG 重定向到槽派生路径——launchSynapse 验活必需）；凭据
 * 校验需要绑定对象路径——用重建 env 调 validateLiveCredential（校验语义/对象/
 * 活身份零改动，见 profile-lock-runner.mjs 结构性碰撞声明）。 */
function lockCredentialEnv(): NodeJS.ProcessEnv {
  const boundTmp = process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR
  const boundXdg = process.env.SYNAPSE_LOCK_PROBE_BOUND_XDG_CONFIG_HOME
  if (boundTmp === undefined || boundXdg === undefined) return process.env
  return { ...process.env, TMPDIR: boundTmp, TEMP: boundTmp, TMP: boundTmp, XDG_CONFIG_HOME: boundXdg }
}

test('锁边界：委托观测的真实产品锁——A/B 真 true、负控零委托、A′ 真 false（联合签名）', async ({ }, testInfo) => {
  // Windows：无安全凭据入口（posix /proc 凭据不可移植）——一律不起窗（not_run）
  test.skip(process.platform === 'win32', 'Windows 锁路径未实证（not_run）——当前无 Windows 安全凭据入口，opt-in 不再起窗（见本件头注与 docs/DEV-SETUP.md §5）')
  // [T1-lock r3] 合法专项条件=本轮活凭据（判定先于任何 spawn；默认/外层环境两例
  // skip、零 launch）。判定单源=profile-lock-credential.ts；r2 缺口（旧标记＋自洽
  // env 放行）已闭合——见头注与仓外红证据。
  const dedicated = validateLiveCredential(lockCredentialEnv())
  test.skip(!dedicated.ok, `仅限 scripts/run-profile-lock-probe.mjs 专项入口：${dedicated.ok ? '' : dedicated.reason}`)
  test.setTimeout(300_000)
  const isWin = process.platform === 'win32'
  const runId = dedicated.ok ? dedicated.runId : ''
  // 回执=本轮独占 mkdtemp 私有真实磁盘路径（0600 由夹具写入侧保证；不与其他测试共享；
  // 专项入口下 tmpdir()=本轮私有 runDir/tmp——整轮记名保留）
  // [T3·返工 r2 终裁接线·裸腿不动] raw 腿私有目录基准=runner 绑定可信根 tmp
  //（G0 patch 已将 os.tmpdir() 重定向到槽内——raw 腿派生 profile 必须在锁专项
  // 可信私有根内，夹具 boot 起点核对语义）
  const rawTmp = process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR ?? tmpdir()
  const receipts = await mkdtemp(join(rawTmp, 'lock-probe-receipts-'))
  const reportA = join(receipts, 'probe-a.json')
  const reportB = join(receipts, 'probe-b.json')
  const reportNeg = join(receipts, 'probe-neg.json')
  const reportAprime = join(receipts, 'probe-aprime.json')

  // 私有 profile 父目录与预期物理路径——两处**预建**（真实存在的私有目录）且互不等价
  const xdgA = await mkdtemp(join(rawTmp, 'lock-xdg-a-'))
  const xdgB = await mkdtemp(join(rawTmp, 'lock-xdg-b-'))
  const expectedA = join(xdgA, BARE_APP_NAME)
  const expectedB = join(xdgB, BARE_APP_NAME)
  await mkdir(expectedA, { recursive: true, mode: 0o700 })
  await mkdir(expectedB, { recursive: true, mode: 0o700 })
  const udA = await mkdtemp(join(rawTmp, 'lock-ud-a-'))
  const udB = await mkdtemp(join(rawTmp, 'lock-ud-b-'))
  const udAprime = await mkdtemp(join(rawTmp, 'lock-ud-ap-'))
  const attempt = (tag: string): string => `${tag}-${randomBytes(4).toString('hex')}`
  const attemptA = attempt('a')
  const attemptB = attempt('b')
  const attemptNeg = attempt('neg')
  const attemptAprime = attempt('aprime')

  /** 实例环境/argv：Linux=私有 XDG 变量；Windows（候选底稿，未实证 not_run）=
   *  候选 --user-data-dir=实际目录＋子进程内 APPDATA/LOCALAPPDATA。负控=实际 a、
   *  预期 b（不同对象）。 */
  const instanceEnv = (xdg: string, expected: string, report: string, attemptId: string, ud: string): Record<string, string> => {
    // [T3·返工 r2 终裁接线·裸腿不动] 本格 raw spawn 不经生产 launch（launchSynapse
    // 独占 F4 门）——G0/T3 键从裸 spawn env 剥离（恢复 T1 时代无 G0 env 形态）：
    // G0 env 在场时真实产品 main 为受控 main，无 attempt 登记即前置 exit 2（反
    // 旁路合约），锁观测机制依赖非受控 main。
    const base: Record<string, string> = {
      ...Object.fromEntries(
        Object.entries(process.env as Record<string, string>).filter(
          ([k]) => !/^SYNAPSE_G0_/.test(k) && !/^SYNAPSE_T3_/.test(k)
        )
      ),
      // G0 patch 同时重定向了 TMP/XDG——恢复到 runner 绑定的可信根内路径
      //（夹具 boot 起点核对：派生 profile 必须在锁专项可信私有根内）
      ...(process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR !== undefined
        ? { TMPDIR: process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR, TEMP: process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR, TMP: process.env.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR }
        : {}),
      ...(process.env.SYNAPSE_LOCK_PROBE_BOUND_XDG_CONFIG_HOME !== undefined
        ? { XDG_CONFIG_HOME: process.env.SYNAPSE_LOCK_PROBE_BOUND_XDG_CONFIG_HOME }
        : {}),
      SYNAPSE_LOCK_PROBE_RUN_ID: runId,
      SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: dedicated.ok ? dedicated.root : '',
      SYNAPSE_LOCK_PROBE_ATTEMPT_ID: attemptId,
      SYNAPSE_LOCK_PROBE_EXPECTED_USER_DATA: expected,
      SYNAPSE_LOCK_PROBE_REPORT: report,
      SYNAPSE_LOCK_PROBE_MAIN: MAIN_ENTRY,
      SYNAPSE_USER_DATA: ud
    }
    if (isWin) {
      base.APPDATA = xdg
      base.LOCALAPPDATA = xdg
    } else {
      base.XDG_CONFIG_HOME = xdg
    }
    return base
  }
  const instanceArgv = (attemptId: string, actualDir: string): string[] => {
    const argv = [`--synapse-lock-probe-attempt=${attemptId}`, FIXTURE]
    if (isWin) argv.unshift(`--user-data-dir=${actualDir}`) // 实际候选路径（负控=a）
    return argv
  }

  const spawned: ChildProcess[] = []
  // [T1-lock handoff] 每次启动的四态退出证据（单源=profile-lock-exit-evidence.ts）
  const exitEvidence: Record<'A' | 'B' | 'NEG' | 'APRIME', LaunchExitState> = {
    A: 'not-started', B: 'not-started', NEG: 'not-started', APRIME: 'not-started'
  }
  let negChild: ChildProcess | undefined
  let aprimeChild: ChildProcess | undefined
  // 回执/终帧抬升到 try 外：finally 的联合小清单对部分失败也如实记录
  let repA: ProbeReport | undefined
  let repB: ProbeReport | undefined
  let repNeg: ProbeReport | undefined
  let repAp: ProbeReport | undefined
  let repAFinal: ProbeReport | undefined
  let appA: ElectronApplication | undefined
  let appB: ElectronApplication | undefined
  let bodyError: unknown
  try {
    // ── A：实际私有 a——委托观测下产品自身请求，真实 true 恰一次
    exitEvidence.A = 'initiated-no-handle'
    appA = await electron.launch({ args: instanceArgv(attemptA, expectedA), env: instanceEnv(xdgA, expectedA, reportA, attemptA, udA) })
    exitEvidence.A = 'handle-obtained'
    repA = await pollReport(
      reportA,
      (r) => r.runId === runId && r.attemptId === attemptA && r.importedMain && r.stage === 'main-loaded' &&
        r.lockObserved.called === 1 && r.lockObserved.result === true && r.lockObserved.matchedExpected === true &&
        r.windowsCreated === 1 && r.secondInstanceCount === 0,
      'A 应恰一次委托、lockResult=true（回执实测）、单窗'
    )
    // [T1-lock r2] 真实 main PID 对账（Windows PW shell=true 壳 PID 不可用）
    const mainPidA = await appA.evaluate(() => process.pid)
    expect(repA.pid, 'A 回执 PID 应=真实 main PID（app.evaluate）').toBe(mainPidA)
    expect(repA.appName).toBe(BARE_APP_NAME)
    expect(repA.userDataSeen).toBe(expectedA)
    // 路径长度以实际字节校验（scoped 套接字面——超限 Electron 直接 FATAL）
    expect(Buffer.byteLength(repA.tmpDir ?? ''), 'TMPDIR 实际字节须落 sun_path 预算').toBeLessThanOrEqual(POSIX_TMPDIR_BYTES_MAX)
    const winA = await appA.firstWindow()
    await appA.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.show()
    })
    const wmA = winA.locator('.wordmark')
    await expect(wmA).toBeVisible({ timeout: 20_000 })
    expect(await wmA.textContent(), 'A 应显示原应用实字').toBe('Synapse')

    // ── B：实际私有 b——同样真实 true 恰一次；A 唤起保持 0
    exitEvidence.B = 'initiated-no-handle'
    appB = await electron.launch({ args: instanceArgv(attemptB, expectedB), env: instanceEnv(xdgB, expectedB, reportB, attemptB, udB) })
    exitEvidence.B = 'handle-obtained'
    repB = await pollReport(
      reportB,
      (r) => r.runId === runId && r.attemptId === attemptB && r.importedMain && r.lockObserved.called === 1 && r.lockObserved.result === true && r.windowsCreated === 1,
      'B 应独立委托、lockResult=true'
    )
    expect(repB.userDataSeen).toBe(expectedB)
    const mainPidB = await appB.evaluate(() => process.pid)
    expect(repB.pid, 'B 回执 PID 应=真实 main PID（app.evaluate）').toBe(mainPidB)
    const winB = await appB.firstWindow()
    await appB.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.show()
    })
    const wmB = winB.locator('.wordmark')
    await expect(wmB).toBeVisible({ timeout: 20_000 })
    expect(await wmB.textContent(), 'B 应显示原应用实字').toBe('Synapse')
    expect((await readReport(reportA))?.secondInstanceCount, 'B（异私有目录）不得唤起 A').toBe(0)

    // ── 负控：实际=a、预期=b（真实 a 持锁、b 仅是预期）——请求处校验不符→绝不委托
    const neg = spawnProbe({ argv: instanceArgv(attemptNeg, expectedA), env: instanceEnv(xdgA, expectedB, reportNeg, attemptNeg, udAprime) })
    negChild = neg.child
    spawned.push(neg.child)
    exitEvidence.NEG = 'initiated-no-handle'
    const negExit = await neg.exited
    exitEvidence.NEG = 'exit-proven'
    expect(negExit, '负控应正常退出（码 2，无信号）').toEqual({ code: 2, signal: null })
    repNeg = await pollReport(
      reportNeg,
      (r) => r.runId === runId && r.attemptId === attemptNeg,
      '负控回执应落盘'
    )
    // [T1-lock r3] 负控回执 PID 对账（此前缺失的审核缺陷——须=本父测 spawn 的子进程）
    expect(repNeg.pid, '负控回执 PID 应=本父测 spawn 的负控子进程 PID').toBe(neg.child.pid)
    // 负控在设计上走 import 前退出（§4——importedMain=false 不变；委托安装于其后，
    // 请求处再核对为包入口改名场景的纵深防御，本切片不可构造触发，未单测）
    expect(repNeg.stage, '负控应在产品加载前的 userData 校验处退出').toBe('prelock-userdata-mismatch')
    expect(repNeg.exitReason).toBe('prelock-userdata-mismatch')
    expect(repNeg.lockObserved.called, '负控委托次数=0（真实锁请求未发生）').toBe(0)
    expect(repNeg.lockObserved.result, '负控 lockResult=null（未调用，非反推）').toBeNull()
    expect(repNeg.importedMain, '负控不得完成真实主进程加载').toBe(false)
    expect(repNeg.userDataSeen).toBe(expectedA)
    expect(repNeg.expectedUserData).toBe(expectedB)
    expect((await readReport(reportA))?.secondInstanceCount, '负控期间 A 不得收到任何唤起').toBe(0)

    // ── A′：spawn 直启同名入口、同私有 a（实际 ChildProcess 自 spawn 起持有）——
    //    委托观测下产品自身锁拒绝：真实 false 恰一次
    const aprimeArgv = instanceArgv(attemptAprime, expectedA)
    const aprime = spawnProbe({ argv: aprimeArgv, env: instanceEnv(xdgA, expectedA, reportAprime, attemptAprime, udAprime) })
    aprimeChild = aprime.child
    spawned.push(aprime.child)
    exitEvidence.APRIME = 'initiated-no-handle'
    repAp = await pollReport(
      reportAprime,
      (r) => r.runId === runId && r.attemptId === attemptAprime && r.importedMain && r.lockObserved.called === 1 && r.lockObserved.result === false,
      'A′ 应恰一次委托、lockResult=false（回执实测）'
    )
    expect(repAp.pid, '回执 PID 应=spawn 子进程 PID').toBe(aprime.child.pid)
    expect(repAp.userDataSeen).toBe(expectedA)
    expect(repAp.windowsCreated, 'A′ 自证零窗口（本进程窗口事件，不数 A 的窗）').toBe(0)
    expect(repAp.secondInstanceCount, 'A′ 不得收到唤起').toBe(0)
    expect(repAp.productQuitObserved, 'A′ 走产品 quit').toBe(true)
    const apExit = await aprime.exited
    exitEvidence.APRIME = 'exit-proven'
    expect(apExit, 'A′ 应 exit 0 且无信号').toEqual({ code: 0, signal: null })
    repAFinal = await pollReport(
      reportA,
      (r) => r.secondInstanceCount === 1 && r.secondInstanceArgv !== null &&
        r.secondInstanceArgv.includes(`--synapse-lock-probe-attempt=${attemptAprime}`),
      'A 应收到恰一次唤起且 argv 含 A′ 的 attempt 标记（来源证明）'
    )
    // [T1-lock r3] A 观察到的 A′ argv 与本轮实际传参逐一对账（顺序与次数；夹具现
    // 记录完整 argv 数组——schema profile-lock-probe/3）
    const observedArgv = repAFinal.secondInstanceArgv
    expect(observedArgv, 'A 观察到的 A′ argv 数组应存在').not.toBeNull()
    expect(observedArgv?.[0], 'argv[0]=本轮 Electron 二进制').toBe(ELECTRON_BIN)
    const passedArgv = [`--synapse-lock-probe-attempt=${attemptAprime}`, FIXTURE]
    expect(
      observedArgv?.filter((el) => passedArgv.includes(el)),
      'A 观察到的 A′ argv 与本轮实际传参逐一一致（顺序保持、各恰一次）'
    ).toEqual(passedArgv)
    expect(observedArgv?.[observedArgv.length - 1], 'A′ argv 末位=固定夹具路径').toBe(FIXTURE)
    expect(repAFinal.secondInstanceArgvLast, '联字符串段仍含本轮 A′ attempt 标记（兼容面）').toContain(attemptAprime)
    expect(repAFinal.windowsCreated, 'A 窗口数不变（A′ 无新窗口旁证）').toBe(1)
    expect((await readReport(reportB))?.secondInstanceCount, 'B 全程零唤起').toBe(0)
    expect(
      await appA.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
      'A′ 无新窗口——A 窗口数不变'
    ).toBe(1)
    await expect(wmA, 'A 窗口与实字不受影响').toBeVisible()

    // ── [T1-lock r3] 联合绑定断言：同一父测、同一 runId、四 attempt/PID 互异且逐一绑定
    const joint: Array<[string, ProbeReport, string]> = [
      ['A', repA, attemptA],
      ['B', repB, attemptB],
      ['NEG', repNeg, attemptNeg],
      ['A′', repAp, attemptAprime]
    ]
    for (const [role, rep, attemptId] of joint) {
      expect(rep.runId, `${role} 回执 runId 应=本轮 runId`).toBe(runId)
      expect(rep.attemptId, `${role} 回执 attemptId 应=本轮派发值`).toBe(attemptId)
    }
    expect(new Set(joint.map(([, rep]) => rep.pid)).size, '四实例 PID 互异').toBe(4)
    expect(new Set(joint.map(([, , a]) => a)).size, '四 attempt 互异').toBe(4)
  } catch (e) {
    bodyError = e
  } finally {
    const finallyFailures: Error[] = []
    // [T1-lock r3] 退出证据纪律：对尚未退出的自有实例发终止信号→再有界等真实 exit；
    // 信号失败/未退出/无句柄一律不视为结束（只能报未知，不新增宽泛 kill 或后台轮询）
    for (const c of spawned) {
      try {
        if (c.exitCode === null && c.signalCode === null && !c.killed) c.kill('SIGKILL')
        await ensureRealExit(c, '负控/A′ 子进程', 10_000)
      } catch (e) {
        finallyFailures.push(toError(e))
        console.error('[profile-lock-boundary] 自有子进程退出边界未证明（保留本轮目录）', e)
      }
    }
    // [T1-lock handoff] 四态收口：以真实退出证据为准（已发起无句柄/未退出=保持
    // initiated-no-handle，judgeAllProvenExited 即 false）
    if (negChild !== undefined) exitEvidence.NEG = stateOfExitedChild(negChild)
    if (aprimeChild !== undefined) exitEvidence.APRIME = stateOfExitedChild(aprimeChild)
    try {
      await appA?.close()
      if (appA !== undefined) exitEvidence.A = 'exit-proven'
    } catch (e) {
      finallyFailures.push(toError(e))
      console.error('[profile-lock-boundary] A 关闭异常（PW 退出边界未证明，保留目录）', e)
    }
    try {
      await appB?.close()
      if (appB !== undefined) exitEvidence.B = 'exit-proven'
    } catch (e) {
      finallyFailures.push(toError(e))
      console.error('[profile-lock-boundary] B 关闭异常（PW 退出边界未证明，保留目录）', e)
    }
    const allProvenExited = judgeAllProvenExited([exitEvidence.A, exitEvidence.B, exitEvidence.NEG, exitEvidence.APRIME])
    // [T1-lock handoff] 归档：逐份独立复制（runId 命名隔离，不复用跨轮固定文件名）；
    // 任何一份失败=AggregateError 首败保序→收尾失败→本用例判负（原件保留）
    let archive: ArchiveEntry[] = []
    try {
      archive = await archiveReceipts(
        testInfo.outputDir,
        [
          { role: 'probe-a', source: reportA },
          { role: 'probe-b', source: reportB },
          { role: 'probe-neg', source: reportNeg },
          { role: 'probe-aprime', source: reportAprime }
        ],
        (role) => `${role}-${runId}.json`
      )
    } catch (e) {
      if (e instanceof ReceiptArchiveError) archive = e.entries
      finallyFailures.push(toError(e))
      console.error('[profile-lock-boundary] 必需件归档失败（唯一原件保留在回执源路径，首败保序）', e)
    }
    // [T1-lock r3] 联合小清单：同 runId＋四 attempt/PID＋A′ argv 对账＋归档对账＋
    // 四态退出证据（allProvenExited 由单源判定，不许未知态记为全证实）
    const manifest = {
      schema: 'lock-probe-joint-manifest/1',
      runId,
      platform: process.platform,
      dedicatedRoot: dedicated.ok ? dedicated.root : null,
      allProvenExited,
      exitEvidence: { ...exitEvidence },
      createdAt: new Date().toISOString(),
      attempts: [
        { role: 'A', attemptId: attemptA, pid: repA?.pid ?? null, lockResult: repA?.lockObserved.result ?? null, receiptSource: reportA, receiptArchived: archive[0]?.archived ?? null, archiveCopied: archive[0]?.copied ?? false },
        { role: 'B', attemptId: attemptB, pid: repB?.pid ?? null, lockResult: repB?.lockObserved.result ?? null, receiptSource: reportB, receiptArchived: archive[1]?.archived ?? null, archiveCopied: archive[1]?.copied ?? false },
        { role: 'NEG', attemptId: attemptNeg, pid: repNeg?.pid ?? null, lockResult: repNeg?.lockObserved.result ?? null, receiptSource: reportNeg, receiptArchived: archive[2]?.archived ?? null, archiveCopied: archive[2]?.copied ?? false },
        { role: 'A′', attemptId: attemptAprime, pid: repAp?.pid ?? null, lockResult: repAp?.lockObserved.result ?? null, receiptSource: reportAprime, receiptArchived: archive[3]?.archived ?? null, archiveCopied: archive[3]?.copied ?? false }
      ],
      aprimeArgvPassedThisRound: [`--synapse-lock-probe-attempt=${attemptAprime}`, FIXTURE],
      aprimeArgvObservedByA: repAFinal?.secondInstanceArgv ?? null,
      preservationNote: '探针目录全部记名保留（成功与失败同规则，不自动删除 probe profile/回执）；仅凭据由 runner 受控退出时失效；本轮目录保留在 ~/.cache/synapse-lock-probe/<runDir>'
    }
    try {
      writeFileSync(join(testInfo.outputDir, `joint-manifest-${runId}.json`), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
    } catch (e) {
      finallyFailures.push(toError(e))
      console.error('[profile-lock-boundary] 联合小清单（必需件）写盘失败', e)
    }
    // [T1-lock r3 保据] 不自动删除任何探针目录/回执（成功与失败同规则）；记名保留
    // 供人工审阅（专项入口下本轮专用 TMPDIR=runDir/tmp，随整轮目录保留）
    console.error('[profile-lock-boundary] 探针目录记名保留（不自动删除）', JSON.stringify({ receipts, xdgA, xdgB, udA, udB, udAprime }))
    // [T1-lock handoff] 退出未证实或必需件归档失败→本专项不许通过；用例体原始失败
    // 恒居 AggregateError 首位（收尾失败追加，最后失败不得抹第一）
    if (bodyError !== undefined) {
      throw new AggregateError(
        [toError(bodyError), ...finallyFailures],
        `用例体原始失败＋收尾未证实（收尾 ${finallyFailures.length} 项，首败保序）`
      )
    }
    if (finallyFailures.length > 0) {
      throw new AggregateError(finallyFailures, `退出证据或必需件归档未证实——本专项不许通过（${finallyFailures.length} 项，首败保序）`)
    }
  }
})

test('退出证据纪律回归：受控子进程非零退出与超时杀可区分（不全局杀进程）', async () => {
  // [T1-lock r2] 时限/异常/非零的有区分力受控夹具回归：spawnProbe 的超时路径=「仅对本
  // 已知实例发终止信号→等真实 exit 事件→可区分消息」；非零路径=原样透传 code。全局
  // 杀进程在此禁用——只操作本用例 spawn 的句柄。
  const nz = spawnProbe({ executable: process.execPath, argv: ['-e', 'process.exit(7)'], env: { ...process.env } as Record<string, string>, timeoutMs: 15_000 })
  const nzExit = await nz.exited
  expect(nzExit, '非零退出应原样透传（与超时杀可区分）').toEqual({ code: 7, signal: null })
  const hang = spawnProbe({ executable: process.execPath, argv: ['-e', 'setInterval(()=>{},1000)'], env: { ...process.env } as Record<string, string>, timeoutMs: 1_000 })
  await expect(hang.exited, '超时路径应给出可区分的「超时被杀」判负').rejects.toThrow(/超时被杀/)
  // 超时杀后必须见到真实退出事件（不以 proc.killed 当退出）
  await ensureRealExit(hang.child, '超时杀收尾', 10_000)
  expect(hang.child.exitCode !== null || hang.child.signalCode !== null, '超时杀后存在真实退出证据').toBe(true)
})

test('常规入口：e2e-env.launch 显式私有 XDG——真实 profile 物理落位（锁前私有路径实证）', async () => {
  test.skip(process.platform === 'win32', 'Windows 无 XDG 机制——候选参数设计见本件头注（Windows 无安全凭据入口，not_run）')
  // [T1-lock r3] 两例均默认零 launch：合法专项条件缺失即 skip（任何 Electron spawn 前）
  const dedicated = validateLiveCredential(lockCredentialEnv())
  test.skip(!dedicated.ok, `仅限 scripts/run-profile-lock-probe.mjs 专项入口：${dedicated.ok ? '' : dedicated.reason}`)
  const { launch } = await import('../e2e/e2e-env')
  const xdg = await mkdtemp(join(tmpdir(), 'lock-reg-xdg-'))
  const userData = await mkdtemp(join(tmpdir(), 'lock-reg-ud-'))
  let app0: ElectronApplication | undefined
  let app: ElectronApplication | undefined
  let bodyError: unknown
  try {
    // 常规入口真实启动链（baseline e2e-env.launch——bootstrapMigrations 为单参签名，
    // 本例直接以其显式 XDG 启动并观测锁前 profile 物理落位）。
    // [T3·返工 r2 终裁] Linux 生产入口现已合约化为 G0 受控 launch（F4 门：无凭据
    // spawn 前拒绝——红证 rw4-lock g0-fields-missing）：runner 侧签发 G0 活轮注入
    // env，本腿随受控合约迁移——受控 main 首次锁前 setPath 绑定到登记 attempt 的
    // 私有 userDataDir（G0 槽 tmp 下＝轮私有路径，语义承继原「真实 profile 物理落
    // 位在本轮私有路径」）；XDG 重定向被 G0 保留字段覆盖（extraEnv 不篡改合约）。
    app0 = await launch(userData, { XDG_CONFIG_HOME: xdg })
    await (await app0.firstWindow()).waitForTimeout(500)
    // [T3·返工 r2 终裁接线] 受控 main 首次锁前 setPath 绑定到本次 launch 的
    // userData（受控绑定面=传入目录，诊断链无当例登记——读测试自持目录）：
    // profile 物理落位断言随绑定面迁移（原 XDG 落位为普通入口语义）
    const bound0 = userData
    expect(bound0.startsWith(process.env.SYNAPSE_G0_ROOT ?? ''), '受控绑定应在 G0 槽内登记私有路径').toBe(true)
    expect((await readdir(bound0)).length, '真实 profile 应物理落在受控登记私有目录').toBeGreaterThan(0)
    expect(existsSync(join(bound0, 'DevToolsActivePort')), 'Chromium 产物在档=物理落位实证').toBe(true)
    await app0.close() // 释放单实例锁——同 userData 二次启动前必须
    app0 = undefined
    app = await launch(userData, { XDG_CONFIG_HOME: xdg })
    const win = await app.firstWindow()
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.show()
    })
    // 二次启动同 userData：受控合约下同目录 attempt 复用登记（既定合约）
    const wm = win.locator('.wordmark')
    await expect(wm).toBeVisible({ timeout: 20_000 })
    expect(await wm.textContent(), '常规入口应显示原应用实字').toBe('Synapse')
  } catch (e) {
    bodyError = e
  } finally {
    // [T1-lock r3] finally 补齐：已取得句柄一律 bounded close；[T1-lock handoff]
    // close 失败不吞——记入收尾失败并使本用例判负（原始失败恒居首，首败保序）；
    // 目录记名保留、不自动删除（成功与失败同规则）
    const finallyFailures: Error[] = []
    for (const [label, a] of [['app0', app0], ['app', app]] as const) {
      if (a === undefined) continue
      try {
        await a.close()
      } catch (e) {
        finallyFailures.push(toError(e))
        console.error(`[profile-lock-boundary] 常规入口 ${label} 关闭异常（退出边界未证明，目录保留）`, e)
      }
    }
    console.error('[profile-lock-boundary] 常规入口探针目录记名保留（不自动删除）', JSON.stringify({ xdg, userData }))
    if (bodyError !== undefined) {
      throw new AggregateError([toError(bodyError), ...finallyFailures], '用例体原始失败＋close 未证实（首败保序）')
    }
    if (finallyFailures.length > 0) {
      throw new AggregateError(finallyFailures, '常规入口 close 失败——退出边界未证实，不吞（首败保序）')
    }
  }
})
