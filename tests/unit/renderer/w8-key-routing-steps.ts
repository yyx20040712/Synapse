/**
 * [W8/S1 测试夹具·补] 计数句柄与按键步（w8-history-key-routing.test.tsx 压缩
 * ≤270 的拆件面）：counters() 固定基线并回取三路增量；press()=真实 keydown＋
 * 落定 fire-and-forget 异步链；editableTargets() 构造 editable 家族四目标。
 */
import { reverseSubmits, startCount, snapshotCount, submitCount, pressKey, settle, type SubmitRecord } from './w8-key-routing-fixture'

/** 捕获三路基线并回取增量/末笔逆向（每用例按压前捕获——零值断言仍是真实事件后取数）。 */
export function counters() {
  const subs = submitCount()
  const snaps = snapshotCount()
  const starts = startCount()
  return {
    submitDelta: (): number => submitCount() - subs,
    snapshotDelta: (): number => snapshotCount() - snaps,
    startDelta: (): number => startCount() - starts,
    reverse: (): SubmitRecord | undefined => reverseSubmits().at(-1)
  }
}

/** 真实 keydown＋落定（handler 为 fire-and-forget——桥桩微任务经一个宏任务排空）。 */
export async function press(target: EventTarget, init: KeyboardEventInit): Promise<KeyboardEvent> {
  const ev = pressKey(target, init)
  await settle()
  return ev
}

/** editable 家族四目标：input／textarea／contenteditable 宿主／继承子项（jsdom
 *  不继承 isContentEditable——defineProperty 模拟 Chromium 语义）。 */
export function editableTargets(): { targets: HTMLElement[]; cleanup(): void } {
  const input = document.createElement('input'); document.body.appendChild(input)
  const ta = document.createElement('textarea'); document.body.appendChild(ta)
  const rich = document.createElement('div'); rich.setAttribute('contenteditable', 'true'); document.body.appendChild(rich)
  const child = document.createElement('span'); rich.appendChild(child)
  Object.defineProperty(child, 'isContentEditable', { value: true })
  const targets = [input, ta, rich, child]
  return { targets, cleanup: () => targets.forEach((t) => { if (t.parentElement !== null) t.remove() }) }
}
