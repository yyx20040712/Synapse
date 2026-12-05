/**
 * [F-TESTSYS-01 ③-B 追加切片] 外部父轮摘要输入快照夹具（无 Electron——不启动
 * 应用，不产生 launch_attempt；wave2-first-failure 同型诊断面）。两例真实
 * onTestEnd（一真实通过＋一守卫式跳过——快照 records 覆盖两类终态）。快照在
 * reporter 的 exit 摘要步落盘（晚于测试体），断言由仓外驱动件在 CLI 退出后
 * 核对（round-summary-input-probe.mjs，仓外档案区），测试体内不可自证。
 */
import { test } from '@playwright/test'

test('R 快照夹具：真实通过例', () => {
  // 纯 Node 断言——真实 result（passed）进 reporter records
})

test('R 快照夹具：守卫式跳过例', () => {
  test.skip(true, '快照夹具跳过例（records 含 skipped 终态）')
})
