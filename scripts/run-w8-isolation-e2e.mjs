/** W8 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out（run-w3 同型）。
 *  只对显式两个 spec 启用 W8 环境变量；图形经 xvfb-run -a 后台虚拟显示调用
 *  （`xvfb-run -a node scripts/run-w8-isolation-e2e.mjs`——不抢用户桌面焦点）。
 *  [F-TESTSYS-01 T2·返工 r3] playwright 调用由本入口（不依赖起窗的父层）显式
 *  成轮（mode=execute）：spawn 前 round-start、CLI 退出后先经 scanLedgerLaunches
 *  扫描 worker 账本（缺证显式进 round-end.extra，不冒充已交付）再写 round-end，
 *  最后打 summarizeRound 对账摘要；runId 经 SYNAPSE_LAUNCH_* env 交给子进程，
 *  启动器沿父层 runId 写尝试事件（单源=tests/utils/e2e-launch-log.mjs）。 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beginLaunchRound, LAUNCH_LOG_DIR_ENV, LAUNCH_RUN_ID_ENV, scanLedgerLaunches, summarizeRound } from '../tests/utils/e2e-launch-log.mjs'

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
}

/** 父层成轮包裹一次 playwright 调用（run-w5-isolation-e2e 同型） */
function runLaunchRound(command, args, env, label) {
  const round = beginLaunchRound({ label })
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env, [LAUNCH_LOG_DIR_ENV]: round.dir, [LAUNCH_RUN_ID_ENV]: round.runId() }
  })
  try {
    // r3 阻断 6：父层在写 end 前扫描账本——缺证显式判定（run-w5 同型）
    round.endRound(result.status === 0 ? 'ok' : `exit-${result.status ?? `signal-${String(result.signal)}`}`, {
      launchEvidence: scanLedgerLaunches(round.attemptsPath, round.runId())
    })
  } catch (e) {
    console.warn(`[w8-runner] 轮结束记录写盘失败（记录不完整，不改测试结论）：`, e)
  }
  try {
    console.log(`[w8-runner 轮对账] ${JSON.stringify(summarizeRound(round.dir))}`)
  } catch (e) {
    console.warn(`[w8-runner] 轮对账摘要输出失败（不影响测试结论）：`, e)
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
  return result
}

const isolationRoot = resolve('test-results/w8-isolation-build')
run('npx', ['electron-vite', 'build', '--outDir', isolationRoot], {
  SYNAPSE_BUILD_HISTORY_ISOLATION: '1'
})
writeFileSync(resolve(isolationRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w8-isolation',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

runLaunchRound('npx', ['playwright', 'test',
  'tests/e2e/w8-global-history-isolation.spec.ts',
  'tests/e2e/w8-graph-scope-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W8_ISOLATION_E2E: '1'
}, 'w8-isolation-phase1')
