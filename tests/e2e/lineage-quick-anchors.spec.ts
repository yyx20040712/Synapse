import { expect, test } from '@playwright/test'
import { launch } from './e2e-env'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { installTopicGate } from './helpers/topic-submit-gate'
import { nodeG, settleFrames } from './helpers/lineage-b5-fixtures'
import {
  UI02_TITLES, type EdgeEnds, expectCommitted, expectDashedEdges, expectDashedHeld,
  expectEdgeRows, nodeIdOf, selectDashedOnce, ui02FreshDir, ui02OpenNarrow
} from './helpers/lineage-ui02'

test('V08d 从卡外快速靠近锚点连画两笔，撤重、重开仍保留实际端点，星标滑回卡身不误选', async () => {
  test.slow()
  const dir = await ui02FreshDir()
  const pairs: EdgeEnds[] = []
  const app = await launch(dir)
  try {
    await installTopicGate(app)
    const win = await ui02OpenNarrow(app)
    await selectDashedOnce(win)
    const [a, b, c] = UI02_TITLES
    const cards = [nodeG(win, a), nodeG(win, b), nodeG(win, c)]
    const ids = await Promise.all(UI02_TITLES.map((title) => nodeIdOf(win, title)))
    pairs.push([ids[0]!, 'r1', ids[1]!, 'l1'], [ids[1]!, 'r1', ids[2]!, 'l1'])
    // 不等提示、写入或选中状态，直接按下并完成下一笔。每笔先锚定两个端点。
    for (const i of [0, 1]) {
      const from = cards[i]!, to = cards[i + 1]!
      await from.scrollIntoViewIfNeeded()
      await to.scrollIntoViewIfNeeded()
      const [r, s, view] = await Promise.all([from.boundingBox(), to.boundingBox(), win.locator('.timeline').boundingBox()])
      if (!r || !s || !view) throw new Error('卡片或画布不可见')
      const x = r.x + r.width + 2
      expect(x).toBeGreaterThan(view.x)
      expect(s.x + 2).toBeLessThan(view.x + view.width)
      await win.mouse.move(x, r.y)
      await win.mouse.move(x, r.y + r.height / 2)
      await win.mouse.down()
      await win.mouse.move(s.x + 2, s.y + s.height / 2)
      await win.mouse.up()
    }
    await expectDashedEdges(win, pairs)
    await expectCommitted(app, 'edge-draw', 2)
    await expectDashedHeld(win)
    await win.getByTestId('lineage-undo').click()
    await expectDashedEdges(win, pairs.slice(0, 1))
    await win.getByTestId('lineage-redo').click()
    await expectDashedEdges(win, pairs)
    const first = cards[0]!
    await first.scrollIntoViewIfNeeded()
    const star = first.getByTestId('card-star')
    const box = await first.boundingBox()
    if (!box) throw new Error('首卡不可见')
    await star.hover()
    await win.mouse.down()
    await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await win.mouse.up()
    await settleFrames(win)
    await expect(first).not.toHaveClass(/\bsel\b/)
    await expect(star).toHaveAttribute('aria-pressed', 'false')
    await first.click()
    await expect(win.locator('.insp-title')).toHaveText(a)
    await finalizeTopicS(win)
    await expectEdgeRows(dir, pairs)
  } finally {
    await app.close()
  }
  const reopened = await launch(dir)
  try {
    const win = await ui02OpenNarrow(reopened)
    for (const title of UI02_TITLES) await expect(nodeG(win, title).locator('.c-title')).toHaveText(title)
    await expectDashedEdges(win, pairs)
  } finally {
    await reopened.close()
  }
})
