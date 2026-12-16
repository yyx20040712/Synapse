# Synapse

本地学术文献管理 + PDF 阅读标注桌面应用（「智慧水务」课程科研工具）。

- 技术栈：Electron + TypeScript（单语言）+ React 18 + better-sqlite3（FTS5）+ pdfjs-dist v4
- 架构与流程：见 `docs/architecture.md`；AI 协作规则：见 `AGENTS.md`（先读它）
- 测试与质量：测试顺序见 [开发指南 §1](docs/DEVELOPMENT.md)，本地与 CI 的检查范围见 [架构 §4.1](docs/architecture.md)

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run verify` | 提交前必跑：quality → tickets → lint → typecheck → test → build，不含 e2e |
| `npm run dev` | 启动开发（HMR） |
| `npm run test` | 全量 Vitest，非 CI 默认按文件串行执行 |
| `bash scripts/run-e2e-1024.sh npm run test:e2e` | Linux 常规 Electron 真窗测试（私有 Xvfb 和 Openbox，自带 build，[环境要求](docs/DEV-SETUP.md#5-基线核对达到预期口径才算环境就绪)）；Windows 本机直接跑 `npm run test:e2e` |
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
docs/           活文档群（architecture/security/DEVELOPMENT/DEV-SETUP/ROADMAP 等）+ adr + design
```

测试数、覆盖率等一切数字以 CI 输出为准，本文档不写具体数字。
