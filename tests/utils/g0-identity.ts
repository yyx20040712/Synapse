/**
 * [F-TESTSYS-01 G0→T3 单源迁移] 旧路径仅显式 re-export 新 main 单源——只读验证器
 * 实现已迁入 `src/main/controlled-identity.ts`（迁入而非复制：迁移动因、边界声明
 * 与约束全文随迁至该件头注）。本件零校验逻辑、零行为面；既有调用方
 * （g0-owner / g0-budget / 两份 G0 单测）经此保持原导入路径与原值/类型身份
 * （`===` 加严断言在 tests/unit/g0-identity.test.ts 与 g0-owner.test.ts 在档）。
 *
 * 指定位形式（W 树 tsc 门与 Node 24 原生 TS 运行时实测，探针
 * A/t3-review-r2-node-GsWjzsee 同款）：`export *` 走显式 `.ts` 指定位——Node 24
 * type-strip 要求显式指定位；tsc 侧 TS5097 报在本行，由紧邻行 @ts-expect-error
 * 压制（不得为消除它修改表外 tsconfig——R2 审查约束）。`export *` 在类型面同时
 * 转出全部值与类型导出（原值/类型身份 `===` 不变），运行时只承载值、类型被擦
 * 除。两门与独立 Node 宿主导入验收同绿（A/t3-node-host-import）。
 * 返工 r1 F6：逐名再导出清单收敛为通配转出（有效行预算目标 ≤12）。
 */
// @ts-expect-error Node 24 native TypeScript runtime requires the explicit .ts specifier (TS5097; do not amend out-of-scope tsconfig)
export * from '../../src/main/controlled-identity.ts'
