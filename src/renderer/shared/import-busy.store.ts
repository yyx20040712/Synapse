/**
 * [F-FOLDER-02·S2] import-busy.store —— 导入会话 busy 全局信号。
 *
 * ── 行为层 ──
 * - 单布尔态：ImportDropZone 的 runImport 入口置 true / finally 置 false
 *  （唯一写入方）。文献库目录禁用夹行和进图菜单，folder-work 将导入视为未完成操作。
 * - [T6.3] 信号驻 shared，供文献库交互与导航共同读取，离开文献库不清除。
 * - 不承载导入结果/进度（那是 ImportDropZone 局部态+apiEvents.onImportProgress
 *  既有通道）——本件只有「是否禁切」这一位信号
 */
import { create } from 'zustand'

export interface ImportBusyStore {
  busy: boolean
  setBusy(busy: boolean): void
}

export const useImportBusyStore = create<ImportBusyStore>()((set) => ({
  busy: false,
  setBusy: (busy) => set({ busy })
}))
