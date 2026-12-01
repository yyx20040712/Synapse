/** W6 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out（run-w5 同型）。 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * [F-UNDOHIST-02 W6][裁决 14③/F1] 子进程环境=本函数入参整体（不回并
 * process.env——隔离位过滤结果不得被子进程继承复现）。调用方一律经
 * childEnv() 取完整环境后再叠本阶段标志。
 */
function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
}

/** 显式清隔离位（防外层环境泄漏——常规构建/常规子进程误跑隔离产物） */
function childEnv(extra = {}) {
  const env = {}
  for (const key of Object.keys(process.env)) {
    if (key === 'SYNAPSE_BUILD_HISTORY_ISOLATION' || key === 'SYNAPSE_W6_ISOLATION_E2E' || key === 'SYNAPSE_W6_REGULAR_E2E') continue
    env[key] = process.env[key]
  }
  return { ...env, ...extra }
}

const isolationRoot = resolve('test-results/w6-isolation-build')
run('npx', ['electron-vite', 'build', '--outDir', isolationRoot], childEnv({
  SYNAPSE_BUILD_HISTORY_ISOLATION: '1'
}))
writeFileSync(resolve(isolationRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w6-isolation',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 常规构建（无隔离 define——显式清隔离位）——常规 reader/off 真实窗口负向共用同一产物
const regularRoot = resolve('test-results/w6-regular-build')
run('npx', ['electron-vite', 'build', '--outDir', regularRoot], childEnv())
writeFileSync(resolve(regularRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w6-regular',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 第一阶段：隔离窗口（显式隔离构建+临时课题目录）——w6 隔离 spec（a-i 逐阶段独立 test）
run('npx', ['playwright', 'test', 'tests/e2e/w6-switch-gate-isolation.spec.ts', '--project=app'], childEnv({
  SYNAPSE_W6_ISOLATION_E2E: '1'
}))
// 第二阶段：常规 reader/off 真实窗口负向（常规构建产物；显式清隔离位——两阶段互斥标志）
run(
  'npx',
  ['playwright', 'test', 'tests/e2e/w6-switch-gate-regular.spec.ts', '--project=app'],
  childEnv({ SYNAPSE_W6_REGULAR_E2E: '1' })
)
