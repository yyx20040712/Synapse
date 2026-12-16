import { useCallback, useEffect, useState } from 'react'
import { api, unwrap } from '../../api/client'
import { useAsync } from '../../shared/hooks/useAsync'
import { useFolderCatalog } from './folder-catalog.store'
import { useLibraryStore } from './library.store'

/** [P7E-05] 旧详情不能让标签或编辑框挂错篇。换夹再回来时篇 ID 可能相同，
 *  因此还要比较加载时的范围实例和回包中的真实归属。 */
export function useActivePaperDetail(paperId: string | null) {
  const ctx = useLibraryStore((s) => s.ctx)
  const [reloadKey, setReloadKey] = useState(0)
  const refresh = useCallback(() => setReloadKey((key) => key + 1), [])
  const { data, error, run } = useAsync(async () => {
    if (paperId === null || ctx === null) return null
    const paper = await unwrap(api.library.detail({ paperId }))
    return { ctx, paper }
  }, [ctx, paperId, reloadKey])

  // useAsync 只保存最新闭包；目标或刷新键改变时仍需显式重读。
  useEffect(() => { void run() }, [run, ctx, paperId, reloadKey])

  // [F-STRUCTGATE-01 ②] 目录已将 folders.changed 汇成失效计数。只在有选篇时
  // 订阅这一处，不另外订阅 lineage.changed，也不因为列表刷新而重复查询详情。
  useEffect(() => {
    if (paperId === null) return undefined
    return useFolderCatalog.subscribe((next, prev) => {
      if (next.invalidations !== prev.invalidations) refresh()
    })
  }, [paperId, refresh])

  if (!data || data.ctx !== ctx || data.paper.id !== paperId) return { detail: null, error, refresh }
  if (data.paper.folderId !== data.ctx.folderId) {
    return { detail: null, error: '文献已不在当前文件夹，请刷新列表', refresh }
  }
  return { detail: data.paper, error, refresh }
}
