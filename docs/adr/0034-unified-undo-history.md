# ADR-0034 统一撤销历史契约与 reader 装配

日期：2026-11-27；2026-11-29 增补 W1 隔离课题历史协议、W2 阅读器批注新增隔离接线、W3 脉络单节点位移隔离接线和 W4 批注文字失焦因果与局部文本撤销隔离接线；2026-12-08 增补 W9① 总评（全文笔记）隔离正向与局部和解接入、W9③ 独立批注删除（可逆动作＋重建改指）接入、W9④ 独立边编辑载荷族（画边/改标签/设或清 via/换端/独立删边）接入；2026-12-09 增补 W9⑤ 颜色/行名载荷族（既有边线形/颜色与色行名）接入、W9⑥ 悬浮笔记载荷族（建/改正文坐标/删与残稿来源区分）接入。 同日增补 W9⑦ 拖放重排（月组槽位复合项）接入、W9⑧ 删节点级联复合项接入、W10 数据单源投影（星标跨页、侧板全文笔记/片段重读、图侧论文信息与引用预览失效重读——零业务记录）。2026-12-11 增补 W11-T：W2 测试专口（window 受控对象、指名包装与 fresh prepare 分支）退役，逆向统一经正常工具栏与快捷键的共享执行体；同批 W5 测试钩子（__synapseW5FinalizeTestHooks 族）退役，定稿失败/延迟窗改由真实 IO 测试世界驱动（目标行拒写一次/真实写扣交付，unit 走 test-owned coordinator＋SQLite）；W3 驱动与隔离启动支路保留。状态：共享内核、reader 启用、W1 隔离协议、W2 隔离接线、W3 单节点隔离接线和 W4 失焦因果隔离接线已接受。工单：F-UNDOHIST-02（跟踪 W11 生产安全门与启用核对）。

## 背景

reader 有操作层与文本值层两套历史；lineage 有 per-folder 命令历史；library
尚无撤销历史。三域的深度、生命周期、冲突裁决和写序相似，但接口不同。统一
撤销已由用户裁决采用共享内核加域适配器，不为历史新增 SQL 表；实施分批。
第一批建立契约、行为基线、共享内核和启动装配。第二批交付 reader 条件写、
共享栈接线、结构事件和解与 `reader` 生产档。W3 把脉络单节点位移接入隔离课题
历史；脉络复合写随 W9④–⑧、删除清史与图替换随 W7a/W7c 接入隔离档；library 不迁移（2026-11-29 产品裁决，见决策 9 与「library 范围」节）。

## 决策

1. 统一历史的可写栈由共享 registry 唯一持有。读取深度、栈顶或命令状态
   不创建 scope；领域适配器不得保留第二份可写 past/future。
2. `HistoryScope={workspaceId,domain,scopeId,sessionGeneration}`。`scopeId`
   使用有类型元组，不拼接解析。registry 按 workspace/domain/scopeId 保留已用
   generation 直到 `reset(workspace)`；同键关闭后同代或旧代重开拒绝，新代仅在
   旧 active dispose 后开放。旧代回执不得结算到新 scope。
3. `HistoryUnit` 保留领域载荷、命令名和变更集。结果保留
   `applied/noop/blocked/failed/conflict/superseded`；`conflict` 必携开放
   `domainReason:string`。`HISTORY_STALE/HISTORY_PAPER_MISSING/`
   `HISTORY_FOLDER_MISSING/HISTORY_GRAPH_INVALID` 是现行领域映射，不是封闭枚举。
4. 领域在 `open(scope,{redoOrder})` 固定重做取顶策略并捕获为标量：reader
   操作层和文本层为 `head`，lineage 为 `tail`。undo 顶恒为 past 尾；`peek`、
   `settle` 和 `dropTop` 使用同一 top/index 函数；head 的 future 截尾，tail 的
   future 截头，past 恒截头。深度恒为 `HISTORY_DEPTH_MAX`，调用方不能覆盖；
   `lookup` 不重建栈，也不改变策略。
5. 命令结算端口按 `beforePrepare/afterPrepare` 选择选中时点。lane 入口、
   prepare 返回后和 execute 紧前都同时核对 `registry.lookup(scope)` 仍是原栈且
   领域 `admitCommand()` 通过；execute 前失效返回未派发 superseded，execute 后
   失效返回已派发 superseded。prepare 失败、execute 返回非 applied、noop 或
   迟代回执都不移栈。领域通过 `settlement` 返回反向单元、延后输入和缺失策略；
   pending 是新正向编辑，总是清 future 并追加 past，不清 past。成功后移栈、
   领域改写和回显在同一通知抑制边界完成，订阅只发布一次。
6. reader 批注和总评普通写、以及 reader 历史反向写，都使用 main 事务内的
   strict expected 端态检查。请求携带 expected 时，main 先核对课题、文献、
   目标身份和业务端态，再调用原 repo 写；任何检查失败都零写返回 CONFLICT，
   不得降级为无条件写。预期端态由命令捕获的 before/after 与普通写快照提供，
   排除可独立刷新的 `updatedAt`。总评历史 unit 冻结方向两端行：普通或本命令
   预写成功回显锚定 undo，本命令 undo/redo 成功回显重锚对向方向；权威重读不
   得改写历史 expected。权威读确认缺行只清普通写 expected，历史 unit 仍保留
   原端态。权威读取失败后的普通读取确认缺行，同样只清普通写 expected。初始缺行经空正文 undo 后保留物理 Note 行，该非空回显可继续驱动
   redo。权威读取中或失败时，普通写、裸预写和显式保存都零 IPC；当前成功响应
   采用实际行或缺行并只给显式定稿当前重试基线。普通写进入队列时捕获 expected
   和代际，队列任务在 IPC 前复核原代际与读取门，旧任务即使业务正文相同也不
   提交。迟到回执遇代际变化只保留冲突待复验。批次重建回显必须重
   锚所有相关历史项的服务器拥有字段，并保留各自的业务值。裸写回执携带真实
   row 和实际覆盖 unit；persistRaw 只写命令起步快照，等待期输入保持 pending。
   缺当前端态时，补裸预写必须有同一命令起步待存快照证据，否则零写。
   普通回显按 afterText 精确命中连续 unit；settlement pending 按 scope+unitId
   初始化，仅首项 beforeRow 取反向回显，后续项只继承已 present 的前驱 afterRow。
   批注文本 unit 创建时预留 operationUnitId，普通写消费预留并改绑实际入栈的
   comment-edit open.id；同会话合并 replacement 保留 settle 身份。反向写上下文
   携带该 ID，无活动会话时按 ID 精确推进关联项，无匹配项零副作用。
7. reader 操作层与文本层接入共享 registry 后，结构事件先推进 reader 权威
   代际，使在途历史命令的准入失效；随后对已打开篇经真实 annotations/notes
   读重读权威值，不清历史。事件起步按篇冻结权威读取；权威读取中发起的普通读直接让位，普通读旧成功/失败、
   在途写回执和旧 idle 定时器都按该代际拒绝，tab 在 annotations 返回前关闭
   时释放旧标记且不占用重开后的读取。结构冲突后，卸载 flush、idle、persistRaw 和自动
   closeout 都零写；等待在途写落定后再次复查冲突，命中则返回失败且零重试。
   只有显式保存/定稿能用最新权威 expected 重试；该权限只在本次显式 flush 调用
   内部传递，在途失败回执仍作为本次句柄终态返回，不在同一 flush 自动重试。
   本地未决草稿保留并可重试，
   已提交但回显未应用的命令按已派发 superseded 处理，不应用陈旧回显。reader
   操作命令的预写失败返回 `write-failed`，并在释放预写句柄前完成成功命令的
   文本代际通知。
8. `SYNAPSE_UNDO_ROLLOUT` 按 `off/reader/lineage/library-basic/library-composite/all`
   解析。缺省采用本版上限 `reader`。非法值回退 `off`，高于本版上限
   的合法值回退 `reader`，两种回退均产生诊断。显式 `off` 在重启时选择旧
   reader 后端。`reader` 选择共享历史和条件写。main 固定一次启动档，经
   query 传给 renderer。
9. `off` 下的 reader 旧历史请求约定不变；`lineage` 及以上档位未启用，生产上限
   为 `reader`。library 不迁移：2026-11-29 产品裁决规定文献库数据（元数据、星标、标签、移夹、文件夹新建改名）沿原入口即时提交、不参加课题全局定稿与撤销，文献和文件夹删除不可恢复。

10. W1 增设隔离的课题会话历史协议，生产入口仍按第 1–9 条运行。一个活跃课题会话的 main 协调器唯一持有全局 past/future、历史版本、代际和请求终态账本；renderer 只读投影和局部文本栈不写该栈。新课题会话清掉旧代栈与账本，旧代命令零写并返回过期。每代请求序号由调用端从 1 连续分配；同号同冻结载荷共享执行与终态，异载荷拒绝且保留原记录。已登记拒绝、无变化、回滚失败和派发前取消不移栈、不改版本，同 ID 重试返回原终态；执行等待取消返回结果未知，事务结果仍是权威。已分配而命令未到达的请求可用原冻结载荷登记已取消，避免确认水位永久缺号。请求查询携带被查代际和当前权威代际、版本。
    线性化点是最外层同步 SQLite 事务成功返回。逆向命令按当前栈顶单元所属领域等待领域队列，在事务内复核预期版本和栈顶，领域适配器核方向、unitId、归属和端态后才写。协调器在同一事务内校验实际写回身份并准备结算单元，事务成功后按实际回显移栈和推进版本。非提交结果和写回校验失败均回滚事务。提交事实、已提交终态、版本和栈先登记完成，然后才发布通知或让响应可取。发布异常保留提交事实，只冻结依赖历史游标的逆向命令；已在领域 admit 上等待的逆向恢复后仍做终检。恢复重发当前权威快照，发布仍失败时保持逆向冻结。renderer 经 rebind 显式装入新代并重置确认水位，同代按版本推进，旧代消息不改变投影。只有已登记的终态可参与连续确认，版本拒绝和结果查询可触发读取权威快照。W2 在显式隔离构建、`SYNAPSE_USER_DATA` 临时课题目录和非打包进程中装配最小 IPC；逆向经正常工具栏与快捷键的共享执行体入口（W11-T 退役 window 测试专口）；常规构建、打包产物或显式 `off` 不装配；空字符串目录覆盖视为默认启动。main 按实际启用结果传递 preload 参数，renderer 按实际桥选择入口。W2 正向 IPC 白名单只接收 reader/annotation-create、单篇 scope、草稿 schema 和两侧 pending，SQLite 异常按 failed 回滚，只有 Reader 条件冲突为 rejected。正向只支持真实 `SelectionLayer` 批注新增：入口先预备并冻结课题、代际、请求号、tab 实例和输入，再沿原篇链提交；成功不调用 B8 本地 `pushUndo`。提交结果未知时，同一 tab 实例、选区与输入保留原冻结请求并按原号核账；明确终态后释放。已提交终态携带本次冻结的 `settledUnit`，同号重试复用原结算单元，当前版本和提交版本保持原义。新增及重做新增的回显在已知更晚权威快照存在时使用 past 中该单元的当前批注身份；该单元不在 past 时只完成 UI 收尾，不重新显示旧行；当前 UUID 已在标签页显示时同样只收尾，不重复追加。隔离档逆向命令按课题、篇、标签页实例和方向在异步准备前同步共享一次入口执行；结果未知时仅保留原请求号、版本和目标供重试，明确终态后释放。业务回显独立于快照同步与连续确认；后二者传输失败不改变已提交结果，确认缺口留待下次现有交互处理。撤销移除使用已冻结目标，不依赖可能被后续新增清空的 future。逆向由共享执行体先冻结投影顶和版本，再入篇链用原冻结代际提交；成功和拒绝都复用 W1 投影账本并按最大连续终态水位确认。协调器沿用默认随机 processEpoch；组合根在启动和成功切换到不同 workspaceId 后显式建会话并持有当前 generation；同课题改名导致的目录迁移保留代次和历史，隔离 IPC start 只读该 binding。reader 适配器复用条件写事务内同步体；重做用最近实际标注 ID 声明缺行，每次重建由真实 insert 生成新 UUID，并在同事务准备同篇类型化引用单元的完整替换，事务成功后安装到两侧栈。
    每课题会话的有效历史（栈上 past+future 合计）恒 ≤64（W11）：第 65 个有效正向先按既有分支规则清 future，再在同一同步段截掉仍超出的最老业务身份，随该笔提交的单次版本/发布完成、不删数据库业务行；undo/redo 只搬移一次、总数恒定；拒绝表、确认水位、renderer 局部文本栈与重挂资格表不随容量截断。合法重挂经同一容量裁决（保原锚原位、不清 future；插回者自己最老被再截为净零变化，登记 no_change）；锚前驱被截的资格在同一同步段确定性释放，缺锚拒绝不猜新位置。常量单源=`src/main/services/history/topic-history-capacity.ts`；第 4 条的 `HISTORY_DEPTH_MAX=10` 是 B8 registry 各域深度，保持原义，main 课题容量不延伸到 B8。
    G 批（按键清除与拒绝复活）增补：`TopicHistoryUnit` 增可选 `entityDeps`（类型化实体键，单源=`src/shared/history/topic-entity-deps.ts`；键区分 paper/folder/graph/node/annotation/comment/note/floating-note/tag/graph-meta/edge 及 edge-pair/paper-tag 复合键；forward 与 inverse 两端引用键的并集判整单元）与可选 `sourceInstance`（来源实例身份）。生产适配器在事务内以实读/回显身份重建可信 deps（W2 两端=paper+实际 annotation id、重建后两端改指新 UUID；W4 两端=paper+annotation+comment 同 id；W3 两端=graph(folderId)+node(nodeId)、节点有 paperId 时加 paper、不加相邻节点；renderer 指定值不作清除判据）。清除只经协调器 `evict(generation, cause)` 同步单口（领域执行体已迁 `topic-history-domain-runner.ts`，协调器薄转发）：`cause=delete-entities` 只收 main 删除事务实读键，双侧稳定过滤命中单元（保序、不逐顶 pop、不清无关 future）、独立遍历 remountGrants 的 grant.unit 摘相交资格，并把键登记为会话内永久拒绝键（换代随会话废弃、finalize 不解禁）；`cause=expire-scope` 只收旧实例边界（reader=已关 tab instanceId、lineage=被替换图旧会话身份），按来源实例身份等值匹配双侧清除并把该实例记入截止集，不登记任何永久实体键——同篇重开/新图会话的新单元永不被旧边界命中，撤销正常可用（G 放行用例）。sourceInstance 经请求契约必填字段传输，reader/lineage 生产接线分别随 W7d/W7c 落地；单元缺席该字段保守不命中 expire-scope 匹配。三次准入（选顶、领域 admit 前后、最外层事务结算面）共用同一匹配器：命中已删键或截止实例即终态 rejected（稳定 reason `history-entity-missing`/`history-instance-expired`，CONFLICT 语义）零 SQL；离事务提交最近处由适配器重建可信 deps 终检，命中即回滚零残留。实际改变双侧或摘资格才递增一次版本并在同一同步段发布；请求号账本、已提交终态与确认水位不清；`lastFinalizedVersion` 不动；重复事件无第二次副作用；发布失败沿 publishFault（重读权威，不重放写）。清除同步段登记后经隔离单向事件 `topic-history/evicted`（generation+version，严格 schema；无实体自由清除接口）通知 renderer；renderer 订阅件（`topic-lifecycle-client.ts`）仅同代且较新才拉现有权威快照并按投影单调 refresh，未绑定不自动 bind，常规构建零通道、订退成对。
    W8 增补（committed 回执语义）：`TopicHistoryResponse.reason` 取值域扩展——真写
    （事务内有实际 UPDATE/INSERT/DELETE）维持缺省不携带；零写移栈（W4 逆向目标端态
    已达，零 SQL 写、仅移栈记账）恒携带共享常量 `TOPIC_HISTORY_COMMITTED_ZERO_WRITE`
    =`'zero-write-settled'`（单源=`src/shared/history/topic-contract.ts`）；noop 沿用
    `'empty'`/`'unchanged'`，rejected/failed 携带各自原因词。W4 零写移栈的移栈、版本
    与载荷行为不变。renderer 成功后定位的判据＝「committed 且 reason 无零写标记」
    （对应 wave-plan「取消、零写或失败都不触发定位」；判读单源
    `topic-locate-eligibility.ts`，reader/lineage 两域同引）。

11. W3 只在既有 W1/W2 隔离组合中启用脉络单节点位移。普通构建、打包产物、显式
    `off`、复合拖拽和既有拖动落位仍走 B8 原路径；不新增常规用户手势或图历史按钮。
    正向入口复用现有图 store `moveNode`，在图页挂载和图链闸通过后冻结 workspace
    store 已发布的当前课题、图、节点、前后坐标和同一课题 session 引用；链入口同步
    占位，请求号留到链内 drain 后真实提交前分配，transport 异常留下结果未知时按原
    意图保留原冻结请求。每幅图一次只保留一个结果未知隔离意图；同图其他隔离意图
    等待其明确终态，同图写链继续保持串行，不建跨图恢复层或全局重试设施。
    链任务走同一图写队列；W1 最外层事务复核节点身份、图归属、方向和精确前置坐标，
    只通过既有 `patchNode` 写 x/y 并保留非坐标列；null 坐标按原值恢复。drain 成功的
    clean 收尾不得让链停留在 clean；真实位移或逆写 IPC 前恢复 saving，链收口仍用
    现有相位结算。逆向入口同样取已发布课题 ID，先取权威投影顶并冻结 unitId、版本、
    领域和图 scope，再入图链；pending 只在 drain 和当前图、图页准入通过后、真实
    submit 前登记。drain 失败、派发前切图或离开页面不遗留未发出的旧栈顶。跨域权威
    顶不跳过，栈顶不符按 W1 拒绝。已提交回显只按响应结算单元更新原会话坐标，准入
    判据是原会话存活、folderId 和图代际未换；已切到另一幅图时目标图投影不变，切回
    原图可见落库端态。快照或确认传输失败不改变已提交业务结果，确认缺口沿 W1 投影
    水位在下一次现有交互补齐。已提交回显每条只推进一次本图 `unfinalized` 和
    `editRevision`；无变化、拒绝、重放和已知重复回执不多计。不使用全局课题版本比较
    丢弃原图回执；reader 或第二幅图推进版本不使原图坐标失效。逆向选顶快照异常走
    现有方向错误反馈并收尾失败，准备失败不分配请求号。两域使用同一课题权威顺序；
    先提交的正向单元可迟到交付。迟到旧撤销命中新顶时零写、不移栈，后续从实际顶
    继续撤销或重做。W8 全局命令沿用本条所属图规则：命令入口在第一次 await 前
    同步占域无关在途槽（同向共享执行、反向安全拒绝、不复制冻结请求），读顶后以
    界面当前显示图身份核对栈顶单元 `scopeId[0]`，不符零请求号零写、不自动切图、
    不扫描越过栈顶；已派发未决意图同向领取在途执行或按原号核账，仅无同向候选且
    存在反向未决时整键拒绝；被定稿覆盖的迟到回执只结算原会话，不派发定位。

12. W4 只在既有 W1/W2/W3 隔离组合中接线批注 comment 的保存与失焦因果；脉络
    悬浮笔记不在本条范围（总评的接入见决策 13 W9① 增补条），全局快捷键与图
    链动作的接线由 W8 兑现（本条原排除句就此废止），常规构建保持 B8 行为。W8 隔离档下输入框外 Ctrl+Z 与
    重做双键（Ctrl+Shift+Z/Ctrl+Y）经 App 级唯一 keymap 注册派发至课题唯一业务
    历史，输入框内保留本地撤销重做；所有业务视图非编辑区均可发起，reader 顶
    成功结算后可跨页定位（沿 INV-20 单入口 locateAnchor），图顶仅限当前可见
    本图（无可见图界面对图顶零写拒绝、栈不动）；成功且实际有业务写（决策 10
    W8 增补的零写标记判读）才触发一次定位，图侧为本图幂等选中＋越界时滚动
    可见（两件可独立关闭），阅读器记录按既有篇与锚点定位；取消、零写、失败
    与迟到回执均不定位。comment 的全部自动保存路径（1.5 秒空闲、blur/flush/closeout、history
    命令预 flush）在隔离档走新的 `annotation-comment-save` 正向命令：请求号在
    边界 prepare 段分配（入篇链前），重试键=请求号+冻结载荷；载荷携带完整
    before/after 标注行，after 行=before 行仅替换 comment。main 侧写体在协调器
    最外层事务内执行条件更新：端态门=事务内实读行的身份、归属与课题核对，不
    要求 comment 等于冻结前值（补写语义）；comment 已等于目标值折叠为 no_change
    （零 SQL 写、零单元）。撤销写回前值、重做重写后值，均携带严格整行 expected；
    提交结算的 undo/redo 前值取事务内实读行——旧写成功但落后一个修订时，补写
    单元的撤销回到实读行而不是冻结值。每次成功且实际改变业务值的自动保存恰一
    条 W1 单元；失败、无变化、重复回执零条；B8 操作层记账（recordCommentEdit/
    touchCommentEditAfter）在隔离档对 comment 目标停用，局部文字栈保留供本地
    Ctrl+Z；总评在隔离档经 `paper-note-save` 正向命令与总评严格分支和解接入
    （W9①，见决策 13）。
    失焦因果边界：编辑退出（blur、显式退出、切目标、选择模式关闭、卸载）在同步
    段冻结课题代次、篇、批注身份、编辑代际、修订与结束值，并为该修订取得篇链位
    置（tab-write-lane）；意图任务排在在途写之后执行，执行时比较实际回显与冻结
    值——相等零写，不等（含旧写失败）以事务内实读行为 expected 补写冻结新值；
    重复收口复用同一收口句柄，快照换代判废旧意图零写。收口句柄登记篇级等待表
    （键=课题:篇:tab 实例）；SelectionLayer 隔离保存派发前等待同键全部句柄：同
    值已确认或最新版已提交才允许高亮，前序明确失败保留文字、选区与既有错误呈现
    且高亮零派发，结果未知按请求 ID 核账（同号重试一次，只结算一次），目标换代
    或取消尚未派发的高亮零提交。
    局部文本撤销不新增全局正向记录：实际逆写沿既有严格整行条件写落库，成功后
    派发 `text-local-reconcile` 和解命令（与逆向命令同走协调器 commandQueue，
    零 SQL 写）。比较判定由 reader 域判定端口给出（指纹剔除 updatedAt 类易变
    字段），协调器只接收标准化判定并执行栈结算：实际端态=单元前值（完全抵消）
    移除该单元（可执行顶后移），实际端态=单元后值（仅限 past 侧）栈不变，
    介于两者按 replaceUnits 语义把 forward、inverse.redo 的后值与 inverse.undo
    的期望端态改指实际端态（全局重做写实际端态）。栈实际变化（移除/改指/重挂）
    递增 session.version、发布并返回 committedVersion；零变化不动版本不发布。
    关联单元处于 future 侧属规划外语义，拒绝执行并停报呈裁。完全抵消后局部重做
    使实际端态回到已移除单元的后值时，和解重挂该单元（原载荷原位，不新建记录、
    不换 ID）：移除响应携带的侧与邻接锚由 renderer 持有并在重挂请求原样回传，
    重挂不清 future、不搬移其他单元，重挂用新请求号与期望版本，unitId 已在栈内
    返回 no_change，同号重试只插一次；重挂后全局撤销重做与未发生局部往返时一致。
    W4 返工批语义：受控全局撤销/重做入口按已结算载荷更新原 tab——comment 保存单
    元的撤销回前值行、重做写后值行（重建重映射后的最新载荷优先），入口成功返回并
    可从实际顶连续推进；重建批注的依赖重映射覆盖 comment 单元的 annotationId、内
    嵌整行 id 与重建再生字段（createdAt 等取重建回显行，comment/updatedAt 保留原
    载荷语义）。高亮等待凭据承载指定修订的权威终态：每注解最新终态记录不随句柄释
    放消失，失败保留至同注解成功替代修订或显式放弃（删除）清除；SelectionLayer 在
    等待后、异步准备后与真实提交前复核冻结的选区意图与 tab 实例——Esc 取消、选区
    替换或换代使未派发的高亮零提交，已分配请求按原冻结载荷登记已取消终态（新增
    `topic-history/cancel` 通道，零业务写、无确认水位缺口）。删除发起后未起步的排
    队保存不发 IPC、不写行、不新增单元；派发前与同号核账前均以最新代际复核。
    W4 二轮返工批语义（复审 RR1-RR4）：取消是终态——cancel 响应携带登记后的实
    际终态（unknown/result_unknown/unrecorded 原样返回，不把未知、未登记或失败
    伪记为已取消），renderer 观察后并入连续确认水位推进，已登记取消不留永久缺号。
    高亮等待凭据取消与业务失败分流：判废/换代/放弃路径对本次尝试零凭据（已放弃
    任务不得重建失败凭据），只有真实业务写失败保留失败凭据（既有失败凭据仍由
    R3 语义保留至成功替代或显式放弃）；已派发保存收到实际终态后、应用回显/错误
    呈现/发布凭据之前同样复核放弃资格——已放弃则凭据位零重建、零错误呈现，已到
    达 main 的命令照常登记确认（水位不缺口），目标仍有效按原语义处理（REV6-1）。
    零写移除只认显式证据（主控修正裁决，取代
    此前「扫描同注解全部关联单元」）：和解仅结算局部撤销意图携带的关联 unitId——
    仅当事务内实际端态=该单元前值（完全抵消）时移除；不以「实际端态碰巧等于某
    past 单元前值」移除任何其他单元（同值巧合不是抵消证据，可执行历史保留），
    实际端态等于关联单元后值→栈不变；凡执行前发现实际端态已等于该方向写目标的
    关联单元，撤销/重做零写结算并移栈（不再 no_change 卡顶）；future 侧与链式重
    做维持排除（拒绝零写兜底），不扩大语义。SelectionLayer 选区意图复核仅限派发
    前（准备期 Esc=零提交）；高亮真实派发后按 Esc 不丢已提交回显——按 W2 既有
    tab 实例语义回写（迟到回显不覆写新 tab）；收尾清选区按选区身份判定仅限隔离
    档，常规 B8 档保存成功保留原收尾（清选区/自绘层/签名缓存，派发后 Esc 不豁
    免——REV6-2）。和解已提交但响应丢失时按同号核账补齐终态。

8. W6 三类用户切换定稿门（形态 A）。单一判定点 `topicSwitchGateVerdict`
   （`src/renderer/app/topic-finalize/switch-gate.ts`）：常规构建与显式
   `off` 在此单点短路 pass=零门装配（不依赖调用方判档）；隔离档第零级
   空课题豁免——当前课题无可定稿对象（`topic-work-empty.hasNoFinalizableWork`：
   reader tab、总评待写、脉络会话、悬浮笔记草稿、在途历史意图五类全空，
   其中脉络会话按**可定稿内容与待写承载**判〔启动期物化的零内容 `__main__`
   会话不算〕，且 W1 投影两侧零有效单元）时直接 pass、不要求凭证；此后
   flight 在途=busy、定稿凭证失配或缺失=blocked（第零级→busy→blocked
   优先序；W1 past 或 future 任一单侧非空即不豁免）。三类用户
   挂点各自薄守卫一行：库页选夹与去文献库共用
   `blockFolderScopeSwitchUnlessFinalized`（值级键 `sameFolderScope` 同值
   豁免——同夹重选原语义零触）；右键进图=组合预检
   `blockLineageOpenUnlessFinalized`（本次导航终态两维：目标图≠当前活动
   图 ∨ folderScope 值级将变，任一变化＝**进入门判定**——非无条件拦，仅
   verdict=busy 或 blocked 才拦，常规档、第零级空课题豁免命中、有效凭证
   放行均照常；同图且同夹沿原语义豁免——纯值级键会漏拦同夹异图换图）；
   图页 picker 与挂载效应共用
   `blockGraphSwitchUnlessFinalized`（同图重选豁免、同图挂载短路保持其
   前；恢复载入后异图首次挂载同按门拦——被拦留在恢复图，定稿入口同页可
   达）；课题卡与新建即切经 `workspace.store.switchTo` 的可选 `gate`
   注入（幂等之后、dirty 确认之前；被拦返回 false 零副作用零 IPC）。文案
   三常量（wrapper 各持本面、toast kind=info，不做文案参数穿透）：
   W6a/W6c=「请先到脉络图定稿课题，再切换」、W6b=「请先定稿课题，再切
   换」、busy 三面共用「定稿进行中，请稍候」。内部收口不消费门：删夹回
   退、folders.changed 选中夹消失回退、reconcile fallbackToMain、
   applyRecoverySession 恢复载入、open-lineage/open-library 总线消费。
   W6c 清史时机（形态 A——单一入口、档位判定在内部）：`prepareWorkspaceSwitch`
   签名与注入面零变，内部按 `!topicHistoryIsolationActive()` 判档——
   B8/off 档清史仍在 prepare 内（原行为逐位不变），隔离档跳过清史；
   release 保持 prepare 成功后、switch IPC 前的现位（onConfirmed 链零改
   动）；清史（reader close+registry resetWorkspace）迁出为导出函数
   `clearAllMemoryHistoryForSwitch`，由 ViewHost 仅在隔离档经
   `switchTo` 的可选 `afterSwitch` 注入，在 switch 成功后、reload 前同
   步执行；store 层以 try/finally 保证 reload 必达（afterSwitch 抛错不
   得使 renderer 滞留旧课题）。失败窗三段边界：拒绝窗（busy/
   importInFlight/NOT_FOUND[W 态]/confirm 取消/prepare false/门拦）零库
   副作用可重试；半程窗（assembleInto 抛=旧库句柄已关、指针已写、main
   代际未换，按档分写：隔离档清史未执行〔afterSwitch 仅成功路径〕→历史
   保留——历史保留≠库连接保留；B8/off 档 prepare 内已清史→历史不保留；
   两档均不保证旧库句柄可用，不新增回滚机制）；成功
   窗 reload 后旧代随 main newSession 换代失效；再次切换仍经同门——当前
   课题无可定稿对象（第零级豁免）时直接放行，否则须先定稿。W5r1 互斥（topicFinalizeBusy 拒并发＋
   prepareInFlight 包装）留在 prepare 外层包住两档。

13. W9① 只在既有 W1/W2–W8 隔离组合中接线总评（全文笔记）的普通写正向与局部
    文本撤销和解。隔离档总评全部自动保存路径（1.5 秒空闲、blur/卸载收口、逐
    篇与全局定稿 flush、history 命令预 flush）经 paper-note-save 正向命令：载
    荷冻结 contentMd 与物理 expected（null 只表示初始缺行，空行以整行表达），
    main 侧沿 notes.save 同一严格条件写体（reader-write-guard 抽取的
    noteUpsertInTransaction 单源，notes.service expected 路径同批复用）在 W1
    外层事务内核课题/篇/物理 expected 并实读 before，按业务正文判变更（同值
    no_change；初始缺行且目标空文=零业务变化，不为定稿/自动保存造行造项），
    写后实读 Note 回显，deps=paper+实际 noteId。首写撤销=更新同 ID 为空行（不
    是 notes.remove，ID 不变），redo 以该空物理行作 expected（指纹剔除
    updatedAt）；重叠端态零写移栈沿 W8/R11 zero-write-settled 标记。局部
    Ctrl+Z/重做逆写独走原裸写体（api.notes.save 严格整行条件写，不入 W1 正
    向），成功后派发原 text-local-reconcile 的总评严格分支（reader 判定端口
    分件 judgeNoteUnit；单元前值=before ?? 同 ID 空行——在场空物理行与原逻辑
    空基线在同 id 上可比），协调器零 SQL 栈结算语义与 W4 同源：完全抵消移栈
    ＋重挂锚入资格表、部分抵消改指 after 侧与两方向 expected、局部 redo 原位
    重挂。renderer 收口句柄与篇级等待表沿 W4 同型驻 notes-topic-write（键=
    课题:篇:tab 实例），高亮（W2 失焦因果）与 W5 全局收口经共享等候口
    （renderer/shared/history/note-topic-ports）追加等待总评收口终态——先失
    败后点击不放行，同篇成功替代修订放行；等待中新输入留 P（含同字新修订）。
    无变化与写回分型：no_change 按只读权威行校验当前修订，不捏造 Note/时戳消
    P；缺行且无业务输入只确认零业务写、保后来 P、不调用真写回调。丢回执沿 W1
    惯例同号同载荷核账重试一次；transport 失败零降级普通 IPC。W8 对
    paper-note-save 开放双方向读顶与逆写：Note 回显经组合端口回喂 notes 权
    威基线（按方向重锚）与显示值采纳——不塞 tab.annotations、不捏造批注锚，
    定位=原篇篇级 anchor:null；新草稿在场只更新基线不覆盖输入。常规构建与显
    式 off 零装配零行为变化；B8 本地文本栈（FIFO/rebase/回显台账）保留。

14. W9③ 在既有 W1/W2–W8 隔离组合中接线独立批注删除（可逆动作）与重建改指。
    隔离档真实菜单删除（confirm、草稿出表、代际自增、放弃收口原样）经
    `reader/annotation-delete` strict 正向命令：载荷携带冻结整行 expected，
    main 侧在 W1 外层事务内严格比对非空实读行（annotationDeleteStrictInTran
    saction——不可用裸幂等 ack 当实删）、删除、删后核缺席；结算 forward=实读
    删前行、inverse.undo=重建载荷（冻结业务行的 input 投影＋无回显）、
    inverse.redo=forward，deps 两向=paper+annotation+comment。undo=从冻结业
    务行 insert 重建（新 UUID/新 createdAt、业务值保留；insert 后 findById 核
    真实行，核读失败整事务回滚零残留）；redo=再删除严格期望最新重建行。凡重
    建（本片撤删与 W2 重做重建同路）都用 relatedUnitsFor→类型化改指器
    （reader-topic-annotation-remap：reference/comment-save/create/delete 四
    类载荷三侧＋内嵌实读行＋deps）→replaceUnits 同提交改指两侧；重建的新
    id/createdAt 取实回显、各历史前后业务值（含锚/正文）保留，旧 UUID 在两侧
    新可执行载荷中消失。renderer 成功面只停 B8 `pushUndo(kind delete)` 一处
    （W1 单元单源），墓碑/草稿/代际失效/置 U 原样；明确失败回补仍属原代的草
    稿留页可重试，结果未知保原号（同号同载荷重试一次，不伪记终态）。删除成
    功即清除该注解的局部和解关联与重挂资格镜像
    （clearCommentAssociationsForAnnotation）——旧文本目标的遗留关联/资格不
    以旧 UUID 重挂（迟到的局部回执与旧 grant 失去 renderer 派发源）；main 侧
    旧 id 载荷经重建改指与和解判读（unrelated）及版本门失效。W8 对
    annotation-delete 开放双方向读顶与逆写：undo apply=重建实回显行（真实新
    id；回执滞后窗按当前权威行判读，已重删实体判 none 不复活）、redo
    apply=remove 重建 id；定位按方向取本方向删前行锚（W9③ 重做取 forward 重
    建回显行、W2 撤新增取 inverse.undo 冻结行），annotationId 不传不闪已删
    rect。批注删除≠文献删除：不调用 papers/folders 永久删除、不触碰
    `.trash`/paper 行，W7a 拒绝键仍按 deps 整项清除删除单元。常规构建与显式
    off 零装配零行为变化（B8 原删除路径逐位保留）。

15. W9④ 在既有 W1/W8 隔离组合中接线脉络图独立边编辑载荷族：画边（∅→E）、改
    标签、设或清 via（加/拖/删拐点、清/重置走线）、换端、独立删边五个子型，
    各一个 strict 正向命令成员（`lineage-edge-contract.ts` 分文件——每子型只
    含该手势字段：dashed/color 不属任何④子型载荷，编辑/删除的 missing 不得变
    upsert 新建）。renderer 冻结在命令层手势原参＋lane 薄壳完成（会话身份/
    代/epoch/expected=冻结业务形状 null 归一；画边 UUID 意图捕获一次，身份键
    剥离 edgeId——同手势重复 UI 事件与已派发未知的原号核账重试命中同一意图）；
    链位复用 lineage-topic-isolation-lane 既有 per-graph 单 owner（unknown/
    flight 槽经门面共享，不另造一套）。main 侧 lineage-topic-edge 执行体：W1
    外层事务内实读实际行/图终检（workspace/scope/语义比对冻结形状——排除时间
    戳），从实际行合成合法变更后经既有 service 写面落笔（upsertEdge 单边守卫
    自环/悬空/跨图/重复/成环/via/锚与普通写逐字同源）；换端只改被抓端锚并清
    via（固定端从实际行保持）；同值 no_change 零写。逆向三形状
    （edge-create/edge-remove/edge-update=规范时序载荷）经既有
    lineage-history-unit 同体执行（嵌套 unit()=同一连接 savepoint——探针
    graph-atomic-closure A 相实证外层单 COMMIT；指纹核对、归属图、最终图守卫、
    恢复时戳单调、原 id/createdAt 精确恢复）。结算 forward/inverse 三槽同一规
    范时序载荷（create={before:∅,after:原行}；remove={before:期望行,after:∅}；
    update=全行前后），方向由 history-unit 走查决定；结算 forward 恒携带本方
    向实际端态（echo 判读单源，node-move 同约定）。deps 两向=graph+实际
    edge+有向 pair（换端含旧/新两对）+两侧节点+其绑定 paper（事务内事实图重
    建）——W7a 永久删键仍按 deps 整项清除。renderer 回显按已验子型分派
    （lineage-topic-edge-echo：create=服务器行在场/remove=按 id 缺席不选替代
    物/update=after 行），沿用准入/epoch/定稿边界三道门；成功后定位对边族=只
    结算不导航（边无既裁定位面，不发明新视觉反馈）。只停五个子型
    editUnit(command) 的 B8 pushHistory（线型色与行名自 W9⑤ 起各为独立 strict
    正向命令并停其 push——见决策 16；绘制/换端载荷中的 dashed/color 只随实际
    值保留）；接纳反馈不冒称落库成功（无成功 toast，失败写错误面）。

16. W9⑤ 在既有 W1/W8 隔离组合中接线脉络图颜色/行名载荷族（两路分开）：既有边
    线形/颜色（`edge-style`）与色行名整批替换（`line-type-names`）各一个 strict
    正向命令成员（载荷单源分文件 `lineage-style-contract.ts`；只选工具色
    pickLineColor 是视图态始终零项，不入 W1）。edge-style：expected=冻结业务
    形状（复用④ lineageEdgeStateSchema 单源），main 事务内实读实际行——
    missing 拒绝（不变 upsert 新建）、语义比对不符即拒、只允 dashed/color 变动
    （其余字段从实际行保持，strict 未知键拒绝），落笔复用④既有 service 守卫；
    逆向=④ edge-update 全行时序形同体（executeLineageEdgeReverse 同族分派，
    指纹/最终图守卫/恢复时戳在既有 history-unit）；旧边已保存的 label 不追改。
    line-type-names：expected/names=本夹六行 before/after（数组序=行 index，
    固定色身份=LINE_TYPE_COLORS 同位序；捕获时冻结六行，不读执行时的活动夹），
    main 按归一业务值比较（normalizeLineTypeNamesPayload 单源——恰六/trim/空
    名归一=lineage.service 写边界共用一份）、缺配置时是该夹的默认六行；写面复
    用 upsertLineTypeNames 整批替换，不是普通 folders.rename；逆向比本夹当前
    整组六行→写另一端（undo 核 after 写 before、redo 核 before 写 after）；
    deps=graph(folderId)+graph-meta 实键（lineTypeNamesKey）——W7a 删夹足迹按
    同键整项清除、拒恢复旧 meta。renderer 冻结在命令层＋lane 薄壳完成（owner
    槽=同一 per-graph 单槽的类型视图，不另造一套；行名执行体独立件不 import ④
    动作开关/私有件）；回显三道门抽单源 topicEchoAdmitted（node/edge/names 三
    判读件共用——Rule of Three），色行名回显=整组六行服务器归一值；定位对两
    族=只结算不导航（色板关闭不为定位强行打开编辑器，不发明新视觉反馈）。只
    停这两个 editUnit 的 B8 pushHistory；组词中 Enter/blur 不收片段、
    compositionend 补提交或正常 Enter/blur 一次、Esc/锁/空/未改=零写（既有
    LineTypeMenu UI 面逐位保留）；切图/被卸载的旧 blur 不得写新夹（锁期丢弃＋
    冻结身份绑定＋回显按发起 entry 写入——不投影非活动会话）。

17. W9⑥ 在既有 W1/W8 隔离组合中接线悬浮笔记载荷族（建/改正文坐标/删各一个 strict
    正向命令成员，载荷单源分文件 `lineage-floating-note-contract.ts`）：add 无
    expected=期望缺席（UUID 意图捕获一次、本地乐观 id=落库 id、空正文实体合法
    ——空稿回收走 remove）；edit/remove expected=冻结业务形状（去时间戳），main
    事务内实读实际行——隔离 update 必先验在场（不借 upsert 插幽灵）、语义比对
    不符即拒、同值 no_change；落笔复用现有 floatingNotes 写体（幽灵 folder 拒+
    有限数守卫同源），逆向=既有 history-unit 同体（floating-note delta 原生支持
    ——指纹/归属图/恢复时戳/同 id 精确恢复）；deps=graph(folderId)+
    floating-note(noteId)——不是 notes 或 AI 笔记，W7a 删夹足迹按同键整项清除。
    **来源区分不按函数名分类**（残稿/恢复/重读安全分派的关键）：写点显式携带
    来源语境（`lineage-note-draft-identity` 单源）——user 创建/编辑/拖动/菜单删
    除入隔离链；卸载残稿交接（settleNoteDraftResidual）按**捕获时**原会话身份
    结算（至多按原意图一次；身份缺席或来源为恢复重放落回既有 B8 交接）。
    〔W9 返工 B1〕owner 按**完整捕获身份**唯一锁定：workspace/folderId/
    sessionGeneration/epoch 全等且原笔记仍在场的原会话是唯一交接目标——失配
    （原会话已 replace 换代、结构代已推进、工作区已切或原笔记已不在，含他图/
    新代恰有同 id 笔记）=保快照零写，不落 B8、不改选活动图/他图/新代的同 id
    笔记；执行体准入与意图键按 intent 冻结的捕获身份复核（folderId/会话代取
    语境捕获值，不以执行时活动会话替代）。W7c 恢复重放建笔记走既有 B8 链
    （原业务写发生，不生成第二条 W1 用户记录/旧代定位）；纯读图/再水化/重绘
    零业务项。快照给恢复层仍投影原 schema〔W9 返工 B2 扩面〕笔记执行体消费完整 drain 结果：conflictTouched/needsReload
    先经链尾和解 applied 才提交，未 applied 明确拒绝零提交（图族门，见决策 18）。
    （`recovery/schemas` 不改），运行时
    草稿身份随快照同生共死、跨代相同 id/text 不共用身份。接纳段（owner 检查后同步段）乐观应用图投影并推进
    editRevision、创建同步认领原动作引用——提交回执不再加一同一修订，只有真实
    成功 id/链终态可喂 P2 创建复焦（隔离链事实 chainId 与 B8 链计数空间隔离，
    防同号 chain-settled 冒领）；owner 槽被在途意图占用时笔记提交**等前驱**
    （冻结后重入派发，不丢弃丢稿），保留未知意图占用才按 busy 拒。正向回显
    不再加修订且以本地现值甄别更晚编辑（不覆新草稿），逆向回显=权威外部变化
    （bump 修订）；定位=只结算不导航（无既裁笔记定位面，不选代理不开编辑框）。
    只停 add/update/removeFloatingNote 已接形状的 B8 pushHistory；无语境直调
    落回既有 B8（未知调用方不换游标）。输入/合成→idle 保框（组词期不落片段，
    end 重新计时）、失焦/离场按既有 closeEdit 提交实际定案值、空稿 idle 不删
    空稿 blur 才回收（既有 use-note-edit-session 面逐位保留）。

18. W9⑦ 在既有 W1/W8 隔离组合中接线拖放重排复合项（独立 `slot-reroute` 命令——
    非 W3 node-move(x,y)，载荷单源分文件 `lineage-slot-reroute-contract.ts`）：
    冻结时点=store.reorderMonthSlots 在落位准入已核、registry.dragEnd 唤醒等待
    者**之前**——从原 entry 数据同步冻结月组全体成员冻结原 slot（含未变成员=
    完整性见证）、新序与应清 via 边两端完整值；`dragId`=手势身份（非 nodeId，
    连拖=独立意图），`nodeId`=实际被拖卡（W8 逆向定位用）；冻结形状不符（status
    非 ready/被拖卡缺席/order≠成员集）=null 落回既有 B8 settleEdit 路径，不在
    dragEnd 后的闭包去另一活动会话取 before、也不回 settleEdit 内再 chainTask。
    main 在 W1 外层事务内重算/核对本夹同年月成员、顺序与变化帧受影响的全部
    manual via 边——**集合与每行**均对才可写（不信任 renderer 枚举、不接收任
    意最终图）；按有效 slot delta 写（同值不写）、via 按帧清除（月域语义：端点
    卡落在变化帧的 manual via 边——月内边+直连边；穿框边/集外月保留），落笔=
    既有 service 写面（patchNode slot 主权透写/upsertEdge 边守卫同源），回读
    touched 结算（forward=实际端态服务器行，echo 判读单源）；同值+零清=noop。
    逆向=slot-reroute-apply 规范 delta 组经既有 history-unit 同体（嵌套 unit()
    =同一连接 savepoint——探针 graph-atomic-closure ⑦ A 相实证外层单 COMMIT；
    第二 prepared 写抛错=外层 ROLLBACK 零半提交）；undo 恢复冻结的原 slot/via、
    redo 按原组操作，**不再跑 UI 清线启发式**。deps=graph、涉及 node/paper、
    edge/pair 和端点两侧。renderer 接纳段（owner 检查后同步段）按冻结值乐观投
    影（slots+应清 via——editRevision 随接纳段前进，提交回执不加一同一修订）；
    意图键=dragId，同一手势重复 finish 不是第二项（在途 sameFlight 共享、终态
    markSettled 门闩零派发——传输丢失不闩，保留意图原号核账重试沿 retained），
    连拖=不同 dragId 独立意图、owner 在途占用时等前驱重入派发（A→B→C 两个已
    接纳落位按真实提交顺序分别撤）；落位写=内部 settle 写（免用户三闸与
    pageVisible——同 B8 settleEdit 语义，quit/切图落位不丢）。
    〔W9 返工 B2，主控裁定扩面至同构图族——④⑤⑥正向执行体与 runReverse 逆向核心同门，单源=lineage-topic-drain-gate〕执行体消费完整 drain 结果：ok 但本次有拒绝型丢弃（conflictTouched）
    或持久 needsReload 位时先经既有链尾和解（reconcileAtTail 同型），权威重读
    applied 且准入/epoch 复核通过才提交；未 applied=明确拒绝零提交零移栈
    （不以排空放行，不吞不静默重试）。回显一次应用全部
    touched（服务器行整行替换、lineageOrder 重排），W8 逆向回显按载荷 nodeId
    同图定位实际拖卡（locate 判读 slot-reroute-result）。只停已接拖放落位的
    `editUnit('applyObstacleReroute')` B8 push 与旧 patch/edge 队列串（隔离档
    冻结路由），B8 路径与 W3 位移逐位不变；W8 开放集增 slot-reroute 两方向
    （`topic-reverse-top.ts`）。

19. W9⑧ 在既有 W1/W8 隔离组合中接线删节点级联复合项（独立 `remove-node` 命令
    ——非 B8 `editUnit('removeNode')` 的 push 面，载荷单源分文件
    `lineage-remove-node-contract.ts`）：冻结=commands.removeNode 在行在场时
    经 `isolatedRemoveNode` 钩子传手势原参，lane.removeNode 薄壳按手势时会话
    构造三个**不重叠**集合——节点本身、任一端点触 N 的全部级联边、同帧（年月
    组不含 N）存留 manual via 边（三集合与 B8 removeNodeWatches 同一纯函数
    单源 `removeNodeCascadeSets`——捕获面非执行面）；冻结形状不符（status 非
    ready/节点缺席）=null 落回既有 B8 路径（同④ removeEdge 缺行先例，不改常
    规语义）。main 在 W1 外层事务内**实读邻接闭包重验**（不信任 renderer 枚
    举、不接收任意最终图）：节点在场且属本图、frame 与手势一致、INV-88（文
    献存在且当前 paper→folder——移夹/永久删 paper 后拒绝）、级联集与存留集
    **集合与每行**均对才可写；期间新边/迁夹/成员少多=整组拒绝零写零移栈（拒
    绝不标可撤）。写序=「存留边 E→E′（via 清，既有 upsertEdge 边守卫同源）→
    级联边 E→∅（**显式逐边删＋删后核缺席——禁只靠 FK CASCADE 判成功**：探针
    graph-atomic-closure ⑧ A 相实证 CASCADE 删除集调用方不可枚举、删事件照落）
    →N→∅（删后核缺席）」；第二步失败=抛错整组回滚（runner 对非 committed 结
    果 abort 事务）。逆向=remove-node-apply 规范 delta 组（存留/级联/节点序）
    经既有 history-unit 同体（嵌套 unit()=savepoint——探针 A 相实证外层单
    COMMIT；undo 反序=节点先恢复→级联边→存留边原 via；恢复时戳/归属图/一文
    献一节点/无环守卫逐字同源——同篇已有另一节点拒复活）。结算 forward=
    remove-node-result（nodes/edges=本方向在场 touched 行、removedEdges=本方
    向缺席级联 id——echo 判读单源）；deps=两端 graph/节点/绑定 paper/边/有向
    pair（事务内事实实读合成，不信 renderer 指定值）。renderer 接纳段=owner
    检查后同步乐观投影（节点+级联边移除、存留边 via 清——editRevision 随接
    纳段前进，提交回执不加一同一修订；拒绝后乐观投影不回滚=④⑤⑥⑦同族边界，
    权威值随图和解重读）；意图键=nodeId、owner 在途占用=busy 拒（菜单手势同
    ④）。〔W9 返工 B2，主控裁定扩面至同构图族——④⑤⑥正向执行体与 runReverse 逆向核心同门，单源=lineage-topic-drain-gate〕执行体消费完整 drain 结果：ok 但本次有拒绝型丢弃
    （conflictTouched）或持久 needsReload 位时先经既有链尾和解（reconcileAtTail
    同型），权威重读 applied 且准入/epoch 复核通过才提交；未 applied=明确拒绝
    零提交零移栈（不以排空放行，不吞不静默重试）。回显按三集合端态一次应用
    （removedEdges 按 id 移除、删除后不选替代物）；W8 逆向回显按载荷 nodeId 定位
    ——恢复的原节点在场才定位，不存在不假选邻居。只停已接删除手势的
    `editUnit('removeNode')` B8 push 与旧 remove-node+后续 upsert 双路（隔离档
    冻结路由），B8 路径逐位不变；W8 开放集增 remove-node 两方向；文献、PDF、
    批注、星标全程原样（执行体只触 lineage_nodes/lineage_edges 两表）。行数
    预算配套：topic-isolation-surface 图域正向成员构造迁出
    `lineage-surface-members.ts`、W3 move 正向动作体自 lane 迁
    `lineage-topic-move-run.ts`、touched 回显分派迁 `lineage-topic-reverse-echo.ts`
    （计划 §6「forward 与 touched 回显分件，不复制 per-graph owner」——易过期
    的过程行数不登记，以质量门实测为准）。

## 生命周期

- 新建或空栈只读不建 scope；noop 不新增历史边界。
- 新输入入 undo 并清自身 redo；有效文本或命令成功才记 unit。
- 命令失败、门拒或冲突不移栈，可重试；只确认当前过期栈顶才可丢弃。
- 显式保存只清 redo；undo 保留。保存本身不使三域 undo 失效。
- 隔离构建的显式课题全局定稿（`finalize-topic`，W5）在守卫（活跃会话、期
  望版本匹配、**严格确认水位=N−1（仅有终态记录不算确认）**、无本命令外
  未终态请求、无发布故障）全通过后同步段清 W1 权威历史两侧、撤销 W4 重挂
  资格并递增一次版本；两侧已空也建立定稿边界。丢回执或权威回显未确认进
  入未核账态：冻结请求号、已知提交版本与**首次封口向量**（参与者修订/实
  例身份），恢复核对按已知提交版本确认（请求号已确认回收后不依赖重放），
  不另发独立清史、不把核账窗口中的新修订补认作已定稿；权威快照核对须消费
  快照更新投影。定稿边界后的迟到业务回执按**当前权威业务行**判读（行存在
  回显仍存行、行不存在判空不复活）；comment 关联按原提交版本双向守卫（清
  理侧判旧移除＋登记入口拒绝门）。
  定稿零 SQL 写，失败/取消不清史也不回滚已提交领域写；封口前 quit 冻结或
  课题切换准备中=取消零清史。
- reader 关 tab 真正 close 后清本篇历史并换代；重开从空栈开始。（W7d 已
  落地，仅隔离课题历史构建装配，单相协议〔R3：三相 reserve/commit/cancel
  不做〕）：W2 create/W4 comment-save 正向请求与 undo/redo 逆向信封增必填
  `originInstance`（=TabState.instanceId，strict schema 拒绝缺省；意图创建
  时绑定、冻结载荷携带、同号同载荷不变；lineage 正向的身份传输已随 W7c 落地——见恢复条）。
  main 领域执行件在 admit/事务终检把意图身份映射进准入视图——已截止实例的
  迟到意图（含已关 tab 的冻结信封重试）终态拒绝 `history-instance-expired`
  零 SQL，并在结算面把该身份登记为单元 `sourceInstance`（依赖替换单元保留
  各自既有身份）。真关闭点=store 移除后的 commit：TabBar 隔离编排器在
  requestCloseTab 的 F6 收尾回调内完成交接（回调异常不改变已通过的关闭结
  果——记日志＋置 renderer 侧 historyFault 锁，后续边界提交零调用；TabBar
  对同一次隔离成功不重复 close，boolean 语义零改动，常规档缺省回调行为零
  变），经幂等 invoke `topic-history/scope-boundary`（严格判别联合：`{workspaceId,
  sessionGeneration, domain:'reader', scopeId=paperId, closedInstance,
  boundaryId}`→`{phase:committed|stale|failed, …}`）提交边界：main 同步段核
  课题与会话代际（不匹配 stale 零清除）、按来源实例等值走 `expire-scope` 双
  侧清除＋摘重挂资格＋实例记入截止集（不登记永久实体键），并按 boundaryId
  幂等记账——同号丢回执重放返回原终态，不重跑匹配、不删后来同篇新单元（新
  实例单元携新身份永不被旧边界命中，撤销正常可用）。renderer 客户端同
  scope 串行交接、同号重试（耗尽即锁＋诊断日志——R3.3 良性降级：旧单元短
  暂残留可撤，自愈于同号重试/会话结束）。留页（U=1「否」）、flush 失败留
  下、B8 常规路径、全关循环（closeAll）与课题切换零调用该通道；跨图
  （lineage 域单元）不受 reader 边界清除。lineage 域的边界形态已随 W7c 接
  线（见恢复条）。）
- 恢复副本实际载入只替换目标 folder，换代并清该 folder 历史；其他 folder
  不动。移动和实际应用快照不清三域历史，旧项由事务内预期端态裁决。（W7c 已
  落地，仅隔离课题历史构建装配，复用 W7d 单相通道）：成功界线=实际
  `registry.replace`（R4 裁决）——replace 前（取消/预检失败/死夹/过代）零清
  双侧保持；replace 后 takeOver 失败=「已替换、槽待接管」，清除保持、槽按
  既有规则重试、不回装旧历史；「已 replace 但回执未知」沿 boundaryId 同号
  查/补 commit，禁止重跑整次 replace 当重试。lineage 正向 node-move 请求增
  必填 `originInstance`（=entry.sessionGeneration 字符串形，lane 意图创建时
  绑定入冻结对象，重试沿原冻结件不换身份；逆向信封沿 W7d 既有携带——同身
  份即清除匹配键）。隔离档恢复载入端口（`recovery-topic-replace.ts`，宿主经
  `loadPayloadIsolated` 装配；常规档 undefined=B8/off 原同步端口与
  load→onLoaded→save 顺序零改动）：载入前捕获目标图旧 entry 身份→原宿主
  loadPayload（applyRecoverySession 内 registry.replace 真实换代）→registry
  旧/新 entry 引用鉴别真实换代（载入体抛错不误判未替换——按实际 entry 身份
  收口）→换代确认经 `topic-history/scope-boundary` 单相 commit
  （`{domain:'lineage', scopeId=folderId, closedInstance=旧图会话身份}`）→
  等待权威收口→按原序 onLoaded/takeOver；端口返回 false=替换未发生，零清、
  条回可重试。main 侧沿 W7d 边界服务同算法清除（shared 判别联合增 lineage
  域成员；来源实例等值＋scope 防呆，双侧＋摘资格＋旧会话入截止集，不登记永
  久实体键；无旧 entry=无实例身份可判，沿等值匹配保守零清）。reader 域的
  篇/批注/comment 单元即使属于目标图也因域限定保持；其他图两侧顺序/资格/
  水线原样；W1 课题 sessionGeneration 不动；discardLoadedSession 与弃会话
  replace（registry.replace 通用方法）不挂清除。）
- 删除成功后清除触及实体的历史项（`delete-entities`：双侧稳定过滤＋按
  grant.unit 摘相交重挂资格＋登记会话内永久拒绝键——同会话内命中键的新单元
  终态拒绝、不复活；实际变化才推进版本并发布，已提交事实与确认水位不清）。
  删除入口接线已落地（W7a，仅隔离课题历史构建装配）：papers/folders 两
  delete 在删除事务内第一条 DELETE 前实读冻结键（篇=paper＋图节点＋批注
  〔comment 同 id〕＋笔记＋实际 paper_tags 挂接＋触及边〔去重 edgeId 与有序
  pair，存活对端不入删键〕；夹=folder＋graph(F)＋逐篇 P 路＋按夹取全部图
  节点〔含主题节点〕＋悬浮笔记＋夹属标签定义＋所删 tag 的实际挂接〔异篇
  不当删键〕＋存在的 lineTypeNamesKey meta），最外层事务成功返回后无 await
  立即 evict（早于 PDF 隔离/图表清理/结构双播/删除 IPC 返回），并经
  `topic-history/evicted` 单向通知；NOT_FOUND/闸拒/事务失败零清零登记。
  evict 抛错=historyFault 进程级终态锁（协调器内三面复核：入口新请求未登记
  拒绝、领域执行面/事务准入对已入队未提交请求登记拒绝终态零 SQL、已提交账
  本同号核对不受锁影响；resumePublish 不解），删除事实与双播照常、IPC 返回
  删除成功。常规根（B8/off 档）不创建足迹 repo、不装配端口、零清除调用。
  删除副作用矩阵（DDL/触发器面——均无历史单元、不参与清除匹配）：ai_notes
  FK 级联；papers/collections 两 anchor_cascade 删 ai_memory/ai_sessions/
  ai_tasks（messages 随 session）；figure_jobs/paper_figures 级联＋磁盘篇
  目录硬删；papers/notes/annotations FTS 触发器自清；change_epochs 自增；
  deletion_events append-only 落账——派生/审计足迹只作验收核对对象，不编
  造可撤销键。篇删只摘 paper_tags 挂接（标签定义行保留）；夹删标签定义随
  tags.folder_id CASCADE 真删；PDF 按 INV-133 最后引用方 .trash 隔离。
  快照导入前置门与竞态防线已随 W7b 落地（前置门扩隔离档；仅隔离课题历史
  构建行为变化，常规/off 在 switch-gate 单点短路零变化）：App 组合根的导入
  前置谓词复合「旧 B8 阻断条件（quitDirty/两域 U/篇链待写——任一仍拦）||
  topicSwitchGateVerdict()!=='pass'」（W6 门件谓词族复用：第零级空课题豁
  免→busy→blocked）；SnapshotImportButton 点击次序与文案零改——被拦=零
  importFromFile 零文件对话框（INV-07 路径只在 main 侧）、仅一次「请先定稿
  保存，再导入快照」，不自动定稿不重试；显式定稿（W5 全局定稿，凭证建立）
  后重新发起导入。
  互斥口径（R5 裁决）：不新增 structuralImportBusy/importGate 扩面互斥门，
  `topic-snapshot-admission.ts` 不创建——快照导入期间不保证整体互斥，正确
  性由既有机制承担：同进程同步 SQLite 事务串行＋事务内端态裁决＋快照轴防
  复活合同（INV-132），不得声称全期互斥。
  快照应用对 W1 协调器零接触（F-UNDOTEST-01① 现状锁，导入三件对 history
  零命中读码结论的增量行为固化）：applied 非 noop 双播沿 folders→lineage、
  noop 零双播零版本动作；导入不增减 W1 单元、不换代、不动课题/局部水线与
  定稿边界；端态仍是业务保护字段（触及拒绝按严格整行/前坐标端态门，不凭
  「触过同一 ID」一概拒逆向）。四时点格（F3）以真实 SQLite＋真实双播锁定：
  A 命令前触及→权威顶逆写 main 端态拒绝零 SQL、DB/DOM=导入值（W4 comment
  与 W3 坐标两例）；B 命令前未触及→零增减单元可撤一次；C 预写已提交逆写
  未执行→过期冻结意图取消原号零逆写（renderer 篇链闸＋main admit 排队两
  径）；D 逆写已提交回显未应用→迟到回执不覆盖导入值、无二次 SQL、版本只
  计逆写一次、同号取已提交、连续确认水位成功（W4 comment/W2 重做/W3 node
  三旁路），且断言结构 epoch（readerAuthorityEpoch/目标图 invalidationEpoch）
  推进先于旧回执交付（F7）。R6 处置：C/D 真卷测试先行转红后按裁决原案落
  薄补丁——隔离冻结意图时捕获现有结构代，真实派发紧前复核，过期未派发取
  消原号（reader 经 cancel 登记已取消终态；W3 请求号在 submit 内分配，跳过
  即零账目缺口）；提交后仅跳过旧 UI 上下文/关联，不重发 SQL、不构造 W1 快
  照代次；一次全局版本前进不否决未触及项下一次新意图。F4 跨切片格：W7a 删
  除→拒绝表登记→导入含该实体行快照→防复活（skippedRevive）与拒绝表均生
  效、冻结 redo 仍拒零写。文献移动的前置保存门已随 F-STRUCTGATE-01 落地
  renderer 侧：`paper-move.movePaperToFolder` 在任何 await/IPC 前经
  `structural-write-gate` 同步只读检（与 W7b 快照门同一公式——B8∨W6
  verdict），被拦一次提示、零移动 IPC、不自动保存，显式定稿后重新发起；
  main 侧 lineagePending 互斥（INV-91）不动。
- 课题切换：B8/off 档清史仍在切换准备段内（原序=prepare 清史→release→
  switch→reload）；隔离档（W6 形态 A）清史移到 switch 成功后、reload 前
  （afterSwitch 注入），失败窗（确认取消/准备失败/switch 抛错/门拦）零失
  效动作、可重试。课题切换、退出或重启后内存历史消亡。崩溃后不恢复历史。

## 影响

第一批新增 `src/renderer/shared/history` 内核、registry 和 run 端口，拆出
`UndoCommandState` 与 `SaveCommandState`，保留兼容的 `HistoryCommandState`。
行为基线登记在三域现有实现的 characterization 测试中。第二批扩展 reader
四个写入口的 strict expected，把操作层与文本层迁到共享 registry，并在 App
组合根接入 folders/lineage 结构事件。快照导入前置检查使用现有 App
保存聚合与 reader 待写状态。W1 隔离协议新增 `src/shared/history/topic-contract.ts`、main 协调器和 renderer 只读投影。W2 新增共享隔离传输契约、reader 领域适配器、隔离 preload/client 和受控逆向入口；IPC 装配在 `src/main/ipc/topic-isolation.ts`。W3 新增 lineage 单节点载荷、领域适配器、图链正向入口、受控图逆向入口和显式隔离 e2e 入口。W4 新增 comment 保存载荷、局部和解命令与响应扩展（`src/shared/history/`）、reader 适配器 comment 分支、局部文本和解判定端口、批注 comment 隔离写域件（收口句柄、篇级等待表、关联表）与 W4 显式隔离 e2e 入口；`annotation-comment-save` 只对 reader 域 comment 目标生效。装配只由隔离组合根启用，B8 生产入口、工具栏 undo/redo 和共享 registry 契约不变。W9① 新增总评保存/恢复载荷（reader-topic-contract）、总评领域执行件（reader-topic-note）、迁移出的 W4 执行体（reader-topic-annotation-save）、总评和解判定分件（reader-note-reconcile-judge）、总评隔离写/和解域件（notes-topic-write/notes-topic-reconcile）、reader/notes 组合端口（note-topic-ports，组合根装配 tab 实例口、收口等候口与 Note 回显口）与严格 union 的 paper-note-save 成员及和解 noteId 分支；adapter 主件只分派（W4 执行体连注释迁出，签名与行为零变化）。F-UNDOHIST-02 跟踪 W11 生产安全门与启用核对。

library 范围（2026-11-29 产品裁决收口，取代 2026-11-28 补裁原件；仓外
20261129-undo-global-coordinator/waves/final-product-rulings.md）：

- 文献库数据沿原入口即时提交：元数据、归属/移动、文件夹新建改名、标签、论文
  星标（含图中）不参加课题全局定稿与撤销，不规划逆写；删除不可恢复、不做回收
  站；库改动与页面重读零业务记录。W10 已交付星标跨页投影、已挂载侧板全文笔记/
  片段重读、图侧论文信息与引用预览的失效重读。
- 快照只实现最新版、带版本的恢复证据协议（W7b 已交付），不做旧客户端、旧卷或测试数据兼容；旧格式可拒收。

## 验证

- `tests/unit/main/topic-history-*.test.ts` 用真实 SQLite 锁定 W1 提交/逆写、生成列回显、错回执回滚、版本与栈、请求元数据与终态、同号重试、确认回收、旧代零写、发布异常边界和显式代际重绑。
- `tests/unit/main/reader-topic-adapter.test.ts` 用真实 SQLite 锁定 W2 批注新增、严格撤销/重做、新 UUID、同号单写、并发端态零写和依赖单元精确替换。
- `tests/unit/renderer/topic-history-client.test.ts` 锁定投影乱序回执、`unrecorded` 不入确认候选和最大连续确认水位。
- `tests/unit/main/topic-isolation-ipc.test.ts` 锁定 start 只读组合根 binding；renderer 迟到回显合约锁定旧 tab 成功/失败不写重开同篇。
- `node scripts/run-history-e2e.mjs --group w2` 是显式 opt-in 入口；默认 CI 只保留常规 `out`，不依赖隔离目录。
- `tests/unit/main/lineage-topic-adapter.test.ts` 用真实 SQLite 锁定 W3 null 坐标、提交/撤销/重做、非坐标和其他节点保留、前置冲突与实际结算回显。
- `tests/unit/main/reader-comment-save.test.ts` 用真实 SQLite 锁定 W4 comment 保存 A→B→C 粒度、补写结算取事务内实读行、no_change 零单元、行缺席拒绝、逆写严格整行与非 reader 域拒绝。
- `tests/unit/main/w7-topic-snapshot-characterization.test.ts`（F-UNDOTEST-01① 增量现状锁：真实双签名库＋生产 adapter——卷业务差异/applied 非 noop/updated·deleted 计数、导入对 W1 代际/版本/两侧/原请求终态零接触、同卷二次 noop）、`tests/unit/renderer/w7-topic-snapshot-interleavings.test.ts`（四时点格 A–D＋noop/拒收/双播对照格，R6 红转绿）、`tests/unit/main/w7-topic-snapshot-crosscut.test.ts`（C main admit 排队变体＋F4 跨切片格）、`tests/unit/renderer/w7-snapshot-gate-isolation.test.tsx`＋`w7-snapshot-gate-regular.test.tsx`（App 组合根前门复合谓词两档矩阵）；e2e=`tests/e2e/w7-snapshot-isolation.spec.ts`（b 旅程＋四格核心路径受控注入）与 `w7-lifecycle-regular.spec.ts` 常规快照旅程。
- `tests/unit/main/topic-history-reconcile.test.ts` 用真实 SQLite 锁定局部和解完全抵消移栈（可执行顶后移+重挂锚）、端态等于后值零变化、部分抵消改指（全局重做写实际端态）、future 侧拒绝、原位重挂（邻接锚+future 保留+同号重试只插一次）、版本门与两域联验。
- `tests/unit/renderer/w4-comment-isolation.test.ts`、`w4-comment-isolation-rework.test.ts`、`w4-comment-isolation-selection.test.ts`（共享夹具 `tests/utils/w4-isolation-fixture.ts`）锁定隔离档 comment 全部自动保存路径恰一条
- `tests/unit/main/w9-paper-note.test.ts`（真实迁移 SQLite＋生产 adapter＋协调器）锁定总评缺行/在场空行起步首写、首写撤销=更新同 ID 空行、redo 以空物理行作 expected、A→B/B→C 相邻两项、中插图节点 X 撤序 C→B/X/B→A 与重做对称、同值与缺行空文 no_change 零项零造行、旁路改行/外部真删拒绝、局部和解完全/部分抵消与原位重挂、重叠端态零写移栈、同号重发共享终态、deps=paper+note 与传输 schema 单目标 note 和解。
- `tests/unit/renderer/w9-paper-note-isolation.test.tsx`（同夹具）锁定隔离真入口每实际保存恰一条单元（零 api.notes.save 降级）、同篇收口/无 blur 卸载收口在途时高亮等待且失败立即停高亮、他篇先提交、扣回执新修订留 P、迟到权威读不覆正文、空定稿零造行、局部逆写恰一次＋和解完全抵消、W8 撤销 Note 回显（权威重锚/不塞 tab.annotations/新草稿不覆盖/anchor:null 定位）；w4-comment-isolation 的「总评零 W1」已按 A2 改为显式 off 负锚。单元、意图排在在途写后补写、旧写失败冻结值落库、丢回执同号核账、快照换代判废、收口句柄复用、篇级等待表、局部撤销移栈与重挂、取消/放弃与业务失败凭据分流、终态后放弃资格复核与同号重试不重发取消、派发后回显按 tab 实例、常规档 blur 不接新面与总评零 W1 单元。
- `node scripts/run-history-e2e.mjs --group w4` 是 W4/W9① 显式 opt-in 入口；真实编辑器失焦后真实画高亮，断言真实文本、写入顺序和无重复业务 push；W9① 例在登记 spec 内加真实全文笔记输入、实字落库、独立 SQLite 行与 W8 键撤销/重做回读（清单头注不携带固定用例总数）。
- `tests/unit/renderer/w3-history-client.test.ts`、`w3-node-isolation.test.ts`、`w3-node-reverse-guard.test.ts`、`w3-rework-races.test.ts`、`w3-page-admission.test.tsx` 和 `w3-two-domain-order.test.ts` 锁定提交前请求号分配、图链冻结、同图未知意图重试与互斥、页面准入、原会话迟到回显、方向错误反馈和两域权威顺序。
- `node scripts/run-history-e2e.mjs --group w3` 用真实批注、真实图卡 `data-node-id` 和现有 `moveNode` 验证持久化坐标、撤销/重做、批注留存和课题栈。
- `tests/unit/renderer/history-characterization.test.ts` 锁定预写时序、
  FIFO、重基、失败后新输入、非空 redo 保存、实际导入快照保留未触及撤销、
  触及项条件写拒绝和恢复目标隔离。
- 共享内核 conformance 覆盖固定深度、按身份结算、head/tail 重做、文本
  FIFO/rebase、合并、双侧 remap/reanchor、原子 pending、stale 丢顶、无副作用
  读取、generation 水线、三重准入、领域结算和单次发布。
- 启动测试覆盖缺省、非法、超上限、合法 off、无 theme、dev/production
  和重复读取一致性。
- reader 条件写测试覆盖合法 expected、缺课题装配、端态不符、同事务回滚和
  旧 off 请求兼容；真实面板 + 真实 notes service 覆盖初始缺行输入、空正文
  undo、物理行 redo 和三次 actual expected。快照三时点测试覆盖命令前拒绝、
  预写后未派发失效、main 提交后回显前失效；未触及项仍可撤，已提交写不追认
  为零写。签名快照组件测试覆盖快照删除后缺行历史端态保留、队列旧写 IPC 前
  停止、权威读失败显式保存零写和后续成功读后重试。真实 ReaderNotesPanel 测试
  覆盖自动写零派发以及 Ctrl+S 恰一次携带当前 expected 并显示已保存。真实 UI
  e2e 验证导入前的定稿提示，以及定稿后导入并尝试撤销时仍保留快照正文。签名快照组件测试覆盖旧普通读取、旧计时器和待写回执的交错。
