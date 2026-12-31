/**
 * [W12-E3 §3.1 S] 显式图定稿步骤（e2e 共享——图主钮/图域 Ctrl+S 同一全局单飞；
 * 消费先例=w5-topic-finalize-isolation 的定稿面，第三处出现抽件——Rule of Three）。
 *
 * 旧「点击后恒 disabled」完成锚已随 W5 薄钮退役：主保存钮标题/可访问文案恒=
 * 定稿当前文件夹，动作后本次 finalize-folder 对应提交与结果行=当前文件夹已定稿（不把 loading、
 * 普通落库当成成功定稿；没有工作时不发令）。app 在场（J 写观测门已装）
 * 时另核 gate 迹线的 finalize-folder result 行（真实终态 committed）与本代权威快照
 * 两侧空（清两侧说明）；无门时以结果行实字为完成锚。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { topicSnapshot } from './w8-history-fixture'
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

/** 空图不靠定稿拿凭证。核对原生禁用、页面实字和主进程双侧与版本。 */
export async function expectEmptyGraph(win: Page): Promise<void> {
  const button = win.getByRole('button', { name: '定稿当前文件夹', exact: true })
  await expect(win.getByTestId('workspace-bar')).toContainText('无需定稿')
  const before = await topicSnapshot(win)
  expect([before.past, before.future]).toEqual([[], []])
  await expect(button).toBeVisible()
  await expect(button).toBeDisabled()
  await win.keyboard.press('Control+s')
  await expect(button).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.getByTestId('workspace-bar')).toContainText('无需定稿')
  expect(await topicSnapshot(win)).toEqual(before)
}

/** 在空图上留下可独立核对的实际修改，不重写被测的笔记、节点或文献。 */
export async function renameGraphColor(win: Page): Promise<void> {
  const before = await topicSnapshot(win)
  const expand = win.getByTestId('lineage-tool-solid-expand')
  await expand.scrollIntoViewIfNeeded()
  await expand.click()
  const name = win.locator('.linetype-row').first().getByTestId('lineage-linetype-name')
  await name.click()
  const input = win.getByTestId('lineage-linetype-name-input')
  await input.fill('实测流量')
  await input.press('Enter')
  await expect(name).toHaveText('实测流量')
  await expect.poll(async () => (await topicSnapshot(win)).version).toBe(before.version + 1)
  const changed = await topicSnapshot(win)
  expect(changed.past.map(unit => unit.command)).toEqual(['line-type-names'])
  expect(changed.future).toEqual([])
  await expand.click()
  await expect(name).toBeHidden()
  await expect(win.getByTestId('workspace-bar')).toContainText('未定稿')
  await expect(win.getByTestId('lineage-save-btn')).toBeEnabled()
}
