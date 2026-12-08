/**
 * [F-STRUCTGATE-01 ②] library-meta-reload-draft 测试夹具分件（主件 ≤280 行
 * 预算配套——§5「必要时将测试夹具分出（新≤100，须申报）」）：真库 service×
 * api 桩委托×扣交付桩×列表探针；被测行为与断言全在主件。顺序契约：主件必须先
 * import 本件（vi.mock 注册先于被测组件求值）、后 import PaperDetailPanel——
 * 写反则被测模块拿真 api 调用即红（api-client-mock 头注同款契约）。仅测试面可 import。
 */
import { vi } from 'vitest'
import { createRepos } from '../../../src/main/db/repos'
import { createLibraryService } from '../../../src/main/services/library.service'
import { createTestDb } from '../../utils/fixtures'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import type { LibraryQuery, PaperMetaPatch } from '../../../src/shared/models/paper'

export const PID = 'p-draft'
export const QUERY: LibraryQuery = { sort: 'added_desc', offset: 0, limit: 50 }
export const FOLDERS = [{ id: '__main__', name: '主图', position: 0, paperCount: 1 }]

export const stubApi = makeApiStub({
  library: { detail: vi.fn(), list: vi.fn(), updateMeta: vi.fn() },
  folders: { list: vi.fn() },
  tags: { list: vi.fn(), upsert: vi.fn(), attach: vi.fn() },
  enrich: { fetch: vi.fn() },
  export_: { report: vi.fn(), bibtex: vi.fn(), corpus: vi.fn(), clipboard: vi.fn() },
  system: { openExternal: vi.fn() }
})
/** 双通道回调捕获（folders=失效链驱动面；lineage=「面板不订 L」结构性负锚） */
export const foldersChangedCbs: Array<() => void> = []
export const lineageChangedCbs: Array<() => void> = []
stubApiEvents({
  onFoldersChanged: (cb: () => void) => (foldersChangedCbs.push(cb), () => undefined),
  onLineageChanged: (cb: () => void) => (lineageChangedCbs.push(cb), () => undefined)
})

/** 环境态（resetEnv 重建）：真库/真 service/扣交付桩/捕获读 */
export const env = {
  db: null as null | ReturnType<typeof createTestDb>,
  svc: null as null | ReturnType<typeof createLibraryService>,
  held: [] as Array<() => void>,
  holdNext: 0,
  capturedReads: [] as string[]
}

export function fireFoldersChanged(): void {
  for (const cb of [...foldersChangedCbs]) cb()
}

/** 扣交付桩：holdNext>0 时接下来的读仍真从库捕获（终值已定），交付由测试释放 */
function gated<T>(p: Promise<T>): Promise<T> | Promise<unknown> {
  if (env.holdNext <= 0) return p
  env.holdNext -= 1
  return new Promise((resolve) => {
    void p.then((v) => env.held.push(() => resolve(v)))
  })
}

/** api 桩委托真 service（envelope 形——renderer unwrap 消费）；detail 另记捕获读 */
export function wireLibraryStubs(): void {
  stubApi.library.detail = vi.fn((req: { paperId: string }) =>
    gated(
      env.svc!.detail(req).then((d) => {
        env.capturedReads.push((d as { title: string }).title)
        return { ok: true as const, data: d }
      })
    )
  )
  stubApi.library.list = vi.fn((q: LibraryQuery) =>
    gated(env.svc!.list(q).then((d) => ({ ok: true as const, data: d })))
  )
  stubApi.library.updateMeta = vi.fn((req: { paperId: string; patch: PaperMetaPatch }) =>
    env.svc!.updateMeta(req).then((d) => ({ ok: true as const, data: d }))
  )
}

export function resetEnv(): void {
  env.db = createTestDb()
  env.svc = createLibraryService({ repos: createRepos(env.db), sendFoldersChanged: fireFoldersChanged, sendLineageChanged: () => undefined })
  env.held.length = 0
  env.holdNext = 0
  env.capturedReads.length = 0
}

export function seedPaper(): void {
  const t0 = '2020-01-01T00:00:00.000Z'
  env.db!.prepare(
    'INSERT INTO papers (id, file_ref, sha256, title, authors_json, year, venue, added_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(PID, 'a.pdf', 's-draft', '题A', '["甲"]', 2024, '原刊', t0, t0)
}

export function dbRow(): { title: string; venue: string; updated_at: string } {
  return env.db!.prepare('SELECT title, venue, updated_at FROM papers WHERE id=?').get(PID) as { title: string; venue: string; updated_at: string }
}

/** 列表行探针（.lib-r-title 锚——LibraryPage 行同款类；store 链生产同源） */
export function ListProbe(): JSX.Element {
  const papers = useLibraryStore((s) => s.papers)
  return <ul>{papers.map((p) => <li key={p.id} className="lib-r-title">{p.title}</li>)}</ul>
}
