/**
 * [W11-T] W2 测试消费者迁移共用控件（e2e 侧；实控件/观察，非算法）。
 * 旧 `__synapseW2TopicHistory` 受控对象退役后，逆向一律走真实用户路径：
 * reader 工具栏真实钮（reader-toolbar-undo/redo）、非编辑区真实三键
 * （Control+z／Control+Shift+z／Control+y——global-history-shortcuts 唯一键面）、
 * 图页 lineage-undo/redo 真实钮。本件只封装定位器、真实按键与权威快照读数，
 * 不复制命令逻辑、不伪造回执；调用方保证按键前焦点不在 editable
 * （keymap 的 editable 避让是生产行为，不是本件职责）。
 */
import { expect, type Page } from '@playwright/test'

/** reader 工具栏撤销/重做真实钮（W11 片 U 起与键面同头——runGlobalHistorySurface）。 */
export const readerUndoButton = (win: Page): ReturnType<Page['getByTestId']> => win.getByTestId('reader-toolbar-undo')
export const readerRedoButton = (win: Page): ReturnType<Page['getByTestId']> => win.getByTestId('reader-toolbar-redo')

/** 图页撤销/重做真实钮（受控锚沿承 data-testid=lineage-undo/lineage-redo）。 */
export const lineageUndoButton = (win: Page): ReturnType<Page['getByTestId']> => win.getByTestId('lineage-undo')
export const lineageRedoButton = (win: Page): ReturnType<Page['getByTestId']> => win.getByTestId('lineage-redo')

/** 非编辑区真实撤销键（Control+z——keymap 唯一 undo 键位）。 */
export async function pressReaderUndoKey(win: Page): Promise<void> {
  await win.keyboard.press('Control+z')
}

/** 非编辑区真实重做键（Control+Shift+z）。 */
export async function pressReaderRedoKey(win: Page): Promise<void> {
  await win.keyboard.press('Control+Shift+z')
}

/** 非编辑区备用重做键（Control+y——与 Shift+z 同一入场槽）。 */
export async function pressReaderRedoAltKey(win: Page): Promise<void> {
  await win.keyboard.press('Control+y')
}

export interface TopicStackView {
  version: number
  /** past 侧单元命令序列（隔离桥 main 权威，非 renderer 投影）。 */
  past: string[]
  /** future 侧单元命令序列。 */
  future: string[]
}

/** 隔离桥权威快照读数（start→snapshot；调用面=各 spec 既有 topicStack 同形）。 */
export async function readTopicStack(win: Page): Promise<TopicStackView> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      version: snapshot.data.version,
      past: snapshot.data.past.map((unit) => unit.command),
      future: snapshot.data.future.map((unit) => unit.command)
    }
  })
}

/** 权威两侧计数轮询（IPC 事件异步到达——轮询至相等，不把 click 返回当业务结束）。 */
export async function expectStackCounts(
  win: Page,
  expected: { version?: number; past?: number; future?: number },
  timeout = 10_000
): Promise<void> {
  await expect.poll(async () => {
    const stack = await readTopicStack(win)
    return { version: stack.version, past: stack.past.length, future: stack.future.length }
  }, { timeout }).toMatchObject(expected)
}
