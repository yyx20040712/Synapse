/** W3 单节点冻结位移；null 坐标表示自动布局，逆写必须原值恢复。 */
import { z } from 'zod'
export const nodePositionSchema = z.object({ x: z.number().nullable(), y: z.number().nullable() }).strict()
export const lineageNodeMoveSchema = z.object({
  kind: z.literal('node-move'),
  workspaceId: z.string().min(1),
  folderId: z.string().min(1),
  nodeId: z.string().min(1),
  before: nodePositionSchema,
  after: nodePositionSchema
}).strict()
export type LineageNodeMove = z.infer<typeof lineageNodeMoveSchema>
