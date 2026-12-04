import { defineConfig } from '@playwright/test'
import { join } from 'node:path'

/**
 * [F-TESTSYS-01 ②批 2026-12-04] wave2 首败/摘要专用验收配置（规划
 * wave2-impl-plan.md §7；夹具=同目录 first-failure.w2-spec.ts，无 Electron）。
 * 边界：testDir 仅本目录、testMatch=*.w2-spec.ts（默认 app/probe/Vitest 均不
 * 收集本面）；project 名 app（经包装入口 `npm run test:e2e -- --config=…` 的
 * --project=app 兼容）；默认 retries=0（A 轮命令显式 --retries=1 覆盖）。
 * 绝对引用现有 globalSetup 与新 reporter——复用成轮/修剪/G0 签发与首败档落点，
 * 不另造入口。cwd 入口契约=仓根（global-setup prune 段注释在案）——绝对路径
 * 由 process.cwd() 拼出。outputDir 仍用 PW_RUN_STAMP 保号（与默认 config 同
 * 表达式：逃生门两进程共号=单目录）。
 */
const repoRoot = process.cwd()
const diagDir = join(repoRoot, 'tests', 'diagnostics', 'wave2-first-failure')

export default defineConfig({
  testDir: diagDir,
  testMatch: '*.w2-spec.ts',
  fullyParallel: false,
  retries: 0,
  workers: 1,
  forbidOnly: !!process.env.CI,
  globalSetup: join(repoRoot, 'tests', 'e2e', 'global-setup.ts'),
  reporter: [['list'], [join(repoRoot, 'tests', 'e2e', 'first-failure-reporter.ts')]],
  outputDir: join(repoRoot, 'test-results', `run-${process.env.PW_RUN_STAMP ?? new Date().toISOString().replace(/[:.]/g, '-')}`),
  projects: [{ name: 'app' }]
})
