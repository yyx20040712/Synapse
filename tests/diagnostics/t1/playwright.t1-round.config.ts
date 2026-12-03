import { defineConfig } from '@playwright/test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * [F-TESTSYS-01 T1 首片] 一次性测试轮专项配置——真实 PW CLI→单 worker→单 Node
 * 叶子的固定收集面（与默认门 tests/e2e、锁探针门 *.probe.ts 物理互斥）。
 *
 * 与默认 playwright.config.ts 的差异（全部为本专项需要）：
 * - testDir=本目录、testMatch=递归 *.t1-spec.ts：默认门（testDir=tests/e2e）与
 *   锁探针门（tests/diagnostics + *.probe.ts）均不收集本目录任何文件；本目录的
 *   *.test.ts（真实进程链 vitest）也不在收集面（playwright 不匹配 .test.ts）；
 * - 单 worker、retries:0、fullyParallel:false、forbidOnly：固定拓扑（单 worker
 *   单叶子），runner 不转发任何覆盖参数；
 * - 无 globalSetup/projects/真实应用依赖（launch-free：叶子是纯 Node，不启动
 *   Electron/Xvfb/DBus）；
 * - outputDir：有本轮 env=轮根/pw-results（证据随轮回收）；无本轮 env（--list
 *   收集）=仓 test-results/t1-list-no-output（--list 不建输出，链测试实证断言）。
 * Windows 不接本专项（runner 显式非零；docs/DEV-SETUP.md §5 not_run 同型）。
 */
const configDir = dirname(fileURLToPath(import.meta.url))
const repoDir = join(configDir, '..', '..')
const roundRoot = process.env.SYNAPSE_T1_ROUND_ROOT

export default defineConfig({
  testDir: configDir,
  testMatch: '**/*.t1-spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  reporter: 'list',
  outputDir: roundRoot ? join(roundRoot, 'pw-results') : join(repoDir, 'test-results', 't1-list-no-output')
})
