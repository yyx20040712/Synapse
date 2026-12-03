/** W5 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out。
 *  [F-TESTSYS-01 T2·返工 r3] 两相 playwright 调用各由本入口（不依赖起窗的父层）
 *  显式成轮（mode=execute）：spawn 前 round-start、CLI 退出后先经
 *  scanLedgerLaunches 扫描 worker 留下的账本（缺证显式进 round-end.extra，不冒
 *  充已交付）再写 round-end，最后打 summarizeRound 对账摘要；runId 经
 *  SYNAPSE_LAUNCH_* env 交给子进程，启动器沿父层 runId 写 launch_attempt/
 *  launch_outcome 事件（单源=tests/utils/e2e-launch-log.mjs）。 */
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

/** 父层成轮包裹一次 playwright 调用：轮记录成败不依赖起窗；end 写失败只告警不
 *  改测试结论（end 缺席=记录不完整，由 summarizeRound 如实呈现） */
function runLaunchRound(command, args, env, label) {
  const round = beginLaunchRound({ label })
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env, [LAUNCH_LOG_DIR_ENV]: round.dir, [LAUNCH_RUN_ID_ENV]: round.runId() }
  })
  try {
    // r3 阻断 6：父层在写 end 前扫描账本——worker 被 SIGKILL 等缺证场景由仍
    // 存活的父层显式判定（missingOutcome/missingExitEvidence），不冒充已交付
    round.endRound(result.status === 0 ? 'ok' : `exit-${result.status ?? `signal-${String(result.signal)}`}`, {
      launchEvidence: scanLedgerLaunches(round.attemptsPath, round.runId())
    })
  } catch (e) {
    console.warn(`[w5-runner] 轮结束记录写盘失败（记录不完整，不改测试结论）：`, e)
  }
  try {
    console.log(`[w5-runner 轮对账] ${JSON.stringify(summarizeRound(round.dir))}`)
  } catch (e) {
    console.warn(`[w5-runner] 轮对账摘要输出失败（不影响测试结论）：`, e)
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
  return result
}

const isolationRoot = resolve('test-results/w5-isolation-build')
run('npx', ['electron-vite', 'build', '--outDir', isolationRoot], {
  SYNAPSE_BUILD_HISTORY_ISOLATION: '1'
})
writeFileSync(resolve(isolationRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w5-isolation',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 常规构建（无隔离 define）——常规 reader/off 真实窗口负向共用同一产物
const regularRoot = resolve('test-results/w5-regular-build')
run('npx', ['electron-vite', 'build', '--outDir', regularRoot], {})
writeFileSync(resolve(regularRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w5-regular',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 第一阶段：隔离窗口（显式隔离构建+临时课题目录）
runLaunchRound('npx', ['playwright', 'test', 'tests/e2e/w5-topic-finalize-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W5_ISOLATION_E2E: '1'
}, 'w5-isolation-phase1')
// 第二阶段：常规 reader/off 真实窗口负向（常规构建产物）
runLaunchRound('npx', ['playwright', 'test', 'tests/e2e/w5-topic-finalize-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W5_REGULAR_E2E: '1'
}, 'w5-regular-phase2')
