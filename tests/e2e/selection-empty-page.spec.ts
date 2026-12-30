import { expect, test } from '@playwright/test'
import { assemblePdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { seedAndLaunch } from './reader-text-shared'

/** 两张短页同屏；第 2 页只有灰度图像，不含文字操作符。 */
function textAndImagePdf(): Uint8Array {
  const text = `BT /F1 16 Tf 36 54 Td (${PDF_KNOWN_TEXT}) Tj ET`
  const image = 'q 480 0 0 120 0 0 cm /Im1 Do Q'
  return assemblePdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 120] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 120] /Resources << /XObject << /Im1 8 0 R >> >> /Contents 6 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    `<< /Length ${image.length} >>\nstream\n${image}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    {
      header: '<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>',
      stream: new Uint8Array([90, 180, 220, 130])
    }
  ])
}

test('UI04 纯图页按下命中文字层并拒绝起拖，松手保留上一笔实字且不重开工具条', async () => {
  const title = '纯图页鼠标命中'
  const { app } = await seedAndLaunch(title, textAndImagePdf())
  try {
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(title).first().dblclick()
    const text = win.locator('[data-page-root="1"] .textLayer span')
    const empty = win.locator('[data-page-root="2"] .textLayer')
    await expect(text).toHaveText(PDF_KNOWN_TEXT, { timeout: 20_000 })
    await expect(empty).toBeVisible({ timeout: 20_000 })
    await expect(empty).toHaveText('')
    await empty.scrollIntoViewIfNeeded()
    await expect(text).toBeInViewport()
    await expect(win.getByTestId('annotation-rect')).toHaveCount(0)

    // INV-170：上一笔用原生选区 API 写入；待测的按下、移动与松手全部用真鼠标。
    await text.evaluate(span => {
      const node = span.firstChild as Text
      window.getSelection()!.setBaseAndExtent(node, 0, node, node.length)
    })
    const toolbar = win.getByTestId('selection-toolbar')
    await expect(toolbar).toBeVisible()
    await win.keyboard.press('Escape')
    await expect(toolbar).toBeHidden()
    const selected = () => win.evaluate(() => window.getSelection()?.toString())
    expect(await selected()).toBe(PDF_KNOWN_TEXT)

    // 在 document 处理完按下之后观察实际目标和默认行为，不预先指定事件目标。
    const hit = await empty.evaluateHandle(layer => {
      const result = { trusted: false, onLayer: false, prevented: false, released: false }
      window.addEventListener('mousedown', event => {
        result.trusted = event.isTrusted
        result.onLayer = event.target === layer
        result.prevented = event.defaultPrevented
      }, { once: true })
      window.addEventListener('mouseup', event => { result.released = event.isTrusted }, { once: true })
      return result
    })
    const box = (await empty.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await win.mouse.move(x, y)
    await win.mouse.down()
    try {
      // 超过单击位移门，避免误走单击早退而掩盖松手重评。
      await win.mouse.move(x + 20, y)
    } finally {
      await win.mouse.up()
    }
    expect(await hit.jsonValue()).toEqual({ trusted: true, onLayer: true, prevented: true, released: true })
    expect(await selected()).toBe(PDF_KNOWN_TEXT)
    await expect(toolbar).toBeHidden()
  } finally {
    await app.close()
  }
})
