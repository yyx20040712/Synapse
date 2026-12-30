import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { prepareOpenDialog, readMainDialogCountsVia } from '../utils/controlled-dialog'
import { launch, liveDbScript } from './e2e-env'
import { makePeerRenameVolume } from './peer-rename-volume'
import {
  closeScopeCase, closeTab, openFromLibrary, openScopeCase, PAPER_A, PAPER_B, PDF_TEXT_A, PDF_TEXT_B,
  readCardTitles, tabOf, TITLE_A, TITLE_B
} from './helpers/reader-scope-fixture'
import { installTopicGate, topicGateSnapshot, topicGateTrace, type TopicGateSides } from './helpers/topic-submit-gate'
import { highlightOnce } from './helpers/w8-history-fixture'
import { libraryTools } from './helpers/workspace-directory'

const scenes = ['只读打开旁篇', '查看存量图', '定稿后新开旁篇'] as const
const destination = '观测资料'
const button = (win: Page, name: string) => win.getByRole('button', { name, exact: true })
const paperRow = (win: Page) => win.locator('.lib-row', { hasText: TITLE_B })
const folderRow = (win: Page) => win.locator('.lib-fn-row', { hasText: destination })

async function browse(win: Page, scene: typeof scenes[number]) {
  await expect(paperRow(win)).toBeVisible({ timeout: 10_000 })
  if (scene === '查看存量图') {
    await button(win, '脉络').click()
    await expect.poll(() => readCardTitles(win)).toEqual(expect.arrayContaining([TITLE_A, TITLE_B]))
  } else {
    if (scene === '定稿后新开旁篇') {
      // 用真实高亮发起定稿，不把无工作时的工具栏可点击性锁进 D8。
      await highlightOnce(win, TITLE_B, PDF_TEXT_B)
      await expect(win.getByTestId('reader-toolbar-undo')).toBeEnabled()
      await button(win, '定稿当前文件夹').click()
      await expect(win.getByTestId('workspace-bar')).toContainText('已定稿')
      await closeTab(win, TITLE_B)
      await expect(tabOf(win, TITLE_B)).toHaveCount(0)
    }
    await openFromLibrary(win, TITLE_A, PDF_TEXT_A)
  }
  await button(win, '文献库').click()
  await expect(paperRow(win)).toBeVisible()
  await expect(libraryTools(win)).toContainText(scene === '定稿后新开旁篇' ? /已定稿|无需定稿/ : '无需定稿')
}

async function expectNoFinalize(app: ElectronApplication, before: TopicGateSides) {
  expect(before.p).toEqual([])
  expect(before.f).toEqual([])
  const received = (await topicGateTrace(app)).filter((event) => event.ch === 'submit' && event.where === 'receive')
  expect(received.map((event) => event.op)).toEqual([])
  expect(await topicGateSnapshot(app)).toEqual(before)
}

async function moveFromList(win: Page, drag: boolean) {
  const row = paperRow(win)
  if (drag) {
    // 同一个 DataTransfer 由真实行写入、目录行读取，不直接调用移动命令。
    const dataTransfer = await win.evaluateHandle(() => new DataTransfer())
    try {
      await row.dispatchEvent('dragstart', { dataTransfer })
      await folderRow(win).dispatchEvent('dragover', { dataTransfer })
      await expect(folderRow(win)).toContainText('移入')
      await folderRow(win).dispatchEvent('drop', { dataTransfer })
    } finally {
      await dataTransfer.dispose()
    }
  } else {
    await row.click({ button: 'right' })
    await win.getByRole('menuitem', { name: '移动到文件夹' }).click()
    await win.getByTestId('paper-move-sub').getByRole('menuitem', { name: destination }).click()
  }
}

for (const scene of scenes) {
  const drag = scene === '查看存量图'
  test(`V08h ${scene}：${drag ? '拖放' : '菜单'}直接移动已关闭篇，不发定稿`, async () => {
    const { app, win, userData } = await openScopeCase()
    try {
      await browse(win, scene)
      await button(win, '新建文件夹').click()
      await win.getByLabel('新文件夹名').fill(destination)
      await win.getByLabel('新文件夹名').press('Enter')
      await expect(folderRow(win)).toBeVisible()
      const target = await folderRow(win).getAttribute('data-folder-id')
      expect(target).toBeTruthy()
      const before = await installTopicGate(app)
      await moveFromList(win, drag)
      const outcome = folderRow(win).filter({ hasText: '1' }).or(win.getByText('请先定稿保存，再移动文献'))
      await expect(outcome).toBeVisible()
      expect(await outcome.innerText()).toContain(destination)
      await expect(paperRow(win)).toHaveCount(0)
      const paper = await liveDbScript(userData, 'get', 'SELECT folder_id FROM papers WHERE id = ?', [PAPER_B])
      expect(paper).toEqual({ folder_id: target })
      await expectNoFinalize(app, before)
      await folderRow(win).click()
      await expect(paperRow(win)).toBeVisible()
    } finally {
      await closeScopeCase(app)
    }
  })

  test(`V08h ${scene}：设置直接选文件并导入快照，不发定稿`, async () => {
    const volume = await makePeerRenameVolume({ launchSource: launch, paperId: PAPER_A })
    const { app, win, userData } = await openScopeCase()
    try {
      await liveDbScript(userData, 'run', 'INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)',
        [`peer_sync_key:${volume.owner}`, volume.syncKey, '2026-01-01T00:00:00.000Z'])
      await browse(win, scene)
      const before = await installTopicGate(app)
      await button(win, '设置').click()
      await button(win, '数据与网络').click()
      const attempt = currentAttemptDirIfLinux()
      const arm = await prepareOpenDialog(app, attempt, volume.file)
      await arm()
      await button(win, '从文件导入快照').click()
      const outcome = win.getByText(/请先定稿保存，再导入快照|已导入第 1 卷/)
      await expect(outcome).toBeVisible({ timeout: 20_000 })
      expect((await readMainDialogCountsVia(app, attempt)).open, await outcome.innerText()).toBe(1)
      await expect(outcome).toContainText('已导入第 1 卷')
      const paper = await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [PAPER_A])
      expect(paper).toEqual({ title: volume.paperTitle })
      await expectNoFinalize(app, before)
    } finally {
      await closeScopeCase(app)
    }
  })
}
