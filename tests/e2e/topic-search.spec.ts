/**
 * [F-FOLDERFLOW-01 Task 7] 课题检索只读定位与结果进入（R17–R19；V05、V07）。
 * 普通构建、真实库、真实入口。夹具：甲、乙在河口夹，丙在湾区夹；甲丙同名、作者不同，
 * 丙的摘要含「丰水期」。约定元素：搜索框「搜索文献」；范围钮「课题检索」，进入后名
 * 「返回当前文件夹」；结果 listbox「课题检索结果」，每条 option 含标题、作者、夹名和
 * aria-selected；选中后 region「检索结果详情」只有「在阅读器中打开」；翻页钮「下一页」
 * 「上一页」；无匹配含「未找到相关文献」；检索时普通行 .lib-row 卸载。各题在普通行
 * 出现后先核范围钮在场：实现前即红，不等到动作超时。
 */
import { openTopicCreate, workspaceName } from './helpers/workspace-directory'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import type { LibraryQuery } from '../../src/shared/models/paper'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph } from './e2e-env'
import { annotationRowsOf, highlightOnce, seedPaperPdf, topicSnapshot } from './helpers/w8-history-fixture'
import { finalizeTopicS } from './helpers/lineage-finalize-s'

const delta = { id: 'delta', name: '河口调查' }
const bay = { id: 'bay', name: '湾区调查' }
const pool = { id: 'pool', name: '湖泊调查' }
const a = { id: 'a', title: '径流演变综述', author: '李河流', text: 'FLOW RECORD', folder: delta, abstract: '' }
const b = { id: 'b', title: '泥沙丰水期调度', author: '王泥沙', text: 'SAND RECORD', folder: delta, abstract: '' }
const c = { id: 'c', title: '径流演变综述', author: '陈潮汐', text: 'TIDE RECORD', folder: bay, abstract: '基于丰水期样本的统计' }
const NEW_TOPIC = '迟到课题'

const rail = (win: Page, name: string): Locator => win.getByRole('button', { name, exact: true })
const row = (win: Page, id: string): Locator => win.locator(`.lib-fn-row[data-folder-id="${id}"]`)
const tab = (win: Page, id: string): Locator => win.locator(`.rdr-tab[data-tab-id="${id}"]`)
const rows = (win: Page): Locator => win.locator('.lib-row')
const rowTitles = (win: Page): Locator => win.locator('.lib-row .lib-r-title')
const search = (win: Page): Locator => win.getByRole('textbox', { name: '搜索文献', exact: true })
const topicScope = (win: Page): Locator => win.getByRole('button', { name: '课题检索', exact: true })
const backButton = (win: Page): Locator => win.getByRole('button', { name: '返回当前文件夹', exact: true })
const results = (win: Page): Locator => win.getByRole('listbox', { name: '课题检索结果', exact: true })
const option = (win: Page, author: string): Locator => results(win).getByRole('option').filter({ hasText: author })
const detail = (win: Page): Locator => win.getByRole('region', { name: '检索结果详情', exact: true })
const openResult = (win: Page): Locator => detail(win).getByRole('button', { name: '在阅读器中打开', exact: true })

interface ListTap {
  where: 'receive' | 'held' | 'return'
  search: string
  scope: string
  folder: string
  tagIds?: string[]
  offset: number
}
interface ListTapWorld { taps: ListTap[]; holds: string[]; release: Array<() => void> }

/**
 * 包装真实 library/list：记录请求摘要（检索词、范围、标签、偏移）。原委托完成后，
 * 扣住指定词的第一笔全课题回执，放行后才交回。只读，不改请求和结果。
 */
async function tapLibraryList(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    type Handler = (event: unknown, req: LibraryQuery) => Promise<unknown>
    const main = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>
      removeHandler(channel: string): void
      handle(channel: string, handler: Handler): void
    }
    const channel = 'library/list'
    const original = main._invokeHandlers.get(channel)
    if (!original) throw new Error('文献列表通道未装配')
    const world: ListTapWorld = { taps: [], holds: [], release: [] }
    ;(globalThis as unknown as { __listTap: ListTapWorld }).__listTap = world
    main.removeHandler(channel)
    main.handle(channel, async (event, raw) => {
      const query: LibraryQuery | undefined = raw
      const scope = query?.folderScope
      const tap: ListTap = {
        where: 'receive',
        search: query?.search ?? '',
        scope: scope?.kind ?? '',
        folder: scope?.kind === 'folder' ? scope.folderId : '',
        tagIds: query?.tagIds,
        offset: query?.offset ?? 0
      }
      world.taps.push(tap)
      const out = await original(event, raw)
      const index = tap.scope === 'all' ? world.holds.indexOf(tap.search) : -1
      if (index >= 0) {
        world.holds.splice(index, 1)
        world.taps.push({ ...tap, where: 'held' })
        await new Promise<void>((resume) => { world.release.push(resume) })
      }
      world.taps.push({ ...tap, where: 'return' })
      return out
    })
  })
}

async function listTaps(app: ElectronApplication): Promise<ListTap[]> {
  return app.evaluate(() => {
    const world = (globalThis as unknown as { __listTap?: ListTapWorld }).__listTap
    return world === undefined ? [] : world.taps.map((t) => ({ ...t }))
  })
}

async function armHold(app: ElectronApplication, term: string): Promise<void> {
  await app.evaluate((_, held) => {
    const world = (globalThis as unknown as { __listTap?: ListTapWorld }).__listTap
    if (!world) throw new Error('列表观测未安装')
    world.holds.push(held)
  }, term)
}

async function releaseHeld(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const world = (globalThis as unknown as { __listTap?: ListTapWorld }).__listTap
    for (const resume of world?.release.splice(0) ?? []) resume()
  })
}

/** 等指定词的全课题请求到达某一时点（receive／held／return），恰一笔。 */
async function waitTap(app: ElectronApplication, where: ListTap['where'], term: string): Promise<void> {
  const hits = async (): Promise<number> => (await listTaps(app))
    .filter((t) => t.where === where && t.search === term && t.scope === 'all').length
  await expect.poll(hits, { timeout: 10_000 }).toBe(1)
}

/** 回执放行后留出送达和重绘时间再做否定断言。 */
async function afterReply(win: Page): Promise<void> {
  await win.waitForTimeout(300)
  await win.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
}

/** 收尾：先放行被扣回执再关应用，避免遗留等待卡住退出。 */
async function closeTapped(app: ElectronApplication): Promise<void> {
  await releaseHeld(app).catch(() => undefined)
  await app.close()
}

/** 分页用种子：无 PDF、只在检索结果里出现。单条预编译语句按参数绑定写入湖泊夹。 */
async function seedPages(dir: string, count = 55): Promise<void> {
  const result = await liveDbScript(dir, 'run', `WITH RECURSIVE seq(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
    INSERT INTO papers (id, file_ref, sha256, title, authors_json, abstract, added_at, updated_at, folder_id)
    SELECT 'page-' || printf('%03d', n), 'none/' || printf('%03d', n) || '.pdf', printf('%064d', n),
      '分页样本' || printf('%03d', n), '["分页作者"]', '',
      strftime('%Y-%m-%dT%H:%M:%fZ', '2026-05-01T00:00:00Z', '-' || n || ' seconds'),
      '2026-05-01T00:00:00.000Z', ? FROM seq`, [count, pool.id])
  expect(result).toMatchObject({ changes: count })
}

async function scene(pages = false): Promise<{ app: ElectronApplication; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-topic-search-'))
  await bootstrapMigrations(dir)
  for (const paper of [a, b, c]) await seedPaperPdf(dir, paper.id, paper.title, paper.text)
  await seedLineageGraph(dir, {
    folders: pages ? [delta, bay, pool] : [delta, bay],
    nodes: [a, b, c].map((paper) => ({
      paperId: paper.id, title: paper.title, folderId: paper.folder.id, year: 2025,
      authors: [paper.author], abstract: paper.abstract, libraryTags: paper === a ? ['重点'] : undefined
    }))
  })
  if (pages) await seedPages(dir)
  const app = await launch(dir)
  try {
    await tapLibraryList(app)
    await (await app.firstWindow()).setViewportSize({ width: 1024, height: 768 })
  } catch (error) {
    await app.close().catch(() => undefined)
    throw error
  }
  return { app, dir }
}

async function enter(win: Page, folder: typeof delta): Promise<void> {
  await expect(row(win, folder.id)).toContainText(folder.name, { timeout: 20_000 })
  await row(win, folder.id).scrollIntoViewIfNeeded()
  await row(win, folder.id).click()
  await expect(row(win, folder.id)).toHaveAttribute('aria-current', 'true')
  await expect(rows(win)).toHaveCount(2)
}

/** 经真实入口进入课题检索并输入。仍在课题检索时不重复切换范围。 */
async function topicSearch(win: Page, term: string): Promise<Locator> {
  if (await topicScope(win).count() === 1) await topicScope(win).click()
  await expect(backButton(win)).toHaveCount(1)
  await search(win).fill(term)
  await expect(results(win)).toBeVisible()
  return results(win)
}

async function cancelNotice(win: Page): Promise<void> {
  const notice = win.getByTestId('folder-navigation-notice')
  await expect(notice).toContainText(delta.name)
  await expect(notice).toContainText('重做')
  await notice.getByRole('button', { name: '取消', exact: true }).click()
  await expect(notice).toHaveCount(0)
}

async function active(win: Page, paper: typeof a): Promise<void> {
  await expect(tab(win, paper.id)).toHaveAttribute('aria-selected', 'true')
  await expect(win.getByText(paper.text).first()).toBeVisible({ timeout: 20_000 })
}

/** 读主端实际夹与序号，能识别检索误改当前夹。 */
async function currentFolder(win: Page, workspaceId: string) {
  return win.evaluate(async (id) => {
    const result = await window.api.workspaces.folderContext({ kind: 'resolve', workspaceId: id })
    if (!result.ok) throw new Error(result.error.message)
    return result.data
  }, workspaceId)
}

/** 查询前后对照的只读库态；检索的任何一步都不得改动。逐条读，不并发拉子进程。 */
async function dbFacts(dir: string): Promise<unknown[]> {
  const statements = [
    'SELECT id, folder_id, title, is_starred, updated_at FROM papers ORDER BY id',
    'SELECT id, name, position FROM collections ORDER BY id',
    'SELECT paper_id, folder_id, year, slot FROM lineage_nodes ORDER BY paper_id',
    'SELECT paper_id, tag_id FROM paper_tags ORDER BY paper_id, tag_id',
    'SELECT paper_id, quote_text FROM annotations ORDER BY paper_id',
    'SELECT paper_id, content_md FROM notes ORDER BY paper_id'
  ]
  const facts: unknown[] = []
  for (const sql of statements) facts.push(await liveDbScript(dir, 'all', sql))
  return facts
}

async function shot(win: Page, name: string): Promise<void> {
  await win.screenshot({ path: test.info().outputPath(name) })
}

/** 从 option 文本取回种子标题，用来比较两页不重叠、回到同一页。 */
const seedTitles = (options: Locator): Promise<string[]> =>
  options.evaluateAll((nodes) => nodes.map((node) => /分页样本\d{3}/.exec(node.textContent ?? '')?.[0] ?? ''))

test('默认只查当前夹；课题检索跨夹同名显示作者和夹名，清空或返回后恢复原夹原筛选，查询不改数据库、历史和当前夹', async () => {
  const { app, dir } = await scene()
  try {
    const win = await app.firstWindow()
    await enter(win, delta)
    expect(await topicScope(win).count()).toBe(1)
    await shot(win, 'topic-search-1-current-folder.png')
    const { workspaceId } = await topicSnapshot(win)
    const facts = async () => ({
      db: await dbFacts(dir),
      history: await topicSnapshot(win),
      folder: await currentFolder(win, workspaceId)
    })
    const before = await facts()
    expect(before.folder.folderId).toBe(delta.id)
    const all = async (from = 0): Promise<ListTap[]> => (await listTaps(app)).slice(from).filter((t) => t.scope === 'all')

    // 默认范围是当前夹：另一夹的同名文献不出现，请求只带本夹范围。
    await search(win).fill(a.title)
    await expect(rowTitles(win)).toHaveText([a.title])
    const local = (await listTaps(app)).filter((t) => t.search === a.title)
    expect(local.length).toBeGreaterThan(0)
    expect(local.every((t) => t.scope === 'folder' && t.folder === delta.id)).toBe(true)
    expect(await all()).toEqual([])
    await search(win).fill('')
    await expect(rows(win)).toHaveCount(2)
    // 先选上本夹标签筛选：课题检索不得把它当成全课题条件。面板开着时有遮罩，按 Esc 关闭。
    const tagPanel = win.getByRole('group', { name: '标签筛选面板' })
    await win.locator('.lib-dd-btn').click()
    await tagPanel.getByRole('checkbox', { name: '筛选：重点', exact: true }).click()
    await expect(rows(win)).toHaveCount(1)
    await win.keyboard.press('Escape')
    await expect(tagPanel).toHaveCount(0)

    const mark = (await listTaps(app)).length
    await topicScope(win).click()
    await expect(backButton(win)).toHaveCount(1)
    // 只有空白：去掉空白后为空，不发全课题请求。
    await search(win).fill('   ')
    await win.waitForTimeout(800)
    expect(await all(mark)).toEqual([])
    // 带首尾空白的词去掉空白后检索；请求不带标签条件，从第一页开始。
    await search(win).fill(`  ${a.title}  `)
    const options = results(win).getByRole('option')
    await expect(options).toHaveCount(2)
    const sent = (await all(mark)).filter((t) => t.where === 'receive')
    expect([...new Set(sent.map((t) => t.search))]).toEqual([a.title])
    expect(sent.every((t) => t.offset === 0 && t.tagIds === undefined)).toBe(true)
    const mine = option(win, a.author)
    const other = option(win, c.author)
    await expect(mine).toContainText(a.title)
    await expect(mine).toContainText(a.author)
    await expect(mine).toContainText(delta.name)
    await expect(other).toContainText(c.title)
    await expect(other).toContainText(c.author)
    await expect(other).toContainText(bay.name)
    await expect(other).toHaveAttribute('aria-selected', 'false')
    await expect(rows(win)).toHaveCount(0)
    // 只读：选中后详情只有打开入口，没有星标等写入口。
    await other.click()
    await expect(other).toHaveAttribute('aria-selected', 'true')
    await expect(mine).toHaveAttribute('aria-selected', 'false')
    await expect(detail(win).getByRole('button')).toHaveText(['在阅读器中打开'])
    await expect(win.getByRole('button', { name: /星标/ })).toHaveCount(0)
    await shot(win, 'topic-search-2-other-folder-selected.png')
    // 查询、选中都不改数据库、历史与当前夹。
    expect(await facts()).toEqual(before)
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
    // 清空即自动回原夹，不另点返回：标签筛选仍在，异夹文献不再出现。
    await search(win).fill('')
    await expect(rowTitles(win)).toHaveText([a.title])
    await expect(results(win)).toHaveCount(0)
    await expect(win.getByText(c.author)).toHaveCount(0)
    await expect(win.locator('.lib-dd-btn')).toContainText('×1')
    // 有结果时返回当前文件夹：同样回原夹原筛选，不留跨夹列表。
    await topicSearch(win, a.title)
    await backButton(win).click()
    await expect(rowTitles(win)).toHaveText([a.title])
    await expect(results(win)).toHaveCount(0)
    await expect(win.getByText(c.author)).toHaveCount(0)
    expect(await topicScope(win).count()).toBe(1)
    expect(await facts()).toEqual(before)
  } finally {
    await closeTapped(app)
  }
})

test('摘要满三字才参与匹配、退回两字即排除；超过首批可下一页上一页，新词回第一页，无匹配有提示，清空回原夹', async () => {
  const { app } = await scene(true)
  try {
    const win = await app.firstWindow()
    await enter(win, delta)
    expect(await topicScope(win).count()).toBe(1)
    const list = await topicSearch(win, '丰水期')
    const options = list.getByRole('option')
    // 满三字：标题和摘要都查，湾区文献只凭摘要入选。
    await expect(options).toHaveCount(2)
    await expect(list).toContainText(b.title)
    await expect(list).toContainText(c.author)
    // 退回两字：摘要不参与，只剩标题命中的本夹文献。
    await search(win).press('Backspace')
    await expect(options).toHaveCount(1)
    await expect(list).toContainText(b.title)
    await expect(list).not.toContainText(c.author)
    const offsets = async (term: string): Promise<number[]> => (await listTaps(app))
      .filter((t) => t.where === 'receive' && t.scope === 'all' && t.search === term).map((t) => t.offset)
    expect(await offsets('丰水期')).toEqual([0])
    expect(await offsets('丰水')).toEqual([0])

    // 55 条：第一页 50、下一页 5，两页合起来恰是 001–055；上一页回到同一第一页。
    await search(win).fill('分页样本')
    await expect(options).toHaveCount(50)
    const first = await seedTitles(options)
    const next = win.getByRole('button', { name: '下一页', exact: true })
    const previous = win.getByRole('button', { name: '上一页', exact: true })
    await next.click()
    await expect(options).toHaveCount(5)
    const second = await seedTitles(options)
    const every = Array.from({ length: 55 }, (_, i) => `分页样本${String(i + 1).padStart(3, '0')}`)
    expect([...first, ...second].sort()).toEqual(every)
    expect(await offsets('分页样本')).toContain(50)
    await previous.click()
    await expect(options).toHaveCount(50)
    expect(await seedTitles(options)).toEqual(first)
    // 在第二页换词：新词仍从第一页查起；没有匹配时给出提示。
    await next.click()
    await expect(options).toHaveCount(5)
    await search(win).fill('不存在的检索词')
    await expect(win.getByText('未找到相关文献')).toBeVisible()
    await expect(options).toHaveCount(0)
    expect(await offsets('不存在的检索词')).toEqual([0])
    // 清空即自动回原夹普通列表，分页结果不残留。
    await search(win).fill('')
    await expect(rows(win)).toHaveCount(2)
    await expect(results(win)).toHaveCount(0)
    await expect(win.getByText('分页样本001')).toHaveCount(0)
    await expect(row(win, delta.id)).toHaveAttribute('aria-current', 'true')
  } finally {
    await closeTapped(app)
  }
})

test('快速换词与切课题后旧回执迟到：新列表不混入旧结果', async () => {
  const { app } = await scene()
  try {
    const win = await app.firstWindow()
    await enter(win, delta)
    expect(await topicScope(win).count()).toBe(1)
    await topicScope(win).click()
    await expect(backButton(win)).toHaveCount(1)
    const list = results(win)
    const options = list.getByRole('option')
    // 旧词的真实查询已完成，回执先被扣住；用户此时换词。
    await armHold(app, a.title)
    await search(win).fill(a.title)
    await waitTap(app, 'held', a.title)
    await search(win).fill('泥沙')
    await expect(options).toHaveCount(1)
    await expect(list).toContainText(b.title)
    await releaseHeld(app)
    await waitTap(app, 'return', a.title)
    await afterReply(win)
    await expect(options).toHaveCount(1)
    await expect(list).toContainText(b.title)
    await expect(list).not.toContainText(c.author)
    await expect(search(win)).toHaveValue('泥沙')

    // 换课题时旧词回执仍被扣；新课题建好并切入后才放行，新课题不显示旧结果。
    await armHold(app, '丰水期')
    await search(win).fill('丰水期')
    await waitTap(app, 'held', '丰水期')
    const origin = await win.evaluate(() => performance.timeOrigin)
    await openTopicCreate(win)
    await win.getByLabel('新课题名称').fill(NEW_TOPIC)
    const create = win.getByRole('button', { name: '创建并切换' })
    await create.scrollIntoViewIfNeeded()
    await create.click()
    await expect(workspaceName(win)).toHaveText(NEW_TOPIC, { timeout: 20_000 })
    expect(await win.evaluate(() => performance.timeOrigin)).toBeGreaterThan(origin)
    await releaseHeld(app)
    await waitTap(app, 'return', '丰水期')
    await afterReply(win)
    // 先等新课题的列表读落定，再断旧结果缺席。
    await expect(win.getByText('正在加载文献列表…')).toBeHidden({ timeout: 10_000 })
    await expect(results(win)).toHaveCount(0)
    await expect(search(win)).toHaveValue('')
    expect(await topicScope(win).count()).toBe(1)
    for (const text of [a.title, b.title, a.author, c.author]) await expect(win.getByText(text)).toHaveCount(0)
    await expect(rows(win)).toHaveCount(0)
  } finally {
    await closeTapped(app)
  }
})

test('有未定稿修改时从检索进入异夹被拦：取消保留检索词和选中；图页定稿后不自动打开，手动重选进入目标实际夹', async () => {
  const { app, dir } = await scene()
  try {
    const win = await app.firstWindow()
    await enter(win, delta)
    expect(await topicScope(win).count()).toBe(1)
    await highlightOnce(win, a.title, a.text)
    const before = await topicSnapshot(win)
    expect(before.past.map((unit) => unit.scopeId)).toEqual([[a.id]])
    expect(await annotationRowsOf(dir, a.id)).toHaveLength(1)
    const context = () => currentFolder(win, before.workspaceId)
    const source = await context()
    expect(source.folderId).toBe(delta.id)
    // 本夹结果按同夹规则直接打开：不定稿、不清历史、不换夹。
    await rail(win, '文献库').click()
    await topicSearch(win, a.title)
    await option(win, a.author).click()
    await openResult(win).click()
    await active(win, a)
    expect(await topicSnapshot(win)).toEqual(before)
    expect(await context()).toEqual(source)
    // 异夹结果：来源夹有未定稿修改，进入被拦；取消后检索词与选中都保留。
    await rail(win, '文献库').click()
    await topicSearch(win, a.title)
    await option(win, c.author).click()
    await openResult(win).click()
    await cancelNotice(win)
    await expect(search(win)).toHaveValue(a.title)
    await expect(option(win, c.author)).toHaveAttribute('aria-selected', 'true')
    await expect(option(win, a.author)).toHaveAttribute('aria-selected', 'false')
    expect(await topicSnapshot(win)).toEqual(before)
    expect(await context()).toEqual(source)
    // 图页主动定稿只结束来源夹工作：回库后没有打开结果，检索词与选中仍在。
    await rail(win, '脉络').click()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText(delta.name)
    await finalizeTopicS(win)
    const sealed = await topicSnapshot(win)
    expect(sealed).toEqual({ ...before, version: before.version + 1, past: [], future: [] })
    await rail(win, '文献库').click()
    await expect(search(win)).toHaveValue(a.title)
    await expect(option(win, c.author)).toHaveAttribute('aria-selected', 'true')
    expect(await context()).toEqual(source)
    await rail(win, '阅读器').click()
    await expect(tab(win, c.id)).toHaveCount(0)
    await expect(tab(win, a.id)).toHaveCount(1)
    // 手动重选：来源夹已无工作，按原选中直接打开即进入目标实际所在夹；旧标签保留但不显示正文。
    await rail(win, '文献库').click()
    await openResult(win).click()
    await active(win, c)
    await expect(tab(win, a.id)).toHaveAttribute('aria-selected', 'false')
    await expect(win.getByText(a.text)).toHaveCount(0)
    expect(await context()).toEqual({ ...source, folderId: bay.id, folderEpoch: source.folderEpoch + 1 })
    expect(await topicSnapshot(win)).toEqual(sealed)
    expect((await annotationRowsOf(dir, a.id)).map((ann) => ann.quote_text)).toEqual([a.text])
    expect(await annotationRowsOf(dir, c.id)).toHaveLength(0)
    await rail(win, '文献库').click()
    await expect(row(win, bay.id)).toHaveAttribute('aria-current', 'true')
  } finally {
    await closeTapped(app)
  }
})
