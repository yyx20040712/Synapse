// b3: P7-C
/**
 * [SR2-C-06] PaperDetailPanel —— 规格表抽屉（T3-P3 渲染壳重制：316px
 * .lib-drawer 语汇——数据面/动作面语义全保；库侧笔记编辑面维持下线态）
 *
 * ── 行为层 ──
 * - 头区：.lib-dr-id 行（左=短号 id 前 8 位+…，右=入库状态点「● 文案」——
 *   enrich 态映射色：failed=signal「增强失败」/pending=faint「待增强」/
 *   done=ok「已入库」/manual=ok「手动维护」[自裁：manual 沿 done 色档]）
 *   +.lib-dr-title 14px/600/1.6 行高
 * - [F-UIRES-04 批 3c] 重排（§4.5 E 裁决布局——滚动承载 .lib-dr 全区）：
 *   .lib-dr-head→DrMetrics（现状原位）→「标 签」节【上移，TagEditor 驻留
 *   key=detail.id 重挂竞态守卫+onChanged 双刷新链逐字零改，仅位置自 body
 *   中部上移】→论文元数据区=DrPaperInfo（新——内嵌 PaperInfoSection，库域
 *   detail props 直注入零 paperInfoStore）→DrKeyVals（新拆件：YEAR-MO/
 *   VENUE/DOI 三键值行零变搬移含 IF 灰字段）→DrActions 九钮【下移随内容滚
 *   ——用户字面顺序，挂载参数零改】→MetaEditDialog（不动）
 * - onChanged 除 bump reloadKey 重拉详情外，追加 library.store.load 列表刷新
 *   （F-LIBUI-01 ③：表格标签列不滞旧——FilterBar onMutated 同一条刷新链）
 * - 空态/加载态/错误行/「详情刷新失败」降级语义原样保面（DiamondRule 库域
 *   退役——简文案居中，settings 域消费保留）
 *
 * ── 接口层 ──
 * - export function PaperDetailPanel(props: { paperId: string | null;
 *     onCollapse?: () => void }): JSX.Element（[v2 第二期] +onCollapse——详情
 *   头「收起详情」钮挂接，缺省不渲染钮=既有单测夹具零改动）
 *
 * ── 架构层 ──
 * - 改动面：本文件+DrKeyVals/DrPaperInfo（3c 拆件）/DrMetrics（前批拆件）
 *   /library.css（皮肤段）；usePaperDetailActions hook 面零触碰
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - notes feature 剩 notes.store.ts；编辑面唯一归阅读器侧栏（C-03/04）
 * - 验收：paper-detail-export/clip/cited/notes-off 受锁面+paper-detail-drawer
 *   新件全绿（tests/unit/renderer/）
 */
import { useEffect, useState } from 'react'
import type { EnrichStatus, PaperDetail } from '@shared/models/paper'
import { api, unwrap } from '../../api/client'
import { useAsync } from '../../shared/hooks/useAsync'
import { ICON_X } from '../../shared/icons'
import { RetryButton } from '../../shared/ui/RetryButton'
import { TagEditor } from '../tags/TagEditor'
import { DrActions } from './DrActions'
import { DrCitation } from './DrCitation'
import { DrKeyVals } from './DrKeyVals'
import { DrMetrics } from './DrMetrics'
import { DrPaperInfo } from './DrPaperInfo'
import { MetaEditDialog } from './MetaEditDialog'
import { useFolderCatalog } from './folder-catalog.store'
import { useLibraryStore } from './library.store'
import { usePaperDetailActions } from './usePaperDetailActions'

/** 入库状态点：enrich 态映射（文案/色档——manual 沿 done 的 ok 色档） */
const DR_STATUS: Record<EnrichStatus, { text: string; cls: string }> = {
  pending: { text: '待增强', cls: 'lib-dr-status-faint' },
  done: { text: '已入库', cls: 'lib-dr-status-ok' },
  manual: { text: '手动维护', cls: 'lib-dr-status-ok' },
  failed: { text: '增强失败', cls: 'lib-dr-status-signal' }
}

/** 短号：id 前 8 位+…（≤8 位整串——mono 规格表语汇） */
function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id
}

export function PaperDetailPanel(props: {
  paperId: string | null
  /** [v2 第二期] 收起详情（宿主 LibraryPage 注入 detail.close；缺省不渲染钮） */
  onCollapse?: () => void
}): JSX.Element {
  const { paperId } = props
  // 元数据/标签变更后 bump 触发重读（TagEditor onChanged 亦走这里）
  const [reloadKey, setReloadKey] = useState(0)
  // [F-STRUCTGATE-01 ② 开窗基线] 编辑窗基线=开窗时详情（非布尔）：同篇编辑期
  // 弹窗 key/表单初值/diffPatch 比对对象均锚这份基线——外部结构事件重读不重挂
  // 弹窗、外部对未编辑字段的变更不被旧表单回写；抽屉标题仍显示最新权威详情。
  // 关闭（含取消）/保存成功释放（见 onClose/onSaved）；换篇/清选释放（见下方
  // effect）——基线不复用到别篇或重开的弹窗
  const [editBaseline, setEditBaseline] = useState<PaperDetail | null>(null)
  // F-LIBUI-01 ③：标签变更联动列表刷新（沿 FilterBar onMutated 同一条
  // library.store 刷新链——不造第二套 store 通道）
  const loadLibrary = useLibraryStore((s) => s.load)

  const { data: fetched, error, run } = useAsync(
    () => (paperId === null ? Promise.resolve(null) : unwrap(api.library.detail({ paperId }))),
    [paperId, reloadKey]
  )
  // P7E-05 收口守卫：重读期不显示旧文献（stale detail 竞态根治——tag-lifecycle
  // e2e 两现实录：切文献后 useAsync 返回前 detail 延续旧值，TagEditor 挂接点
  // key=旧 id 不重挂，Enter 落进窗口即挂错文献；id 不匹配置 null 走既有
  // loading 态，消费面（动作 hook/编辑框/TagEditor）一律拿不到 stale 数据）
  const detail = fetched !== null && fetched.id === paperId ? fetched : null
  // run 是恒稳定引用，paperId/reloadKey 变化必须在这里触发重取
  // （useAsync 的 deps 只做快照不自动执行，漏列即详情永不更新）
  useEffect(() => {
    void run()
  }, [run, paperId, reloadKey])

  // [F-STRUCTGATE-01 ②] 外部结构事件接线：catalog 已把 folders.changed 收口为
  // 失效沿计数（订阅单点在 store——不另挂 preload 监听、不订 lineage.changed、
  // 不绑 library.load）。有选篇才订阅；计数差→bump reloadKey，详情沿既有
  // [paperId, reloadKey]→useAsync 链重读权威。effect 早退前无条件声明（rules
  // of hooks）；换篇/清选/卸载由 effect 清理成对退订。空选不订阅不重读——
  // 以后展开/选篇仍走首拉，首拉不算事件消费
  useEffect(() => {
    if (paperId === null) return undefined
    return useFolderCatalog.subscribe((next, prev) => {
      if (next.invalidations !== prev.invalidations) setReloadKey((k) => k + 1)
    })
  }, [paperId])

  // 开窗基线只在同篇编辑期存活：换篇/清选即释放（并发同字段无优先级——patch
  // 只携带用户编辑字段，写序自然结果）
  useEffect(() => {
    setEditBaseline(null)
  }, [paperId])

  // P7E-04 拆件：动作逻辑（busy 门+invoke+toast）整体驻 hook，面板只保留按钮
  const { enriching, exporting, runAction } = usePaperDetailActions(detail, () =>
    setReloadKey((k) => k + 1)
  )

  if (paperId === null) {
    // T3-P3：DiamondRule 库域退役——简文案居中（文案逐字保留）
    return <div className="lib-dr-empty">选中列表中的文献后显示详情</div>
  }
  if (detail === null) {
    if (error !== null) {
      return (
        <div
          className="m-3 flex items-center justify-between rounded border px-3 py-2 text-xs"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
          role="alert"
        >
          <span>{`加载详情失败：${error}`}</span>
          {/* [F-UIRES-02 批 B R2] 文字重试钮→共享 RetryButton */}
          <RetryButton onClick={() => void run()} />
        </div>
      )
    }
    return (
      <div className="p-6 text-xs" style={{ color: 'var(--text-dim)' }}>
        正在加载详情…
      </div>
    )
  }

  const status = DR_STATUS[detail.enrichStatus]
  // [F-FOLDER-01] 短号同源：入脉络→「·」+三位零填充 pubNo（INV-92 库级派生
  // ——与列表序号列/导出 lineage.json pub_no 同一编号源；[F-UIRES-03 B4①]
  // # 前缀→· U+00B7）；未入脉络→id 前 8 位短号现状零动（编号呈现面细化=
  // F-FOLDER-02 票面）
  const idBadge =
    detail.lineage !== undefined
      ? // ?? 0=防御注记（回炉 N5）：pubNo 由 DETAIL_SQL 窗口恒携（detailById
        // 单源装配），lineage 在场蕴含 pubNo 在场——0 兜底为不可达路径防崩
        `·${String(detail.pubNo ?? 0).padStart(3, '0')}`
      : shortId(detail.id)
  return (
    <div className="lib-dr">
      {error !== null && (
        <div
          className="flex items-center justify-between rounded border px-3 py-1 text-xs"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
          role="alert"
        >
          <span>详情刷新失败，显示的是旧数据</span>
          {/* [F-UIRES-02 批 B R2] 文字重试钮→共享 RetryButton */}
          <RetryButton onClick={() => void run()} />
        </div>
      )}
      <div className="lib-dr-head">
        <div className="lib-dr-id">
          <span>{idBadge}</span>
          <span className="lib-dr-id-r">
            <span className={status.cls}>{`● ${status.text}`}</span>
            {/* [v2 第二期] 详情头收起钮（与 FilterBar 行尾「详情」开关双入口——
                v2 稿 inspector heading close 同构；收起态驻会话 store 不重置） */}
            {props.onCollapse !== undefined && (
              <button
                type="button"
                className="lib-dr-collapse"
                aria-label="收起详情"
                title="收起详情"
                onClick={props.onCollapse}
              >
                {ICON_X}
              </button>
            )}
          </span>
        </div>
        <h2 className="lib-dr-title">{detail.title}</h2>
      </div>
      <DrMetrics detail={detail} />
      <div className="lib-dr-body">
        <div className="lib-dr-sec">标 签</div>
        {/* key=会话身份：切文献强制重挂——TagEditor 有状态（input/busy），换文献
            延续旧实例会让 Enter 落进旧 detail 上下文窗口（tag-lifecycle e2e 实证）。
            F-LIBUI-01 ③：onChanged=重拉详情+library 列表刷新（表格标签列不滞旧）。
            [F-UIRES-04 批 3c] 标签节自 body 中部上移（§4.5 E 裁决——守卫/刷新链零改） */}
        <TagEditor
          key={detail.id}
          paperId={detail.id}
          folderId={detail.folderId}
          tags={detail.tags}
          onChanged={() => {
            setReloadKey((k) => k + 1)
            void loadLibrary()
          }}
        />
        {/* 论文元数据区（新）：DrPaperInfo 内嵌 PaperInfoSection（作者/摘要/
            strip/机构禁用位——M2 扇出归连接件，M1=宿主既有 detail 链） */}
        <DrPaperInfo detail={detail} />
        {/* 键值行拆件（YEAR-MO/VENUE/DOI 含 IF 灰字段——零变搬移） */}
        <DrKeyVals detail={detail} />
        {/* [B3] 引用分节（三格式切换+预览+复制——沿「标 签」节头语汇；DrCitation
            自持加载，格式选择跨文献驻留故不 key 重挂） */}
        <div className="lib-dr-sec">引用</div>
        <DrCitation paperId={detail.id} />
      </div>
      <DrActions
        detail={detail}
        enriching={enriching}
        exporting={exporting}
        onEdit={() => setEditBaseline(detail)}
        runAction={(action) => void runAction(action)}
      />
      {editBaseline !== null && (
        <MetaEditDialog
          key={editBaseline.updatedAt}
          open={true}
          detail={editBaseline}
          onClose={() => setEditBaseline(null)}
          onSaved={() => {
            setEditBaseline(null)
            setReloadKey((k) => k + 1)
            // [F-FOLDER-02·D] F-LIBUI-01 备案缺口修：改题名/期刊等后表格滞旧——
            // onSaved 链统一走 library.list 失效重取（TagEditor onChanged 同一条
            // 刷新链，不造第二套通道）
            void loadLibrary()
          }}
        />
      )}
    </div>
  )
}
