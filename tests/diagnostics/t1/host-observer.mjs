/**
 * [F-TESTSYS-01 T1 首片] host 侧观察器——由 scripts/run-test-round.mjs 经
 * `node --import` 预载进真实 PW CLI 进程（先于 CLI 任何 spawn；探针实录在档：
 * 仓外 t1-pw-worker-exit-preview.90ktXa/。不用 --require：no-require-imports
 * 红线；--import 预载 ESM 同样随 PW fork 的 execArgv 继承）。经公共
 * diagnostics_channel 'child_process' 登记 CLI 直接子进程（固定拓扑=唯一
 * worker）的 spawn/exit/close，CLI 退出时 'wx' 一次性写盘（0600）。这只证明
 * CLI→worker 一层；worker→叶子的登记在 worker 侧 spec 模块加载时点独立完成
 * ——两层观察互不替代。
 *
 * 只在真实 CLI 进程内激活：预载会随 worker fork 继承（探针实录 worker
 * argv[1]=lib/worker/workerProcessEntry.js），无 argv 守卫时 worker 内的预载
 * 实例会抢写 CLI 观察文件（首跑实录：cli-observed 被写成了 worker 侧叶子事件、
 * CLI 自身 EEXIST——该轮按证据缺失保留，取证在档）。缺本轮 env 时零动作
 * （--list 不预载本件）。schema 常量的单一对应关系由链测试断言（归档件
 * schema===tests/utils/test-run-root.mjs 的 CLI_OBSERVED_SCHEMA）。
 */
import { channel } from 'node:diagnostics_channel'
import { writeFileSync } from 'node:fs'

const out = process.env.SYNAPSE_T1_CLI_OBSERVED
const isCliProcess = process.argv[1] === process.env.SYNAPSE_T1_PW_CLI
if (out && isCliProcess) {
  const children = []
  channel('child_process').subscribe((message) => {
    const child = message.process
    const record = { registered: true }
    children.push(record)
    child.once('spawn', () => {
      record.spawn = { pid: child.pid, args: child.spawnargs }
    })
    child.once('exit', (code, signal) => {
      record.exit = { code, signal }
    })
    child.once('close', (code, signal) => {
      record.close = { code, signal }
    })
    child.once('error', (error) => {
      record.error = error.message
    })
  })
  process.once('exit', (code) => {
    try {
      writeFileSync(
        out,
        JSON.stringify({ schema: 'synapse-t1-cli-observed/1', role: 'cli', host: process.pid, code, children }, null, 2) + '\n',
        { flag: 'wx', mode: 0o600 }
      )
    } catch (e) {
      console.error(`[t1-host-observer] 观察记录写盘失败（退出码不受扰）：${e instanceof Error ? e.message : String(e)}`)
    }
  })
}
