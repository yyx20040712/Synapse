import type { LineageNode } from '../../src/shared/models/lineage'
import type { Repos } from './lineage-history-db'

export type Cell = [title: string, slot: number | null, width: number | null]

/** 读模型可省略自动组的宽度，和 SQL NULL 同义。 */
export const widthOf = (n: LineageNode): number | null => n.slotWidth ?? null
export const cellOf = (n: LineageNode): Cell => [n.title, n.slot, widthOf(n)]
export const bySlot = (p: Cell, q: Cell): number => (p[1] ?? 0) - (q[1] ?? 0)

/** 直接核对库内槽号和宽度，不调用被测的渲染或投影逻辑。 */
export function readGrid(repos: Repos, folderId = '__main__', year: number | null = 2020, month: number | null = 3): Cell[] {
  return repos.lineage.listGraph().nodes
    .filter((n) => n.folderId === folderId && n.year === year && n.month === month)
    .map(cellOf).sort(bySlot)
}
