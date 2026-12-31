/**
 * [T6.1 proofs 对照夹具] paper-row-scope-world —— 四个旧行级对照件共用装配与
 * 造数单源（library-row-drag / paper-row-menu / paper-delete / w7-delete-wiring）。
 *
 * 取舍依据（已审 scope-plan.md §3/§4 + tests-map.md「T6.1 列表、拖放、标签与旧
 * 夹具」表）：旧件以「全部文献」虚拟行+无范围列表为前提，T6.1 后普通库只查已核
 * 真实夹——本件提供：
 * ①installScopeFolder：经生产通道 installActiveContext 局部显式安装已核 C
 *   （schema 严格解析单点=folder-scope-fixture.makeFolderContext；本件不设默认
 *   值、不全局默认 ready——计划 T6.1「夹具只共用相同造数，不全局默认核夹成功」）；
 * ②resetLibraryScope：复位至初始无夹（createLibraryStoreInitialState——「原
 *   入口初始无夹」观察点的装配面，未核不发普通读）；
 * ③createLibraryHarness：LibraryPage 组件宿主挂载/稳态/行查找/卸载单点
 *   （jsdom scrollIntoView 缺面补法同 active-folder-world 口径）；
 * ④scopeSummary/scopeDetail：summary/detail 造数单源（行查找 title 契约
 *   「论文{id}」与四件原查找器同形）。
 * 断言全部留在用例文件——本件只装配不判；仅测试面可 import。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ReactNode } from 'react'
import { makeFolderContext } from './folder-scope-fixture'
import {
  createLibraryStoreInitialState,
  useLibraryStore
} from '../../../src/renderer/features/library/library.store'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { PaperDetail, PaperSummary } from '../../../src/shared/models/paper'

/** 已核 C 种子入参（显式课题/夹/代/序号——无默认值，字段约束单源=folder-context schema） */
export type ScopeSeed = FolderContext

/** [T6.1] 复位至初始无夹（ctx=null/ctxState=idle——未核不发普通读） */
export function resetLibraryScope(): void {
  resetReaderHistoryBackendForTests()
  useLibraryStore.setState(createLibraryStoreInitialState())
}

/** [T6.1] 局部显式安装已核实夹（换装唯一通道=installActiveContext——store 头注） */
export function installScopeFolder(seed: ScopeSeed): FolderContext {
  resetLibraryScope()
  const ctx = makeFolderContext({ ...seed })
  useLibraryStore.getState().installActiveContext(ctx)
  return ctx
}

/** summary 造数单源（title 缺省=论文{id}——四件行查找器原契约） */
export function scopeSummary(id: string, folderId: string, title?: string): PaperSummary {
  return {
    id,
    title: title ?? `论文${id}`,
    authors: [],
    year: 2024,
    venue: '',
    doi: null,
    tagNames: [],
    annotationCount: 0,
    noteCount: 0,
    lastReadPage: 0,
    addedAt: 't',
    folderId,
    impactFactor: null,
    isStarred: false // [F-DBCAMP-01 DB-1 U2 / F-STAR-01] paperSummarySchema 必填随链
  }
}

/** detail 载荷（lineage 省略=无节点——预检判据面；summary 的 lineage 键先剥除
 *  再摊入——类型面防串型，paper-delete 原件同形） */
export function scopeDetail(id: string, folderId: string, lineage?: { edgeCount: number }): PaperDetail {
  const { lineage: _summaryLineage, ...rest } = scopeSummary(id, folderId)
  const d: PaperDetail = {
    ...rest,
    abstract: '',
    arxivId: null,
    source: 'local',
    enrichStatus: 'pending',
    fileUrl: `app-file://${id}`,
    fileName: `${id}.pdf`,
    updatedAt: 't',
    tags: []
  }
  return lineage === undefined
    ? d
    : { ...d, lineage: { year: 2024, month: null, edgeCount: lineage.edgeCount } }
}

/** LibraryPage 组件宿主（挂载/稳态/行查找/卸载单点；断言留在用例文件） */
export function createLibraryHarness() {
  let root: Root | null = null
  let el: HTMLDivElement | null = null

  async function settle(turns = 6): Promise<void> {
    for (let i = 0; i < turns; i += 1) {
      await act(async () => {
        await Promise.resolve()
      })
    }
  }

  async function render(node: ReactNode): Promise<void> {
    el = document.createElement('div')
    document.body.appendChild(el)
    root = createRoot(el)
    await act(async () => {
      root?.render(node)
    })
    await settle()
  }

  /** 文献行按题名查找（.lib-row > .lib-r-title——四件原 row 契约） */
  function rowByTitle(title: string): HTMLElement | undefined {
    return [...(el?.querySelectorAll<HTMLElement>('.lib-row') ?? [])].find(
      (r) => r.querySelector('.lib-r-title')?.textContent === title
    )
  }

  /** 左栏夹行按名前缀查找（.lib-fn-row——计数格同格前缀匹配，原 navRow 同形） */
  function navRowByLabel(label: string): HTMLElement | undefined {
    return [...(el?.querySelectorAll<HTMLElement>('.lib-fn-row') ?? [])].find((b) =>
      (b.textContent ?? '').startsWith(label)
    )
  }

  async function unmount(): Promise<void> {
    await act(async () => {
      root?.unmount()
    })
    root = null
    el?.remove()
    el = null
  }

  return {
    render,
    settle,
    rowByTitle,
    navRowByLabel,
    unmount,
    /** 宿主根（querySelector 面——菜单/弹窗/左栏容器） */
    host: (): HTMLDivElement | null => el
  }
}
