// @vitest-environment jsdom
/**
 * [W10-MI] 图页侧板论文信息区（SidePaperInfo→paperInfoStore）对真实元数据提交
 * 的消费联验——红证=仓外探针 meta.probe.test.tsx surface='info'（2026-12-09，
 * 真实 updateMeta 改 authors 后已挂载信息区 DOM 仍旧）。
 *
 * 修法语义（本件合约）：F 事件（folders.changed 空载荷）经 bindStructureEvents
 * 新增的 F-only 只读消费口触发 paperInfoStore 就地快照已缓存键→逐键 invalidate
 * （复用既有 invalidate 语义：已选完成态=逐出+立即重取；在途=置 stale 落定写穿
 * 弃旧值；挂起完成项仅逐出；未访问篇无条目早退不建条目）。夹具沿仓外探针结构：
 * 真 createTestDb/createRepos/createLibraryService（updateMeta 事务提交后 F→L
 * 双播经真实 apiEvents 桥）、真 bindStructureEvents、createRoot+act 挂载
 * SidePaperInfo。断言锚=真实渲染文本（paper-info-authors/abstract testid）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const detailStub = vi.fn()
makeApiStub({ library: { detail: detailStub } })
// 顺序契约：api mock 注册后、被测模块求值前 import
import { SidePaperInfo } from '../../../src/renderer/features/lineage/SidePaperInfo'
import { bindStructureEvents } from '../../../src/renderer/app/structure-events'
import { usePaperInfoStore } from '../../../src/renderer/shared/paperInfoStore'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { createTestDb } from '../../utils/fixtures'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

type DetailReq = { paperId: string }
/** ok 信封包装（读在调用时点执行——数据快照时点由 mock 实现决定） */
const okEnv = (fn: (req: DetailReq) => Promise<unknown>) => async (req: DetailReq) => ({
  ok: true as const,
  data: await fn(req)
})

let fCbs = new Set<() => void>()
let lCbs = new Set<() => void>()
let db: ReturnType<typeof createTestDb>
let repos: ReturnType<typeof createRepos>
let lib: ReturnType<typeof createLibraryService>
let root: Root | null = null
let host: HTMLDivElement | null = null
let offStructure: (() => void) | null = null
let fSent = 0 // 服务出口 F 广播计数（消费者数无关——updateMeta 确有变更才播一次）

/** 种子：papers 行（作者/摘要/年）+ __main__ 图节点（节点在场=年月同步链可达） */
function seed(id: string, authors: string[], abstract: string): void {
  db.prepare(
    'INSERT INTO papers (id,file_ref,sha256,title,authors_json,abstract,year,folder_id,added_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).run(id, `${id}.pdf`, `sha-${id}`, `论文${id}`, JSON.stringify(authors), abstract, 2024, '__main__', '2010-01-01', '2010-01-01')
  repos.lineage.upsertNode({ folderId: '__main__', paperId: id, title: `节点${id}`, year: 2024, month: 1, slot: 1, x: 7, y: 9 })
}

async function mount(paperId: string): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(<SidePaperInfo paperId={paperId} />)
  })
}

async function unmount(): Promise<void> {
  if (root !== null) await act(async () => { root?.unmount() })
  root = null
  host?.remove()
  host = null
}

const authorsText = (): string => host?.querySelector('[data-testid="paper-info-authors"]')?.textContent ?? ''
const abstractText = (): string => host?.querySelector('[data-testid="paper-info-abstract"]')?.textContent ?? ''

const meta = async (paperId: string, patch: Record<string, unknown>): Promise<void> => {
  await act(async () => {
    await lib.updateMeta({ paperId, patch: patch as Parameters<typeof lib.updateMeta>[0]['patch'] })
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  resetLineageSessionsForTests()
  usePaperInfoStore.setState({ entries: new Map(), currentPId: null, activeSeq: 0, view: { status: 'idle' } })
  fCbs = new Set()
  lCbs = new Set()
  fSent = 0
  stubApiEvents({
    onFoldersChanged: (fn: () => void) => { fCbs.add(fn); return () => { fCbs.delete(fn) } },
    onLineageChanged: (fn: () => void) => { lCbs.add(fn); return () => { lCbs.delete(fn) } }
  })
  db = createTestDb()
  repos = createRepos(db)
  lib = createLibraryService({
    repos,
    sendFoldersChanged: () => { fSent += 1; for (const cb of [...fCbs]) cb() },
    sendLineageChanged: () => { for (const cb of [...lCbs]) cb() }
  })
  detailStub.mockImplementation(okEnv((req) => lib.detail(req)))
  offStructure = bindStructureEvents()
})

afterEach(async () => {
  offStructure?.()
  offStructure = null
  await unmount()
  db.close()
})

it('①图上选中 A 不离场：真 updateMeta 改 authors/abstract→信息区 DOM 变新', async () => {
  seed('a', ['原作者'], '原摘要')
  await mount('a')
  await vi.waitFor(() => expect(authorsText()).toContain('原作者'))
  expect(fCbs.size, '桥面订阅形状：F 恰一次订阅（cb＋F-only 组合 handler）').toBe(1)
  expect(lCbs.size, '不订第二个 L').toBe(1)
  await meta('a', { title: '新论文', authors: ['新作者'], abstract: '新摘要', year: 2025, month: 6 })
  expect(fSent, '确有变更→F 双播恰一次').toBe(1)
  await vi.waitFor(() => expect(authorsText()).toContain('新作者'))
  expect(abstractText()).toContain('新摘要')
  expect(host?.textContent).not.toContain('原作者')
})

it('②先缓存 B 再离场：改 B 后回 B 不得命中旧缓存（挂起缓存同样失效）', async () => {
  seed('b', ['旧作者乙'], '旧摘要乙')
  await mount('b')
  await vi.waitFor(() => expect(authorsText()).toContain('旧作者乙'))
  await unmount() // 离场：S4 模块级免疫——缓存驻留、currentPId 置 null
  expect(usePaperInfoStore.getState().entries.get('b')?.status, '离场后 B 挂起缓存驻留').toBe('ready')
  await meta('b', { authors: ['新作者乙'], abstract: '新摘要乙' })
  await mount('b') // 回 B
  await vi.waitFor(() => expect(authorsText()).toContain('新作者乙'))
  expect(host?.textContent).not.toContain('旧作者乙')
})

it('③失效落在在途读：旧读晚回写穿弃置——不进现视图、弃读后自动重取新值', async () => {
  seed('a', ['原作者'], '原摘要')
  let release: (() => void) | null = null
  const held = new Promise<void>((res) => { release = res })
  let gated = true // 只扣首读（快照旧值）；写穿重取的后续读即刻回
  detailStub.mockImplementation(async (req: DetailReq) => {
    const data = await lib.detail(req)
    if (gated) { gated = false; await held }
    return { ok: true as const, data }
  })
  await mount('a')
  expect(host?.querySelector('[data-testid="paper-info-loading"]'), '首读在途=骨架行').not.toBeNull()
  await meta('a', { authors: ['新作者'], abstract: '新摘要' }) // F 在在途期到达
  expect(usePaperInfoStore.getState().entries.get('a')?.stale, '在途条目被置 stale').toBe(true)
  expect(host?.querySelector('[data-testid="paper-info-loading"]'), '旧读未回前不进现视图').not.toBeNull()
  act(() => { release?.() })
  await vi.waitFor(() => expect(authorsText()).toContain('新作者'))
  expect(abstractText()).toContain('新摘要')
  expect(host?.textContent).not.toContain('原作者')
  expect(detailStub.mock.calls, '首读+写穿弃置后的重取恰两次').toHaveLength(2)
})

it('④未访问篇不建条目不抢读：事件后 detail 只重取已缓存篇', async () => {
  seed('a', ['原作者'], '原摘要')
  seed('b', ['未访作者乙'], '未访摘要乙')
  await mount('a')
  await vi.waitFor(() => expect(authorsText()).toContain('原作者'))
  const reads0 = detailStub.mock.calls.length
  await meta('b', { authors: ['新作者乙'] }) // B 从未访问——F 无载荷
  expect(fSent, '确有变更→F 双播恰一次').toBe(1)
  expect(detailStub.mock.calls.filter(([r]) => (r as DetailReq).paperId === 'b'), '未访问篇零抢读').toHaveLength(0)
  expect(usePaperInfoStore.getState().entries.has('b'), '未访问篇不建条目').toBe(false)
  await vi.waitFor(() => expect(detailStub.mock.calls.length).toBe(reads0 + 1))
  expect(authorsText(), '已选篇 A 照常重取（值未变仍现值）').toContain('原作者')
})
