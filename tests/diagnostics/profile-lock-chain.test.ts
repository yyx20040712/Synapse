/**
 * [F-TESTSYS-01 T1-lock handoff·双层串接] 入口→包装器替身→内层 runner→pw 替身的
 * 离线双层真实进程测试（launch-free：替身不启动任何 GUI、不触真实显示/DBus，无真实
 * Electron 依赖——pw 位置是任意清楚命名的 Node 进程替身）。
 *
 * 做法：仅把相关已知脚本（entry/runner/credential 单源）与微型占位 CLI 复制到单独
 * 自有短磁盘夹具树；PATH 中名 xvfb-run 的 shell 替身核对 -a/-f 参数后在 runDir 写
 * 可检验记录、导出假显示/DBus 与本轮 auth 并 exec 实际内层 runner；pw 替身记录调用
 * env/argv 后以特征码 7 退出。证明：外层清污染（内层 env 无外层显示/总线/凭据值）、
 * 新 auth 真实交给替身、内层排他消费交接后确签发、受控 child 恰命中一次、退出码
 * 原样双层透传。负控真实运行内层：未预登记直启/已消费重放都在命中 pw 替身**之前**
 * 非零退出（正式判定无 isTest 类旁路）。红证据：FAIL1 入口自检必退=仓外
 * t1-lock-isolation-entry-red.log；FAIL2 旧 runner 无交接可重签=变异验证红
 * t1-lock-handoff-chain-red.log。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const REPO = resolve(process.cwd())
const keptDirs: string[] = []
const keptChildren: ChildProcess[] = []

/** pw 测试替身（Node；特征码 7 退出）——记录 argv/cwd/关键 env 供断言 */
function pwStubScript(): string {
  return [
    '#!' + process.execPath,
    "const fs = require('node:fs')",
    'const hit = {',
    '  argv: process.argv.slice(1),',
    '  cwd: process.cwd(),',
    '  env: {',
    '    HOME: process.env.HOME,',
    '    DISPLAY: process.env.DISPLAY,',
    '    WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY ?? null,',
    '    DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,',
    '    XAUTHORITY: process.env.XAUTHORITY,',
    '    TMPDIR: process.env.TMPDIR,',
    '    TEMP: process.env.TEMP,',
    '    TMP: process.env.TMP,',
    '    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,',
    '    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? null,',
    '    SYNAPSE_LOCK_PROBE_RUN_ID: process.env.SYNAPSE_LOCK_PROBE_RUN_ID,',
    '    SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: process.env.SYNAPSE_LOCK_PROBE_PRIVATE_ROOT,',
    '    SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: process.env.SYNAPSE_LOCK_PROBE_HANDOFF_NONCE',
    '  }',
    '}',
    "fs.appendFileSync(__dirname + '/pw-stub-hits.jsonl', JSON.stringify(hit) + '\\n')",
    'process.exit(7)'
  ].join('\n') + '\n'
}

/** xvfb-run shell 替身：不启动任何 GUI；核对参数→runDir 写记录→假显示/DBus+本轮
 *  auth→exec 实际命令（退出码经 exec 原样透传） */
const XVFB_STUB = [
  '#!/bin/sh',
  '# t1-lock-handoff xvfb-run 测试替身——不启动任何 GUI、不触真实显示/DBus',
  'auth=""',
  'have_a=0',
  'while [ $# -gt 0 ]; do',
  '  case "$1" in',
  '    -a) have_a=1; shift ;;',
  '    -f) auth="$2"; shift; shift ;;',
  '    --) shift; break ;;',
  '    *) shift ;;',
  '  esac',
  'done',
  'if [ "$have_a" != "1" ] || [ -z "$auth" ]; then',
  '  echo "xvfb-run-stub: 缺 -a/-f 参数" >&2',
  '  exit 97',
  'fi',
  'rundir=$(dirname "$auth")',
  '# xvfb-run -f 的实际职责包含创建本轮 Xauthority 文件（替身同构：仅创建空文件）',
  ': > "$auth" || { echo "xvfb-run-stub: auth 文件创建失败" >&2; exit 99; }',
  '{',
  '  echo "stub=xvfb-run"',
  '  echo "authArg=$auth"',
  '  echo "displaySet=:987"',
  '  echo "dbusSet=unix:path=$rundir/stub-bus"',
  '  echo "guiStarted=no"',
  '} > "$rundir/xvfb-stub-record.txt" || { echo "xvfb-run-stub: 记录写盘失败" >&2; exit 98; }',
  'DISPLAY=:987',
  'DBUS_SESSION_BUS_ADDRESS="unix:path=$rundir/stub-bus"',
  'XAUTHORITY="$auth"',
  'export DISPLAY DBUS_SESSION_BUS_ADDRESS XAUTHORITY',
  'exec "$@"'
].join('\n') + '\n'

/** 组装自有短夹具树：仅相关已知脚本＋微型占位 CLI */
function buildFixture(): { fx: string; fxRepo: string; fxStubs: string; fxHome: string } {
  const fx = mkdtempSync(join(tmpdir(), 'lp-chain-'))
  keptDirs.push(fx)
  const fxRepo = join(fx, 'repo')
  const fxStubs = join(fx, 'stubs')
  const fxHome = join(fx, 'home')
  mkdirSync(join(fxRepo, 'scripts'), { recursive: true })
  mkdirSync(join(fxRepo, 'tests', 'diagnostics'), { recursive: true })
  mkdirSync(join(fxRepo, 'node_modules', '.bin'), { recursive: true })
  mkdirSync(join(fxRepo, 'out', 'main'), { recursive: true })
  mkdirSync(fxStubs, { recursive: true })
  mkdirSync(fxHome, { recursive: true })
  // 同构真实环境前置：真实 ~/.cache 恒在（入口对 base 本身是非递归 0700 mkdir）
  mkdirSync(join(fxHome, '.cache'), { recursive: true })
  copyFileSync(join(REPO, 'scripts', 'run-profile-lock-probe.mjs'), join(fxRepo, 'scripts', 'run-profile-lock-probe.mjs'))
  copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), join(fxRepo, 'tests', 'diagnostics', 'profile-lock-runner.mjs'))
  copyFileSync(join(REPO, 'tests', 'diagnostics', 'profile-lock-credential.ts'), join(fxRepo, 'tests', 'diagnostics', 'profile-lock-credential.ts'))
  writeFileSync(join(fxRepo, 'out', 'main', 'index.js'), '// t1-lock-handoff 夹具产物文件（仅满足 runner 存在性前置检查，本测试不加载）\n')
  writeFileSync(join(fxRepo, 'node_modules', '.bin', 'playwright'), pwStubScript(), { mode: 0o755 })
  writeFileSync(join(fxStubs, 'xvfb-run'), XVFB_STUB, { mode: 0o755 })
  return { fx, fxRepo, fxStubs, fxHome }
}

interface RunResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}
function runNode(script: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string): Promise<RunResult> {
  return new Promise((res, rej) => {
    const c = spawn(process.execPath, [script, ...args], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    keptChildren.push(c)
    let out = ''
    let err = ''
    c.stdout?.on('data', (d: Buffer) => { out += String(d) })
    c.stderr?.on('data', (d: Buffer) => { err += String(d) })
    c.on('error', rej)
    c.on('exit', (code, signal) => res({ code, signal, stdout: out, stderr: err }))
  })
}

function readHits(fxRepo: string): Array<Record<string, unknown>> {
  const p = join(fxRepo, 'node_modules', '.bin', 'pw-stub-hits.jsonl')
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf-8').trim().split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l) as Record<string, unknown>)
}

// 真入口依赖 Linux /proc 与 xvfb-run；Windows 默认门不运行这些 Linux 专项用例。
describe.runIf(process.platform === 'linux')('锁探针双层串接（entry→替身→内层 runner→pw 替身，离线真实进程）', () => {
  let fx: string, fxRepo: string, fxStubs: string, fxHome: string
  let runDir: string

  it('正控：清污染＋新 auth 交替身＋内层排他消费后确签发＋child 恰命中一次＋码 7 双层透传', async () => {
    ({ fx, fxRepo, fxStubs, fxHome } = buildFixture())
    const entryPath = join(fxRepo, 'scripts', 'run-profile-lock-probe.mjs')
    const entryEnv: NodeJS.ProcessEnv = {
      PATH: `${fxStubs}:/usr/bin:/bin`,
      HOME: fxHome,
      // 外层污染（应被入口清空面丢弃，不得到达内层）
      DISPLAY: ':0',
      WAYLAND_DISPLAY: 'wayland-0',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      XAUTHORITY: '/etc/real-xauth-t1lock-handoff-red',
      XDG_RUNTIME_DIR: '/run/user/1000',
      TMPDIR: '/tmp',
      TEMP: '/tmp',
      TMP: '/tmp',
      XDG_CONFIG_HOME: join(fx, 'outer-xdg')
    }
    const r = await runNode(entryPath, [], entryEnv)
    expect(r.code, `入口应透传 pw 替身特征码 7（实际 ${r.code}）：${r.stderr.slice(-400)}`).toBe(7)
    // 本轮目录必须落在夹具 HOME（不得外泄真实 HOME）
    const baseDir = join(fxHome, '.cache', 'synapse-lock-probe')
    expect(existsSync(baseDir), '本轮基目录应在夹具 HOME 下').toBe(true)
    const runs = readdirSync(baseDir).filter((n) => n.startsWith('run-'))
    expect(runs.length, '恰建一轮目录').toBe(1)
    runDir = join(baseDir, runs[0]!)
    // 外层把新 auth 交给替身（-f 实际生效），替身未启动 GUI
    const rec = readFileSync(join(runDir, 'xvfb-stub-record.txt'), 'utf-8')
    expect(rec).toContain(`authArg=${join(runDir, 'Xauthority')}`)
    expect(rec).toContain('guiStarted=no')
    // 内层确签发（交接排他消费→凭据签发→受控退出凭据失效）
    expect(r.stderr).toContain('交接已排他消费，凭据已签发')
    expect(existsSync(join(runDir, 'run-handoff.json')), '活交接应已消费移除').toBe(false)
    expect(existsSync(join(runDir, 'run-handoff.spent.json')), 'spent 交接印记留存').toBe(true)
    expect(existsSync(join(runDir, 'run-credential.json')), '活凭据应已失效移除').toBe(false)
    const credSpent = JSON.parse(readFileSync(join(runDir, 'run-credential.spent.json'), 'utf-8')) as { liveRemoved: boolean }
    expect(credSpent.liveRemoved, '凭据曾真实签发后受控失效').toBe(true)
    // 受控 child 恰命中一次＋内层 env 清污染＋交接 nonce 在场
    const hits = readHits(fxRepo)
    expect(hits.length, 'pw 替身应恰命中一次').toBe(1)
    const env0 = hits[0]!['env'] as Record<string, string | null>
    expect(env0['DISPLAY'], '内层显示=替身假值（非外层 :0）').toBe(':987')
    expect(env0['XAUTHORITY'], '内层 auth=本轮新 auth（非外层值）').toBe(join(runDir, 'Xauthority'))
    expect(env0['TMPDIR'], '内层 TMPDIR=本轮私有 tmp（非外层 /tmp）').toBe(join(runDir, 'tmp'))
    expect(env0['XDG_CONFIG_HOME'], '内层 XDG=本轮私有 xdg').toBe(join(runDir, 'xdg'))
    expect(env0['HOME'], '内层 HOME=夹具 HOME').toBe(fxHome)
    expect(env0['WAYLAND_DISPLAY'], '外层 WAYLAND_DISPLAY 应被清空').toBeNull()
    expect(env0['XDG_RUNTIME_DIR'], '外层 XDG_RUNTIME_DIR 应被清空').toBeNull()
    expect(env0['SYNAPSE_LOCK_PROBE_RUN_ID'], '本轮 runId 在场').toBeTruthy()
    expect(env0['SYNAPSE_LOCK_PROBE_HANDOFF_NONCE'], '交接 nonce 只随本轮清洗后 env 在场').toMatch(/^[0-9a-f]{48}$/)
    // 码 7：pw 替身→runner→入口 双层原样透传（上面 exit 断言已含）
  }, 60_000)

  it('负控一：未预登记直启内层（伪造 nonce、无交接文件）——命中 pw 替身之前非零退出', async () => {
    const negRoot = join(fx, 'neg-round')
    mkdirSync(join(negRoot, 'tmp'), { recursive: true, mode: 0o700 })
    mkdirSync(join(negRoot, 'xdg'), { mode: 0o700 })
    writeFileSync(join(negRoot, 'Xauthority'), 'neg-xauth-bytes', { mode: 0o600 })
    const negEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin:/bin',
      HOME: fxHome,
      SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: negRoot,
      SYNAPSE_LOCK_PROBE_RUN_ID: 'run-handoff-neg-0001',
      SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: randomBytes(24).toString('hex'), // 伪造：无登记文件
      TMPDIR: join(negRoot, 'tmp'),
      TEMP: join(negRoot, 'tmp'),
      TMP: join(negRoot, 'tmp'),
      XDG_CONFIG_HOME: join(negRoot, 'xdg'),
      XAUTHORITY: join(negRoot, 'Xauthority'),
      DISPLAY: ':987',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/tmp/lp-chain-neg-bus'
    }
    const r = await runNode(join(fxRepo, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), [], negEnv, fxRepo)
    expect(r.code, `未预登记直启应在 pw 之前拒绝（实际 ${r.code}）：${r.stderr.slice(-300)}`).toBe(6)
    expect(r.stderr).toContain('交接')
    expect(readHits(fxRepo).length, '负控不得命中 pw 替身').toBe(1) // 仍只有正控一次
    expect(existsSync(join(negRoot, 'run-credential.json')), '未预登记不得签发凭据').toBe(false)
    expect(existsSync(join(negRoot, 'run-handoff.json')), '未预登记不产生交接').toBe(false)
  }, 60_000)

  it('负控二：已消费交接重放（旧轮直启/重复签发）——pw 之前非零且不重签', async () => {
    const marker = JSON.parse(readFileSync(join(runDir, 'round-marker.json'), 'utf-8')) as { runId: string }
    const spent = JSON.parse(readFileSync(join(runDir, 'run-handoff.spent.json'), 'utf-8')) as { nonce: string }
    const replayEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin:/bin',
      HOME: fxHome,
      SYNAPSE_LOCK_PROBE_PRIVATE_ROOT: runDir,
      SYNAPSE_LOCK_PROBE_RUN_ID: marker.runId,
      SYNAPSE_LOCK_PROBE_HANDOFF_NONCE: spent.nonce,
      TMPDIR: join(runDir, 'tmp'),
      TEMP: join(runDir, 'tmp'),
      TMP: join(runDir, 'tmp'),
      XDG_CONFIG_HOME: join(runDir, 'xdg'),
      XAUTHORITY: join(runDir, 'Xauthority'),
      DISPLAY: ':987',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + join(runDir, 'stub-bus')
    }
    const r = await runNode(join(fxRepo, 'tests', 'diagnostics', 'profile-lock-runner.mjs'), [], replayEnv, fxRepo)
    expect(r.code, `已消费交接重放应在 pw 之前拒绝（实际 ${r.code}）：${r.stderr.slice(-300)}`).toBe(6)
    expect(r.stderr).toContain('已消费')
    expect(readHits(fxRepo).length, '重放不得命中 pw 替身').toBe(1)
    expect(existsSync(join(runDir, 'run-credential.json')), '重放不得重新签发活凭据').toBe(false)
    expect(existsSync(join(runDir, 'run-handoff.json')), 'spent 交接不得复活').toBe(false)
  }, 60_000)

  afterAll(() => {
    for (const c of keptChildren) {
      try {
        if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL')
      } catch {
        /* 收尾尽力 */
      }
    }
    for (const d of keptDirs) rmSync(d, { recursive: true, force: true })
  })
})
