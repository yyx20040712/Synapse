// @vitest-environment jsdom
/**
 * [F-VISFB-15 回炉 R6] runQuitFlush×busy 链路（自 quit-flush.test.ts 拆出——
 * 02b 观察点迁移使母件超行数上限，拆件先例=close-tab-flush-r1 自 flush 拆出）。
 * 锁链：手动保存在途→②步句柄 flush 撞 busy→等待 settle→复判→真实写→
 * stillDirty 真实终态（失败格=true 必含；成功格=false——失败写后编辑器 failed
 * 态卸载入册，afterEach 卸载后 discard 显式回收防跨用例泄漏）。
 * [W12-E2 02b] 手动保存物理写=annotation-comment-save topic 提交（真实弹层
 * 挂载+门控世界；api.reader.updateAnnotation 作旧正向零调用哨兵）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { makeApiStub } from '../../utils/api-client-mock'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const mocks = vi.hoisted(() => ({
  annoWrite: vi.fn(async () => ({ ok: true as const, data: null }))
}))
makeApiStub({
  reader: { updateAnnotation: mocks.annoWrite }
})

import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import {
  discardAnnotationDraft,
  fireAllDraftFlushes
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  repos,
  insertAnnotation,
  seedStoreRow,
  type W4IsolationKnobs,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'

/** 微任务排空（async 链逐跳——本面链深 ≤12） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

/** 首发提交门控旋钮世界（手动保存在途=首发 topic 提交扣住；release 由夹具注入）
 *  ——与母件同构（拆件自持，避免跨文件模块态耦合） */
function setupGateWorld(): W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[]; releaseFirst(): void } {
  const submitCallsArr: number[] = []
  const submitCommandsArr: string[] = []
  let gate: W4SubmitGate | null = null
  const knobs = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: (): W4SubmitGate | null => {
      if (submitCallsArr.length !== 1 || gate !== null) return null
      gate = { requestId: submitCallsArr[0] ?? 0, release: () => undefined, armed: false }
      return gate
    },
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr,
    releaseFirst: () => { gate?.release(); gate = null }
  }
  setupW4IsolationFixture(knobs)
  return knobs
}

/**
 * [F-VISFB-15 回炉 R6] runQuitFlush×busy 链路（真实 AnnotationPopups 挂载——
 * createElement 形（.ts 件禁 JSX）；静 props 消费形，写链无需 busy 重渲染）。
 * 锁链：手动保存在途→②步句柄 flush 撞 busy→等待 settle→复判→真实写→
 * stillDirty 真实终态（失败格=true 必含；成功格=false——失败写后编辑器 failed
 * 态卸载入册，afterEach 卸载后 discard 显式回收防跨用例泄漏）。
 */
afterEach(() => {
  teardownW4IsolationFixture()
})

describe('quit-flush × busy —— ②步等待 settle 后真实终态（F-VISFB-15 回炉 R6）', () => {
  const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
  let root: Root | null = null
  let host: HTMLDivElement | null = null
  const mountedIds: string[] = []
  /** R6 门控世界（手动保存在途=首发 topic 提交扣住） */
  let gate: ReturnType<typeof setupGateWorld>

  afterEach(() => {
    act(() => {
      root?.unmount()
    })
    host?.remove()
    root = null
    host = null
    // 卸载后回收（failed 态卸载入册面——R1 注册先于本 discard 完成）
    for (const id of mountedIds.splice(0)) {
      discardAnnotationDraft(id)
    }
  })

  /** 挂载真实弹层+<1.5s 窗内值输入（un-attempted 形）+手动保存在途
   *  [B4-A R1 迁移·async 调用] 手动保存经 per-tab lane 入链——02b 起物理写=
   *  annotation-comment-save topic 提交（首笔扣住=在途） */
  async function mountEditorBusySave(anno: Annotation): Promise<void> {
    ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    mountedIds.push(anno.id)
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root!.render(
        createElement(AnnotationPopups, {
          menu: null,
          editing: { annotation: anno, rect: RECT },
          busy: false,
          setMenu: vi.fn(),
          setEditing: vi.fn(),
          setBusy: vi.fn(),
          onChanged: vi.fn()
        })
      )
    })
    const ta = host.querySelector('textarea') as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(ta, 'quit 窗内值')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      fireAllDraftFlushes()
    })
    await drain()
  }

  it('[R6 失败格] 手动保存在途→②步等待 settle→真实写失败→stillDirty=true（真实终态）', async () => {
    gate = setupGateWorld()
    // 真实 DB 行＋store 行一致在场；手动写派发后、执行前真实删行——严格条件写
    // 按实读核账拒绝（HISTORY_MISSING；两次尝试均拒绝：手动首发＋收口句柄重试）
    const anno = insertAnnotation('基注')
    seedStoreRow(anno)
    await mountEditorBusySave(anno)
    expect(gate.submitCallsArr).toHaveLength(1)
    repos.annotations.delete(anno.id)
    let settled = false
    const quit = runQuitFlush().then((d) => {
      settled = true
      return d
    })
    await drain()
    // ②步等待 busy——未 settle 不返回（旧代码句柄乐观 'saved'→false=丢稿级面）
    expect(settled).toBe(false)
    gate.releaseFirst()
    const stillDirty = await quit
    expect(settled).toBe(true)
    // settle 复判：值未落库→真实写 #2（拒绝）→句柄 failed 终态→仍脏
    expect(gate.submitCallsArr).toHaveLength(2)
    expect(gate.submitCommandsArr.every((c) => c === 'annotation-comment-save')).toBe(true)
    expect(mocks.annoWrite).not.toHaveBeenCalled()
    expect(repos.annotations.findById(anno.id)).toBeNull()
    expect(stillDirty).toBe(true)
  })

  it('[R6 成功格] 手动保存同值成功→②步等待 settle→复判命中零冗余写→stillDirty=false', async () => {
    gate = setupGateWorld()
    // 真实 DB 行＋活动 tab 在场：手动成功回显落 store 现值——值复判双条件齐
    //（lastPersisted+store 共证）
    const anno = insertAnnotation('基注')
    seedStoreRow(anno)
    await mountEditorBusySave(anno)
    expect(gate.submitCallsArr).toHaveLength(1)
    const quit = runQuitFlush()
    await drain()
    gate.releaseFirst()
    const stillDirty = await quit
    // settle 复判：值+store 双命中→零冗余重写（恰 1 次）→真实终态 saved→净
    expect(gate.submitCallsArr).toHaveLength(1)
    expect(gate.submitCommandsArr).toContain('annotation-comment-save')
    expect(mocks.annoWrite).not.toHaveBeenCalled()
    expect(repos.annotations.findById(anno.id)?.comment).toBe('quit 窗内值')
    expect(stillDirty).toBe(false)
  })
})
