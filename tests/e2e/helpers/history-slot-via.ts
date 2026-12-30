/** [UI02、ADR-0034 决策 19] W3/W8：同排甲乙互换，原右中→左中直线须绕到两卡外侧。 */
import { expect, type Page } from '@playwright/test'
import { CLEARANCE, firstHit, near, obstaclesOf, ownObstacles, samplePaths, waitClearEdge, type Pt, type SceneGeo } from './ui02-obstacles'

/** 拒绝旧撤销、撤重及无效旧线对照均核 SQLite 原文，缺行或两次都为空不算还原。 */
export function expectStoredVia(actual: string | null, expected: string | null, label: string): void {
  expect(expected, `${label}：有原始折点`).not.toBeNull()
  expect(actual, `${label}：折点逐字不变`).toBe(expected)
}

type Pair = readonly [string, string]

/** 按真实卡框独立核对库中整条折线，不指定绕上还是绕下，也不调用生产寻路。 */
export function expectSwapVia(scene: SceneGeo, pair: Pair, before: string | null, after: string | null, visible: readonly Pt[]): void {
  expect(before, '换槽前已手调').not.toBeNull()
  expect(after, '此处可绕行，不退自动线').not.toBeNull()
  const via = JSON.parse(after!) as Pt[]
  expect(via, '换槽后不能沿用原直线折点').not.toEqual(JSON.parse(before!))
  expect(via.length, '从两卡外侧绕行至少有四个折点').toBeGreaterThanOrEqual(4)
  const src = scene.cards[pair[0]]!
  const dst = scene.cards[pair[1]]!
  expect(src.x, '甲已在乙右边').toBeGreaterThan(dst.x + dst.w)
  const start = { x: src.x + src.w, y: src.y + src.h / 2 }
  const end = { x: dst.x, y: dst.y + dst.h / 2 }
  expect(via[0]!.x, '离开甲右中锚').toBeGreaterThan(start.x)
  expect(via.at(-1)!.x, '进入乙左中锚').toBeLessThan(end.x)
  const chain = [start, ...via, end]
  expect(firstHit(chain, obstaclesOf(scene, new Set(pair)), CLEARANCE), '含首末桩的整线不穿第三卡或年月文字').toBeNull()
  expect(firstHit(via, ownObstacles(scene, pair), CLEARANCE), '折点之间不穿回两端卡').toBeNull()
  expect(near(visible[0], start), '可见起点在甲右中锚').toBe(true)
  expect(near(visible.at(-1), end), '可见终点在乙左中锚').toBe(true)
  // 圆角不一定经过折点，对照库中每段的中点与 SVG 取样，包括两端锚到折点的短桩。
  for (const [i, a] of chain.slice(0, -1).entries()) {
    const b = chain[i + 1]!
    expect(a.x === b.x || a.y === b.y, `含两端锚的第 ${String(i + 1)} 段正交`).toBe(true)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    expect(visible.some((p) => near(p, mid)), `库内第 ${String(i + 1)} 段可见`).toBe(true)
  }
}

export async function expectSwappedEdge(win: Page, edgeId: string, pair: Pair, before: string | null, after: string | null): Promise<void> {
  // 原直线也是净空的，须先等可见线端随甲乙反向，不能用旧帧通过。
  await expect.poll(async () => {
    const path = (await samplePaths(win)).find((p) => p.edgeId === edgeId)
    return !!path?.pts.length && path.pts[0]!.x > path.pts.at(-1)!.x
  }, { timeout: 10_000, message: '甲→乙可见线端已换边' }).toBe(true)
  const { scene, path } = await waitClearEdge(win, edgeId, pair, 'manual-override', '换槽后的手调线')
  expectSwapVia(scene, pair, before, after, path!.pts)
}
