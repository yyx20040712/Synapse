// b3: P7-H
/**
 * [LG-03] LineageNodeMenu —— 节点右键菜单（Board 子组件，组件≤250 拆分预案）。
 *
 * 行为：fixed 定位于右键锚点；菜单首行=目标标识「卡「题名」● 命中」（②批
 * 右键反馈④——按下即高亮配套）；菜单项=删除父连线（有入边时呈现）/删除节
 * 点（[F-VISFB-66 裁定 2/3] 旧右键建边/换父两项目随目标选取链路与换父业务
 * 退役删除——W-09r2 写实：组件剩余=标题行+删除父连线（条件）+删除节点）。
 * [②U5] 「连接父文献…/管理人工连线…」双入口随人工父对话框退役删除（画线
 * 工具+线身右键菜单替代）。透明遮罩点击关闭；[F-UIRES-03 C2·P5] Esc 全局
 * 层序定稿=菜单层自治 Esc 补齐（原「ESC 归 Dialog 域——菜单轻量面不挂
 * 键盘」语义随层序表修订；EdgeMenu 同型 document keydown+IME 守卫——单口
 * use-lineage-esc 让路探测 [role="menu"] 协同）。所有动作只上抛回调——
 * 写路径收口在 Board→store。
 * [F-LGRAPH-01②U8] ref 参考连接入口随综述边体系退役删除（mockup §3.8
 * 行 6）；kind 收敛后 tree/manual 入边区分消解——父边=首条入边、管理面对
 * 其余入边（菜单域重设计归轮 2 卡菜单域，本批最小重整）。
 */
import { useEffect } from 'react'
import type { LineageEdge, LineageNode } from '@shared/models/lineage'
import { MENU_ITEM_STYLE } from '../../shared/ui-constants'

export interface LineageNodeMenuProps {
  node: LineageNode
  /** 该节点现有父边（首条入边）——无则「删除父连线」不呈现 */
  parentEdge: LineageEdge | null
  anchor: { x: number; y: number }
  onClose(): void
  onRemoveParentEdge(edgeId: string): void
  onRemoveNode(nodeId: string): void
}

export function LineageNodeMenu(props: LineageNodeMenuProps): JSX.Element {
  const { node, parentEdge, anchor } = props
  // [F-UIRES-03 C2·P5] 自治 Esc（EdgeMenu 同型）：菜单层让路下单口不接管，
  // 关闭由本监听承载（IME 组词期 Esc=取消候选词非关闭——isComposing 守卫）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing) return
      if (e.key === 'Escape') props.onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [props])
  return (
    <>
      {/* 透明遮罩：点击任意处关闭（菜单本体 stopPropagation） */}
      <div className="fixed inset-0 z-(--z-pop-veil)" onClick={props.onClose} />
      <div
        data-testid="lineage-node-menu"
        role="menu"
        aria-label={`节点菜单：${node.title}`}
        className="fixed z-(--z-pop) w-40 rounded border py-1 shadow-lg"
        style={{
          left: anchor.x,
          top: anchor.y,
          background: 'var(--panel)',
          borderColor: 'var(--border)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* [②U5/§3.6] 菜单标题行=目标标识（右键反馈④——卡「题名」● 命中）。
            [UI01] 字号字色归 .lg-menu-cap（theme-lineage.css），替代 arbitrary 字号类 */}
        <div className="lg-menu-cap px-3 py-1 tracking-wide" data-testid="node-menu-title">
          {`卡「${node.title}」● 命中`}
        </div>
        {parentEdge !== null && (
          <button
            type="button"
            role="menuitem"
            className={MENU_ITEM_STYLE}
            style={{ color: 'var(--text)' }}
            onClick={() => props.onRemoveParentEdge(parentEdge.id)}
          >
            删除父连线
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          className={MENU_ITEM_STYLE}
          style={{ color: 'var(--danger)' }}
          onClick={() => props.onRemoveNode(node.id)}
        >
          删除节点
        </button>
      </div>
    </>
  )
}
