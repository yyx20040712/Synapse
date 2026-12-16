/**
 * 测试基建：SelectionLayer 创建链真桥世界单源（[W12-E2 02b]——创建唯一路由=
 * topic 正向后，selection 族各件的共用世界件；world 件先例=w4-isolation-fixture
 * /reader-undo-real-world）。
 *
 * 提供：真实 coordinator＋reader adapter＋七方法桥＋tab 实例（setupTopicWorld 一口）
 * ＋桥 submit 观测包装（annotation-create 的 forward.input 冻结载荷捕获——「落库
 * 参数」观察点单源）。api.reader.saveAnnotation 由各件自持零调用哨兵（本件不触）。
 * 收口=down()（store 清位＋teardownW4IsolationFixture——db 关闭/桥删除/后端回 off）。
 */
import { makeTab } from './factories'
import { seedPaper } from './lineage-history-db'
import { setupTopicWorld, teardownW4IsolationFixture, db } from './w4-isolation-fixture'
import { useReaderStore } from '../../src/renderer/features/reader/state/reader.store'

export interface SelCreateInput {
  page?: number
  rects?: Array<{ page?: number; x?: number; y?: number; w?: number; h?: number }>
  quoteText?: string
  prefixText?: string
  suffixText?: string
  startOffset?: number
  endOffset?: number
  color?: string
  kind?: string
}

export interface SelectionTopicWorld {
  /** 提交单元 forward.input 捕获（到达序——「落库参数」断言单源） */
  createInputs: SelCreateInput[]
  /** topic 到达请求号数（「保存恰一」计数锚） */
  submitCount(): number
}

/** 一口装世界；down() 收口（afterEach 配对） */
export function setupSelectionTopicWorld(paperId = 'p-1', tabInstance = 'tab-sel'): SelectionTopicWorld {
  const createInputs: SelCreateInput[] = []
  setupTopicWorld()
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { instanceId: tabInstance }) },
    order: [paperId],
    activeId: paperId
  })
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { input?: SelCreateInput } } }).unit
    if (unit?.command === 'annotation-create') createInputs.push(unit.forward?.input ?? {})
    return real(req)
  }
  return {
    createInputs,
    submitCount: () => createInputs.length
  }
}

/** afterEach 收口（配对 setupSelectionTopicWorld——防世界跨用例泄漏） */
export function teardownSelectionTopicWorld(): void {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  teardownW4IsolationFixture()
}
