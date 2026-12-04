/**
 * [F-TESTSYS-01 ②批 2026-12-04] wave2 首败/摘要验收夹具（无 Electron——不
 * 启动应用，不产生 launch_attempt；真窗验收规划 wave2-impl-plan.md §7.2/§7.4）。
 * 固定 marker：W2-ORIGINAL-FIRST-FAIL（A 轮首败正文）、W2-PATH-ATTACHMENT-
 * BYTES / W2-BODY-ATTACHMENT（path/body 附件核对）、W2-ORIGINAL-NO-WINDOW
 * （C 轮无窗失败正文）。不改业务断言（本夹具即诊断面本身）。
 */
import { test, expect } from '@playwright/test'
import { writeFileSync } from 'node:fs'

test('W2 首败后框架重试绿', async ({ }, testInfo) => {
  if (testInfo.retry === 0) {
    // 首败尝试：附 path 文本与 body JSON 各一，再在命名步骤断言固定 marker
    const pathFile = testInfo.outputPath('w2-path-attachment.txt')
    writeFileSync(pathFile, 'W2-PATH-ATTACHMENT-BYTES\n', 'utf-8')
    await testInfo.attach('w2-path-note', { path: pathFile, contentType: 'text/plain' })
    await testInfo.attach('w2-body-note', {
      body: Buffer.from('{"marker":"W2-BODY-ATTACHMENT"}', 'utf-8'),
      contentType: 'application/json'
    })
    await test.step('w2 首败断言', async () => {
      expect('ACTUAL-W2').toBe('W2-ORIGINAL-FIRST-FAIL')
    })
  } else {
    // 框架 retry=1：断言真实 retry 值并通过（retryPass 路径）
    expect(testInfo.retry).toBe(1)
  }
})

test('W2 无窗失败保留原始错误', async () => {
  // 不启动 Electron：在命名步骤抛 Error——lastStage 与原正文可取回
  await test.step('pre-window refusal', async () => {
    throw new Error('W2-ORIGINAL-NO-WINDOW')
  })
})
