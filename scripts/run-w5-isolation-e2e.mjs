/** W5 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out。 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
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
run('npx', ['playwright', 'test', 'tests/e2e/w5-topic-finalize-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W5_ISOLATION_E2E: '1'
})
// 第二阶段：常规 reader/off 真实窗口负向（常规构建产物）
run('npx', ['playwright', 'test', 'tests/e2e/w5-topic-finalize-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W5_REGULAR_E2E: '1'
})
