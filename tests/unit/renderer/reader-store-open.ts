import { vi } from 'vitest'
import type { Annotation } from '../../../src/shared/models/annotation'

/** 立即成功的 open 桩（per-tab 版：按 paperId 生成数据） */
export const openOk = vi.fn(async (req: { paperId: string }) => ({
  ok: true as const,
  data: { fileUrl: `app-file://${req.paperId}`, fileName: `${req.paperId}.pdf`, lastReadPage: 0 }
}))
export const listAnnotationsOk = vi.fn(async () => ({ ok: true as const, data: [] as Annotation[] }))
export const saveProgress = vi.fn(async () => ({ ok: true as const, data: undefined }))
