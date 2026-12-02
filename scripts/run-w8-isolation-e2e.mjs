/** W8 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out（run-w3 同型）。
 *  只对显式两个 spec 启用 W8 环境变量；图形经 xvfb-run -a 后台虚拟显示调用
 *  （`xvfb-run -a node scripts/run-w8-isolation-e2e.mjs`——不抢用户桌面焦点）。 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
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

run('npx', ['playwright', 'test',
  'tests/e2e/w8-global-history-isolation.spec.ts',
  'tests/e2e/w8-graph-scope-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W8_ISOLATION_E2E: '1'
})
