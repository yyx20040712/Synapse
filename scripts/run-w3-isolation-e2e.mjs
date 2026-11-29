/** W3 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out。 */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
}

const isolationRoot = resolve('test-results/w3-isolation-build')
run('npx', ['electron-vite', 'build', '--outDir', isolationRoot], {
  SYNAPSE_BUILD_HISTORY_ISOLATION: '1'
})
writeFileSync(resolve(isolationRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w3-isolation',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

run('npx', ['playwright', 'test', 'tests/e2e/w3-lineage-isolation.spec.ts', '--project=app'], {
  SYNAPSE_W3_ISOLATION_E2E: '1'
})
