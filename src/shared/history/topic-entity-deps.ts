/**
 * G 实体依赖键契约（R1 分型裁决）：单元引用的实体是有类型的值，不是裸 UUID。
 * forward=正向端引用键；inverse=undo 与 redo 两端引用键的并集（含缺席一侧
 * 恢复所需实体）；清除匹配按两集合的并集判整单元。图身份=folderId 但 kind
 * 不同；comment 是批注行字段、键用 annotationId；边是有向对（edge-pair）。
 * 内部 Set 键一律 entityKeySetId（JSON 元组），禁止可碰撞字符串拼接。
 */
import { z } from 'zod'

export const topicSingleEntityKinds = [
  'paper',
  'folder',
  'graph',
  'node',
  'annotation',
  'comment',
  'note',
  'floating-note',
  'tag',
  'graph-meta',
  'edge'
] as const
export type TopicSingleEntityKind = (typeof topicSingleEntityKinds)[number]

export interface TopicSingleEntityKey {
  kind: TopicSingleEntityKind
  id: string
}
export interface TopicEdgePairKey {
  kind: 'edge-pair'
  fromNode: string
  toNode: string
}
export interface TopicPaperTagKey {
  kind: 'paper-tag'
  paperId: string
  tagId: string
}
export type TopicEntityKey = TopicSingleEntityKey | TopicEdgePairKey | TopicPaperTagKey

/** 单元两端实体依赖：forward/inverse 各自的键清单（并集判整单元）。 */
export interface TopicEntityDeps {
  forward: readonly TopicEntityKey[]
  inverse: readonly TopicEntityKey[]
}

const singleKeySchema = z
  .object({ kind: z.enum(topicSingleEntityKinds), id: z.string().min(1) })
  .strict()
const edgePairKeySchema = z
  .object({ kind: z.literal('edge-pair'), fromNode: z.string().min(1), toNode: z.string().min(1) })
  .strict()
const paperTagKeySchema = z
  .object({ kind: z.literal('paper-tag'), paperId: z.string().min(1), tagId: z.string().min(1) })
  .strict()

export const topicEntityKeySchema = z.union([singleKeySchema, edgePairKeySchema, paperTagKeySchema])
export const topicEntityDepsSchema = z
  .object({ forward: z.array(topicEntityKeySchema), inverse: z.array(topicEntityKeySchema) })
  .strict()

export function singleKindKey(kind: TopicSingleEntityKind, id: string): TopicSingleEntityKey {
  return { kind, id }
}
export function edgePairKey(fromNode: string, toNode: string): TopicEdgePairKey {
  return { kind: 'edge-pair', fromNode, toNode }
}
export function paperTagKey(paperId: string, tagId: string): TopicPaperTagKey {
  return { kind: 'paper-tag', paperId, tagId }
}

/** 规范化元组（Set 键与比较的单源；JSON 序列化承载，字段名不可碰撞）。 */
export function entityKeyTuple(key: TopicEntityKey): readonly [string, ...string[]] {
  if (key.kind === 'edge-pair') return [key.kind, key.fromNode, key.toNode]
  if (key.kind === 'paper-tag') return [key.kind, key.paperId, key.tagId]
  return [key.kind, key.id]
}

export function entityKeySetId(key: TopicEntityKey): string {
  return JSON.stringify(entityKeyTuple(key))
}

export function entityKeySet(keys: readonly TopicEntityKey[]): Set<string> {
  return new Set(keys.map(entityKeySetId))
}

/** forward∪inverse 全键（判整单元的单源）。 */
export function entityDepsAllKeys(deps: TopicEntityDeps): TopicEntityKey[] {
  return [...deps.forward, ...deps.inverse]
}

/** 单元依赖键与给定键集是否相交（任一端命中即整单元命中）。 */
export function entityDepsHitSet(deps: TopicEntityDeps, keySet: ReadonlySet<string>): boolean {
  return entityDepsAllKeys(deps).some((key) => keySet.has(entityKeySetId(key)))
}

/**
 * deps 键改指（W2 依赖重映射同型）：仅 annotation/comment 两类单 id 键按旧新
 * UUID 替换——重建批注时 paper/edge-pair/paper-tag 等键语义不变。
 */
export function repointAnnotationDeps(deps: TopicEntityDeps, fromId: string, toId: string): TopicEntityDeps {
  const repoint = (key: TopicEntityKey): TopicEntityKey => {
    if ((key.kind === 'annotation' || key.kind === 'comment') && key.id === fromId) {
      return singleKindKey(key.kind, toId)
    }
    return key
  }
  return {
    forward: deps.forward.map(repoint),
    inverse: deps.inverse.map(repoint)
  }
}
