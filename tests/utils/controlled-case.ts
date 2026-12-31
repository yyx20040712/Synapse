/**
 * [F-TESTSYS-01 T3] 受控用例 auto fixture wrapper——本 app/probe 配置经
 * tsconfig.playwright.json 的公共精确映射把 `@playwright/test` 解析到本件（动机
 * 与选型见计划 §3：实测 64 份 spec 均直接从原包取 test，单个 helper 顶层
 * afterEach 有模块缓存且不覆盖全部；不改 64 份 import、不依赖 reporter 私有
 * 行为；wrapper 从原包同一公共出口 playwright/test 转出——含 _electron，具名/
 * default test 同一扩展）。win32 不启用本映射（spec 直接解析原包，auto fixture
 * 无副作用、无 test use 钩子、无 fs/授权或 attach）。
 *
 * 本件只做框架接线：开例登记、捕获用例体首败、把 finally 段交给
 * controlled-case-finish.ts（[F-G0RECLAIM-01 G0.2] 拆出——当例审计口径、证据
 * 三态与收尾次序见该件头注；拆出后收尾与审计可不经 `@playwright/test` 定向自测）。
 * finally 段返回夹具应抛出的错误：业务首败原对象先于封账新错抛出。
 */
import { test as base } from 'playwright/test'
import { beginCase } from './controlled-attempt'
import { finishCase } from './controlled-case-finish'

export * from 'playwright/test'

export const test = base.extend<{ caseAudit: void }>({
  caseAudit: [
    async ({}, use, testInfo): Promise<void> => {
      beginCase(testInfo.testId, testInfo.retry)
      let bodyError: unknown = undefined
      try {
        await use()
      } catch (e) {
        // 业务首败捕获后待收尾完成再重抛——封账抛错不得覆盖首败
        bodyError = e
      }
      const failure = await finishCase({
        testId: testInfo.testId,
        retry: testInfo.retry,
        bodyPassed: testInfo.status === 'passed',
        bodyError,
        attach: (name, attachment) => testInfo.attach(name, attachment)
      })
      if (failure !== undefined) throw failure
    },
    { auto: true }
  ]
})

export default test
