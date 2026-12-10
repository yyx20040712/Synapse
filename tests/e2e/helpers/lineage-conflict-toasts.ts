/**
 * lineage-conflict.spec 的通知卡收敛关闭辅助（自 spec 迁出——测试件行数存量
 * 锁定只许降不许升）。flake 根治·台账 B5-E06 两现立案：toast 点击后卡可能立即
 * 重建（错误行更新重弹），固定轮数点击会残留——改为收敛循环至清零（上限 12 轮
 * ×250ms 稳定期，rejectUndo 流程重弹次数有限），终态断言清零。
 */
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

/** 逐张关闭在场通知卡（toast 卡=role alert 且 pointer-events-auto；错误行自身也是 role alert）。 */
export async function dismissToasts(win: Page): Promise<void> {
  const closeBtn = win.getByRole('button', { name: '关闭通知' })
  for (let i = 0; i < 12 && (await closeBtn.count()) > 0; i += 1) {
    await closeBtn.first().click()
    await win.waitForTimeout(250)
  }
  await expect(closeBtn).toHaveCount(0)
}
