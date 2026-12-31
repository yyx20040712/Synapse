/**
 * [RW6.6 / V08k] 批注公式回读面真窗联验（tests-only；依据=
 * docs/superpowers/plans/2026-12-23-reading-and-notes.md §RW6.6）。批注含 D9
 * 真界符（\(…\) 与 \[…\]）的中文行内分式（分母 A）＋独立式＋换行，引文含界符
 * 仅原串展示。核三类复制（选区 Ctrl+C／复制公式含界符／复制全文不含引文）
 * 真实粘回可撤销、改分母键入撤销与一次真实改写的落库身份；写观测门无扣留，
 * 结算边界（收层＋重进＋在途回执配平）后只对最后一次修改断言恰一次 committed
 * 提交与权威栈恰一增量（正向写清重做），读预览与重开不再产生 submit。
 */
import { expect, test, type Locator } from '@playwright/test'
import { createMultiLinePdf } from '../utils/pdf-factory'
import { PAPER_A, TITLE_A, openNotesPanel } from './helpers/reader-scope-fixture'
import {
  annotationsOf, dragSelect, expectClipboard, highlightSelection, openByVenue, openJourney,
  plantClipboardSentinel, seedPdf, setToolbarToggle
} from './helpers/reader-fragment-journey'
import { expectAnnotationSaved } from './helpers/save-feedback'
import { formulaClipboardText } from './helpers/formula-clipboard'
import { saveComment } from './helpers/w8-history-fixture'
import { installTopicGate, topicGateSnapshot, topicGateTrace } from './helpers/topic-submit-gate'

const venue = '公式粘回期刊'
const quote = String.raw`Pump flow \(Q\) was measured`
const expression = String.raw`\frac{Q}{A}`
const inline = String.raw`\(${expression}\)`
const comment = `流速 ${inline} 与旋度\n${String.raw`\[E=mc^2\]`} 成立。`

function selection(body: Locator) {
  return body.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])
}

test('RW6.6 批注：三类复制真实粘回可撤销，改分母一次交稿落库同单元', async () => {
  const { app, win } = await openJourney(async dir => {
    await seedPdf(dir, PAPER_A, TITLE_A, venue, createMultiLinePdf(['Pump station', quote, 'Sampling period']))
  })
  try {
    await openByVenue(win, venue, 'Pump station')
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await setToolbarToggle(win, '展开或收起研究面板', true)
    await openNotesPanel(win, '')
    await dragSelect(win, { line: quote, offset: 0 }, { line: quote, offset: quote.length })
    await highlightSelection(win)
    await saveComment(win, comment, PAPER_A)
    const rows = await annotationsOf(win, PAPER_A)
    expect(rows, '原始标注恰一条完整行').toHaveLength(1)
    const origin = rows[0]!
    expect(origin).toMatchObject({ quote, comment })
    const id = origin.id
    // 原批注已入史后装观测门（无扣留）；装门基线顶=该批注的保存单元。
    const baseline = await installTopicGate(app)
    expect(baseline.p.at(-1)).toEqual([expect.any(String), 'annotation-comment-save'])

    const row = win.getByTestId('fragment-list').locator(`[data-fragment-id="${id}"]`)
    // 行内公式按钮可读名含当前原串切片：改分母后按钮名随 B 变，按面取对应按钮。
    const updatedInline = String.raw`\(${expression.replace('A', 'B')}\)`
    const fractionButton = (raw: string) =>
      row.getByRole('button', { name: `编辑公式：${raw}`, exact: true })
    const editor = win.getByTestId('annotation-editor')
    const body = editor.getByRole('textbox', { name: '批注内容' })
    const fStart = comment.indexOf(expression)
    const fEnd = fStart + expression.length
    const denom = comment.indexOf('{A}') + 1
    const updated = comment.slice(0, denom) + 'B' + comment.slice(denom + 1)

    // 列表公式点击→原框打开且该式整段选中；引文按原串展示不排版。
    await fractionButton(inline).click()
    await expect(editor).toBeVisible()
    await expect(body).toBeFocused()
    await expect(body).toHaveValue(comment)
    expect(await selection(body)).toEqual([fStart, fEnd])
    await expect(editor.getByText(quote, { exact: true })).toBeVisible()

    // 三类复制逐一真实粘回并撤销；哨兵之后剪贴板只可能来自本次复制。
    const tools = editor.getByRole('group', { name: '公式工具' })
    for (const [action, text] of [['选区', expression], ['复制公式', inline], ['复制全文', comment]] as const) {
      await plantClipboardSentinel(app)
      if (action === '选区') {
        await body.press('ControlOrMeta+c')
      } else {
        if (action === '复制公式') {
          await expect(tools.getByRole('button', { name: action }), '整式选区已被原框记录').toBeEnabled()
        }
        await tools.getByRole('button', { name: action }).click()
      }
      await expectClipboard(app, action === '复制全文' ? formulaClipboardText(text) : text)
      await expect(body, '工具点击不移焦不交稿').toBeFocused()
      await body.press('ControlOrMeta+End')
      await body.press('ControlOrMeta+v')
      await expect(body).toHaveValue(comment + text)
      await body.press('ControlOrMeta+z')
      await expect(body).toHaveValue(comment)
      if (action === '选区') {
        // 不重挂编辑器。用方向键重选表达式，让复制工具也收到本次选区变化。
        await body.press('ControlOrMeta+Home')
        for (let i = 0; i < fStart; i += 1) await body.press('ArrowRight')
        for (let i = 0; i < expression.length; i += 1) await body.press('Shift+ArrowRight')
        expect(await selection(body)).toEqual([fStart, fEnd])
      }
    }

    // 真实键入改分母 A→B 后撤销，确认原串。
    await body.evaluate((el: HTMLTextAreaElement, pos: number) => el.setSelectionRange(pos, pos + 1), denom)
    await win.keyboard.type('B')
    await expect(body).toHaveValue(updated)
    await body.press('ControlOrMeta+z')
    await expect(body).toHaveValue(comment)

    // 结算边界：收层→列表公式重进（框内值仍原串），等观测门在途请求全部回执
    // 配平后取迹线水位与权威栈快照——不靠固定睡眠猜 idle 写窗。
    await body.press('Escape')
    await expect(editor).toHaveCount(0)
    await fractionButton(inline).click()
    await expect(body).toBeFocused()
    await expect(body).toHaveValue(comment)
    expect(await selection(body)).toEqual([fStart, fEnd])
    await expect.poll(async () => {
      const trace = await topicGateTrace(app)
      return trace.filter(e => e.where === 'receive').length - trace.filter(e => e.where === 'return').length
    }, { timeout: 12_000 }).toBe(0)
    const boundaryN = (await topicGateTrace(app)).length
    const boundary = await topicGateSnapshot(app)
    expect(await annotationsOf(win, PAPER_A), '粘回/撤销阶段零净写——行逐字段不变').toEqual([origin])

    // 最后一次真实改稿：仅改该分母 A→B，blur 交稿落库后收层。
    await body.evaluate((el: HTMLTextAreaElement, pos: number) => el.setSelectionRange(pos, pos + 1), denom)
    await win.keyboard.type('B')
    await expect(body).toHaveValue(updated)
    await body.blur()
    await expectAnnotationSaved(editor, 10_000)
    await body.press('Escape')
    await expect(editor).toHaveCount(0)

    // 只对最后一次真实修改断言：边界后恰一次真实提交且 committed，载荷对准本行
    // 批注（paper/annotation/comment 前/后值）；权威栈恰一增量、重做清空。
    const trace = await topicGateTrace(app)
    const submits = trace.filter(e => e.n > boundaryN && e.ch === 'submit' && e.where === 'receive')
    expect(submits, '边界后恰一次真实提交').toHaveLength(1)
    const committed = trace.filter(e => e.n > boundaryN && e.where === 'result' && e.status === 'committed')
    expect(committed).toHaveLength(1)
    const write = committed[0]!
    expect(write, '提交载荷对准本行批注').toMatchObject({
      op: 'annotation-comment-save', paper: PAPER_A, annotation: id,
      commentBefore: comment, commentAfter: updated
    })
    if (write.unit === undefined) throw new Error('committed 回执缺实际写单元 id')
    const after = await topicGateSnapshot(app)
    expect(after.v, '权威栈恰一增量').toBe(boundary.v + 1)
    expect(after.p).toEqual([...boundary.p, [write.unit, 'annotation-comment-save']])
    expect(after.f, '正向写清重做').toEqual([])

    // 同一标注行：id/锚/引文/篇不变仅正文更新；列表预览实字随分母更新且独立式不变。
    expect(await annotationsOf(win, PAPER_A)).toEqual([{ ...origin, comment: updated }])
    const math = row.locator('.note-formula-math .katex-html')
    await expect(math).toHaveCount(2)
    await expect(math.nth(0)).toContainText('Q')
    await expect(math.nth(0)).toContainText('B')
    await expect(math.nth(0)).not.toContainText('A')
    await expect(math.nth(1)).toContainText('E')
    await expect(math.nth(1)).not.toContainText('B')
    await expect(row.getByText(quote, { exact: true })).toBeVisible()

    // 关闭后重开原框仍是改后内容；读预览与重开不再产生任何 submit、快照不动。
    await fractionButton(updatedInline).click()
    await expect(body).toBeFocused()
    await expect(body).toHaveValue(updated)
    expect(await selection(body)).toEqual([fStart, fEnd])
    await body.press('Escape')
    await expect(editor).toHaveCount(0)
    expect(
      (await topicGateTrace(app)).filter(e => e.n > boundaryN && e.ch === 'submit' && e.where === 'receive'),
      '读预览不额外写'
    ).toHaveLength(1)
    expect(await topicGateSnapshot(app)).toEqual(after)
  } finally {
    // 无 hold 闸、专属 app：直接关进程即收，不加遮蔽失败的清理步骤。
    await app.close()
  }
})
