import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { LibraryQuery, PaperSummary } from '@shared/models/paper'
import { api, unwrap } from '../../api/client'
import { useAsync } from '../../shared/hooks/useAsync'
import { requestOpenPaper } from '../../shared/open-paper-bus'
import { MENU_ITEM_STYLE } from '../../shared/ui-constants'
import { RetryButton } from '../../shared/ui/RetryButton'
import { useFolderCatalog } from './folder-catalog.store'
import { useLibraryStore } from './library.store'
import { nextIndexForKey } from './PaperList'
import { buildTopicQuery, type TopicSearch } from './topic-search'
import './topic-search.css'

export function TopicSearchResults({ search }: { search: TopicSearch }): JSX.Element {
  const query = buildTopicQuery(search)
  // 换词、换页当下即卸掉旧结果和菜单，不等下次防抖。单选不改变查询键。
  return (
    <section className="lib-topic" aria-label="课题检索">
      {query ? (
        <Matches key={JSON.stringify(query)} query={query} search={search} />
      ) : (
        <p className="lib-topic-state">输入标题、作者或摘要，在当前课题的所有文件夹中检索。</p>
      )}
    </section>
  )
}

function Matches({ query, search }: { query: LibraryQuery; search: TopicSearch }): JSX.Element {
  const { data, error, run } = useAsync(() => unwrap(api.library.list(query)), [query])
  const folders = useFolderCatalog((s) => s.folders)
  const setSearch = useLibraryStore((s) => s.setTopicSearch)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const timer = setTimeout(() => void run(), 300)
    return () => clearTimeout(timer)
  }, [run])
  useEffect(() => { active.current?.scrollIntoView({ block: 'nearest' }) }, [data, search.selectedId])

  if (error !== null) {
    return (
      <div role="alert" className="lib-topic-state">
        课题检索失败：{error} <RetryButton onClick={() => void run()} />
      </div>
    )
  }
  if (!data) return <p className="lib-topic-state" role="status">正在检索课题…</p>
  if (data.total === 0) return <p className="lib-topic-state" role="status">未找到相关文献</p>

  const { items, total } = data
  const { offset, limit } = query
  const names = new Map(folders?.map(f => [f.id, f.name]))
  const folderName = (paper: PaperSummary) => names.get(paper.folderId) ?? '文件夹信息不可用'
  const index = items.findIndex(p => p.id === search.selectedId)
  const selected = items[index]
  const select = (paper: PaperSummary) => setSearch({ ...search, selectedId: paper.id })
  const page = (next: number) => setSearch({ ...search, offset: next, selectedId: null })

  function open(paper: PaperSummary) {
    setMenu(null)
    select(paper)
    // 所属夹仅作目标提示；T6 的统一入口核准后才激活本篇或切夹。
    requestOpenPaper(paper.id, paper.folderId)
  }

  function navigate(event: KeyboardEvent, from: number) {
    if (event.nativeEvent.isComposing) return
    const next = nextIndexForKey(event.key, from, items.length - 1)
    if (next === null) return
    event.preventDefault()
    const paper = items[next]
    if (!paper) return
    if (event.key === 'Enter') open(paper)
    else {
      select(paper)
      const row = event.currentTarget.parentElement?.children[next]
      if (row instanceof HTMLElement) row.focus()
    }
  }

  return (
    <>
      <div className="lib-topic-head">
        <strong>课题检索</strong>
        <span role="status">共 {total} 篇</span>
        {total > limit || offset > 0 ? (
          <nav aria-label="检索分页">
            <button type="button" disabled={!offset} onClick={() => page(Math.max(0, offset - limit))}>上一页</button>
            <span>第 {Math.floor(offset / limit) + 1} 页</span>
            <button type="button" disabled={offset + items.length >= total} onClick={() => page(offset + items.length)}>下一页</button>
          </nav>
        ) : null}
      </div>
      <div className="lib-topic-list" role="listbox" aria-label="课题检索结果">
        {items.map((paper, i) => (
          <button
            key={paper.id}
            type="button"
            role="option"
            ref={i === index ? active : null}
            aria-selected={i === index}
            tabIndex={i === Math.max(0, index) ? 0 : -1}
            onClick={() => select(paper)}
            onDoubleClick={() => open(paper)}
            onKeyDown={event => navigate(event, i)}
            onContextMenu={event => {
              event.preventDefault()
              select(paper)
              setMenu({ x: event.clientX, y: event.clientY })
            }}
          >
            <span className="lib-topic-citation">
              <strong>{paper.title}</strong>
              <span>{[paper.authors.join('、'), paper.year].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="lib-topic-folder">{folderName(paper)}</span>
          </button>
        ))}
      </div>
      {selected && (
        <section className="lib-topic-detail" aria-label="检索结果详情">
          <div>
            <strong>{selected.title}</strong>
            <p>所属文件夹：{folderName(selected)}</p>
          </div>
          <button type="button" className="lib-sort" onClick={() => open(selected)}>在阅读器中打开</button>
        </section>
      )}
      {menu && selected && (
        <div
          role="menu"
          className="lib-topic-menu"
          style={{ left: `min(${menu.x}px, 100vw - 156px)`, top: `min(${menu.y}px, 100vh - 48px)` }}
        >
          <button
            autoFocus
            type="button"
            role="menuitem"
            className={MENU_ITEM_STYLE}
            onBlur={() => setMenu(null)}
            onKeyDown={event => {
              if (event.key === 'Escape') active.current?.focus()
            }}
            onClick={() => open(selected)}
          >在阅读器中打开</button>
        </div>
      )}
    </>
  )
}
