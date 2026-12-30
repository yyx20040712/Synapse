# Synapse

本地学术文献管理 + PDF 阅读标注桌面应用（「智慧水务」课程科研工具）。

- 技术栈：Electron + TypeScript（单语言）+ React 18 + better-sqlite3（FTS5）+ pdfjs-dist v4
- 开发前先读[项目规则](AGENTS.md)，新设备按[环境指南](docs/DEV-SETUP.md)准备。

## 文档导航

| 要了解的内容 | 从这里读 |
| --- | --- |
| 文件夹工作流与数据保护的产品决定 | [需求与验收场景](docs/design/2026-12-14_folder-workflow-requirements.md)。本地版本与后续同步分开，已确认的目标不等于现有功能。 |
| 如何实施这组需求 | [实施总计划](docs/superpowers/plans/2026-12-14-folder-workflow.md)安排工作顺序；[阅读与笔记专项](docs/superpowers/plans/2026-12-23-reading-and-notes.md)负责选字、定稿、公式与真实输入验收。按任务查依赖和验收，不用任务编号判断进度。 |
| PDF 如何从页面显示到连续选字和标注回查 | [PDF 显示、版面识别与统一选区计划](docs/superpowers/plans/2026-12-28-pdf-selection.md)细化阅读专项 RW0–RW2，说明[页内阅读顺序](docs/superpowers/plans/2026-12-28-pdf-selection.md#23-页内阅读顺序)、同栏多段和跨栏选字、一次计算选区及标注回查。 |
| 如何分步优化系统架构 | [系统架构优化计划](docs/superpowers/plans/2026-12-27-system-architecture.md)划分编辑、保存、历史、应用协调和进程边界；第一项见[笔记编辑内核](docs/superpowers/plans/2026-12-27-editor-core.md)。计划描述目标，现状仍查架构与代码。 |
| 当前版本的运行方式与约束 | [架构和决策索引](docs/architecture.md)、[不变量及验证方式](docs/invariants.md)、[安全约束](docs/security.md)。决策是否生效看正文状态。 |
| 如何验证和维护 | [开发指南](docs/DEVELOPMENT.md)、[文档维护规则](AGENTS.md#文档)、[工单注册表](tickets/registry.ts)。 |

本机续接文件夹工作流时，读 `.zcode/dev-troupe/folder-workflow/CURRENT.md`。
该文件不随仓库分发；缺失时按[首会话开工](docs/DEV-SETUP.md#6-首会话开工)核实进度，
不要用旧交接或历史路线图推定下一项。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run verify` | 阶段收口及集成必跑：quality → tickets → lint → typecheck → test → build，不含 e2e；局部验证按[开发指南 §1](docs/DEVELOPMENT.md#1-日常命令按场景选入口) |
| `npm run dev` | 启动开发（HMR） |
| `npm run test` | 全量 Vitest，非 CI 默认按文件串行执行 |
| `bash scripts/run-e2e-1024.sh npm run test:e2e` | Linux 常规 Electron 真窗测试（私有 Xvfb 和 Openbox，自带 build，[环境要求](docs/DEV-SETUP.md#5-基线核对达到预期口径才算环境就绪)）；Windows 本机直接跑 `npm run test:e2e` |
| `node scripts/g0-round.mjs close` | 项目会话结束前检查本会话的真窗收尾，汇总失败和待处理轮次，不触发重跑。见[开发指南](docs/DEVELOPMENT.md#受控真窗槽位的核验与释放) |
| `npm run quality:check` / `tickets:check` | 一致性检查（占位/乱码/分层/工单对账等） |
| `npm run dist` | 打包 NSIS 安装包（npmmirror 镜像，产物 dist/） |
| `npm run smoke:installer` | 安装包冒烟：静默装→沙箱启动→存活断言→静默卸载（需先 dist） |

## 目录导览

```
src/shared      两进程共享契约（类型+zod，冻结）
src/main        主进程：ipc → services → repos → db，含安全/协议/文件存储
src/preload     contextBridge 白名单桥
src/renderer    React SPA（features 按域组织：library/reader/notes/tags/settings/
                lineage 发展脉络/workspaces 课题切换——课题数据分目录见 ADR-0018）
tools/          ai-sensor 伴随进程 CLI（zcode 技能域——应用永不 spawn；自述见 tools/ai-sensor/README.md）
tickets/        工单注册表（开发控制面）
tests/          锁定的测试系统（e2e + 契约 + 安全 + 单测）
docs/           工程现状、需求、决策和计划（入口见文档导航）；ROADMAP 保留历史和工单检查所需标题
```

测试数、覆盖率等一切数字以 CI 输出为准，本文档不写具体数字。
