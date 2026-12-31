import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from './e2e-env'
import { zoomProbe } from './geo-probes'
import { B5_NARROW, b5Open, b5Seed, nodeG, settleFrames } from './helpers/lineage-b5-fixtures'

// UI02 第 4 项：同一条鼠标路径反向走两遍，只有起点决定手势。真实卡片和已占用锚点共存。
test('UI02 窄窗三档缩放：近边只亮本卡，锚点与卡身交叉拖、Esc 后松手都不误选或写入', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ui02-origin-'))
  await b5Seed(userData)
  const app = await launch(userData)
  try {
    const win = await app.firstWindow()
    await b5Open(win, B5_NARROW, '脉络根文献')
    const card = nodeG(win, '脉络根文献')
    const solid = win.getByTestId('lineage-tool-solid')
    await solid.click()
    await solid.focus()
    await expect(win.getByRole('tooltip')).toContainText('实线')
    await win.keyboard.press('Escape')
    await expect(solid).toHaveAttribute('aria-pressed', 'true')
    const preview = win.getByTestId('draw-preview')
    const dots = card.locator('.card-anchor-dot:visible')
    const visibleDots = win.locator('.card-anchor-dot:visible')
    for (const z of [0.8, 1, 1.5]) {
      await zoomProbe(win, z, async () => {
        await card.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }))
        await expect(card.locator('.c-title')).toHaveText('脉络根文献')
        const rect = await card.boundingBox()
        if (!rect) throw new Error('未见根文献卡')
        const middle = rect.x + rect.width / 2
        const edge = rect.x + rect.width - 2
        const y = rect.y + rect.height / 2
        await win.mouse.move(middle, y)
        await expect(visibleDots).toHaveCount(0)
        await win.mouse.move(edge, y)
        await expect(dots).toHaveCount(12)
        await expect(visibleDots).toHaveCount(12)
        await expect(win.getByTestId('draw-anchor-hint').locator('.snapped')).toBeVisible()
        const origin = await win.evaluate(({ edge, y }) => document.elementFromPoint(edge, y)?.closest('.tl-card, .edge-handle, .tl-edge-hit')?.getAttribute('class'), { edge, y })
        await win.mouse.down()
        await expect(preview, `缩放 ${z}，按下 ${origin ?? '空白'}，预览应立即出现`).toBeVisible()
        await win.mouse.move(middle, y, { steps: 4 })
        await expect(preview, `缩放 ${z}，经过卡身保持预览`).toBeVisible()
        await expect(win.locator('.tl-card.dragging')).toHaveCount(0)
        await win.keyboard.press('Escape')
        await expect(preview).toHaveCount(0)
        await win.mouse.up()
        await expect(card).not.toHaveClass(/\bsel\b/)
        await win.mouse.move(middle, y)
        await win.mouse.down()
        await win.mouse.move(edge, y, { steps: 4 })
        await expect(card).toHaveClass(/\bdragging\b/)
        await expect(preview).toHaveCount(0)
        await win.keyboard.press('Escape')
        await win.mouse.up()
        await settleFrames(win)
        await expect(card).not.toHaveClass(/\b(dragging|sel)\b/)
        await expect(win.locator('.tl-edge-hit')).toHaveCount(2)
        await expect(solid).toHaveAttribute('aria-pressed', 'true')
        await expect(win.getByTestId('lineage-undo')).toBeDisabled()
      })
    }
  } finally {
    await app.close()
  }
})
