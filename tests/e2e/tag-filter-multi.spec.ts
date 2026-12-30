import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'

/**
 * [P7E-06→F-UIRES-01 批 A U3→批 tagrows→F-UIRES-03 B1 2026-10-05] 标签多选
 * 过滤 e2e（TagFilter chip 面→TagDropdown 下拉迁移——B1 批头部=全选框（三态
 * aria-checked）+删除钮，「已选 N」计数退役；行勾选框 role=checkbox，勾选只
 * 归 checkbox，toggle 即时生效）。
 *
 * 链路：种子三篇（甲挂 A+B/乙挂 A/丙无标签——交集分化+全列表对照锚）→
 * UI 打标签→开面板勾两标签（AND 交集→列表只甲）→取消一个（[A]→甲乙）→
 * 「清空已选」全清（空选集收敛 undefined→甲乙丙全回归）。三态列表用 .lib-row
 * 计数锚。头部锚（B1）：全选框 aria-checked（false→mixed→true）+「清空已选」
 * +行勾选框 role=checkbox aria-checked（行容器=.lib-dd-row）。
 */
test('标签多选过滤：面板勾选两标签交集→取消一个→清空已选回全列表', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-p7e6-'))

  // 第一跳：应用自建库表（不 import src 内部模块）
  await bootstrapMigrations(userData)

  // 三篇种子（甲乙=双文献双标签分化主体；丙=全列表对照锚——三态列表可区分）
  const papers = [
    { id: 'e2e-p7e6-a', title: 'P7E06 甲文献', sha: 'a'.repeat(64) },
    { id: 'e2e-p7e6-b', title: 'P7E06 乙文献', sha: 'b'.repeat(64) },
    { id: 'e2e-p7e6-c', title: 'P7E06 丙文献', sha: 'c'.repeat(64) }
  ] as const
  for (const p of papers) {
    const fileRef = `${p.sha.slice(0, 2)}/${p.sha.slice(2, 4)}/${p.sha}.pdf`
    await seedPaperRow(userData, fileRef, p.sha, p.title, p.id)
  }

  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // —— UI 打标签：甲=「多选A」+「多选B」；乙=「多选A」——
  const tagInput = win.getByLabel('新增标签')
  async function tagPaper(title: string, ...names: string[]): Promise<void> {
    await win.getByText(title).first().click()
    // [011b3892 状态机适配] 窄视口（内容宽≤1320——CI 1024×768 钳制）首进
    // 文献库详情抽屉默认收起（.lib-drawer 不在 DOM），「新增标签」输入在
    // 抽屉内——两态兼容：不在场才点「详情」钮展开（宽视口默认展开/会话
    // 已开跳过，幂等）
    if ((await win.locator('.lib-drawer').count()) === 0) {
      await win.locator('.lib-detail-toggle').click()
    }
    for (const name of names) {
      await tagInput.fill(name)
      await tagInput.press('Enter')
      await expect(win.getByLabel(`移除标签 ${name}`)).toBeVisible({ timeout: 10_000 })
    }
  }
  await tagPaper('P7E06 甲文献', '多选A', '多选B')
  await tagPaper('P7E06 乙文献', '多选A')

  // 视图切换强制 LibraryPage 卸载/重挂→TagDropdown refresh（数据就位——既有契约）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await win.getByRole('button', { name: '文献库' }).click()

  // 开面板（钮=「标签 ▾」；B1 头部锚：全选框三态+行勾选 aria）
  await win.locator('.lib-dd-btn').click()
  const panel = win.locator('.lib-dd-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  // [tagpage-2026-11-20] 面板必须锚在按钮正下方（.lib-dd 宿主 relative 失效时
  // top:calc(100%+6px) 会相对整页定位——面板落在视口外=用户「点不开」；
  // toBeVisible 不查视口内，须以几何锚定断言接防）
  const btnBox = await win.locator('.lib-dd-btn').boundingBox()
  const panelBox = await panel.boundingBox()
  if (btnBox !== null && panelBox !== null) {
    expect(panelBox.y).toBeGreaterThan(btnBox.y + btnBox.height - 1)
    expect(panelBox.y).toBeLessThan(btnBox.y + btnBox.height + 60)
  } else {
    throw new Error('标签钮或面板 boundingBox 为空——无法校验锚定')
  }
  const selectAll = panel.getByLabel('全选')
  await expect(selectAll).toHaveAttribute('aria-checked', 'false')
  const rowA = panel.locator('.lib-dd-row').filter({ hasText: '多选A' })
  const rowB = panel.locator('.lib-dd-row').filter({ hasText: '多选B' })
  const cbA = rowA.getByRole('checkbox')
  const cbB = rowB.getByRole('checkbox')
  await expect(rowA).toHaveCount(1)
  await expect(cbA).toHaveAttribute('aria-checked', 'false')

  // —— 交集 [A,B]：列表只甲（乙=单挂 A 出局、丙=无标签出局）——
  await cbA.click()
  await expect(cbA).toHaveAttribute('aria-checked', 'true')
  await expect(selectAll).toHaveAttribute('aria-checked', 'mixed') // 1/2=半选态
  await cbB.click()
  await expect(selectAll).toHaveAttribute('aria-checked', 'true') // 2/2=全选态
  await expect(win.locator('.lib-row')).toHaveCount(1, { timeout: 10_000 })
  await expect(win.getByText('P7E06 甲文献').first()).toBeVisible()
  await expect(win.getByText('P7E06 乙文献')).toHaveCount(0)
  await expect(win.getByText('P7E06 丙文献')).toHaveCount(0)

  // —— 取消 B → [A]：甲乙在场（丙仍出局——与全清态区分的对照锚）——
  await cbB.click()
  await expect(cbB).toHaveAttribute('aria-checked', 'false')
  await expect(win.locator('.lib-row')).toHaveCount(2, { timeout: 10_000 })
  await expect(win.getByText('P7E06 丙文献')).toHaveCount(0)

  // —— 「清空已选」→ 空选集收敛 undefined：甲乙丙全回归（零过滤全列表）——
  await panel.getByRole('button', { name: '清空已选' }).click()
  await expect(win.locator('.lib-row')).toHaveCount(3, { timeout: 10_000 })
  for (const t of ['P7E06 甲文献', 'P7E06 乙文献', 'P7E06 丙文献']) {
    await expect(win.getByText(t).first()).toBeVisible({ timeout: 10_000 })
  }

  await app.close()
})

for (const count of [3, 24]) {
  test(`UI01 标签筛选：${count} 行列表滚轮不带动文献，末行完整可勾选和改名`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'synapse-tag-scroll-'))
    await bootstrapMigrations(dir)
    const tags = Array.from({ length: count }, (_, i) => `河网${String(i + 1).padStart(2, '0')}`)
    const last = tags[count - 1]!
    for (let i = 0; i < 18; i++) {
      const sha = String(i).padStart(64, 'a')
      await seedPaperRow(dir, `aa/aa/${sha}.pdf`, sha, `水文研究 ${i}`, `flow-${i}`)
    }
      const folder = { id: 'river', name: '长江中下游径流分析与城市供水调度'.repeat(5) }
    await seedLineageGraph(dir, {
      folders: [folder],
      nodes: Array.from({ length: 18 }, (_, i) => ({
        paperId: `flow-${i}`, title: `水文研究 ${i}`, year: 2026, folderId: folder.id, libraryTags: i === 0 ? tags : []
      }))
    })
    const app = await launch(dir)
    try {
      const win = await app.firstWindow()
      await win.setViewportSize({ width: 1024, height: 768 })
      if (count === 24) {
        await win.getByRole('button', { name: '设置', exact: true }).click()
        await win.getByRole('button', { name: '外观', exact: true }).click()
        await win.getByRole('button', { name: '大 125%', exact: true }).click()
        await expect(win.locator('.app-content-row')).toHaveCSS('zoom', '1.25')
        await win.getByRole('button', { name: '文献库', exact: true }).click()
      }
      await win.locator('.lib-fn-row[data-folder-id="river"]').click({ timeout: 20_000 })
      const papers = win.locator('.lib-list')
      await expect(papers.locator('.lib-row')).toHaveCount(18, { timeout: 20_000 })
      expect(await papers.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
      await win.locator('.lib-dd-btn').click()
      const panel = win.getByRole('group', { name: '标签筛选面板' })
      const list = panel.locator('.lib-dd-list')
      const rows = list.locator('.lib-dd-row')
      await expect(rows).toHaveCount(count)
      const before = await papers.evaluate((el) => el.scrollTop)
      const overflow = await list.evaluate((el) => el.scrollHeight - el.clientHeight)
      expect(overflow > 0).toBe(count === 24)
      await list.hover()
      await win.mouse.wheel(0, 1500)
      await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeCloseTo(overflow, 0)
      const row = rows.last()
      const edit = row.getByRole('button', { name: `编辑标签：${last}` })
      const check = row.getByRole('checkbox', { name: `筛选：${last}` })
      const shots = process.env.SYNAPSE_SHOT_DIR
      if (shots) await win.screenshot({ path: join(shots, `tags-${count}.png`) })
      await expect(panel).toBeInViewport({ ratio: 0.999 })
      await expect(row).toBeInViewport({ ratio: 0.99 })
      await expect(row.locator('.lib-dd-chip')).toHaveText(last)
      await expect(row.locator('.lib-dd-ct')).toHaveText('1')
      await expect(edit).toHaveText('编辑')
      await expect(panel.getByLabel('全选')).toBeInViewport({ ratio: 0.99 })
      const clear = panel.getByRole('button', { name: '清空已选' })
      await expect(clear).toBeInViewport({ ratio: 0.99 })
      expect(await papers.evaluate((el) => el.scrollTop)).toBe(before)
      // pointer-events:none 的渐变不会阻止点击；另核实末行没有被列表内的装饰层覆盖。
      const covered = await row.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        return [...el.parentElement!.children].some((child) => {
          const box = child.getBoundingClientRect()
          return child !== el && box.top < rect.bottom && box.bottom > rect.top &&
            getComputedStyle(child).backgroundImage !== 'none'
        })
      })
      expect.soft(covered, `${last} 上方不能有渐变遮罩`).toBe(false)
      await check.click()
      await expect(check).toHaveAttribute('aria-checked', 'true')
      await expect(papers.locator('.lib-row')).toHaveCount(1)
      await expect(papers.locator('.lib-r-title')).toHaveText('水文研究 0')
      await edit.click()
      const input = row.getByLabel(`重命名标签：${last}`)
      await expect(input).toHaveValue(last)
      await input.fill(`${last}新`)
      await row.getByRole('button', { name: '保存' }).click()
      await expect(row.locator('.lib-dd-chip')).toHaveText(`${last}新`)
      await clear.click()
      await expect(papers.locator('.lib-row')).toHaveCount(18)
    } finally {
      await app.close()
    }
  })
}
