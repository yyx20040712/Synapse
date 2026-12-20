import type { LibraryQuery } from '@shared/models/paper'

/** 只保留定位条件和选择，侧栏往返时重读这一页，不记待执行的打开动作。 */
export type TopicSearch = Pick<LibraryQuery, 'sort' | 'year' | 'limit' | 'offset'> & {
  text: string
  selectedId: string | null
}

export function startTopicSearch({ sort, year, limit }: LibraryQuery, text: string): TopicSearch {
  return { sort, year, limit, text, offset: 0, selectedId: null }
}

export function buildTopicQuery({ text, sort, year, limit, offset }: TopicSearch): LibraryQuery | null {
  const search = text.trim()
  if (!search) return null
  return { search, sort, year, limit, offset, folderScope: { kind: 'all' } }
}
