// @vitest-environment jsdom
/**
 * [W10-MC] DrCitation（引用预览，两宿主共用）对真实元数据提交的消费联验——
 * 红证=仓外探针 meta.probe.test.tsx surface='citation'（2026-12-09：真
 * updateMeta 改 authors/title/year 后已挂载引用预览 DOM 仍旧实字）。
 *
 * 修法语义（本件合约）：DrCitation 挂载期间只读消费 F（folders.changed 空载
 * 荷事件）——F 到达即失效当前读，沿原加载 effect 按当前 paperId/format 重读
 * （重走 loading→ready/error 与迟到回包 seq 守卫，不新增自动复制、不手切格
 * 式）；卸载退订成对（卸载后 F 到达零重读、零订阅残留）；不订 L（updateMeta
 * 双播同逻辑事件）。夹具沿仓外探针结构：真 createTestDb/createRepos/
 * createLibraryService（updateMeta 事务提交后 F→L 双播经真实出口）、citation
 * 桩走真 createExportService.buildCitation（独立实读 oracle）、真
 * bindStructureEvents、createRoot+act 挂载 DrCitation。断言锚=citation-text
 * 真实渲染文本。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const citationStub = vi.fn()
makeApiStub({ export_: { citation: citationStub } })
// 顺序契约：api mock 注册后、被测模块求值前 import
import { DrCitation } from '../../../src/renderer/features/library/DrCitation'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { createTestDb } from '../../utils/fixtures'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'
import { createExportService } from '../../../src/main/services/export_/export.service'
import type { CitationFormat } from '@shared/ipc/schemas'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let fCbs = new Set<() => void>()
let lCbs = new Set<() => void>()
let db: ReturnType<typeof createTestDb>
let repos: ReturnType<typeof createRepos>
let lib: ReturnType<typeof createLibraryService>
let root: Root | null = null
let host: HTMLDivElement | null = null
let offStructure: (() => void) | null = null
let holdNext = 0 // 待扣交付的 citation 读数（快照旧实字、交付时点由测试控）
let heldResolvers: Array<() => void> = []

/** 种子：papers 行（原作者/原题/2024）+ __main__ 图节点（年月同步链可达） */
function seed(id: string): void {
  db.prepare(
    'INSERT INTO papers (id,file_ref,sha256,title,authors_json,abstract,year,folder_id,added_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).run(id, `${id}.pdf`, `sha-${id}`, '原论文', JSON.stringify(['原作者']), '原摘要', 2024, '__main__', '2010-01-01', '2010-01-01')
  repos.lineage.upsertNode({ folderId: '__main__', paperId: id, title: `节点${id}`, year: 2024, month: 1, slot: 1, x: 7, y: 9 })
}

async function mount(paperId: string): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<DrCitation paperId={paperId} />)
  })
}

async function unmount(): Promise<void> {
  if (root !== null) await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
}

const text = (): string => host?.querySelector('[data-testid="citation-text"]')?.textContent ?? ''
const drain = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i += 1) await act(async () => { await Promise.resolve() })
}
const meta = async (patch: Record<string, unknown>): Promise<void> => {
  await act(async () => {
    await lib.updateMeta({ paperId: 'a', patch: patch as Parameters<typeof lib.updateMeta>[0]['patch'] })
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  resetLineageSessionsForTests()
  fCbs = new Set()
  lCbs = new Set()
  holdNext = 0
  heldResolvers = []
  stubApiEvents({
    onFoldersChanged: (fn: () => void) => { fCbs.add(fn); return () => { fCbs.delete(fn) } },
    onLineageChanged: (fn: () => void) => { lCbs.add(fn); return () => { lCbs.delete(fn) } }
  })
  db = createTestDb()
  repos = createRepos(db)
  const ex = createExportService({ repos })
  lib = createLibraryService({
    repos,
    sendFoldersChanged: () => { for (const cb of [...fCbs]) cb() },
    sendLineageChanged: () => { for (const cb of [...lCbs]) cb() }
  })
  citationStub.mockImplementation(async (req: { format: CitationFormat; paperId: string }) => {
    const data = { text: await ex.buildCitation(req.paperId, req.format) }
    if (holdNext > 0) { holdNext -= 1; await new Promise<void>((res) => heldResolvers.push(res)) }
    return { ok: true as const, data }
  })
  offStructure = bindStructureEvents()
})

afterEach(async () => {
  offStructure?.()
  offStructure = null
  await unmount()
  db.close()
})

it('①挂载显示旧引用：真 updateMeta 改 authors/title/year→预览按当前格式重读新实字（不手切格式）', async () => {
  seed('a')
  await mount('a')
  await vi.waitFor(() => expect(text()).toContain('原作者'))
  expect(citationStub.mock.calls, '挂载恰一读').toHaveLength(1)
  await meta({ title: '新论文', authors: ['新作者'], year: 2025, month: 6, abstract: '新摘要' })
  await vi.waitFor(() => expect(text()).toContain('新作者'))
  expect(text(), '旧实字清退').not.toContain('原作者')
  expect(citationStub.mock.calls, '失效恰重读一次').toHaveLength(2)
  expect((citationStub.mock.calls[1] as unknown as [{ format: string; paperId: string }])[0])
    .toEqual({ format: 'gbt7714', paperId: 'a' }) // 沿当前格式（全程零格式钮点击）
  expect(text(), 'DOM=oracle 实读新实字').toBe(
    await createExportService({ repos }).buildCitation('a', 'gbt7714')
  )
})

it('②失效落在在途读：旧读晚到不覆新文本（seq 守卫弃旧包）', async () => {
  seed('a')
  holdNext = 1 // 扣首读（快照=旧实字）
  await mount('a')
  expect(host?.querySelector('[data-testid="citation-text"]'), '首读在途无预览').toBeNull()
  await meta({ title: '新论文', authors: ['新作者'], year: 2025 }) // F 在在途期到达→失效重读
  await vi.waitFor(() => expect(text()).toContain('新作者'))
  expect(citationStub.mock.calls, '首读+失效重读恰两次').toHaveLength(2)
  await act(async () => { for (const rel of [...heldResolvers]) rel() }) // 旧读晚到
  await drain()
  expect(text(), '迟到旧包被 seq 守卫丢弃——新文本不被覆盖').toContain('新作者')
  expect(text()).not.toContain('原作者')
  expect(citationStub.mock.calls, '晚到不触发额外读').toHaveLength(2)
})

it('③卸载后 F 到达零重读零残留：citation 读数不变、订阅退订成对', async () => {
  seed('a')
  await mount('a')
  await vi.waitFor(() => expect(text()).toContain('原作者'))
  const reads0 = citationStub.mock.calls.length
  await unmount()
  expect(fCbs.size, '退订成对：仅剩桥面订阅').toBe(1)
  await meta({ title: '新论文', authors: ['新作者'], year: 2025 }) // 真写+F 广播照常
  await drain()
  expect(citationStub.mock.calls.length, '卸载后 F 到达零重读').toBe(reads0)
})

it('④订阅形状：挂载期 F 恰增一订、L 计数不含本件订阅；卸载后回到桥面基线', async () => {
  seed('a')
  expect(fCbs.size, '桥面基线 F 一订').toBe(1)
  expect(lCbs.size, '桥面基线 L 一订').toBe(1)
  await mount('a')
  await vi.waitFor(() => expect(text()).toContain('原作者'))
  expect(fCbs.size, '本件恰一 F 订阅').toBe(2)
  expect(lCbs.size, '不订第二个 L').toBe(1)
  await unmount()
  expect(fCbs.size, '卸载退订').toBe(1)
  expect(lCbs.size).toBe(1)
})
