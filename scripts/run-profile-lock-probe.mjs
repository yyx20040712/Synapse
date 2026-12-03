#!/usr/bin/env node
/** [F-TESTSYS-01 T1-lock r3 隔离] 锁边界探针专用显式入口（posix；唯一受支持 Linux 通道）。
 *
 * 职责（缺一即非零，且在任何 Electron/pw spawn 之前停止）：
 * 1. 只做本轮私有环境：显式**不继承**外层 DISPLAY/WAYLAND_DISPLAY/DBUS_SESSION_BUS_ADDRESS/
 *    XAUTHORITY/TMPDIR/TEMP/TMP/XDG_CONFIG_HOME/XDG_RUNTIME_DIR/SYNAPSE_LOCK_PROBE_*；
 *    新建本轮私有短运行目录（仅本轮 mkdir，0700，路径 UTF-8 字节按 sun_path 预算校验），
 *    派生本轮私有 tmp/、xdg/ 与专属 Xauthority 文件；清空面在 spawn 前可执行自检
 *    （FORBIDDEN_OUTER 任一残留即拒绝）。
 * 2. 写本轮静态标记 round-marker.json（0600；形状单源=tests/diagnostics/
 *    profile-lock-credential.ts 的 writeRoundMarker）。
 * 3. 以 `xvfb-run -a -f <本轮 Xauthority> --server-args='-screen 0 1024x768x24'
 *    dbus-run-session -- node tests/diagnostics/profile-lock-runner.mjs` 启动**内层
 *    受控 runner**：spawn 前先登记一次性交接（run-handoff.json——强随机 nonce＋
 *    外层真实身份 PID＋starttime＋bootId＋目录与预期独占 auth 路径；nonce 只随本轮
 *    清洗后 env 传递）；只有内层 runner 在独占 Xvfb+DBus 会话内排他消费交接并证明
 *    本进程是活着外层的真实后代后，才签发本轮活凭据 run-credential.json（绑定实际
 *    DISPLAY、实际 DBus 会话地址、授权文件/私有 TMP/XDG/私有根真实对象 dev/ino、
 *    runner 活身份 PID＋starttime＋bootId＋祖先链、本轮唯一 nonce），随后才运行专项
 *    playwright（tests/diagnostics/playwright.profile-lock.config.ts，收集
 *    profile-lock-boundary.probe.ts）。构建产物/夹具只吃本入口建立的环境（env 白名单：
 *    PATH/HOME/LANG/LC_ALL/TZ＋本轮派生键）。
 * 4. spec 侧校验（launch 前拒绝：缺项/旧标记/错 DISPLAY/错 DBus/授权文件不存在或
 *    替换/死 runner/全部 env 自洽但非本轮）见 profile-lock-credential.ts——r2 判定
 *    对旧标记自洽 env 放行的缺口反例=仓外 t1-lock-isolation-red-stale-marker.log。
 * 5. 不新增跨轮清理：运行目录保留在 ~/.cache/synapse-lock-probe/ 下供人工审阅
 *    （success/failure 均保留并打印路径）；runner 正常或可处理退出使凭据失效
 *    （spent 印记留存）；子进程子树由 spawnSync 等待自然退出。
 * Windows 不执行本入口（无 bash/xvfb//proc 凭据，不套 POSIX 长度）——非零明报；
 * Windows 无安全凭据入口、不起窗（docs/DEV-SETUP.md §5 not_run）。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, existsSync, statSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { registerHandoff, writeRoundMarker } from '../tests/diagnostics/profile-lock-credential.ts'

const IS_POSIX = platform() !== 'win32'
/** posix 短路径预算：TMPDIR 字节+scoped 套接字结构+NUL ≤ sun_path 108（口径同
 *  profile-lock-boundary.probe.ts；实测 114 bytes 即 FATAL） */
const POSIX_TMPDIR_BYTES_MAX = 67
/** 外层显示/总线/凭据/运行时目录键——childEnv 白名单构造后仍须可执行自检为零 */
const FORBIDDEN_OUTER = ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XAUTHORITY', 'XDG_RUNTIME_DIR']

function fail(msg) {
  console.error(`[lock-probe-entry] ${msg}`)
  process.exit(2)
}

if (!IS_POSIX) fail('本入口仅 posix（Windows 不执行 bash/xvfb；Windows 无安全凭据入口 not_run——见 docs/DEV-SETUP.md §5）')

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
if (!existsSync(join(repo, 'node_modules', '.bin', 'playwright'))) {
  fail(`本地 playwright CLI 缺失（${repo}）——请先 npm install，不经 npx 网络`)
}
if (!existsSync(join(repo, 'out', 'main', 'index.js'))) {
  fail('缺少 out/main/index.js——请先 npm run build（固定加载同工作树产物的前提）')
}
const runnerPath = join(repo, 'tests', 'diagnostics', 'profile-lock-runner.mjs')
if (!existsSync(runnerPath)) fail(`内层受控 runner 缺失（${runnerPath}）——隔离改造件不齐，拒绝`)

// ── G0 接线（T3·返工 r3 S1 终裁：签发上移至外层入口——内层 runner 被冻结链
// 测试的隔离副本覆盖（无 tests/utils），其离线链必须零变化；签发先于交接登记
// 与凭据签发，G0 拒绝即无孤儿活凭据）。模块不可解析＝隔离/离线场景跳过接线
// （零变化）；其余签发失败照常硬拒。retain 于入口退出收口。──
let g0Patch = null
try {
  // U1 负控注入缝（仅测试；生产 unset——只能提前失败，永不旁路）：复现复审
  // registerHooks 观测形态（ERR_MODULE_NOT_FOUND、无 url、消息含导入者
  // g0-owner.ts）——U1 永续负控经它断言判别在交接登记前硬拒。
  if (process.env.SYNAPSE_LOCK_PROBE_G0_MOCK === 'transitive-no-url') {
    const synthetic = new Error("Cannot find package 'test-run-root.mjs' imported from '" + new URL('../tests/utils/g0-owner.ts', import.meta.url).href + "'")
    synthetic.code = 'ERR_MODULE_NOT_FOUND'
    throw synthetic
  }
  const { issueG0Owner } = await import('../tests/utils/g0-owner.ts')
  const g0 = issueG0Owner()
  if (!g0.ok) fail(`[G0] 凭据签发/复用失败（Linux 不降级）：${g0.reason} ${g0.detail ?? ''}`)
  g0Patch = g0.value.envPatch
  process.once('exit', () => { try { g0.value.retain('lock 探针轮收口留置（owner-retained）') } catch { /* 留置失败如实 */ } })
} catch (e) {
  // 返工 r3 S1 终裁＋复审 r4 T1 收紧：仅「直接入口模块 g0-owner 自身缺失」（经
  // 批准的离线夹具形态）允许跳过；传递依赖缺失（g0-owner 解析到但其依赖断裂）
  // 与其他导入/签发异常一律在交接登记与内层启动之前硬拒（ERR_MODULE_NOT_FOUND
  // 的缺失目标必须正是 g0-owner.ts）。
  // U1 终裁（复审 r5）：仅 code==='ERR_MODULE_NOT_FOUND' 且 e.url 恰等于直接
  // 入口完整 URL 时容忍（离线夹具形态）；移除消息/后缀回退（registerHooks
  // 实测：传递缺失无 url 且消息含导入者——回退必误放行）。无 url/传递缺失/
  // 其他异常一律在交接登记与内层启动之前硬拒。本件 .mjs——纯 JS 属性访问。
  const expectedHref = new URL('../tests/utils/g0-owner.ts', import.meta.url).href
  const code = e && typeof e === 'object' ? e.code : undefined
  const url = e && typeof e === 'object' ? e.url : undefined
  if (!(code === 'ERR_MODULE_NOT_FOUND' && url === expectedHref)) {
    fail(`[G0] 接线失败（非离线夹具形态——交接登记与内层启动前硬拒）：${String(e)}`)
  }
  console.error('[lock-probe-entry] G0 接线跳过（离线夹具：直接入口模块 g0-owner.ts 缺失——零变化）')
}

const base = join(homedir(), '.cache', 'synapse-lock-probe')
if (!existsSync(base)) mkdirSync(base, { mode: 0o700 })
const st = statSync(base)
if (!st.isDirectory() || (IS_POSIX && (st.mode & 0o077) !== 0)) {
  fail(`基目录 ${base} 不是私有目录（mode ${st.mode.toString(8)}）——拒绝`)
}
const runDir = mkdtempSync(join(base, 'run-'), { mode: 0o700 })
const tmpDir = join(runDir, 'tmp')
const xdg = join(runDir, 'xdg')
const authFile = join(runDir, 'Xauthority')
mkdirSync(tmpDir, { mode: 0o700 })
mkdirSync(xdg, { mode: 0o700 })

// 短路径门：本轮真实路径 UTF-8 字节在 spawn 前校验（不回退系统 /tmp）
const byteLen = (s) => Buffer.byteLength(s, 'utf8')
for (const [what, p] of [['runDir', runDir], ['tmpDir', tmpDir], ['xdg', xdg]]) {
  if (byteLen(p) > POSIX_TMPDIR_BYTES_MAX) {
    fail(`${what} 路径过长（${byteLen(p)} bytes > ${POSIX_TMPDIR_BYTES_MAX}）：scoped_dir/SingletonSocket 套接字将超 sun_path 108——请用短 HOME 磁盘路径（中文按 3bytes 计）`)
  }
}

const runId = `run-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-${randomBytes(3).toString('hex')}`
writeRoundMarker({ root: runDir, runId, tmpDir, xdgConfigHome: xdg, xauthority: authFile })
// [T1-lock handoff] spawn 包装器（阻塞等待其退出）之前登记一次性交接：nonce 只随
// 本轮清洗后 env 交给内层，inner 签发时排他消费（见 profile-lock-credential.ts）
const handoff = registerHandoff({ root: runDir, runId, authPath: authFile, tmpDir, xdgConfigHome: xdg })
if (!handoff.ok) fail(`一次性交接登记失败：${handoff.reason}`)

// 环境白名单：显式丢弃外层显示/总线/凭据/临时目录/XDG 与历史相位键。
// [t1-lock-handoff 修] 清空面自检必须发生在派生键加入**之前**——此前把本轮新
// XAUTHORITY 也当外层污染查，入口在任何 Xvfb 前必退（红证据=仓外
// t1-lock-isolation-entry-red.log，exit 2）；本轮 -f <authFile> 与派生键留给
// xvfb-run 实际设置。
const childEnv = {}
for (const key of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ']) {
  if (process.env[key] !== undefined) childEnv[key] = process.env[key]
}
for (const key of FORBIDDEN_OUTER) {
  if (childEnv[key] !== undefined) fail(`清空面自检失败：外层键 ${key} 残留——拒绝 spawn`)
}
childEnv.TMPDIR = tmpDir
childEnv.TEMP = tmpDir
childEnv.TMP = tmpDir
childEnv.XDG_CONFIG_HOME = xdg
childEnv.XAUTHORITY = authFile
childEnv.SYNAPSE_LOCK_PROBE_RUN_ID = runId
childEnv.SYNAPSE_LOCK_PROBE_PRIVATE_ROOT = runDir
childEnv.SYNAPSE_LOCK_PROBE_HANDOFF_NONCE = handoff.nonce
if (g0Patch !== null) {
  // G0 键透传（launchSynapse 验活面）＋槽 TMP/XDG 以独立键下发（runner 内层
  // pw 绑定用）。注意：runner 自身 env 的 TMPDIR/XDG 必须保持本轮私有 run
  // 目录（一次性交接核对合约——env auth/XDG/TMP 与登记逐一相符），不得被 G0
  // 槽路径覆盖；G0 槽路径由 runner 在 g0Active 分支绑定到 pw 子进程 env。
  childEnv.SYNAPSE_G0_ROOT = g0Patch.SYNAPSE_G0_ROOT
  childEnv.SYNAPSE_G0_RUN_ID = g0Patch.SYNAPSE_G0_RUN_ID
  childEnv.SYNAPSE_G0_NONCE = g0Patch.SYNAPSE_G0_NONCE
  childEnv.SYNAPSE_G0_SLOT_TMPDIR = g0Patch.TMPDIR
  childEnv.SYNAPSE_G0_SLOT_XDG = g0Patch.XDG_CONFIG_HOME
  childEnv.SYNAPSE_LOCK_PROBE_BOUND_TMPDIR = tmpDir
  childEnv.SYNAPSE_LOCK_PROBE_BOUND_XDG_CONFIG_HOME = xdg
}

console.error(`[lock-probe-entry] runId=${runId} runDir=${runDir}（交接已登记；独占 Xvfb+DBus→内层 runner 排他消费后签发→专项 playwright）`)

const result = spawnSync(
  'xvfb-run',
  ['-a', '-f', authFile, '--server-args=-screen 0 1024x768x24', 'dbus-run-session', '--', process.execPath, runnerPath],
  { cwd: repo, env: childEnv, stdio: 'inherit' }
)
console.error(`[lock-probe-entry] 内层 runner 退出码=${result.status ?? 'null'} signal=${result.signal ?? 'null'}（本轮目录保留供审阅：${runDir}）`)
process.exit(result.status ?? 1)
