/** W7 隔离 e2e 显式入口：常规与隔离产物分开构建，不修改常规 out（run-w6 同型）。
 *  W7 返工 F5/F10：私有 XDG_CONFIG_HOME 与 xvfb 包装在脚本内显式化（唯一入口
 *  ——调用方无需再手工 unset WAYLAND_DISPLAY/xvfb-run；不依赖默认 out/ 产物，
 *  干净副本自洽）。 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

/**
 * [F-UNDOHIST-02 W7][F5] 子进程环境=本函数入参整体（不回并 process.env——隔离位
 * 过滤结果不得被子进程继承复现）。调用方一律经 childEnv() 取完整环境后再叠标志。
 */
function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 退出码 ${result.status ?? 'null'}`)
  }
}

/** 显式清隔离位（防外层环境泄漏——常规构建/常规子进程误跑隔离产物）＋F10 私
 *  有 XDG_CONFIG_HOME（每轮独立临时目录，exit 清理；不读用户真实 XDG 配置）＋
 *  显式剔 WAYLAND_DISPLAY（Electron 会话 wayland 起窗=前台违规根因）。 */
const privateXdg = mkdtempSync(resolve(tmpdir(), 'synapse-w7-xdg-'))
process.on('exit', () => {
  try { rmSync(privateXdg, { recursive: true, force: true }) } catch { /* 清理故障不阻塞 */ }
})
function childEnv(extra = {}) {
  const env = {}
  for (const key of Object.keys(process.env)) {
    if (
      key === 'SYNAPSE_BUILD_HISTORY_ISOLATION' ||
      key === 'SYNAPSE_W7_ISOLATION_E2E' ||
      key === 'SYNAPSE_W7_REGULAR_E2E' ||
      key === 'WAYLAND_DISPLAY'
    ) continue
    env[key] = process.env[key]
  }
  return { ...env, XDG_CONFIG_HOME: privateXdg, ...extra }
}

// F10：无可用 DISPLAY 时经 xvfb-run -a 重入本脚本（后台虚拟显示——前台焦点保
// 护；显式化于脚本内而非调用层）。重入子进程继承 childEnv 环境（含私有 XDG）。
if (!process.env.DISPLAY && process.env.SYNAPSE_W7_XVFB_WRAPPED !== '1') {
  const env = childEnv({ SYNAPSE_W7_XVFB_WRAPPED: '1' })
  const result = spawnSync('xvfb-run', ['-a', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env })
  process.exit(result.status ?? 1)
}

const isolationRoot = resolve('test-results/w7-isolation-build')
run('npx', ['electron-vite', 'build', '--outDir', isolationRoot], childEnv({
  SYNAPSE_BUILD_HISTORY_ISOLATION: '1'
}))
writeFileSync(resolve(isolationRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w7-isolation',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 常规构建（无隔离 define——显式清隔离位）——常规 reader/off 真删旅程负向共用同一产物
const regularRoot = resolve('test-results/w7-regular-build')
run('npx', ['electron-vite', 'build', '--outDir', regularRoot], childEnv())
writeFileSync(resolve(regularRoot, 'package.json'), `${JSON.stringify({
  name: 'synapse-w7-regular',
  private: true,
  main: 'main/index.js'
}, null, 2)}\n`)

// 第一阶段：隔离窗口（显式隔离构建+临时课题目录）——W7a 删除旅程＋W7d 关页旅程＋W7c 恢复旅程＋W7b 快照旅程（逐例独立 test）
run('npx', ['playwright', 'test', 'tests/e2e/w7-delete-isolation.spec.ts', 'tests/e2e/w7-close-isolation.spec.ts', 'tests/e2e/w7-recovery-isolation.spec.ts', 'tests/e2e/w7-snapshot-isolation.spec.ts', '--project=app'], childEnv({
  SYNAPSE_W7_ISOLATION_E2E: '1'
}))
// 第二阶段：常规 reader/off 真删/关页/恢复/快照旅程负向（常规构建产物；显式清
// 隔离位——两阶段互斥标志；F8/F9 拆件后含 w7-snapshot-regular）
run(
  'npx',
  ['playwright', 'test', 'tests/e2e/w7-lifecycle-regular.spec.ts', 'tests/e2e/w7-snapshot-regular.spec.ts', '--project=app'],
  childEnv({ SYNAPSE_W7_REGULAR_E2E: '1' })
)
