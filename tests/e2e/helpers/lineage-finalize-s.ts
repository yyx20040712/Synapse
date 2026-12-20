/**
 * [W12-E3 §3.1 S] 显式图定稿步骤（e2e 共享——图主钮/图域 Ctrl+S 同一全局单飞；
 * 消费先例=w5-topic-finalize-isolation 的定稿面，第三处出现抽件——Rule of Three）。
 *
 * 旧「点击后恒 disabled」完成锚已随 W5 薄钮退役：主保存钮标题/可访问文案恒=
 * 定稿当前文件夹，动作后本次 finalize-folder 对应提交与结果行=当前文件夹已定稿（不把 loading、
 * 已保存、无改动当禁用；定稿可重复发起，按钮不禁用）。app 在场（J 写观测门已装）
 * 时另核 gate 迹线的 finalize-folder result 行（真实终态 committed）与本代权威快照
 * 两侧空（清两侧说明）；无门时以结果行实字为完成锚。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { topicGateSnapshot, waitForTopicGateEvent } from './topic-submit-gate'

/** 真实点击图主钮定稿＋「当前文件夹已定稿」结果行断言；app=J 门宿主时另核真实回执
 *  （finalize-folder result 终态 committed＋本代 past/future 双侧空）。 */
export async function finalizeTopicS(win: Page, app?: ElectronApplication): Promise<void> {
  const btn = win.getByTestId('lineage-save-btn')
  await expect(btn).toBeEnabled({ timeout: 15_000 })
  expect(await btn.textContent()).toContain('定稿当前文件夹') // 可访问文案=定稿当前文件夹（§3.1 S）
  await btn.click()
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
  if (app !== undefined) {
    const ev = await waitForTopicGateEvent(app, 'result', 'finalize-folder')
    expect(ev.status, '定稿回执真实终态').toBe('committed')
    const sides = await topicGateSnapshot(app)
    expect(sides.p, '定稿后本代 past 空（清两侧）').toEqual([])
    expect(sides.f, '定稿后本代 future 空（清两侧）').toEqual([])
  }
}
