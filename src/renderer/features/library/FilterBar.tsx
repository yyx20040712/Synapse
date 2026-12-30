/**
 * [SR-LIB-05] FilterBar —— 搜索与筛选栏（T3-P3 密度列表语汇重制）
 *
 * ── 行为层 ──
 * - 同一搜索框默认查当前夹（useDebounce 300ms 后回写 store.query.search；空串清条件）。
 *   课题检索只改独立会话，切回时不覆盖普通筛选和选篇。
 *   ——皮肤=.lib-search 290px（mockup .search 逐值）；占位提示=叠加 span
 *   （HTML 占位属性名属 quality 占位标记关卡禁词——空值时显示等价承载）
 * - 下拉：年份（library.store 列表数据推导）、排序三选——统一 .lib-sort 语汇
 *   （mockup .sort 逐值）。
 *   [F-UIRES-01 批 A] FolderFilter 文件夹区随批退役（方案切换=删除旧方案）
 *   ——接替=FolderNav 左栏导航（folderScope 判别联合三态+行内 CRUD+新建）
 * - [F-UIRES-01 批 A U3] TagDropdown 嵌于此（标签过滤下拉，P7E-06 多选
 *   AND 交集——空选集收敛 undefined；[批 α 2026-10-03] 列序=搜索 290→年份→
 *   排序→标签（排序钮右邻——用户视检示意移位，原批 A 行尾位退役）→弹性空档
 *   行尾留白）；onMutated 注入 library load（标签改名/着色后行内
 *   tagNames 徽标与筛选计数需重载——跨域回调注入，TagDropdown 零 import
 *   library.store）
 * - [F-TAGS-01] onTagColorMap 透传（TagDropdown 颜色映射→LibraryPage 态→
 *   PaperRow 徽标着色——tags 域数据经组合根逐级下发的合规通道）
 *
 * ── 接口层 ──
 * - export function FilterBar(props: { query: LibraryQuery;
 *     onChange(patch: Partial<LibraryQuery>): void }): JSX.Element
 *
 * ── 架构层 ──
 * - 受控组件；文件夹/标签参考数据由子组件自取（useAsync 静态参考数据先例），
 *   其余数据全部来自 props/store
 * - [T6.1-B] 标签域=已核夹（ctx.folderId 单源——不在组件猜主图；页面在已核
 *   C 后挂载，null 分支仅为类型收口的防御面）
 *
 * ── 生命周期层 ── / ── 文化层 ──
 * - 搜索首帧不回写（初值即 query.search，防挂载重复 load）；空选项值 '' 统一映射 undefined
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { startTopicSearch, type TopicSearch } from './topic-search'
import type { LibraryQuery, LibrarySort } from '@shared/models/paper'
import { useDebounce } from '../../shared/hooks/useDebounce'
import { useLibraryStore } from './library.store'
import { TagDropdown } from '../tags/TagDropdown'

const SORT_LABEL: Record<LibrarySort, string> = {
  added_desc: '最近添加',
  year_desc: '年份新→旧',
  title_asc: '标题 A→Z',
  cited_desc: '被引（高到低）'
}

export function FilterBar(props: {
  /** 当前工作区归属与命令由 ViewHost 装配，课题检索时仍留在搜索框旁。 */
  workspace?: ReactNode
  query: LibraryQuery
  onChange: (patch: Partial<LibraryQuery>) => void
  /** [F-TAGS-01] 标签颜色映射上抛（TagDropdown 透传——组合根接力） */
  onTagColorMap?: (map: ReadonlyMap<string, string | null>) => void
  /** [v2 第二期] 详情抽屉开关（行尾「详情」钮——窄视口首进默认收起后的展开
   *  入口；两键可选=缺省不渲染钮（PaperDetailPanel onCollapse 同型——既有
   *  单测夹具零改动）） */
  detailOpen?: boolean
  onDetailToggle?: () => void
}): JSX.Element {
  const { query, onChange } = props
  const papers = useLibraryStore((s) => s.papers)
  const loadLibrary = useLibraryStore((s) => s.load)
  // [T6.1-B] 标签域=已核夹单源读数
  const ctxFolderId = useLibraryStore((s) => (s.ctx !== null ? s.ctx.folderId : null))
  const topic = useLibraryStore((s) => s.topicSearch)
  const setTopic = useLibraryStore((s) => s.setTopicSearch)
  const input = useRef<HTMLInputElement>(null)
  const [localText, setLocalText] = useState(query.search ?? '')
  const debounced = useDebounce(localText, 300)
  const text = topic?.text ?? localText
  const filters = topic ?? query
  const scopeLabel = topic ? '返回当前文件夹' : '课题检索'

  // 防抖搜索回写：初值即 query.search（首帧相等不回写，防挂载重复 load）。
  useEffect(() => {
    const next = debounced === '' ? undefined : debounced
    if (!topic && next !== query.search) onChange({ search: next })
  }, [debounced])

  function switchScope() {
    // 可见词随范围切走；撤销还未提交的普通防抖，避免稍后冲掉原选篇。
    setLocalText(query.search ?? '')
    setTopic(topic ? null : startTopicSearch(query, text))
    input.current?.focus()
  }

  function update(patch: Partial<Pick<TopicSearch, 'sort' | 'year' | 'text'>>) {
    if (topic) {
      const cleared = patch.text !== undefined && !patch.text.trim() && (patch.text === '' || !!topic.text.trim())
      setTopic(cleared ? null : { ...topic, ...patch, offset: 0, selectedId: null })
    } else if (patch.text !== undefined) setLocalText(patch.text)
    else onChange(patch)
  }

  // 年份选项仍取自普通列表；保留已选年份，即使当前页没有该年文献。
  const years = new Set(papers.map((p) => p.year).filter((y): y is number => y !== null))
  if (filters.year !== undefined) years.add(filters.year)

  return (
    <div className="lib-filter-row">
      <div className="lib-filter-query">
        <div
          className="lib-search"
          onKeyDown={(e) => {
            if (topic && e.key === 'Escape' && !e.nativeEvent.isComposing) switchScope()
          }}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5L21 21" />
          </svg>
          <input
            ref={input}
            aria-label="搜索文献"
            maxLength={200}
            value={text}
            onChange={(e) => update({ text: e.target.value })}
          />
          {text === '' && (
            <span className="lib-search-ph" aria-hidden="true">
              {topic ? '课题检索' : '当前文件夹'}：标题、摘要、作者…
            </span>
          )}
          <button type="button" className="lib-scope" aria-label={scopeLabel} onClick={switchScope}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              {topic ? <path d="M3 6h7l2 3h9v11H3z" /> : <path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" />}
            </svg>
            <span role="tooltip">{scopeLabel}{topic && '（Esc）'}</span>
          </button>
        </div>
        {props.workspace}
      </div>
      <div className="lib-filter-options">
        <select
          aria-label="按年份筛选"
          className={`lib-sort${filters.year !== undefined ? ' lib-sort-on' : ''}`}
          value={filters.year ?? ''}
          onChange={(e) => update({ year: e.target.value === '' ? undefined : Number(e.target.value) })}
        >
          <option value="">全部年份</option>
          {[...years].sort((a, b) => b - a).map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select
          aria-label="排序方式"
          className="lib-sort"
          value={filters.sort}
          onChange={(e) => update({ sort: e.target.value as LibrarySort })}
        >
          {Object.entries(SORT_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {/* [批 α 2026-10-03] 标签钮=排序钮右邻（自行尾移位——逻辑零改仅列序）； */}
        {/* 弹性空档吸收余宽（窄窗 flex-wrap 换行——library.css 既有行为） */}
        {/* [F-TAGS-02/DB-1 U4→T6.1-B] 标签域=已核夹（ctx.folderId 单源—— */}
        {/* 不在组件猜主图） */}
        {!topic && (
          <TagDropdown
            folderId={ctxFolderId ?? ''}
            selectedTagIds={query.tagIds ?? []}
            onFilterChange={(ids) => onChange({ tagIds: ids.length > 0 ? ids : undefined })}
            onMutated={() => void loadLibrary()}
            onColorMapChange={props.onTagColorMap}
          />
        )}
        <div className="lib-filter-spacer" />
        {/* [v2 第二期] 详情开关（aria-pressed=当前开态；与详情头「收起详情」
            钮双入口——v2 稿 heading「详情」钮+inspector close 同构） */}
        {!topic && props.detailOpen !== undefined && props.onDetailToggle !== undefined && (
          <button
            type="button"
            className={`lib-sort lib-detail-toggle${props.detailOpen ? ' lib-sort-on' : ''}`}
            aria-pressed={props.detailOpen}
            onClick={props.onDetailToggle}
          >
            详情
          </button>
        )}
      </div>
    </div>
  )
}
