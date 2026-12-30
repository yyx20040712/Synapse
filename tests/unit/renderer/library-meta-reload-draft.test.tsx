// @vitest-environment jsdom
/**
 * [F-STRUCTGATE-01 ②] 已挂载详情消费 folders.changed 失效计数重读＋同篇乱序
 * 开窗基线锁定（真实组件＋真库 service——环境见夹具分件
 * library-meta-reload-fixture：api 桩委托 createLibraryService×createTestDb
 * 真实现；广播沿真 deps 出口驱动 catalog 失效计数→FolderNav onMutated 列表链
 * 与面板 bump——不造第二套通道；迟到旧读由 useAsync 请求序号与 library.store
 * loadSeq 生产守卫裁决，测试只扣真实返回的交付）。
 *
 * 乱序时序（§5 矩阵 B 行 3）：开窗（基线=T0 旧详情）→真实写 A 改题→F 引起
 * 的 list/detail 均已从库捕获 A 后扣交付→输入期刊草稿 D→真实写同篇题名 B
 * （时戳异于基线）→B 的两读落定→再释放旧 A。断言锚渲染实字（列表行
 * .lib-r-title/抽屉题名 .lib-dr-title/编辑窗输入值）＋真库回读（库中只有已
 * 提交的 B，无 D 自动写）。覆盖：一对事件仅 F 引起一次 detail 重取（与本地
 * onSaved 分开计）/空选与换篇零 detail IPC（成对退订）/不订 lineage.changed/
 * 显式保存 patch 精确={venue}/取消零写/重开取当前详情不复用旧基线。
 * always-active（ADR-0017 裁决 3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOLDERS,
  ListProbe,
  PID,
  QUERY,
  env,
  dbRow,
  fireFoldersChanged,
  foldersChangedCbs,
  lineageChangedCbs,
  resetEnv,
  seedPaper,
  stubApi,
  wireLibraryStubs
} from './library-meta-reload-fixture'
import { makeFolderContext } from './folder-scope-fixture'
import { FolderNav } from '../../../src/renderer/features/library/FolderNav'
import { folderRowsOnly } from './library-directory-fixture'
import { PaperDetailPanel } from '../../../src/renderer/features/library/PaperDetailPanel'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

async function settle(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

/** 挂载组合（生产编排面合成：FolderNav onMutated→library.store.load 即
 *  LibraryPage :120 同链；列表/详情消费面全真） */
async function renderTree(paperId: string | null): Promise<void> {
  await act(async () => {
    root?.render(
      <>
        <FolderNav
          query={QUERY}
          onMutated={() => { void useLibraryStore.getState().load() }}
          renderDirectory={folderRowsOnly}
        />
        <ListProbe />
        <PaperDetailPanel paperId={paperId} />
      </>
    )
  })
  await settle()
}

async function mountPanel(paperId: string | null): Promise<void> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await renderTree(paperId)
}

const detailCalls = (): number => (stubApi.library.detail as ReturnType<typeof vi.fn>).mock.calls.length
const updateCalls = (): Array<unknown[]> => (stubApi.library.updateMeta as ReturnType<typeof vi.fn>).mock.calls

function dialogEl(): HTMLElement {
  const el = host?.querySelector('[role="dialog"]')
  if (el === null || el === undefined) throw new Error('编辑窗不在场')
  return el as HTMLElement
}

function fieldInput(label: string): HTMLInputElement {
  for (const lab of Array.from(dialogEl().querySelectorAll('label'))) {
    if (lab.textContent?.includes(label)) return lab.querySelector('input') as HTMLInputElement
  }
  throw new Error(`字段缺失：${label}`)
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function clickButton(text: string): Promise<void> {
  const btn = [...(host?.querySelectorAll('button') ?? [])].find((b) => b.textContent === text)
  if (btn === undefined) throw new Error(`按钮缺失：${text}`)
  await act(async () => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await Promise.resolve()
  })
}

const drawerTitle = (): string | null => host?.querySelector('.lib-dr-title')?.textContent ?? null

beforeEach(() => {
  vi.clearAllMocks()
  resetEnv()
  wireLibraryStubs()
  foldersChangedCbs.length = 0
  lineageChangedCbs.length = 0
  stubApi.folders.list.mockResolvedValue({ ok: true, data: FOLDERS })
  stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  useLibraryStore.setState(useLibraryStore.getInitialState())
  // [T6.1 局部夹具] 显式安装已核实主图夹（生产换装单点 installActiveContext）：
  // C.folderId 与种子行（papers.folder_id 缺省 '__main__'）及 QUERY 消费链同夹，
  // load 出站门放行——onMutated→load 的 list/detail 扣交付与乱序合约原样保留
  useLibraryStore.getState().installActiveContext(
    makeFolderContext({ workspaceId: 'ws-meta', generation: 'gen-meta', folderId: '__main__', folderEpoch: 0 })
  )
})

afterEach(async () => {
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('F-STRUCTGATE-01 ② 事件消费接线', () => {
  it('一对 F 事件仅引起一次 detail 重取（与本地 onSaved 分开计）；不订 lineage.changed', async () => {
    seedPaper()
    await mountPanel(PID)
    expect(env.capturedReads).toEqual(['题A'])
    expect(lineageChangedCbs, '面板不订 lineage.changed（只沿 catalog 的 folders.changed 单订阅）').toEqual([])
    const before = detailCalls()
    fireFoldersChanged()
    await settle()
    expect(detailCalls() - before, '一对事件恰一次 detail 重取').toBe(1)
    expect(drawerTitle()).toBe('题A')
  })

  it('空选与换篇成对退订：零 detail IPC；重挂选篇恢复消费', async () => {
    seedPaper()
    await mountPanel(PID)
    await renderTree(null)
    const afterNull = detailCalls()
    fireFoldersChanged()
    await settle()
    expect(detailCalls() - afterNull, '空选零 detail IPC').toBe(0)
    await renderTree(PID)
    const afterRemount = detailCalls()
    fireFoldersChanged()
    await settle()
    expect(detailCalls() - afterRemount, '重挂选篇恢复消费').toBe(1)
  })
})

describe('F-STRUCTGATE-01 ② 同篇乱序与开窗基线', () => {
  it('A 扣交付/B 落定/晚 A 释放：两面最新 B，原编辑框与草稿 D 存活，库无 D 自动写', async () => {
    seedPaper()
    await mountPanel(PID)
    await clickButton('编辑元数据')
    env.holdNext = 2 // A 写后的 list+detail 交付扣住（读已从库捕获 A 后的终值）
    await act(async () => {
      await env.svc!.updateMeta({ paperId: PID, patch: { title: '题B1' } })
    })
    await settle()
    expect(env.capturedReads, 'A 的 detail 读已捕获 A 后题名').toContain('题B1')
    expect(env.held.length, 'A 的 list+detail 交付在扣').toBe(2)
    typeInto(fieldInput('期刊/会议'), 'D刊')
    await act(async () => {
      await env.svc!.updateMeta({ paperId: PID, patch: { title: '题B2' } })
    })
    await settle()
    // B 落定：列表行与抽屉标题均为最新 B（编辑窗仍在=基线 key 不随重读重挂）
    expect(host?.querySelectorAll('.lib-r-title').length).toBe(1)
    expect(host?.querySelector('.lib-r-title')?.textContent).toBe('题B2')
    expect(drawerTitle()).toBe('题B2')
    expect(host?.querySelector('[role="dialog"]')).not.toBeNull()
    expect(fieldInput('期刊/会议').value, '草稿 D 不因 B 到达消失').toBe('D刊')
    expect(fieldInput('标题').value, '表单仍锚开窗基线').toBe('题A')
    expect(dbRow(), '库中只有已提交的 B，无 D 自动写').toMatchObject({ title: '题B2', venue: '原刊' })
    // 晚 A 释放：useAsync 序号+loadSeq 生产守卫裁决旧读——两面维持 B
    await act(async () => {
      for (const release of [...env.held]) release()
    })
    await settle()
    expect(host?.querySelector('.lib-r-title')?.textContent).toBe('题B2')
    expect(drawerTitle(), '晚 A 不回写').toBe('题B2')
    expect(fieldInput('期刊/会议').value).toBe('D刊')
  })

  it('显式保存：仅一次 updateMeta 且 patch 精确 {venue}，外部改题保留；收尾后基线释放', async () => {
    seedPaper()
    await mountPanel(PID)
    await clickButton('编辑元数据')
    typeInto(fieldInput('期刊/会议'), 'D刊')
    await act(async () => {
      await env.svc!.updateMeta({ paperId: PID, patch: { title: '题B' } })
    })
    await settle()
    expect(drawerTitle()).toBe('题B')
    await clickButton('保存')
    await settle()
    expect(updateCalls(), '显式保存恰一次 IPC').toHaveLength(1)
    expect(updateCalls()[0]?.[0]).toEqual({ paperId: PID, patch: { venue: 'D刊' } })
    expect(dbRow(), '库回读：期刊 D、题名仍为 B（旧基线不回写题名）').toMatchObject({ title: '题B', venue: 'D刊' })
    expect(host?.querySelector('[role="dialog"]'), '保存后弹窗关').toBeNull()
    expect(drawerTitle()).toBe('题B')
    // 收尾后重开：取当前权威详情（venue=D刊），不复用旧基线
    await clickButton('编辑元数据')
    expect(fieldInput('期刊/会议').value).toBe('D刊')
    expect(fieldInput('标题').value).toBe('题B')
  })

  it('取消：零 updateMeta 零库写；重开取当前详情不复用旧基线', async () => {
    seedPaper()
    await mountPanel(PID)
    await clickButton('编辑元数据')
    typeInto(fieldInput('期刊/会议'), 'X刊')
    await clickButton('取消')
    await settle()
    expect(updateCalls(), '取消零 IPC').toHaveLength(0)
    expect(dbRow()).toMatchObject({ title: '题A', venue: '原刊' })
    expect(host?.querySelector('[role="dialog"]')).toBeNull()
    await clickButton('编辑元数据')
    expect(fieldInput('期刊/会议').value, '重开取当前详情（草稿 X 不复用）').toBe('原刊')
  })
})
