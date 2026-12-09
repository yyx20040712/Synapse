import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'

/**
 * [W10-MI] 图页侧板论文信息区对真实元数据提交的消费 e2e（红证=仓外探针
 * meta.probe.test.tsx surface='info'，2026-12-09——真实 updateMeta 改 authors
 * 后已挂载信息区 DOM 仍旧）。修法=F 事件（folders.changed）经
 * bindStructureEvents 新增 F-only 只读消费口触发 paperInfoStore 已缓存键逐键
 * invalidate。旅程（真实文本断言；纯点击+文本锚，无 boundingBox——点击由
 * Playwright 可见性滚动锚定）：
 * ① 选中 A 不离场，evaluate 直调真实 window.api.library.updateMeta 改
 *    authors/abstract→信息区 DOM 变新（作者/摘要双锚+旧值不在场）；
 * ② 先访 B 使其缓存驻留→切回 A 离场→改 B→回 B：不得 LRU 命中旧值
 *    （挂起完成项仅逐出，回访 miss 新发）。
 * 不改年月=卡组不动、DOM 不重建（元素无需跨组探针）；citation 面属 MC 片，
 * 不在本件断言面。
 */

const A = { id: 'e2e-w10-mi-a', title: 'MI侧板论文甲', year: 2024 } as const
const B = { id: 'e2e-w10-mi-b', title: 'MI侧板论文乙', year: 2023 } as const

const cardOf = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 直调真实 IPC 改元数据（evaluate 回调在页面上下文执行——Node 侧常量经参数传入） */
async function updateMeta(win: Page, paperId: string, authors: string[], abstract: string): Promise<void> {
  const res = (await win.evaluate(
    (req: { paperId: string; authors: string[]; abstract: string }) =>
      window.api.library.updateMeta({ paperId: req.paperId, patch: { authors: req.authors, abstract: req.abstract } }),
    { paperId, authors, abstract }
  )) as { ok: boolean }
  expect(res.ok, '真实 updateMeta 回执成功').toBe(true)
}

test('侧板信息区：A 在场真写 authors/abstract→DOM 变新；B 挂起缓存改后回访不命中旧值', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-mi-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, `${A.id}.pdf`, `sha-${A.id}`, A.title, A.id, { year: A.year })
  await seedPaperRow(userData, `${B.id}.pdf`, `sha-${B.id}`, B.title, B.id, { year: B.year })
  await seedLineageGraph(userData, {
    // 不播 __main__：migrations 已自建默认「主图」collection，再插撞 UNIQUE
    // （沿 MA/MH e2e 既有做法）；节点缺省 folderId=__main__
    nodes: [
      { paperId: A.id, title: A.title, year: A.year, authors: ['原作者甲'], abstract: '甲的旧摘要文本。' },
      { paperId: B.id, title: B.title, year: B.year, authors: ['原作者乙'], abstract: '乙的旧摘要文本。' }
    ]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByRole('button', { name: '脉络', exact: true }).click()

    // ── ① 选中 A：侧板信息区旧值在场（M1 ready 证明） ──
    await cardOf(win, A.title).click()
    await expect(win.getByTestId('paper-info-authors')).toContainText('原作者甲', { timeout: 15_000 })
    await expect(win.getByTestId('paper-info-abstract')).toContainText('甲的旧摘要文本')

    // 真实 updateMeta：authors/abstract 变更=确有变更→F→L 双播；首开即图页
    // （未挂库页 catalog）也能消费
    await updateMeta(win, A.id, ['新作者甲'], '甲的新摘要文本。')
    await expect(win.getByTestId('paper-info-authors')).toContainText('新作者甲', { timeout: 15_000 })
    await expect(win.getByTestId('paper-info-abstract')).toContainText('甲的新摘要文本')
    await expect(win.getByTestId('paper-info-authors')).not.toContainText('原作者甲')

    // ── ② B 缓存→切走→改 B→回 B：不 LRU 命中旧值 ──
    await cardOf(win, B.title).click()
    await expect(win.getByTestId('paper-info-authors')).toContainText('原作者乙', { timeout: 15_000 })
    await cardOf(win, A.title).click() // 离场：B 挂起缓存驻留（S4 模块级免疫）
    await expect(win.getByTestId('paper-info-authors')).toContainText('新作者甲', { timeout: 15_000 })
    await updateMeta(win, B.id, ['新作者乙'], '乙的新摘要文本。')
    await cardOf(win, B.title).click() // 回 B
    await expect(win.getByTestId('paper-info-authors')).toContainText('新作者乙', { timeout: 15_000 })
    await expect(win.getByTestId('paper-info-abstract')).toContainText('乙的新摘要文本')
    await expect(win.getByTestId('paper-info-authors')).not.toContainText('原作者乙')
  } finally {
    await app.close()
  }
})
