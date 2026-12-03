import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

/**
 * [F-TESTSYS-01 T1-lock r3 隔离] 锁边界探针专项配置——起窗用例与默认 e2e 门物理
 * 分离的收集面（与 tests/diagnostics/profile-lock-boundary.probe.ts 同批）。
 *
 * 与默认 playwright.config.ts 的差异（全部为本专项需要）：
 * - testDir=本目录（tests/diagnostics）、testMatch=任意目录下的 *.probe.ts：默认门
 *   （npm run test:e2e → tests/e2e + --project=app）与本文件互不收集
 *   （`playwright test --list` 分别实证，仓外 t1-lock-isolation-pw-list-*）；
 * - 无 globalSetup（默认门的 run-* 产物修剪与本专项无关）、无 projects（不存在
 *   「真实默认项目」——本文件只服务专项显式命令）；
 * - 唯一运行通道=scripts/run-profile-lock-probe.mjs（清外层显示 env→私有短目录→
 *   独占 Xvfb+DBus→内层 runner 签发本轮活凭据）。凭据校验在 spec 内先于任何
 *   spawn；直跑 `playwright test --config=本件` 时凭据缺失，起窗用例 skip、零 launch。
 * - outputDir 延续默认门 run-* 命名段（tests/utils/e2e-output-prune.ts 按前缀
 *   run-* 修剪，旧产物有界回收）；证据文件在 runId 级子目录内按 runId 命名隔离。
 * Windows 不接本专项（无安全凭据入口；见 docs/DEV-SETUP.md §5 not_run）。
 */
const configDir = dirname(fileURLToPath(import.meta.url))
const repoDir = join(configDir, '..', '..')
const stamp = process.env.PW_RUN_STAMP ?? new Date().toISOString().replace(/[:.]/g, '-')

export default defineConfig({
  testDir: configDir,
  testMatch: '**/*.probe.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 90_000,
  reporter: 'list',
  outputDir: join(repoDir, 'test-results', `run-${stamp}-profile-lock-probe`)
})
