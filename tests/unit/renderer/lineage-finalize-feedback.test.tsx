// @vitest-environment jsdom
import { act, Profiler } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { api, FOLDER, graphPayload, setupEdgeScope, show, snap, teardownEdgeScope } from './w9-edge-scope-fixture'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { bindGraphFolderBridge, verifyGraphFolder } from './lineage-folder-bridge'
import { ViewHost } from '../../../src/renderer/app/ViewHost'
import { resetTopicFinalizeCoordinatorForTests, topicFinalizeBusy } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { getTopicFinalizeView, resetTopicFinalizeViewForTests, setTopicFinalizeView } from '../../../src/renderer/app/topic-finalize/result-store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { writeFailure } from '../../../src/renderer/features/lineage/lineage-write-failure'

const folder = { id: FOLDER, name: '主图', position: 0, paperCount: 0 }
makeApiStub({ folders: { list: vi.fn(async () => ({ ok: true, data: [folder] })) } })
stubApiEvents({ onFoldersChanged: () => () => undefined })

afterEach(() => {
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  teardownEdgeScope()
})

it('图页成功全文只占上沿夹状态，改稿当帧撤下；定稿拒绝和写入告警仍分别可见', async () => {
  await setupEdgeScope()
  show()
  api.lineage.graph.mockResolvedValue({ ok: true, data: graphPayload() })
  bindGraphFolderBridge({ folders: [FOLDER], folderId: FOLDER, generation: snap().currentGeneration })
  await verifyGraphFolder(FOLDER)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const result = '[data-testid="lineage-finalize-result"]'
  const count = () => host.querySelectorAll(result).length
  // 在提交时采样，不让清理旧回执的 effect 掩盖新稿还显示成功的一帧。
  const frames: number[] = []
  const observe = () => {
    if (host.querySelector('.workspace-folder-state')?.textContent === '未定稿') frames.push(count())
  }
  try {
    await act(async () => root.render(
      <Profiler id="graph" onRender={observe}>
        <ViewHost view="lineage" changeView={() => undefined} guideHidden={false} quitDirty={false} />
      </Profiler>
    ))
    expect(count()).toBe(0)
    // [RW4/V08h] 初空原生禁用：点击前经真实入口造普通写在途工作（moveNode 入队+U），
    // 主钮可用、点击才达定稿协调器；成功收口清队列与 U，回执断言不受影响。
    const card = useLineageStore.getState().nodes.find((n) => n.id === 'n-a')
    if (card === undefined) throw new Error('造工作前提失败：图卡 n-a 不在场')
    api.lineage.patchNode.mockResolvedValue({ ok: true, data: { ...card, x: 2, y: 3 } })
    act(() => {
      useLineageStore.getState().moveNode('n-a', 2, 3)
    })
    expect(useLineageStore.getState().queue, '前提生效：普通写在途').toHaveLength(1)
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')!.click())
    expect(topicFinalizeBusy()).toBe(true)
    expect(count()).toBe(0)
    await act(async () => { await vi.waitFor(() => expect(topicFinalizeBusy()).toBe(false)) })
    expect(getTopicFinalizeView().kind).toBe('success')
    expect(count()).toBe(1)
    expect(host.querySelector(`.workspace-progress ${result}`)?.textContent).toBe('当前文件夹已定稿（撤销和重做已清空）')
    frames.length = 0
    act(() => lineageRegistry.update(FOLDER, { savedOutsideHistory: true }))
    expect(frames[0]).toBe(0)
    expect(count()).toBe(0)
    act(() => {
      lineageRegistry.update(FOLDER, writeFailure('目标已变化', 'history-undo'))
      setTopicFinalizeView({ kind: 'failed', message: '当前文件夹未定稿：保存失败' })
    })
    expect(count()).toBe(1)
    expect(host.querySelector(`.lg-toolbar-shell ${result}`)?.textContent).toBe('当前文件夹未定稿：保存失败')
    expect(host.querySelector('[data-testid="lineage-save-error"]')?.textContent).toContain('目标已变化')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
