// F-UIRES-03 C3·RR1-A / [T6.1-B 回库意图改签（原 __main__ 全库降级哨兵随
// 隐式全库回退退役删除——brief T6.1「迁移旧观测点」验收式为准）]
/**
 * gotoLibraryPlan —— 「去文献库」回库意图计划（LineagePage 消费单源——分支
 * 单测面导出纯函数）。
 *
 * [T6.1-B] 主图=真实文件夹（MAIN_GRAPH_ID 常量，实库核实在场），无全局默认夹
 * ：folderScope 恒为精确夹过滤 {kind:'folder',folderId}——「未归夹→undefined
 * 全库视图降级」旧哨兵分支删除；paperId 透传（null=主题节点——消费侧不置选中
 * ；string=带篇定位——选夹链经主端核实实际归属）。
 * 消费序（LineagePage→app/folder-navigation 选夹链）：plan→requestFolderSelection
 * （gotoLibrary+paperId 同一入口：跨夹过原 W6a 门、同夹带篇严格核）；核实成功
 * 终态=换装已核范围→selectPaper→requestOpenLibrary（先核实与置选中、后广播）
 * ——跨域写接缝锚=library.store 头注，范围改签唯一通道=已核 select 的
 * installActiveContext（setQuery 剥除 folderScope 补丁，不得借道绕过）。
 */

export interface GotoLibraryPlan {
  folderScope: { kind: 'folder'; folderId: string }
  paperId: string | null
}

export function gotoLibraryPlan(paperId: string | null, folderId: string): GotoLibraryPlan {
  return {
    folderScope: { kind: 'folder', folderId },
    paperId
  }
}
