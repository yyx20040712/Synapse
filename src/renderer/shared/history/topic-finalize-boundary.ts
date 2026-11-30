/**
 * W5r1 定稿边界（审核 #2/#5/#3 的同代判读单源）：成功定稿在 renderer 登记
 * {generation, sealedVersion, finalizeRequestId}——迟到业务回执与 comment 关联
 * 的旧/新判定以此为界（边界前的提交回执仍可确认，但按原实例/边界判读，不依赖
 * 定稿后空栈；边界后新关联一律保留）。由定稿协调器在 committed 且权威回显确认
 * 后登记；单飞保证同代至多一条有效边界。
 */
export interface TopicFinalizeBoundary {
  generation: string
  sealedVersion: number
  finalizeRequestId: number
}

let boundary: TopicFinalizeBoundary | null = null

/** 登记成功定稿边界（覆盖写——同代单飞）。 */
export function recordTopicFinalizeBoundary(next: TopicFinalizeBoundary): void {
  boundary = { generation: next.generation, sealedVersion: next.sealedVersion, finalizeRequestId: next.finalizeRequestId }
}

/** 同代边界读面（代际不匹配=null——旧代边界不判读新代回执）。 */
export function peekTopicFinalizeBoundary(generation: string): TopicFinalizeBoundary | null {
  return boundary !== null && boundary.generation === generation ? boundary : null
}

export function clearTopicFinalizeBoundary(): void {
  boundary = null
}

/** 测试隔离锚（生产代码不调用）。 */
export function resetTopicFinalizeBoundaryForTests(): void {
  boundary = null
}
