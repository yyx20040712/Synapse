import { test, expect, type ElectronApplication } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, liveDbScript } from './e2e-env'
import { expectNoteLoaded, expectNoteSaved } from './helpers/save-feedback'

// [flw-C 2026-12-13 先读后写] 总评首载先读后写（plan-v2 §5 e2e 新格）：按
// reader-history-snapshot.spec 的测试进程原 handler 委托方式扣 notes/get 真实
// 结果——私有进程内控制时间；真键与粘贴前后核焦点、控件属性、可见标题与状态
// 文字、正文与实际入库；清理必释放，不加产品测试入口，不靠固定睡眠碰窗口。
// [UX6-A/R21] 正常保存静默：落定改核 IO 位状态属性（data-save-state=saved）与空
// 文本；待写文字「未保存」与首读控件开放照旧核。
const PAPER = 'e2e-notes-first-load-paper'
const TYPED = '甲段实字'
const PASTED = '乙段粘贴'

interface NotesGetGateShape {
  armed: boolean
  paperId: string
  wait: Promise<void>
  release(): void
}

/** main 侧包装 notes/get 原 handler：结果照常取自真实服务，命中武装篇时扣住
 *  回包（读已完成、面板未收到——可观察窗口与旧 handler 委托同旋钮）。 */
async function installNotesGetGate(app: ElectronApplication): Promise<void> {
  await app.evaluate((electronMod) => {
    const channel = 'notes/get'
    const ipcMain = (
      electronMod as unknown as {
        ipcMain: {
          removeHandler(channel: string): void
          handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
          _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>>
        }
      }
    ).ipcMain
    const original = ipcMain._invokeHandlers.get(channel)
    if (original === undefined) throw new Error(`未找到已注册 handler：${channel}`)
    ipcMain.removeHandler(channel)
    const gate: NotesGetGateShape = { armed: false, paperId: '', wait: Promise.resolve(), release: () => undefined }
    ipcMain.handle(channel, async (event, request) => {
      const result = await original(event, request)
      const paperId = (request as { paperId?: string } | undefined)?.paperId ?? ''
      if (gate.armed && gate.paperId === paperId) await gate.wait
      return result
    })
    ;(globalThis as unknown as { __notesGetGate?: NotesGetGateShape }).__notesGetGate = gate
  })
}

async function armNotesGetGate(app: ElectronApplication, paperId: string): Promise<void> {
  await app.evaluate((electronMod, pid) => {
    void electronMod
    const gate = (globalThis as unknown as { __notesGetGate?: NotesGetGateShape }).__notesGetGate
    if (gate === undefined) throw new Error('notes/get 门未安装')
    let release!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve })
    gate.armed = true
    gate.paperId = pid
    gate.wait = wait
    gate.release = release
  }, paperId)
}

async function releaseNotesGetGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    ;(globalThis as unknown as { __notesGetGate?: NotesGetGateShape }).__notesGetGate?.release()
  })
}

async function noteRow(userData: string): Promise<{ content_md: string } | undefined> {
  const rows = await liveDbScript(
    userData, 'all',
    'SELECT content_md FROM notes WHERE paper_id = ?',
    [PAPER]
  ) as Array<{ content_md: string }>
  return rows[0]
}

test('总评首载先读后写：扣住首读时只读不可入键；实读落地即开放，真键与粘贴实落库', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-notes-first-load-'))
  await bootstrapMigrations(userData)
  const bytes = createTinyPdf(`首载先读 ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  await writeFile(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, '总评首载先读文献', PAPER)

  const app = await launch(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText('总评首载先读文献').first().dblclick()
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })

    // 武装后打开笔记页签：面板挂载即读，回包被扣住（真实结果已取得、未送达）
    await installNotesGetGate(app)
    await armNotesGetGate(app, PAPER)
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const panel = win.getByTestId('reader-notes-panel')
    await expect(panel).toBeVisible()
    const body = panel.getByLabel('笔记正文')

    // 未读窗口：可见标题与静态未读提示；只读、可聚焦、未禁用
    await expect(panel.getByText('全文笔记')).toBeVisible()
    await expect(panel.getByText('笔记加载中…')).toBeVisible()
    await expect(body).not.toBeEditable()
    await expect(body).toBeEnabled()
    await body.focus()
    await expect(body).toBeFocused()

    // 真键试输零效果：值不变、无待写状态文字、实际库无新行
    await win.keyboard.type(TYPED)
    await expect(body).toHaveValue('')
    await expect(panel.getByText('未保存')).toHaveCount(0)
    expect(await noteRow(userData)).toBeUndefined()

    // 首读前真实粘贴零效果（W2 回炉补）：真剪贴板路径写入→Ctrl+V（非合成事件；
    // readOnly 面原生拒绝）——前后正文/待写/入库零变化
    await win.evaluate((text) => navigator.clipboard.writeText(text), PASTED)
    await body.press('ControlOrMeta+v')
    await expect(body).toHaveValue('')
    await expect(panel.getByText('未保存')).toHaveCount(0)
    expect(await noteRow(userData)).toBeUndefined()

    // 实读落地：正文与状态同时到位，控件开放。[UX6-A/R21] 成功无文字：状态到位=
    // IO 位 saved 且静默；「笔记正文」可编辑并保留首读原文（空）
    await releaseNotesGetGate(app)
    await expectNoteLoaded(panel, '', 10_000)

    // 开放后真键输入：实字可见→blur 收口→状态文字与实际入库一致
    await body.click()
    await win.keyboard.type(TYPED)
    await expect(body).toHaveValue(TYPED)
    await expect(panel.getByText('未保存')).toBeVisible()
    await body.blur()
    await expectNoteSaved(panel, 15_000)
    expect((await noteRow(userData))?.content_md).toBe(TYPED)

    // 真实粘贴：剪贴板写入→Ctrl+V；粘贴实字与既有正文同框、blur 后入库
    await win.evaluate((text) => navigator.clipboard.writeText(text), PASTED)
    await body.press('ControlOrMeta+v')
    await expect(body).toHaveValue(`${TYPED}${PASTED}`)
    await body.blur()
    await expectNoteSaved(panel, 15_000)
    expect((await noteRow(userData))?.content_md).toBe(`${TYPED}${PASTED}`)
  } finally {
    await releaseNotesGetGate(app)
    await app.close()
  }
})
