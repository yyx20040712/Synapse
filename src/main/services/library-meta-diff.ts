/**
 * [F-STRUCTGATE-01 ②] library-meta-diff —— updateMeta 论文可写列差计算
 * （判据矩阵 P 面纯函数；与事务编排分件——library.service ≤413 行预算配套）。
 *
 * P=「已提供的论文可写列与当前逻辑值的差集」单源：只输出实际差异字段
 * （month 不在 papers 表——节点面 N 判定在 service 事务内，不在本件）。
 * - title/year/venue/doi/abstract 直接值比较（!==）
 * - authors 经 JSON.parse(row.authors_json) 按元素、顺序比较——同内容不同
 *   引用=零差异；不以数组引用或分隔符 join 判
 * - impactFactor 仅在 patch 提供时比对库内真实可空值：findById 的 SELECT 无
 *   impact_factor（缺键≠null）——值由 service 经 papers.listMetricsByIds 实读
 *   传入（currentImpactFactor=undefined 即「未实读」，此时不比对不输出）
 * - 缺席（undefined）=不比对不输出；显式 null=清除；数值零是值
 */
import type { PaperMetaPatch } from '../../shared/models/paper'
import type { PaperRow } from '../db/repos/papers.repo'

/** 元素、顺序一致的数组等值（同内容新引用=等值） */
function authorsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * 计算实际差异列。row=事务内 papers.findById 实读行；currentImpactFactor=
 * patch 含 impactFactor 时 listMetricsByIds 的真实可空值（undefined=patch 未
 * 提供该字段或未实读——跳过该列）。返回值仅含实际差异字段（可能为空对象）。
 */
export function diffPaperMetaColumns(
  row: PaperRow,
  patch: PaperMetaPatch,
  currentImpactFactor?: number | null
): PaperMetaPatch {
  const diff: PaperMetaPatch = {}
  if (patch.title !== undefined && patch.title !== row.title) diff.title = patch.title
  if (patch.authors !== undefined && !authorsEqual(patch.authors, JSON.parse(row.authors_json) as string[])) {
    diff.authors = patch.authors
  }
  if (patch.year !== undefined && patch.year !== row.year) diff.year = patch.year
  if (patch.venue !== undefined && patch.venue !== row.venue) diff.venue = patch.venue
  if (patch.doi !== undefined && patch.doi !== row.doi) diff.doi = patch.doi
  if (patch.abstract !== undefined && patch.abstract !== row.abstract) diff.abstract = patch.abstract
  if (
    patch.impactFactor !== undefined &&
    currentImpactFactor !== undefined &&
    patch.impactFactor !== currentImpactFactor
  ) {
    diff.impactFactor = patch.impactFactor
  }
  return diff
}
