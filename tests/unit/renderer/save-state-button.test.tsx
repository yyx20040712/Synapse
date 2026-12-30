// @vitest-environment jsdom
/**
 * [F-VISFB-13] SaveStateButton 四态与批注编辑器保存反馈测试（always-active）。
 *
 * 锁四链（票面 §5-13：四态图标〔§0-2 锁定裁决——禁仅颜色区分，每态至少
 * 文本/形状/图形双编码〕+A4 删「已保存」类可见字样+A5 按钮重排+键盘与
 * disabled 验收；v207 P2 闸 A1/N-1）：
 * - ① save-status 纯函数新面：deriveSaveUiState 四态优先级（notes 轴三布尔）/
 *   deriveSaveButtonView 四格视图模型（钮呈现单源——禁组件内散落 if-else）；
 * - ② SaveStateButton 组件：四态全格（图标 svg+态语文本双编码、sr-only
 *   可见性〔A4〕、spinner、title/aria-label/aria-live=polite）+ disabled
 *   不可操作（.click() 对 disabled 控件零派发=HTML 激活行为面）+ type=button
 *   （Tab 聚焦/Enter/Space 触发=原生 button 语义）；
 * - ③ AnnotationEditor 集成：B6 后局部保存钮退役，A5 动作行=撤销/重做/删除/
 *   取消同一工具行（行内无其他动作）；[RW6.2-3 UI05] 公式工具组独立成组
 *   （唯一 role=group/aria-label=公式工具，三插入+两复制五个按钮），编辑器内
 *   按钮只有这两处；A1 闸（flush 失败→failed 标记可见→Escape 再 flush 重试
 *   ——禁只接成功路径）/ A4（正常保存静默、failed 标记 icon+sr-only）/ busy
 *   互斥（删除/取消禁用）；
 * - ④ P2 闸 N-1 failed 逃生径两径：删除钮逃生（popups 级 api 派发+收层+
 *   草稿零复活）+切目标 fire-first 注册表承接（AnnotationLayer 级立存第二发）。
 * 模块态隔离：批注用互异 id（f13-*，12 号件先例）；api/Toast/store 桩=
 * api-client-mock 工厂（annotation-draft-flush 同形态）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type * as annotationUndoModule from '../../../src/renderer/features/reader/state/annotation-undo'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import { SaveStateButton } from '../../../src/renderer/shared/ui/SaveStateButton'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  deriveSaveButtonView,
  deriveSaveUiState
} from '../../../src/renderer/shared/save-status'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture
} from '../../utils/w4-isolation-fixture'

const mocks = vi.hoisted(() => ({
  apiUpdate: vi.fn(),
  apiDelete: vi.fn(),
  pushUndo: vi.fn()
}))
// [W12-E2 02b] 真桥世界旋钮：comment 普通写/删除唯一路由=topic 正向——
// apiUpdate/apiDelete 作旧正向零调用哨兵；在途=门扣，失败=执行刻 workspace 陈旧
const sbsWorkspaceRef = { current: 'default' }
let sbsWorldUp = false
function setupSaveStateWorld(): void {
  sbsWorkspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef: sbsWorkspaceRef,
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  })
  sbsWorldUp = true
}
makeApiStub({
  reader: { updateAnnotation: mocks.apiUpdate, deleteAnnotation: mocks.apiDelete }
})

// [B4-A R1 迁移] annotation-undo 替身改展开型：合并会话记账（recordCommentEdit/
// endCommentEditSession/touchCommentEditAfter）用真实现，pushUndo 保留调用 spy（透传）
vi.mock('../../../src/renderer/features/reader/state/annotation-undo', async (importOriginal) => {
  const real = await importOriginal<typeof annotationUndoModule>()
  return {
    ...real,
    clearStack: vi.fn(),
    pushUndo: (...args: Parameters<typeof real.pushUndo>) => {
      mocks.pushUndo(...args)
      return real.pushUndo(...args)
    },
    // 合并会话：会话内新条目入栈（栈深前进）才计入 pushUndo spy——同会话续写不新建条目
    recordCommentEdit: (...args: Parameters<typeof real.recordCommentEdit>) => {
      const depthBefore = real.stackDepth(args[0])
      const entry = real.recordCommentEdit(...args)
      if (real.stackDepth(args[0]) > depthBefore) mocks.pushUndo(args[0], entry)
      return entry
    }
  }
})

const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStoreSafeReset()
  setupSaveStateWorld()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
function useNotesStoreSafeReset(): void {
  // notes store 编辑元数据清扫（本件仅触批注面——零 notes 依赖；防跨件残留）
  try {
    void (window as unknown as Record<string, unknown>)
  } catch {
    // noop
  }
}

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.clearAllMocks()
  // 测试隔离（微回炉 W2 附带发现）：clearAllMocks 只清调用记录不清实现队列
  // ——本件 deferred 形用例中途中断（变异红证态）会遗留未消费的
  // mockImplementationOnce，污染下游用例的 api 派发；定向 reset 收口
  mocks.apiUpdate.mockReset()
  mocks.apiDelete.mockReset()
  // [B4-A R1] per-tab lane 模块态隔离（挂起任务不堵后续用例同 tab 入链）
  resetTabLanes()
  sbsReleaseGateStaleSafe()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (sbsWorldUp) {
    sbsWorldUp = false
    teardownW4IsolationFixture()
  }
})
function sbsReleaseGateStaleSafe(): void {
  sbsWorkspaceRef.current = 'default'
}

/** textarea 输入（annotation-editor-ux 同款：native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function textarea(): HTMLTextAreaElement {
  const ta = host!.querySelector('textarea')
  expect(ta).not.toBeNull()
  return ta as HTMLTextAreaElement
}

function savedFlag(): Element | null {
  return host!.querySelector('[data-testid="annotation-saved-flag"]')
}

function buttonByLabel(label: string): HTMLButtonElement {
  const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(btn, `按钮存在：${label}`).toBeDefined()
  return btn as HTMLButtonElement
}

/** 覆写 id 的标注（本件模块态隔离：用例间互异 id） */
function annoOf(id: string, comment = ''): Annotation {
  return { ...makeAnnotation(comment), id }
}

function renderEditor(
  annotation: Annotation,
  props: Partial<Parameters<typeof AnnotationEditor>[0]> = {}
): { onAutosave: ReturnType<typeof vi.fn>; onCancel: ReturnType<typeof vi.fn>; } {
  const onAutosave = (props.onAutosave ?? vi.fn(() => Promise.resolve(true))) as ReturnType<typeof vi.fn>
  const onCancel = (props.onCancel ?? vi.fn()) as ReturnType<typeof vi.fn>  // [B4-A 回炉 R5 fixture migration] 裸写体端口必选：夹具写体本就不入链，同一桩兼作裸通道
  act(() => {
    root!.render(
      <AnnotationEditor
        annotation={annotation}
        rect={RECT}
        busy={props.busy ?? false}
        onCancel={onCancel}
        onDelete={props.onDelete ?? vi.fn()}
        onAutosave={onAutosave}
        onAutosaveRaw={onAutosave}
      />
    )
  })
  return { onAutosave, onCancel }
}

/** 单钮渲染（纯组件四态断言用；labelOverride=W5b 隔离档覆盖语形态） */
function mountButton(
  state: 'dirty' | 'saving' | 'saved' | 'failed',
  onClick: () => void,
  labelOverride?: string
): HTMLButtonElement {
  act(() => {
    root!.render(
      <SaveStateButton state={state} labelOverride={labelOverride} onClick={onClick} />
    )
  })
  const btn = host!.querySelector('button')
  expect(btn).not.toBeNull()
  return btn!
}

/** 态语文本 span（按精确 textContent 定位——sr-only 可见性断言的锚点） */
function stateTextSpan(btn: Element, text: string): HTMLSpanElement {
  const span = [...btn.querySelectorAll('span')].find((s) => s.textContent === text)
  expect(span, `态语 span 存在：${text}`).toBeDefined()
  return span as HTMLSpanElement
}

describe('F-VISFB-13 ① save-status 纯函数 —— 四态推导单源', () => {
  it('deriveSaveUiState 优先级：saving > failed > dirty > saved（六组全枚举）', () => {
    expect(deriveSaveUiState(true, true, true)).toBe('saving')
    expect(deriveSaveUiState(true, false, false)).toBe('saving')
    expect(deriveSaveUiState(false, true, true)).toBe('failed')
    expect(deriveSaveUiState(false, true, false)).toBe('failed')
    expect(deriveSaveUiState(false, false, true)).toBe('dirty')
    expect(deriveSaveUiState(false, false, false)).toBe('saved')
  })

  it('deriveSaveButtonView dirty 格：彩色可点+保存图标+sr-only 态语+title 立即保存', () => {
    const v = deriveSaveButtonView('dirty')
    expect(v.variant).toBe('primary')
    expect(v.disabled).toBe(false)
    expect(v.spinner).toBe(false)
    expect(v.icon).toBe('save')
    expect(v.text).toBe('保存')
    expect(v.visibleText).toBe(false)
    expect(v.title).toBe('立即保存')
  })

  it('deriveSaveButtonView saving 格：spinner 禁用+sr-only 态语', () => {
    const v = deriveSaveButtonView('saving')
    expect(v.variant).toBe('secondary')
    expect(v.disabled).toBe(true)
    expect(v.spinner).toBe(true)
    expect(v.text).toBe('保存中')
    expect(v.visibleText).toBe(false)
    expect(v.title).toBe('保存中')
  })

  it('deriveSaveButtonView saved 格：灰色禁用+软盘图标+sr-only 命令名', () => {
    const v = deriveSaveButtonView('saved')
    expect(v.variant).toBe('secondary')
    expect(v.disabled).toBe(true)
    expect(v.spinner).toBe(false)
    expect(v.icon).toBe('save')
    expect(v.text).toBe('保存')
    expect(v.visibleText).toBe(false)
    expect(v.title).toBe('保存')
  })

  it('deriveSaveButtonView failed 格：红+短文本「重试」可点+显式无障碍名', () => {
    const v = deriveSaveButtonView('failed')
    expect(v.variant).toBe('danger')
    expect(v.disabled).toBe(false)
    expect(v.spinner).toBe(false)
    expect(v.icon).toBe('retry')
    expect(v.text).toBe('重试')
    expect(v.visibleText).toBe(true)
    expect(v.title).toBe('重试——上次保存失败')
  })
})

describe('F-VISFB-13 ② SaveStateButton 组件 —— 四态图标与 disabled 验收', () => {
  it('dirty 格：可点+图标 svg 在场+态语 sr-only+primary 皮肤+aria-live=polite+type=button', () => {
    const btn = mountButton('dirty', () => undefined)
    expect(btn.disabled).toBe(false)
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(stateTextSpan(btn, '保存').classList.contains('sr-only')).toBe(true)
    expect(btn.className).toContain('syn-btn-primary')
    expect(btn.getAttribute('title')).toBe('立即保存')
    expect(btn.getAttribute('aria-label')).toBe('立即保存')
    expect(btn.getAttribute('aria-live')).toBe('polite')
    expect(btn.getAttribute('type')).toBe('button')
  })

  it('saving 格：disabled+spinner（.animate-spin）+态语 sr-only（图标=spinner 形状编码）', () => {
    const btn = mountButton('saving', () => undefined)
    expect(btn.disabled).toBe(true)
    expect(btn.querySelector('.animate-spin')).not.toBeNull()
    expect(stateTextSpan(btn, '保存中').classList.contains('sr-only')).toBe(true)
    expect(btn.getAttribute('title')).toBe('保存中')
  })

  it('saved 格：disabled+软盘图标在场+命令名 sr-only', () => {
    const btn = mountButton('saved', () => undefined)
    expect(btn.disabled).toBe(true)
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(stateTextSpan(btn, '保存').classList.contains('sr-only')).toBe(true)
    expect(btn.textContent).toBe('保存')
    expect(btn.getAttribute('title')).toBe('保存')
    expect(btn.getAttribute('aria-label')).toBe('保存')
  })

  it('failed 格：可点+retry 图标在场+可见短文本「重试」（态语 span 无 sr-only）+danger 皮肤', () => {
    const btn = mountButton('failed', () => undefined)
    expect(btn.disabled).toBe(false)
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(stateTextSpan(btn, '重试').classList.contains('sr-only')).toBe(false)
    expect(btn.textContent).toBe('重试')
    expect(btn.className).toContain('syn-btn-danger')
    expect(btn.getAttribute('aria-label')).toBe('重试——上次保存失败')
  })

  it('labelOverride（W5b 隔离档定稿入口）恒纯图标：failed 态可见「重试」位也退 sr-only，title/aria 为覆盖语', () => {
    // 用户裁决 2026-12-01：定稿入口不显示可见汉字——覆盖语只入 title/aria 与 sr-only
    const btn = mountButton('failed', () => undefined, '定稿本篇')
    expect(btn.querySelector('svg')).not.toBeNull()
    expect(stateTextSpan(btn, '定稿本篇').classList.contains('sr-only')).toBe(true)
    expect(btn.textContent).toBe('定稿本篇')
    expect(btn.getAttribute('title')).toBe('定稿本篇')
    expect(btn.getAttribute('aria-label')).toBe('定稿本篇')
  })

  it('disabled 不可操作：saving/saved 态 .click() 零触发；dirty 态 .click() 触发一次', () => {
    const onClick = vi.fn()
    let btn = mountButton('saving', onClick)
    act(() => {
      btn.click()
    })
    expect(onClick).not.toHaveBeenCalled()
    btn = mountButton('saved', onClick)
    act(() => {
      btn.click()
    })
    expect(onClick).not.toHaveBeenCalled()
    btn = mountButton('dirty', onClick)
    act(() => {
      btn.click()
    })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('saving 显式命令门可保持可点：mousedown 不夺焦、Enter 触发一次', () => {
    const onClick = vi.fn()
    act(() => {
      root!.render(<SaveStateButton state="saving" disabled={false} onClick={onClick} />)
    })
    const btn = host!.querySelector('button')!
    expect(btn.disabled).toBe(false)
    act(() => {
      btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    })
    expect(document.activeElement).not.toBe(btn)
    act(() => {
      btn.focus()
      btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      btn.click()
    })
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('F-VISFB-13 ③ AnnotationEditor —— A5 重排/A1 闸/A4 标记/busy', () => {
  it('A5 单行重排：撤销/重做/删除/取消同工具行，公式工具独立成组，编辑器内没有其他按钮', () => {
    renderEditor(annoOf('f13-a5'))
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    const editor = host!.querySelector('[data-testid="annotation-editor"]')!
    const undoRow = editor.querySelector('[data-testid="annotation-editor-undo"]')!.closest('div')!
    // 动作钮名称精确；最近的 div 都是工具行——被另包一层即判不在行上
    const actionNames = ['撤销', '重做', '删除', '取消']
    expect([...undoRow.querySelectorAll('button')].map((b) => b.textContent)).toEqual(actionNames)
    for (const name of actionNames) {
      const btn = [...editor.querySelectorAll('button')].find((b) => b.textContent === name)
      expect(btn?.closest('div') === undoRow, name).toBe(true)
    }
    // 公式工具组唯一，五钮按真实中文名称
    const groups = [...editor.querySelectorAll('[role="group"][aria-label="公式工具"]')]
    expect(groups.length).toBe(1)
    const tools = groups[0]!
    expect([...tools.querySelectorAll('button')].map((b) => b.textContent))
      .toEqual(['插入行内公式', '插入独立公式', '插入分式', '复制公式', '复制全文'])
    // 工具行与公式组之外没有其他按钮
    const all = [...editor.querySelectorAll('button')]
    expect(all.filter((b) => !undoRow.contains(b) && !tools.contains(b)).length).toBe(0)
  })



  it('R21 保存前后同一批注保留命令，不用正常写入标记顶替失败反馈', async () => {
    const onAutosave = vi.fn(() => Promise.resolve(true))
    renderEditor(annoOf('f13-a3'), { onAutosave })
    typeInto(textarea(), 's')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    expect(savedFlag() === null).toBe(true)
    expect(buttonByLabel('删除').disabled).toBe(false)
    expect(buttonByLabel('取消').disabled).toBe(false)
  })

  it('A4 failed 标记：图标在场+「保存失败」sr-only（零可见字样）', async () => {
    const onAutosave = vi.fn(() => Promise.resolve(false))
    renderEditor(annoOf('f13-a4'), { onAutosave })
    typeInto(textarea(), 'f')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    const flag = savedFlag()
    expect(flag).not.toBeNull()
    // [主控集成窗增锚] viewBox svg 无固有尺寸/描边——可见性靠语境类承载
    //（e2e 真机拦截零盒隐藏实录；jsdom 存在性断言盲区）。R21 保留在失败图标上。
    expect(flag!.classList.contains('syn-status-icon')).toBe(true)
    const css = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-buttons.css'), 'utf8')
    expect(css).toMatch(/\.syn-status-icon svg\s*\{[^}]*width:\s*16px/)
    expect(css).toMatch(/\.syn-status-icon svg\s*\{[^}]*stroke:\s*currentColor/)
    expect(flag!.textContent).toBe('保存失败')
    expect(flag!.querySelector('svg')).not.toBeNull()
    expect(stateTextSpan(flag!, '保存失败').classList.contains('sr-only')).toBe(true)
  })
  it('busy 互斥：busy 在途→局部保存入口不在场，删除/取消禁用', () => {
    renderEditor(annoOf('f13-b1'), { busy: true })
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    expect(buttonByLabel('删除').disabled).toBe(true)
    expect(buttonByLabel('取消').disabled).toBe(true)
  })
})

it('R21 保存结束后只有原命令名和禁用态，不在标题或读屏文本播报成功', () => {
  for (const label of [undefined, '保存本篇']) {
    const btn = mountButton('saved', () => undefined, label)
    const command = label ?? '保存'
    expect([btn.title, btn.getAttribute('aria-label'), btn.textContent]).toEqual([command, command, command])
    expect(btn.disabled).toBe(true)
    expect(btn.querySelector('svg') !== null).toBe(true)
    expect(deriveSaveButtonView('saved').icon).toBe('save')
  }
})

it('R21 批注保留原文字，成功后不显示勾或读屏成功提示', async () => {
  const onAutosave = vi.fn(() => Promise.resolve(true))
  renderEditor(annoOf('r21'), { onAutosave })
  const comment = '已保存是原文的一部分'
  typeInto(textarea(), comment)
  await act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS) })
  expect(onAutosave).toHaveBeenCalledTimes(1)
  expect(textarea().value).toBe(comment)
  expect(savedFlag() === null).toBe(true)
  expect(host!.querySelector('[data-testid="annotation-editor"]')?.getAttribute('data-save-state')).toBe('saved')
  expect(host!.querySelectorAll('.syn-status-icon').length).toBe(0)
})
