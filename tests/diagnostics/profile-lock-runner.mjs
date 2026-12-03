#!/usr/bin/env node
/** [F-TESTSYS-01 T1-lock r3 隔离] 内层受控 runner——锁边界探针专项唯一签发点。
 *
 * 调用链（唯一受支持入口=scripts/run-profile-lock-probe.mjs）：
 *   外层入口（清外层显示/总线/凭据/临时目录 env＋建本轮私有短目录＋写静态标记）
 *   → xvfb-run -a -f <本轮 Xauthority> --server-args='-screen 0 1024x768x24'
 *     dbus-run-session -- node 本件
 *
 * 本件职责（任何 pw/Electron spawn 之前停止）：
 * 1. 核对本轮会话 env（DISPLAY/DBus/XAUTHORITY/TMPDIR=TEMP=TMP/XDG_CONFIG_HOME/
 *    RUN_ID/PRIVATE_ROOT/HANDOFF_NONCE——缺项即退出码 5，不签发、不 spawn）；
 * 2. 经 tests/diagnostics/profile-lock-credential.ts **排他消费外层登记的一次性交接**
 *    （run-handoff.json——nonce 取自本轮清洗后 env；须证明本进程是活着外层的真实
 *    /proc 后代且 env auth/XDG/TMP 路径与登记逐一相符）后签发本轮活凭据
 *    run-credential.json（0600 原子写）——绑定实际 DISPLAY、实际 DBus 会话地址、
 *    授权文件/私有 TMP/XDG/私有根真实对象（dev/ino）、runner 活身份（PID＋/proc
 *    starttime＋bootId）、本轮唯一 nonce；未预登记/旧轮直启/偷 token/外层已灭/
 *    重复签发在此拒绝（无测试旁路）；
 * 3. 以 inherit stdio 运行 `playwright test --config=tests/diagnostics/
 *    playwright.profile-lock.config.ts`（cwd=工作树根）；
 * 4. 受控退出（无论用例成败）：unlink 活凭据＋写 spent 审计印记（非活标记留存），
 *    透传 pw 退出码。异常残死（runner 被 SIGKILL 等）凭据文件虽在，校验读 /proc
 *    拒绝死 runner（PID 复用由 starttime＋bootId 排除）。
 *
 * Windows 不执行（无 xvfb/dbus 与 /proc——外层入口已挡）。只防误配，不针对同 UID
 * 伪造。node 原生 TS type-stripping 直载 .ts 单源（Node 24 实测，仓外探针在档）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { consumeHandoffForIssue, spendCredential } from './profile-lock-credential.ts'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const specConfig = join('tests', 'diagnostics', 'playwright.profile-lock.config.ts')

function fail(code, msg) {
  console.error(`[lock-probe-runner] ${msg}`)
  process.exit(code)
}

const runId = process.env.SYNAPSE_LOCK_PROBE_RUN_ID
const root = process.env.SYNAPSE_LOCK_PROBE_PRIVATE_ROOT
const required = ['DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XAUTHORITY', 'XDG_CONFIG_HOME', 'TMPDIR', 'TEMP', 'TMP', 'SYNAPSE_LOCK_PROBE_RUN_ID', 'SYNAPSE_LOCK_PROBE_PRIVATE_ROOT', 'SYNAPSE_LOCK_PROBE_HANDOFF_NONCE']
const missing = required.filter((k) => !process.env[k])
if (missing.length > 0) fail(5, `本轮会话 env 缺项（不签发、不 spawn）：${missing.join(',')}`)
if (!existsSync(join(repo, 'node_modules', '.bin', 'playwright'))) fail(5, `本地 playwright CLI 缺失（${repo}）——请先 npm install`)
if (!existsSync(join(repo, 'out', 'main', 'index.js'))) fail(5, '缺少 out/main/index.js——请先 npm run build')

// ── 签发（先于任何 spawn）：排他消费外层登记的一次性交接后才签发。
// [T1-lock handoff] 未预登记/旧轮直启/偷 token/外层已灭/重复签发在此拒绝——
// 无任何测试旁路（无 isTest 类开关），负控必在本文件真实运行到 pw 之前非零退出。
const issued = consumeHandoffForIssue({ root, runId, nonce: process.env.SYNAPSE_LOCK_PROBE_HANDOFF_NONCE, env: process.env })
if (!issued.ok) fail(6, `凭据签发失败（交接校验/消费未通过，不 spawn pw）：${issued.reason}`)
console.error(`[lock-probe-runner] runId=${runId} 交接已排他消费，凭据已签发 nonce=${issued.nonce}（${issued.credentialPath}）`)

// ── 专项 playwright（独立配置：testDir=tests/diagnostics、testMatch=*.probe.ts、
//    无原全局 setup、无真实默认项目）──
const pw = join(repo, 'node_modules', '.bin', 'playwright')
const result = spawnSync(pw, ['test', `--config=${specConfig}`], { cwd: repo, env: process.env, stdio: 'inherit' })

// ── 受控退出：凭据失效（unlink＋spent 印记），透传退出码 ──
const spent = spendCredential({ root, runId, exitCode: result.status, signal: result.signal })
console.error(`[lock-probe-runner] pw 退出码=${result.status ?? 'null'} signal=${result.signal ?? 'null'}；凭据失效=${spent.ok ? spent.note : `失败:${spent.reason}`}`)
process.exit(result.status ?? 1)
