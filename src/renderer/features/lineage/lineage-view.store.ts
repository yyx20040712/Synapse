// b3: P7-H
/**
 * [F-LGRAPH-01①U3 / UI02] 脉络图工具、聚焦集与导航状态。线型不独占画布。
 * focusSet 按加入顺序记录当前图的标记，不代表选中。切图由 lineage-session-registry
 * 挂起、恢复并按现存节点剪枝（[B4 L2 §2.3、B5 §5]）；不写磁盘。
 * [F-UIRES-03 C1] tool、色板归属 paletteFor 与实虚线各自的颜色独立。
 * [F-VISFB-66 裁定 2] 起终点只在单次手势内有效，不随工具保存。
 *
 * ── 迁移（C1 状态机——设计稿 v1.9 §2 C1）──
 * - select+点 kind 图标→draw-X 且 paletteFor 归 null（切换线型即收板——
 *   delta-W5 防「选虚线时残留实线色板」错位态）；draw-X+点另一 kind 图标→
 *   draw-Y 且 paletteFor 归 null；draw-X+再点同图标=无操作〔N9 非双击退出〕。
 * - 任意 tool+点 kind K 展开钮→paletteFor=K（toggle：再点同钮→null）。
 * - paletteFor=K+点色行→paletteFor=null+写 currentLineColor[K]（per-kind
 *   独立互不影响——INV-108；localStorage 双键持久化，读写钳回色板值域）。
 * - [UI02] draw-X 是下一笔线型，不代表正在拖线。Esc 按 use-lineage-esc
 *   分层：INPUT/IME 与对话框、菜单先处理；在手手势自行取消（R19），
 *   其余依次收色板、选线、选卡，不复位样式。选卡不改聚焦，专用按钮切换标记，清空只影响当前图。
 * - [B5 §2.2 #2/#5] 同图重挂仅收色板，保留所选线型与聚焦集。切图另由 setFolder 复位工具。
 * - [B5 §2.2 #25/#26、INV-177] 切换课题成功清空集合、复位工具，保留导航宽度、线色与缩放；
 *   失败保留旧态。图的写队列与保存状态由 lineage.store 持有，不随工具操作改变（P-2）。
 *
 * 本件=renderer 本地 UI 态（非数据域：零 IPC——与 lineage.store 数据单源
 * 分工；「禁双取」约=window.api.lineage.graph 数据面，本件不涉）。
 */
import { create } from 'zustand'
import { LINE_TYPE_COLORS, type LineTypeColorPair } from '@shared/models/lineage'

/** [F-LGRAPH-01②U2] 编辑工具态（§3.3——select=小手选择/draw-*=画线 armed） */
export type LineageTool = 'select' | 'draw-solid' | 'draw-dashed'

/** [F-UIRES-03 C1] 线型 kind（实/虚——paletteFor 归属维+per-kind 色键） */
export type LineTypeKind = 'solid' | 'dashed'

/** [F-UIRES-03 C1] per-kind 色持久化键前缀（B4 裁定冒号键形——synapse:
 *  splitpane/synapse:sidebar 仓惯例先例；完整键=前缀+kind） */
const COLOR_STORAGE_PREFIX = 'synapse:linetype:color:'

/** 读写钳制：值须在色板值域内，非法/缺省回落 LINE_TYPE_COLORS[0]（同 kind 缺省） */
function clampPaletteColor(value: string | null): string {
  return value !== null && (LINE_TYPE_COLORS as readonly string[]).includes(value)
    ? value
    : LINE_TYPE_COLORS[0]
}

/** 读面：localStorage 双键→per-kind 对（disabled/异常=缺省回落——容错不炸） */
function loadStoredColorPair(): LineTypeColorPair {
  let solid: string | null = null
  let dashed: string | null = null
  try {
    solid = window.localStorage.getItem(`${COLOR_STORAGE_PREFIX}solid`)
    dashed = window.localStorage.getItem(`${COLOR_STORAGE_PREFIX}dashed`)
  } catch {
    // localStorage 不可用（隐私态等）=缺省回落
  }
  return { solid: clampPaletteColor(solid), dashed: clampPaletteColor(dashed) }
}

/** 写面：单键持久化（选色行消费——钳制后值恒在域内） */
function storeColor(kind: LineTypeKind, color: string): void {
  try {
    window.localStorage.setItem(`${COLOR_STORAGE_PREFIX}${kind}`, color)
  } catch {
    // 写失败=会话内仍生效（下次启动回落缺省——可接受）
  }
}

export interface LineageViewStore {
  /** 当前图的聚焦卡集，按加入顺序排列。 */
  focusSet: string[]
  navCollapsed: boolean
  navWidth: number
  /** 导航窗格→画布滚动定位信号（nonce 递增=同 key 重复点击也触发） */
  navScrollTarget: { key: string; nonce: number } | null
  /** 画布→导航窗格当前视口所在月（accent 指示条数据源；Timeline 滚动上报） */
  activeFrameKey: string | null
  /** [F-UIRES-03 C1] 编辑工具态（点图标=进 draw-X；draw-X 再点同图标=no-op〔N9〕） */
  tool: LineageTool
  /** [F-UIRES-03 C1] per-kind 当前线色（INV-108 线色双值：solid/dashed 独立
   *  互不影响——6 色板值域；localStorage 双键持久化） */
  currentLineColor: LineTypeColorPair
  /** [F-UIRES-03 C1] 色板挂载归属维（null=收起；solid/dashed=挂对应展开钮
   *  锚槽——列表渲染单例随迁） */
  paletteFor: LineTypeKind | null
  /** [②U7] 画布缩放系数（P-4：50%–200% 步进 10%——transform scale 作用于
   *  内容层内容坐标不变；缺省 1=无变换） */
  zoom: number
  /** [②U7] 步进缩放（+1/-1=放大/缩小一档；钳 0.5–2） */
  zoomStep(dir: 1 | -1): void
  /** [②U7/T9] 复位 100%（缩放角标单动作） */
  resetZoom(): void
  /** [F-UIRES-03 C1] 图标本体点击：进/切 draw-X 且 paletteFor 归 null（切换线型
   *  即收板——delta-W5）；draw-X 再点同图标=无操作〔N9——小手钮取消线型选择〕 */
  toggleLineTool(kind: LineTypeKind): void
  /** [F-UIRES-03 C1] 展开钮点击：paletteFor toggle（同钮→null；异钮→随迁） */
  togglePalette(kind: LineTypeKind): void
  /** [F-UIRES-03 C1] 点外部收板（该次点击不吞——事件正常路由；tool 不动） */
  closePalette(): void
  /** [F-UIRES-03 C1] 选色行：写 currentLineColor[kind]（per-kind）+paletteFor
   *  归 null+localStorage 持久化 */
  pickLineColor(kind: LineTypeKind, color: string): void
  /** [UI02] 只在色板打开时消费 Esc；其余层归页面和手势会话。 */
  escapeStep(): boolean
  /** [②U2] 工具态中止（切图/进入 select——画线中止无残留） */
  resetTool(): void
  /** [F-LGRAPH-01②A1、B5 §2.2 #5] 页面重挂只收起色板。 */
  resetForMount(): void
  /** [B5 §2.2 #26] 仅在课题切换成功后调用，区别于同图重挂。 */
  resetForWorkspace(): void
  /** [UI02] 专用按钮切换所选卡的聚焦标记。 */
  toggleFocus(nodeId: string): void
  /** [W8/S4/R13] 历史定位聚焦置位：幂等 add（不 toggle 掉、不清其他用户聚焦——
   *  双置位之一；不将已聚焦的卡反选） */
  addHistoryFocus(nodeId: string): void
  /** 显式清空当前图的聚焦集（其他图驻留） */
  clearFocus(): void
  setNavCollapsed(collapsed: boolean): void
  /** 钳 160–320（P-17 边界——越界回落边界值） */
  setNavWidth(width: number): void
  /** 时间线索引点击（画布滚动定位——Timeline 消费） */
  requestFrameScroll(frameKey: string): void
  /** [回炉 R11] 定位消费方清空（不驻留——Timeline 定位 effect 调用） */
  clearNavScrollTarget(): void
  setActiveFrameKey(frameKey: string | null): void
}

/** P-17 导航窗格宽域（消费面=setNavWidth 钳制+nav-pane-prefs 写时钳——单源） */
export const NAV_WIDTH_MIN = 160
export const NAV_WIDTH_MAX = 320
export const NAV_WIDTH_DEFAULT = 208

export const useLineageViewStore = create<LineageViewStore>()((set, get) => ({
  focusSet: [],
  navCollapsed: false,
  navWidth: NAV_WIDTH_DEFAULT,
  navScrollTarget: null,
  activeFrameKey: null,
  tool: 'select', // [②U2] 缺省小手选择
  currentLineColor: loadStoredColorPair(), // [F-UIRES-03 C1] per-kind（读面钳制）
  paletteFor: null,
  zoom: 1, // [②U7] 100%=无变换

  zoomStep(dir) {
    // [②U7/P-4] 步进 10%（0.1 浮点累加误差→按档位取整：Math.round(z*10)±1；
    // 钳域 5–20 档=50%–200%）
    const step = Math.round(get().zoom * 10) + dir
    set({ zoom: Math.max(5, Math.min(20, step)) / 10 })
  },

  resetZoom() {
    set({ zoom: 1 })
  },

  toggleLineTool(kind) {
    // [F-UIRES-03 C1] draw-X 再点同图标=无操作〔N9——非双击退出〕
    if (get().tool === (kind === 'solid' ? 'draw-solid' : 'draw-dashed')) return
    // 切换线型时收板，避免保留上一线型的色板（delta-W5）
    set({ tool: kind === 'solid' ? 'draw-solid' : 'draw-dashed', paletteFor: null })
  },

  togglePalette(kind) {
    set({ paletteFor: get().paletteFor === kind ? null : kind })
  },

  closePalette() {
    set({ paletteFor: null }) // tool 不动（点外部收板=伴随效果）
  },

  pickLineColor(kind, color) {
    const safe = clampPaletteColor(color) // 钳回色板值域（防御面）
    storeColor(kind, safe)
    set({ currentLineColor: { ...get().currentLineColor, [kind]: safe }, paletteFor: null })
  },

  escapeStep() {
    if (get().paletteFor === null) return false
    get().closePalette()
    return true
  },

  resetTool() {
    set({ tool: 'select', paletteFor: null })
  },

  resetForMount() {
    // [B5 §2.2 #5] 集合剪枝在 registry 的活动投影同步口，不随页面重挂复位。
    set({ paletteFor: null })
  },

  resetForWorkspace() {
    set({ focusSet: [], tool: 'select', paletteFor: null })
  },

  toggleFocus(nodeId) {
    const cur = get().focusSet
    set({ focusSet: cur.includes(nodeId) ? cur.filter((id) => id !== nodeId) : [...cur, nodeId] })
  },

  addHistoryFocus(nodeId) {
    if (get().focusSet.includes(nodeId)) return // 幂等：重复定位不反选/不去重他人
    set({ focusSet: [...get().focusSet, nodeId] })
  },

  clearFocus() {
    set({ focusSet: [] })
  },

  setNavCollapsed(collapsed) {
    set({ navCollapsed: collapsed })
  },

  setNavWidth(width) {
    set({ navWidth: Math.min(NAV_WIDTH_MAX, Math.max(NAV_WIDTH_MIN, width)) })
  },

  requestFrameScroll(frameKey) {
    const prev = get().navScrollTarget
    set({ navScrollTarget: { key: frameKey, nonce: (prev?.nonce ?? 0) + 1 } })
  },

  clearNavScrollTarget() {
    set({ navScrollTarget: null }) // [回炉 R11] 消费即清（重挂载不重播）
  },

  setActiveFrameKey(frameKey) {
    if (get().activeFrameKey !== frameKey) set({ activeFrameKey: frameKey })
  }
}))
