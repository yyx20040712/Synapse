// b3: P7-A
/**
 * [SR2-KEY-02] ReaderShortcuts —— 阅读器快捷键与滚轮缩放（工单：done / strong）
 *
 * ── 行为层 ──
 * - useReaderShortcuts(actions)：React hook，挂载时经 keymap 注册、卸载时成对注销
 *   （INV-14 首个消费实例：清理函数与注册同源）
 * - ctrl+c：当前有非 editable 目标的文本选区（window.selection）→
 *   navigator.clipboard.writeText（本地 API 不出网）并接管默认行为；无选区不写入；
 *   editable 目标由 keymap 避让（原生复制/粘贴透传）
 * - 滚动步键位映射表（F-03 迁移）：PageUp/PageDown、ArrowLeft/ArrowRight →
 *   prevPage/nextPage（语义=容器滚动一步：一屏−一行重叠≈视口高 90%——动作实现
 *   在消费方 ReaderPage 注入 scrollBy）；表驱动注册，键位语义迁移只改本表+动作注入
 * - 空格=下滚一屏（F-03 新增，满屏步长 spaceScroll；editable 避让=既有 keymap 层
 *   保障——textarea 内原生输入透传）；preventDefault 保留（语义=统一滚动步长，
 *   阻断原生滚动/翻页默认行为防双移动）
 * - ctrl+z：操作层撤销（actions.undo——reader.store.undo 协调链）；editable
 *   焦点由 keymap 避让（批注/总评 textarea 内为文本值层接管——B4-A R1 §10.3
 *   焦点分层：本表只服务非 editable 目标）。[W8/S1] 隔离档（课题历史键面启用）
 *   ctrl+z/ctrl+shift+z/ctrl+y 三键唯一拥有者=App keymap topic-history-global，
 *   本表不注册（B8 操作层由工具栏按钮直达，不回落）——复制/保存/滚动原样；
 *   常规档三键照旧。三处（本件/lineage/App）同进同退
 * - [B4-A R1] ctrl+y / ctrl+shift+z：操作层重做（actions.redo；隔离档同上让位）；
 *   ctrl+s：显式保存=tab 级 finalize（actions.save——非 editable 面；textarea
 *   内由编辑器/笔记面板局部接管同一定稿命令）
 * - ctrl+滚轮缩放：document wheel 监听（本模块统一持有，成对注销，passive:false
 *   以允许 preventDefault 阻止 Chromium 页面缩放）；ctrlKey 时 preventDefault 并调
 *   actions.zoomStep(±1)（deltaY<0=上滚放大）；无 ctrl 透传
 * - ctrl+v：不注册——keymap 的 editable 避让保证编辑框原生粘贴透传（规约记录：
 *   「不实现」即正确实现）
 * - 剪贴板写入失败（拒权/不可用）：动作型失败 toast（INV-02）——hook 即消费边界
 *
 * ── 接口层 ──
 * - export interface ReaderShortcutActions { prevPage(): void; nextPage(): void;
 *     zoomStep(dir: 1 | -1): void }
 * - export function useReaderShortcuts(actions: ReaderShortcutActions): void
 *
 * ── 架构层 ──
 * - 消费 src/renderer/shared/keymap；动作经参数注入（reader.store 的调用由消费方
 *   ReaderPage 组装：zoomStep 以 ReaderToolbar 导出的 ZOOM_STEP 单源计算，
 *   禁止复制第二份）；本模块不 import store——可测性
 * - 接缝声明：ReaderPage.tsx（Phase 3 阅读器组合根）装配本 hook 属本工单改动面
 *
 * ── 生命周期层 ──
 * - 页内高亮搜索快捷键（P7-E 预留点）已由 P7E-03 兑现：独立 keymap id
 *   'reader-search'（ctrl+f——useReaderSearch hook 内注册，经共享 keymap
 *   注册/注销成对；不经本绑定表，本表受锁测试面零改）；不做：鼠标手势
 *
 * ── 文化层 ──
 * - 剪贴板失败 toast 即动作型反馈；禁止静默吞错；禁止 any；文件 ≤200 行
 */
import { useEffect } from 'react'
import { registerKeymap, unregisterKeymap } from '../../../shared/keymap'
import { showToast } from '../../../shared/ui/Toast'
import { topicHistoryIsolationActive } from '../../../shared/history/topic-history-client'
import type { KeyBinding } from '../../../shared/keymap'

/** 本 hook 在 keymap 的注册 id（唯一来源，卸载成对注销） */
const KEYMAP_ID = 'reader-shortcuts'

/** 滚动步长比例（一屏−一行重叠≈视口高 90%，票面定值——F-03 键位迁移） */
export const SCROLL_STEP_RATIO = 0.9

/** 滚动步键位映射表（四键；语义=容器滚动一步，动作注入见 ReaderPage） */
const PAGE_KEYS: ReadonlyArray<{ key: string; dir: 'prev' | 'next' }> = [
  { key: 'PageDown', dir: 'next' },
  { key: 'ArrowRight', dir: 'next' },
  { key: 'PageUp', dir: 'prev' },
  { key: 'ArrowLeft', dir: 'prev' }
]

/** 复制当前非编辑选区；无选区不动作；clipboard 不可用（同步抛错）或写入拒绝
 *  均为动作型失败 toast（INV-02——hook 即消费边界） */
function copySelection(): void {
  const sel = window.getSelection()
  const text = sel === null ? '' : sel.toString()
  if (text === '') return
  try {
    void navigator.clipboard.writeText(text).catch(() => {
      showToast('复制到剪贴板失败')
    })
  } catch {
    showToast('复制到剪贴板失败')
  }
}

export interface ReaderShortcutActions {
  /** 滚动一步·上/下（一屏−一行重叠——F-03 迁移后语义，名保留接缝稳定） */
  prevPage(): void
  nextPage(): void
  /** 空格：下滚一屏（满屏步长——F-03 新增） */
  spaceScroll(): void
  zoomStep(dir: 1 | -1): void
  /** 操作层撤销（非 editable——keymap 避让 editable） */
  undo(): void
  /** 操作层重做（ctrl+y 与 ctrl+shift+z 同命令） */
  redo(): void
  /** 显式保存=当前 tab finalize（ctrl+s） */
  save(): void
}

export function useReaderShortcuts(actions: ReaderShortcutActions): void {
  const { prevPage, nextPage, spaceScroll, zoomStep, undo, redo, save } = actions
  useEffect(() => {
    // [W8/S1] 隔离档三键让位 App 唯一 keymap（global-history-shortcuts 头注）；
    // 档位会话内恒定——effect 内一次判档与 App 同口径。
    const topicHistoryKeys: readonly KeyBinding[] = topicHistoryIsolationActive()
      ? []
      : [
          { key: 'z', ctrl: true, preventDefault: true, handler: undo },
          { key: 'z', ctrl: true, shift: true, preventDefault: true, handler: redo },
          { key: 'y', ctrl: true, preventDefault: true, handler: redo }
        ]
    const bindings: readonly KeyBinding[] = [
      { key: 'c', ctrl: true, preventDefault: true, handler: copySelection },
      ...topicHistoryKeys,
      { key: 's', ctrl: true, preventDefault: true, handler: save },
      // 滚动步键 preventDefault：阻断原生滚动/空格翻页默认行为——统一滚动步长
      // 由动作面执行（F-03 语义迁移：步长常量 SCROLL_STEP_RATIO 单源）
      ...PAGE_KEYS.map(
        (p): KeyBinding => ({
          key: p.key,
          preventDefault: true,
          handler: () => (p.dir === 'prev' ? prevPage() : nextPage())
        })
      ),
      { key: ' ', preventDefault: true, handler: spaceScroll }
    ]
    registerKeymap(KEYMAP_ID, bindings)

    const onWheel = (ev: WheelEvent): void => {
      if (!ev.ctrlKey) return
      // 阻断 Chromium 页面缩放（对 ctrl+wheel 手势本身仍阻断，包括 deltaY=0）
      ev.preventDefault()
      if (ev.deltaY === 0) return
      zoomStep(ev.deltaY < 0 ? 1 : -1)
    }
    // passive:false——Chromium 对 document 级 wheel 默认 passive，必须显式关闭才能 preventDefault
    document.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      unregisterKeymap(KEYMAP_ID)
      document.removeEventListener('wheel', onWheel)
    }
  }, [prevPage, nextPage, spaceScroll, zoomStep, undo, redo, save])
}
