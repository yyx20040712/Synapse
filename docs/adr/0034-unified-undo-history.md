# ADR-0034 统一课题撤销历史契约与生产装配

日期：2026-11-27；2026-11-29 增补 W1 课题会话历史协议、W2 阅读器批注新增接线和 W4 批注文字失焦因果与局部文本撤销接线；2026-12-08 增补 W9① 总评（全文笔记）正向与局部和解、W9③ 独立批注删除（可逆动作＋重建改指）和 W9④ 独立边编辑载荷族；2026-12-09 增补 W9⑤–⑧ 颜色/行名、悬浮笔记、拖放重排和删节点复合项，以及 W10 数据单源投影；2026-12-11 增补 W11-T：测试专用逆向与定稿钩子退役，逆向统一经正常工具栏与快捷键的共享执行体；2026-12-13 修订为常规构建唯一启用 main 协调器，并补充同代确认水位恢复、图正向写归属、结构权威重读及恢复/退出/切换边界；2026-12-14 修订总评未决原请求、同轮失败、有前驱权威代复查与离体残留结算。状态：设计已批准；实施与最终验收以 F-UNDOHIST-02、F-DRAFTQUIT-01 和 F-NOTEFOCUS-01 的工单记录为准，本 ADR 不代替验收结论。

## 背景

reader 曾有操作层与文本值层两套历史；lineage 有 per-folder 命令历史；library
尚无撤销历史。三域的深度、生命周期、冲突裁决和写序相似，但接口不同。统一
撤销采用共享契约、main 协调器和领域适配器，不为历史新增 SQL 表。现行常规
启动与打包生产路径都由 main 协调器唯一持有课题全局 past/future、版本、代际
和请求终态账本；reader 与 lineage 经严格条件写接入，renderer 保留只读投影
和局部文本撤销。共享 registry、B8、`isolation` 等代码命名描述保留的局部或
低层机制，不表示仍有 `off`/`reader` 生产档或旧后端回退。library 不迁移
（2026-11-29 产品裁决，见决策 9 与「library 范围」节）。

## 决策

1. 课题全局可写栈由 main 协调器唯一持有。`src/renderer/shared/history` 的
   registry 只承载保留的局部操作/文本历史与低层命令契约，不得成为第二份课题
   全局 past/future；renderer 的课题历史投影只读。registry 内读取深度、栈顶或
   命令状态不创建 scope，领域适配器不得另保留第二份可写 past/future。
2. 保留 registry 的 `HistoryScope={workspaceId,domain,scopeId,sessionGeneration}`。
   `scopeId` 使用有类型元组，不拼接解析。registry 按 workspace/domain/scopeId
   保留已用 generation 直到 `reset(workspace)`；同键关闭后同代或旧代重开拒绝，
   新代仅在旧 active dispose 后开放。旧代回执不得结算到新 scope。课题全局
   generation 另由 main 协调器按决策 10 管理，两套标识不得混用。
3. `HistoryUnit` 保留领域载荷、命令名和变更集。结果保留
   `applied/noop/blocked/failed/conflict/superseded`；`conflict` 必携开放
   `domainReason:string`。`HISTORY_STALE/HISTORY_PAPER_MISSING/`
   `HISTORY_FOLDER_MISSING/HISTORY_GRAPH_INVALID` 是现行领域映射，不是封闭枚举。
4. 保留 registry 的领域在 `open(scope,{redoOrder})` 固定重做取顶策略并捕获为标量：reader
   操作层和文本层为 `head`，lineage 低层命令为 `tail`。undo 顶恒为 past 尾；`peek`、
   `settle` 和 `dropTop` 使用同一 top/index 函数；head 的 future 截尾，tail 的
   future 截头，past 恒截头。深度恒为 `HISTORY_DEPTH_MAX`，调用方不能覆盖；
   `lookup` 不重建栈，也不改变策略。
5. 保留 registry 的命令结算端口按 `beforePrepare/afterPrepare` 选择选中时点。lane 入口、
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
8. 生产装配只有统一课题历史一路。`src/main/bootstrap.ts` 在首次装库后无条件
   创建 main 协调器并绑定首代，在创建窗口前注册课题历史 IPC；preload 常显
   `apiHistoryIsolation`，renderer 组合根在 render 前核验 start、submit、snapshot、
   acknowledge、cancel、scopeBoundary、onEvicted 七个方法完整存在。缺桥、缺方法
   或协调器装配失败即启动/使用失败，不降级到普通业务 IPC、B8 或旧 reader 后端。
   `SYNAPSE_UNDO_ROLLOUT` 缺省和 `lineage` 选择唯一交付档 `lineage`；`off`、
   `reader`、非法值和高于本版上限的值只产生统一诊断并回退 `lineage`，不能关闭
   撤销或选择另一套生产历史。main 不再把档位经 query 传给 renderer。
9. library 不迁移：2026-11-29 产品裁决规定文献库数据（元数据、星标、标签、
   移夹、文件夹新建改名）沿原入口即时提交、不参加课题全局定稿与撤销，文献和
   文件夹删除不可恢复。`library-basic/library-composite/all` 只是解析器保留的
   输入名称，不表示本版已启用 library 撤销。

10. W1 的课题会话历史协议是生产唯一全局历史。一个活跃课题会话的 main 协调器
    唯一持有全局 past/future、历史版本、代际和请求终态账本；renderer 只读投影
    和局部文本栈不写该栈。新课题会话清掉旧代栈与账本，旧代命令零写并返回过期。
    每代请求序号由调用端从 1 连续分配；同号同冻结载荷共享执行与终态，异载荷
    拒绝且保留原记录。已登记拒绝、无变化、回滚失败和派发前取消不移栈、不改版本，
    同 ID 重试返回原终态；执行等待取消返回结果未知，事务结果仍是权威。已分配
    而命令未到达的请求可用原冻结载荷登记已取消，避免确认水位永久缺号。请求查询
    携带被查代际和当前权威代际、版本。
    按 [ADR-0036](0036-active-folder-scope.md#写入时核实归属)，正向、逆向和局部文本和解请求
    必须携带顶层 `source`（课题、会话代、实际夹和切夹序号）及 `originInstance`（原标签实例
    或图会话代）。历史版本不能识别离夹后重返同一夹的旧意图。渲染层在接纳意图时固定来源，
    来源不明不取新号。主进程先核已有请求，再校验新号的来源；原号原件复领包含原结算单元
    或和解结果，不重判本次能否新写。换来源不是同一载荷。登记后拒绝的请求仍可连续确认。
    文件夹定稿也携带 `source`，不带 `originInstance` 或导航目标。`start`、确认和关页边界不扩展这个信封。

    正逆向命令在领域等待前后、最外层事务内复查活动范围、目标、两侧历史和可恢复的重挂资格。
    阅读器的 `scopeId` 是篇，不是夹；图以实际图夹、载荷和可信依赖核对。逆向只认预期版本的
    当前方向栈顶，核对已登记的来源实例。领域适配器核方向、unitId、归属和端态后才写。
    协调器在同一事务内核对实际结算单元及全部替换项。线性化点是最外层同步 SQLite 事务成功
    返回，之后才按实际回显移栈和推进版本。非提交结果和写回校验失败均回滚事务。提交事实、
    已提交终态、版本和栈先登记完成，然后才发布通知或让响应可取。发布异常保留
    提交事实，只冻结依赖历史游标的逆向命令；已在领域 admit 上等待的逆向恢复后
    仍做终检。恢复重发当前权威快照，发布仍失败时保持逆向冻结。
    renderer 经 rebind 显式装入新代并重置确认水位，同代按版本推进，旧代消息不
    改变投影。`topic-history/start` 在同一次 main 绑定读取中返回 workspaceId、
    当前 snapshot 和已确认连续前缀末号 H；严格 schema 要求 `acknowledgedRequestId=H`
    为安全整数且下一号仍可安全分配。renderer 在每个 client 的首次绑定用 H 恢复
    下一请求号 `next=H+1` 与本地确认起点 H；已绑定 client 的同代 start/rebind
    只刷新 snapshot，不重置 next 或 H。全页重载后的新 client 同样从 main 返回的
    H 恢复，不按历史版本、栈深或不同号重放推号，不越过未确认缺口。只有已登记的终态可参与连续确认，ack 按
    连续前缀回收 main 账本；版本拒绝和结果查询可触发读取权威快照。已回收号的
    重放返回 `request-reclaimed`，定稿核账只能凭已知提交版本和原封口向量处理。
    W2 的 reader 正向与逆向也走上述生产 IPC；逆向统一经正常工具栏与快捷键的
    共享执行体入口，window 测试专口已退役。正向 IPC 白名单接收 reader/
    annotation-create、单篇 scope、草稿 schema 和两侧 pending。来源或写前条件冲突为
    rejected，SQLite 异常按 failed 回滚。真实 `SelectionLayer` 批注新增
    先预备并冻结课题、代际、请求号、tab 实例和输入，再沿原篇链提交；成功不调用
    B8 本地 `pushUndo`。提交结果未知时，同一 tab 实例、选区与输入保留原冻结请求
    并按原号核账；明确终态后释放。已提交终态携带本次冻结的 `settledUnit`，同号
    重试复用原结算单元，当前版本和提交版本保持原义。新增及重做新增的回显在已知
    更晚权威快照存在时使用 past 中该单元的当前批注身份；该单元不在 past 时按当前
    权威行业务行判读，不以旧载荷复活；当前 UUID 已在标签页显示时只收尾，不重复
    追加。逆向命令按课题、篇、标签页实例和方向在异步准备前同步共享一次入口执行；
    结果未知时仅保留原请求号、版本和目标供重试，明确终态后释放。业务回显独立于
    快照同步与连续确认；后二者传输失败不改变已提交结果，确认缺口留待下次现有
    交互处理。撤销移除使用已冻结目标，不依赖可能被后续新增清空的 future。逆向
    由共享执行体先冻结投影顶和版本，再入篇链用原冻结代际提交；成功和拒绝都复用
    W1 投影账本并按最大连续终态水位确认。协调器沿用默认随机 processEpoch；组合根
    在启动和成功切换到不同 workspaceId 后显式建会话并持有当前 generation；同课题
    改名导致的目录迁移保留代次和历史，start 只读该 binding。reader 适配器复用
    条件写事务内同步体；重做用最近实际标注 ID 声明缺行，每次重建由真实 insert
    生成新 UUID，并在同事务准备同篇类型化引用单元的完整替换，事务成功后安装到
    两侧栈。
    每课题会话的有效历史（栈上 past+future 合计）恒 ≤64（W11）：第 65 个有效正向先按既有分支规则清 future，再在同一同步段截掉仍超出的最老业务身份，随该笔提交的单次版本/发布完成、不删数据库业务行；undo/redo 只搬移一次、总数恒定；拒绝表、确认水位、renderer 局部文本栈与重挂资格表不随容量截断。合法重挂经同一容量裁决（保原锚原位、不清 future；插回者自己最老被再截为净零变化，登记 no_change）；锚前驱被截的资格在同一同步段确定性释放，缺锚拒绝不猜新位置。常量单源=`src/main/services/history/topic-history-capacity.ts`；第 4 条的 `HISTORY_DEPTH_MAX=10` 是 B8 registry 各域深度，保持原义，main 课题容量不延伸到 B8。
    G 批（按键清除与拒绝复活）增补：`TopicHistoryUnit` 增可选 `entityDeps`（类型化实体键，单源=`src/shared/history/topic-entity-deps.ts`；键区分 paper/folder/graph/node/annotation/comment/note/floating-note/tag/graph-meta/edge 及 edge-pair/paper-tag 复合键；forward 与 inverse 两端引用键的并集判整单元）与可选 `sourceInstance`（来源实例身份）。生产适配器在事务内以实读/回显身份重建可信 deps（W2 两端=paper+实际 annotation id、重建后两端改指新 UUID；W4 两端=paper+annotation+comment 同 id；lineage 两端按实际图、节点/边/笔记及绑定 paper 等实体构造，renderer 指定值不作清除判据）。清除只经协调器 `evict(generation, cause)` 同步单口（领域执行体已迁 `topic-history-domain-runner.ts`，协调器薄转发）：`cause=delete-entities` 只收 main 删除事务实读键，双侧稳定过滤命中单元（保序、不逐顶 pop、不清无关 future）、独立遍历 remountGrants 的 grant.unit 摘相交资格，并把键登记为会话内永久拒绝键（换代随会话废弃、finalize 不解禁）；`cause=expire-scope` 在内部按域、类型化实体键和来源实例等值匹配，清除两侧匹配单元并把实例记入对应域的截止集，不登记永久实体键。生产边界只来自 reader 真关闭，同篇重开和图操作不受旧实例影响。两域日常请求均须携带 `originInstance`，单元缺少可信来源时不按实例清除。三次准入（选顶、领域 admit 前后、最外层事务结算面）共用同一匹配器：命中已删键或截止实例即终态 rejected（稳定 reason `history-entity-missing`/`history-instance-expired`，CONFLICT 语义）零 SQL；离事务提交最近处由适配器重建可信 deps 终检，命中即回滚零残留。实际改变双侧或摘资格才递增一次版本并在同一同步段发布；请求号账本、已提交终态与确认水位不清；`lastFinalizedVersion` 不动；重复事件无第二次副作用；发布失败沿 publishFault（重读权威，不重放写）。清除同步段登记后经隔离单向事件 `topic-history/evicted`（generation+version，严格 schema；无实体自由清除接口）通知 renderer；renderer 订阅件（`topic-lifecycle-client.ts`）仅同代且较新才拉现有权威快照并按投影单调 refresh，未绑定不自动 bind，生产桥常显该通道、订退成对。
    W8 增补（committed 回执语义）：`TopicHistoryResponse.reason` 取值域扩展——真写
    （事务内有实际 UPDATE/INSERT/DELETE）维持缺省不携带；零写移栈（W4 逆向目标端态
    已达，零 SQL 写、仅移栈记账）恒携带共享常量 `TOPIC_HISTORY_COMMITTED_ZERO_WRITE`
    =`'zero-write-settled'`（单源=`src/shared/history/topic-contract.ts`）；noop 沿用
    `'empty'`/`'unchanged'`，rejected/failed 携带各自原因词。W4 零写移栈的移栈、版本
    与载荷行为不变。renderer 成功后定位的判据＝「committed 且 reason 无零写标记」
    （对应 wave-plan「取消、零写或失败都不触发定位」；判读单源
    `topic-locate-eligibility.ts`，reader/lineage 两域同引）。
    逆向过期顶严格拒绝：选顶、领域 admit 后和最外层事务内都必须同时满足当前
    unitId 与版本；`history-top-conflict`、`history-version-conflict`、已删实体
    或截止实例均零业务写、不移栈、不跳项。main 不提供“丢弃当前过期顶后继续”
    的结算口，renderer 不得把局部栈删项当作 main 权威历史的淘汰。历史项只能经
    本 ADR 的正式生命周期淘汰：容量截深、删除实体 `delete-entities`、实例边界
    `expire-scope`、成功定稿、课题换代；局部文本和解的完全抵消按已登记 unitId
    和重挂资格处理，不是过期顶丢弃。

11. 图会话的正向与逆向命令由原图 entry/lane 唯一持有。`lineage-topic-forward.ts`
    的每图命令槽保存当前正向原件，`lineage-forward-request.ts` 是唯一取号与派发点；
    逆向使用同一 per-graph owner 的在途/未知槽。冻结载荷和请求只驻原图，不进入
    普通 Q 或另一份全局请求表。生产公开的边、行名、悬浮笔记、拖放重排
    和删节点写都经该路径；W3 的独立 node-move 专链与测试入口已退役，低层 B8
    图事务只保留给内部复用和直接测试，不构成生产回退。
    `ForwardWrite` 的会话投影为 null / pending / unknown / unsent / rollback /
    conflict / reload，并区分 create、text、structure。接纳后只有本笔对应结果能
    清位；同笔 idle 续写、IME 组词和已落位拖放保留，同图无关编辑与逆向未决期间
    的新编辑不接纳。甲笔记交接乙笔记时，从甲交接开始保护甲的身份、正文和错误；
    甲成功且用户意图、图代和 epoch 仍有效才开放乙，失败不得让乙覆盖甲。新建先
    确认独立空实体，保留成功后的两步撤销；确认前不开放正文，失败保留原位置、
    草稿与原因，不自动抢焦。
    prepare 不取号，真实提交前才冻结请求号、unitId 和 originInstance。已派发但
    传输结果未知时，只允许用户显式“重试原操作”：原号、原冻结载荷、原身份重交，
    因为原请求可能尚未首次执行；不得借重画、重删或普通 drain 自动重试，也不得
    伪作放弃。已确认回滚后的显式重试是新动作，使用新请求号和原业务基线；严格
    条件冲突或目标失效不得 upsert、静默覆盖或另建。未派发失败保留原件，必须经
    明确的重试或放弃处置。
    结构写明确失败后，本笔仍报“操作未生效”，并沿原图 keyed reconcile 权威重读；
    只有 applied 且身份、epoch 复核通过才清 `needsReload` 和本笔失败。不得永久保留
    错误的乐观投影，也不得用旧快照覆盖期间的真实外部修改。重读失败保留 reload
    与“重新读取”出口；恢复权威后不偷偷补做删除。已接纳文字与新建失败保留可复制
    正文，已确认失败稿只能显式重试或在核对所见稿后放弃并重读；普通重挂、正文
    等值、空 drain 或另一笔成功都不能消费它。
    逆向先冻结权威投影顶、版本和原图身份，不扫描或跳过栈顶。顶或版本过期由 main
    严格拒绝，迟到的旧撤销命中新顶时零写、不移栈。结果未知只允许同方向重按领取
    在途执行或按原号核账，反方向安全拒绝；`reverseUnknown` 未解决前阻断同图新写。
    已提交回显只写原图原代，不以全局版本差丢弃原图回执；reader 或另一幅图推进
    版本不使该回执失效，但已切图时不投影到另一幅图。普通重试、undo/redo、局部
    保存与全局定稿分别结算，任何一类成功都不能代替其他命令的成功。

12. W4 在统一课题历史中接线批注 comment 的保存与失焦因果；悬浮笔记见决策 11
    与 W9⑥，总评见 W9①。全局快捷键与图链动作由 W8 兑现：输入框外 Ctrl+Z 与
    重做双键（Ctrl+Shift+Z/Ctrl+Y）经 App 级唯一 keymap 注册派发至课题唯一业务
    历史，输入框内保留本地撤销重做。文献库、阅读器和脉络图的工具栏与非编辑区按键
    使用同一入口。先处理同向未决请求；定稿期间不得另取栈顶启动逆写。新命令只检查
    方向顶。阅读器目标必须在命令起步和取顶后均为同一可用实例。关闭中不接受
    针对该篇的新命令；来源实例不符时三个视图的工具栏禁用
    该方向，按键也不执行、不越过旧顶。图顶只在原图可见时执行。成功且实际
    改变业务值时才定位一次：图侧为本图幂等选中和越界滚动（可分别关闭），
    阅读器按原篇与锚点定位（INV-20），不为撤销重开标签。总评发生有效逆写且
    原实例、权威代仍相符、未被定稿覆盖时，目标篇修订前进一次并置 U；不依赖
    面板挂载或定位结果。取消、零写、失败和失效回执均不定位。
    批注文字的空闲保存、失焦、收口和历史命令预写都使用 `annotation-comment-save`。
    普通写在入篇链前预备请求号；历史命令预写在已取得的链位上直接提交。入口已知
    同一目标有未决原件时，先为当前修订取得链位，核实后仍需独立提交才在该链位取号。
    后稿若在前驱失联前已取号，执行前再查前驱；不能派发的号以自身冻结载荷登记取消，
    不得跳过前驱或改用另一号。重试键为请求号和冻结载荷。载荷携带完整 before/after
    标注行，after 行只替换 before 行的 comment。main 侧写体在协调器
    最外层事务内执行条件更新：端态门=事务内实读行的身份、归属与课题核对，不
    要求 comment 等于冻结前值（补写语义）；comment 已等于目标值折叠为 no_change
    （零 SQL 写、零单元）。撤销写回前值、重做重写后值，均携带严格整行 expected；
    提交结算的 undo/redo 前值取事务内实读行——旧写成功但落后一个修订时，补写
    单元的撤销回到实读行而不是冻结值。每次成功且实际改变业务值的自动保存恰一
    条 W1 单元；失败、无变化、重复回执零条；B8 操作层记账（recordCommentEdit/
    touchCommentEditAfter）在统一课题历史中对 comment 目标停用，局部文字栈保留供本地
    Ctrl+Z；总评在统一课题历史中经 `paper-note-save` 正向命令与总评严格分支和解接入
    （W9①，见决策 14）。
    失焦因果边界：编辑退出（blur、显式退出、切目标、选择模式关闭、卸载）同步冻结
    课题代次、篇、批注身份、编辑代际、修订与结束值，并为该修订取得篇链位置
    （tab-write-lane）。在途写已有明确回执时，后稿按实际回显与冻结值比较：相等零写，
    不等则以事务内实读行为 expected 补写冻结新值。旧写明确失败后另行保存仍可补写。
    前驱两次传输都没有结果时，先按下段核实。重复收口复用同一收口句柄，快照换代
    判废旧意图零写。收口句柄登记篇级等待表
    （键=课题:篇:tab 实例）；SelectionLayer 隔离保存派发前等待同键全部句柄：同
    值已确认或最新版已提交才允许高亮。前序明确失败保留文字、选区与错误提示，
    不派发高亮；目标换代或取消尚未派发的高亮也不提交。

    批注写入传输失败时按原号原载荷重试一次。两次都没有结果时，渲染层按工作区、
    课题会话代、篇、打开实例和批注身份保留原请求及对应修订，不再保留可编辑的副本。
    下次处理该目标时，先用完整原请求调用 `cancel` 核实。已提交时，必须在确认回收前
    以原号原载荷 `submit` 取回原结算单元，核对代、请求号、提交版本、来源实例、
    业务单元、目标和正文。原单元的前值以事务实读为准。`no_change` 不产生单元，
    回显须核对权威行。未达或未派发且已登记取消时，才允许按当前有效修订重新提交。
    若本次核实才查明前驱被拒绝、事务回滚，或 `no_change` 后无法读到权威行，保留
    当前稿和失败提示。已取号的后稿按自身冻结载荷登记取消，本轮不再写，待下次独立保存。
    仍在执行、未登记、通信失败或回执不符时，保留原件和未决意图，不确认、不发后稿，
    不把结果未知提示成写入失败。确认通信单独失败时只补确认，不重写业务。

    原请求的终态只证明原修订。改回旧值、再次输入相同文字或重新挂载都不能只按
    正文清稿。局部撤销先核实预写；框外撤销不能越过同目标未决请求。删除前已有
    未决原件时只核实、不补写，已提交的批注以真实结算行为删除前值。目标失效后
    只核销原号，不重放、不回显；取消通信中断的号留到同代原篇下次明确收口再核。
    权威换代后，旧回执不能释放新代同号意图。
    总评和批注的局部文本撤销、重做不新增全局正向记录。逆写按严格整行条件
    落库，有关联单元时派发 `text-local-reconcile`（与逆向命令共用协调器
    commandQueue，零 SQL 写）。物理写和历史和解分别返回结果；和解失败不
    改判已提交的正文。若下一笔写早于前一笔的版本重试，重挂锚可能指向错误的
    前驱。因此按 INV-23 只在实际派出和解时延长本篇写链的等待，不拒绝后续输入。
    和解进入命令队列后复核活动范围、两侧历史和可恢复资格，按原件校验实例、篇、目标类型和
    ID；重挂以主进程保存的原件为准。载荷内 `reconcile.source` 只表示局部撤销或重做方向。
    需要判读端态时，在读事务中按实际行核对回执指纹（不含 `updatedAt` 等易变字段）。
    不能用后来的库值替先前回执作证；匹配时把实读行交给 reader 判定，读事务成功结束后
    协调器才执行栈结算：实际端态=单元前值（完全抵消）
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
    tab 实例语义回写（迟到回显不覆写新 tab）；收尾清选区按选区身份判定，保存成功
    后清理本次选区、自绘层与签名缓存，派发后 Esc 不豁免已提交结果。和解已提交但

13. W6 原先要求选夹、选图和切课题都通过 `topicSwitchGateVerdict`。导航部分由
    [ADR-0036](0036-active-folder-scope.md#切换前只结束来源夹的工作) 替代：应用按已核实
    的来源夹检查工作，不能用缓存图、已打开的标签或课题定稿凭证代替。同夹重选不要求
    定稿，同图挂载满足复用条件时不重取。只有核准的进入动作才可广播；目录和删除通知
    只触发重核，不代表已切换。

    `topicSwitchGateVerdict` 仍用于结构写。`hasNoFinalizableWork` 检查阅读器标签、总评
    待写、脉络会话、悬浮笔记草稿和在途历史意图。启动期没有内容也没有待写的主图会话
    不算参与者。五类全空且课题历史双侧为空时免凭证；仅有撤销或仅有重做均不豁免。
    先排除定稿执行中和结果待核实，再判空。需要凭证时核原范围、历史版本、实例、修订和参与者。

    选卡和新建即切在当前课题幂等判断之后、待写确认之前检查来源。被拦不发切库请求，
    不删除已建课题。切换受阻时说明原因；有未定稿工作则提示先定稿当前文件夹。
    定稿不保留切换目标，用户手动重选时才重新核实。
    `prepareWorkspaceSwitch` 等待总评、批注、悬浮笔记、全部图写与阅读器标签的
    写链。普通 Q/F、已接纳 `forwardWrite`、未决逆向、草稿或权威重读尚未解决时
    留在原课题，不自动重试失败稿。U、普通历史拒绝和裸 error 不单独构成 IO 脏。
    准备不能重入，也不与定稿并行。定稿请求号已经确认时，权威快照仍可能读取失败。
    因此先检查是否有待核实的定稿，再判定是否需要补确认。待核实时留在原课题，
    提示用户从原定稿入口核实；切换不替定稿确认首次封口向量。

    全量收口后，已绑定的原页面核对本页已分配末号 N 和本地已确认末号 L。
    没有本页客户端或 L=N 时不新增确认通信。L<N 时，只有已观察的终态从 L+1
    连续覆盖到 N 且没有未决意图，才向主进程补发同代 `acknowledge(N)`。收到
    肯定回执后只读 `start`，核对原客户端、课题、活跃代际、分配末号和主进程
    确认末号 H=N，全部相符才推进本地确认。确认已送达但回读失败时，允许下次
    按同一末号幂等补确认。不能从栈空推断已确认，不能填补未送达的原请求。

    需要补确认时，本次不执行 `switch`。核实失败或超时允许重试；成功也必须
    提示用户重新选择目标，防止等待期间已离开的页面继续切换。新建成功的课题
    保留，可直接选卡。下一次选择重新经过切换门。补确认不重交业务写、不清史，
    也不把已提交的业务改判失败。这项检查只覆盖仍在原页面的客户端。

    门拦、取消、准备或 `switch` 失败均不清内存历史。`switch` 成功后，ViewHost
    注入的 `afterSwitch` 同步调用 `clearAllMemoryHistoryForSwitch`，store 用
    `try/finally` 保证随后重载。若 `assembleInto` 抛错，旧连接可能已关、磁盘指针
    可能已指向目标，保留历史不代表连接可用。主进程只在实际绑定的课题 ID 改变时
    调用 `newSession`；装配失败后重新选择原课题，页面可以重载而历史代际不变。

14. W9① 在统一课题历史中接线总评（全文笔记）的普通写正向与局部
    文本撤销和解。总评全部自动保存路径（1.5 秒空闲、blur/卸载收口、逐
    篇与全局定稿 flush、history 命令预 flush）经 paper-note-save 正向命令：载
    荷冻结 contentMd 与物理 expected（null 只表示初始缺行，空行以整行表达），
    main 侧沿 notes.save 同一严格条件写体（reader-write-guard 抽取的
    noteUpsertInTransaction 单源，notes.service expected 路径同批复用）在 W1
    外层事务内核课题/篇/物理 expected 并实读 before，按业务正文判变更（同值
    no_change；初始缺行且目标空文=零业务变化，不为定稿/自动保存造行造项），
    写后实读 Note 回显，deps=paper+实际 noteId。按[需求 R13](../design/2026-12-14_folder-workflow-requirements.md#23-有效历史与定稿范围)，
    总评的独立删除入口退役。清空正文或撤销首次写入都保留同 ID 空行，redo 以该行作
    expected（指纹剔除 updatedAt）；重叠端态零写移栈沿 W8/R11 zero-write-settled 标记。

    renderer 的总评写面由 notes-topic-request、notes-topic-write 与共享
    write-round 分责：前者登记并核实未决原请求，notes-topic-write 只保留篇级
    收口句柄与等待表，write-round 保存逐身份失败序号和本轮起点。接纳时冻结
    课题代、篇、打开实例、输入修订和正文；篇链实际执行时按已结算前驱基线
    求 expectedRow。首次传输失败只用原号原件重交一次；两次均无终态保留原件、
    草稿和全局未决意图。后续独立保存、卸载收口或后稿入链先用原号原件调底层
    cancel 核实，不先确认回收。确认未达、未派发或其他非提交终态后，按连续
    前缀确认再允许新号；已提交则不先回收，用原号原件 submit 复领真实
    settledUnit，核身份、课题代和 committedVersion。同修订不重复写；新修订
    先完成前驱回显，再以实际提交的记录为基线另发请求。原号未决时，文本命令
    即使读到与旧基线相同的正文也不清待写。核实仍未知、复领缺可信结算
    或确认通信单独失败均不按普通成功或回滚处理。

    总评保存先等待会话绑定。如有未决前驱，先按原号核实，再统一复查接纳时的
    权威代。首次绑定期间也可能收到结构变化通知，因此没有前驱时同样要复查。
    复查在判断同一修订已保存、回显前驱、读取写前条件和分配新号之前完成。
    代际已变时，保留当前草稿，不提交过期内容、不回显旧行、不推进 `savedAt`，
    也不计为本轮实际写失败。已完成的前驱关联、观察、确认和原件注销仍然有效。

    新文件夹定稿通过入口门并排除 unknownFlight 后，在进入 capturing、发布
    忙态及首次 await ensureTopicHistorySession 之前同步记录本轮失败序号起点
    和涉及身份；显式保存同样在准入后、通知与第一次等待前取起点。起点贯穿
    settleParticipants、逐篇及未开篇收口、flush/flushNow/persistNow；未传起点
    的直接调用使用非严格默认轮，保留关页、退出、切换与卸载的原有重试语义。
    普通写或命令前预写实际失败、核实未决时先按原身份递增失败序号再发布；
    结构门未实际尝试写不记失败。末次检查遍历本轮全部涉及身份，同篇任一身份
    在本轮失败即不得封口，稍后成功不能抹除本轮已经发生的失败；下一次独立
    用户操作才使用新起点。

    总评面板卸载残留的结算经 note-topic-ports 的 notes→reader 回调接入，reader
    侧复用 annotationDraftSaved 的写成功等值清。只有最新修订普通写成功且派发
    后无新编辑时调用；前驱回显、旧修订回执、失败、核实未知与换代判废均不调用。
    条目正文等于已落库正文才出表，后续新修订或不同正文保留，退出、切换与
    定稿继续读取同一草稿注册表终态。

    局部 Ctrl+Z/重做逆写独走原裸写体（api.notes.save 严格整行条件写，不入 W1 正
    向），成功后派发原 text-local-reconcile 的总评严格分支（reader 判定端口
    分件 judgeNoteUnit；单元前值=before ?? 同 ID 空行——在场空物理行与原逻辑
    空基线在同 id 上可比），协调器零 SQL 栈结算语义与 W4 同源：完全抵消移栈
    ＋重挂锚入资格表、部分抵消改指 after 侧与两方向 expected、局部 redo 原位
    重挂。高亮（W2 失焦因果）与 W5 全局收口经共享等候口
    （renderer/shared/history/note-topic-ports）追加等待总评收口终态——先失
    败后点击不放行，同篇成功替代修订放行；等待中新输入留 P（含同字新修订）。
    无变化与写回分型：no_change 按只读权威行校验当前修订，不捏造 Note/时戳消
    P；缺行且无业务输入只确认零业务写、保后来 P、不调用真写回调。丢回执沿 W1
    惯例同号同载荷核账重试一次；transport 失败零降级普通 IPC。W8 对
    paper-note-save 开放双方向读顶与逆写：Note 回显经组合端口回喂 notes 权
    威基线（按方向重锚）与显示值采纳——不塞 tab.annotations、不捏造批注锚，
    定位=原篇篇级 anchor:null；新草稿在场只更新基线不覆盖输入。总评保存失败
    与结果待确认分别呈现为「笔记保存失败」「笔记保存结果待确认」，不统称
    「标注写失败」。B8 本地文本栈（FIFO/rebase/回显台账）只保留局部文本撤销，
    不产生第二条课题全局历史。

15. W9③ 在统一课题历史中接线独立批注删除（可逆动作）与重建改指。
    真实菜单删除（confirm、草稿出表、代际自增、放弃收口原样）经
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
    `.trash`/paper 行，W7a 拒绝键仍按 deps 整项清除删除单元。

16. W9④ 在统一课题历史中接线脉络图独立边编辑载荷族：画边（∅→E）、改
    标签、设或清 via（加/拖/删拐点、清/重置走线）、换端、独立删边五个子型，
    各一个 strict 正向命令成员（`lineage-edge-contract.ts` 分文件——每子型只
    含该手势字段：dashed/color 不属任何④子型载荷，编辑/删除的 missing 不得变
    upsert 新建）。renderer 冻结在命令层手势原参＋lane 薄壳完成（会话身份/
    代/epoch/expected=冻结业务形状 null 归一；画边 UUID 意图捕获一次，身份键
    剥离 edgeId——同手势重复 UI 事件与已派发未知的原号核账重试命中同一意图）；
    链位复用 lineage-topic-isolation-lane 既有 per-graph 单 owner（unknown/
    flight 槽经门面共享，不另造一套）。

    决策 16–20 的图命令在主进程的外层事务内按 INV-94 核对归属。请求的课题、
    `scopeId` 和载荷中的图标识相符后，仍要核对文件夹和本次涉及的业务行。
    两个端点同属一张图，不代表它们属于请求指定的图。不得从展示用的默认值推断
    归属，也不得在归属未核准时把请求判为同值。该检查不改变历史选顶或定稿范围。

    `lineage-topic-edge` 按实际行核对冻结的业务端态（不比较时间戳），从原行合成
    合法变更。`upsertEdge` 沿用普通写的自环、悬空、跨图、重复、成环、via 和锚点
    守卫。换端只改被抓端的锚并清 via，固定端及其锚取自原行。同值返回
    `no_change`，零写。逆向三形状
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
    正向命令并停其 push——见决策 17；绘制/换端载荷中的 dashed/color 只随实际
    值保留）；接纳反馈不冒称落库成功（无成功 toast，失败写错误面）。

17. W9⑤ 在统一课题历史中接线脉络图颜色/行名载荷族（两路分开）：既有边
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

18. W9⑥ 在统一课题历史中接线悬浮笔记载荷族（建/改正文坐标/删各一个 strict
    正向命令成员，载荷单源分文件 `lineage-floating-note-contract.ts`）：add 无
    expected=期望缺席（UUID 意图捕获一次、本地乐观 id=落库 id、空正文实体合法
    ——空稿回收走 remove）；edit/remove expected=冻结业务形状（去时间戳），main
    事务内实读实际行——隔离 update 必先验在场（不借 upsert 插幽灵）、语义比对
    不符即拒、同值 no_change；落笔复用现有 floatingNotes 写体（幽灵 folder 拒+
    有限数守卫同源），逆向=既有 history-unit 同体（floating-note delta 原生支持
    ——指纹/归属图/恢复时戳/同 id 精确恢复）；deps=graph(folderId)+
    floating-note(noteId)——不是 notes 或 AI 笔记，W7a 删夹足迹按同键整项清除。
    **写入来源**由 `lineage-note-draft-identity` 定义。用户创建、编辑、拖动、菜单
    删除与残稿交接分别使用 `user`、`residual`，都沿原图课题链。`recovery-replay`
    是同进程内存残稿重挂时的来源：原行缺失且有非空稿时，以新 id 进入普通队列，
    不新增课题历史、不清重做，也不补发用户创建焦点。纯读图和重绘不写业务数据。
    低层无语境直调的 B8 单元只供内部复用和直接测试，不是生产写入的备用路径。
    残稿交接只认捕获的 workspace、folderId、sessionGeneration、epoch 和原笔记。
    原会话失活、换代、结构代改变、工作区切换或原行缺失时保留快照，不写其他图或
    新代的同 id 行。执行体准入与意图键按冻结身份复核，不以执行时的活动会话替代。
    `shared/models/lineage-edit.ts` 的草稿快照只含 `noteId` 和 `text`，身份随内存
    快照建立和清除，跨代的相同 id、正文不共用身份。
    〔W9 返工 B2 扩面〕笔记执行体检查完整的 drain 结果：conflictTouched/needsReload
    先经链尾和解 applied 才提交，未 applied 明确拒绝零提交（图族门，见决策 19）。
    接纳段（owner 检查后同步段）乐观应用图投影并推进
    editRevision、创建同步认领原动作引用——提交回执不再加一同一修订，只有真实
    成功 id/链终态可喂 P2 创建复焦（课题链 chainId 与低层 B8 链计数空间隔离，
    防同号 chain-settled 冒领）。同笔 idle 续写复用原命令身份；不同写遇本图
    forward/reverse 未决不另排队覆盖，交接器保留目标与用户意图，只有前驱成功且
    身份仍有效才开放。正向回显不再加修订且以本地现值甄别更晚编辑（不覆新草稿），
    逆向回显=权威外部变化（bump 修订）；定位=只结算不导航（无既裁笔记定位面，
    不选代理不开编辑框）。已接 add/update/removeFloatingNote 不再写 B8 全局
    pushHistory；输入/合成→idle 保框（组词期不落片段，end 重新计时）、失焦/离场
    按既有 closeEdit 提交实际定案值。空稿 idle 不删，真实失焦时回收。跨图交换前
    在来源图处理原编辑会话；仅在[需求 R14](../design/2026-12-14_folder-workflow-requirements.md#31-统一入口判定r14)
    的已定稿空笔记情形下只结束编辑，不删除原行。首次捕获的本地编辑标识仅用于辨别
    此后是否重新开框或输入，不进入历史协议，不改变定稿判定。

19. W9⑦ 在统一课题历史中接线拖放重排复合项（独立 `slot-reroute` 命令——
    非 W3 node-move(x,y)，载荷单源分文件 `lineage-slot-reroute-contract.ts`）：
    冻结时点=store.reorderMonthSlots 在落位准入已核、registry.dragEnd 唤醒等待
    者**之前**——从原 entry 数据同步冻结月组全体成员冻结原 slot（含未变成员=
    完整性见证）、新序与应清 via 边两端完整值；`dragId`=手势身份（非 nodeId，
    连拖=独立意图），`nodeId`=实际被拖卡（W8 逆向定位用）；冻结形状不符（status
    非 ready/被拖卡缺席/order≠成员集）=null，本次落位终止且零写，不落回 B8
    settleEdit；不在 dragEnd 后的闭包去另一活动会话取 before，也不回 settleEdit
    内再 chainTask。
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
    `editUnit('applyObstacleReroute')` B8 push 与旧 patch/edge 队列串；低层
    applyObstacleReroute 只保留给内部复用和直接测试，生产落位不回落。W8 开放集增
    slot-reroute 两方向（`topic-reverse-top.ts`）。

20. W9⑧ 在统一课题历史中接线删节点级联复合项（独立 `remove-node` 命令
    ——非 B8 `editUnit('removeNode')` 的 push 面，载荷单源分文件
    `lineage-remove-node-contract.ts`）：冻结=commands.removeNode 在行在场时
    经 `isolatedRemoveNode` 钩子传手势原参，lane.removeNode 薄壳按手势时会话
    构造三个**不重叠**集合——节点本身、任一端点触 N 的全部级联边、同帧（年月
    组不含 N）存留 manual via 边（三集合与 B8 removeNodeWatches 同一纯函数
    单源 `removeNodeCascadeSets`——捕获面非执行面）；冻结形状不符（status 非
    ready/节点缺席）=null，本次删除终止且零写，不落回旧删除队列；缺行 noop 仍在
    命令层前置判定，不把缺行变 upsert。main 在 W1 外层事务内**实读邻接闭包重验**（不信任 renderer 枚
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
    检查后同步乐观投影（节点+级联边移除、存留边 via 清——editRevision 随接纳段
    前进，提交回执不加一同一修订）；明确失败按决策 11 进入 keyed 权威重读，
    不永久保留错误乐观投影，重读未 applied 前保留 reload 且不得定稿。意图键=nodeId，
    owner 有其他未决写时拒绝新的无关手势。〔W9 返工 B2，主控裁定扩面至同构图族——④⑤⑥正向执行体与 runReverse 逆向核心同门，单源=lineage-topic-drain-gate〕执行体消费完整 drain 结果：ok 但本次有拒绝型丢弃
    （conflictTouched）或持久 needsReload 位时先经既有链尾和解（reconcileAtTail
    同型），权威重读 applied 且准入/epoch 复核通过才提交；未 applied=明确拒绝
    零提交零移栈（不以排空放行，不吞不静默重试）。回显按三集合端态一次应用
    （removedEdges 按 id 移除、删除后不选替代物）；W8 逆向回显按载荷 nodeId 定位
    ——恢复的原节点在场才定位，不存在不假选邻居。
    〔E2 回炉 r1 申报 10 例外说明〕该定位的 R13 双置位（focusSet 幂等 add）是
    ADR-0033 聚焦成员写点剪枝的显式例外：用户主动 undo/redo 成功触发的 W8/W9
    定位按结算载荷幂等加入恢复目标节点（含删除前未聚焦者——加入属当前定位
    效果，非旧成员关系复活）；普通 graph apply/replace 与权威重读仍不复活旧
    聚焦成员（ADR-0033 决策 4 修订同步）。只停已接删除手势的
    `editUnit('removeNode')` B8 push 与旧 remove-node+后续 upsert 双路，生产删除
    不回落旧队列。remove-node 可撤销和重做；文献、PDF、批注和星标不变。
    图命令成员由 `lineage-surface-members.ts` 组合，回显由 `lineage-topic-reverse-echo.ts`
    分派，不另建每图命令槽。

## 生命周期

- 新建或空栈只读不建 scope；noop 不新增历史边界。
- 新输入入 undo 并清自身 redo；有效文本或命令成功才记 unit。
- 命令失败、门拒或冲突不移栈。main 的过期顶严格拒绝且不跳项，没有确认后删除
  单个过期顶再继续的出口；只有决策 10 所列正式生命周期能淘汰权威历史项。
- 普通保存、空 drain 和“重试保存/重试原操作”只结算各自业务写，不是定稿，不清
  U 或 redo，也不释放其他失败稿。图局部定稿成功才按既有规则清 redo、保留 undo；
  文件夹定稿 S 在来源夹参与者收口、复核并通过主进程检查后才结束历史。S 在
  捕获时固定每图当时已派发写的结果 Promise；本轮已出现失败时，即使随后权威
  重读恢复，本轮仍不得报成功，下一次 S 才能针对真实图态重新签名。结构恢复
  成功不等于原结构命令成功，普通重试也不得代为定稿。
- 原 W5 全课题定稿由 `finalize-folder` 替代。队内确认来源仍有效且独占全部工作，
  活跃会话、期望版本、**严格确认水位=N−1（仅有终态记录不算确认）**、无其他
  未终态请求、无历史或发布故障全部通过后，同步清 W1 权威历史两侧、撤销 W4 重挂
  资格并递增一次版本；两侧已空也建立定稿边界。丢回执或权威回显未确认进
  入未核账态：冻结请求号、已知提交版本与**首次封口向量**（参与者修订/实
  例身份），恢复核对按已知提交版本确认（请求号已确认回收后不依赖重放），
  不另发独立清史、不把核账窗口中的新修订补认作已定稿；权威快照核对须消费
  快照更新投影。定稿边界后的迟到业务回执按**当前权威业务行**判读（行存在
  回显仍存行、行不存在判空不复活）；comment 关联按原提交版本双向守卫（清
  理侧判旧移除＋登记入口拒绝门）。任一 reader/lineage 参与者的待写、失败
  forwardWrite、未决逆向、needsReload 或草稿未解决都使本轮定稿失败；普通队列
  排空、其他参与者成功或本图权威重读成功均不能掩盖它。
  定稿零 SQL 写，失败/取消不清史也不回滚已提交领域写；封口前 quit 冻结或
  课题切换准备中=取消零清史。
- reader 真关闭后按原标签页实例清除历史。阅读器和图的日常正向与逆向请求都必须
  携带 `originInstance`，分别取 `TabState.instanceId` 和图会话代。意图创建时绑定，
  同号核账不换身份。主进程在准入和事务终检按该身份检查截止集，已截止实例的迟到
  请求返回 `history-instance-expired`，不写库。结算的单元登记 `sourceInstance`，
  依赖替换单元保留各自身份。
  `requestCloseTab` 决定是否允许关闭。获准后，`TabBar` 在回调中取得原实例，
  调用 `closeTab` 并确认原标签已从 store 移除，再交接关页边界。取消、写入失败留页、
  `closeAll` 和课题切换不提交关页边界。交接回调异常不重复关闭，记录错误并设置
  renderer 历史故障标记。`topic-history/scope-boundary` 只接受严格的
  `{workspaceId, sessionGeneration, domain: 'reader', scopeId: paperId, closedInstance, boundaryId}`。
  旧图请求在 preload 和 main 分别拒绝，不触发淘汰。main 核对课题和会话代际，
  不匹配返回 `stale`，不清历史；匹配时按 `paper` 键、reader 域和原实例执行
  `expire-scope`，摘除两侧命中单元及重挂资格。以 `boundaryId` 记录提交结果，重复请求
  不重新淘汰。同篇重开、其他篇和图的历史保留原序。主进程执行淘汰异常按
  `historyFault` 处理。
  客户端对同一范围串行交接，按关闭实例分别记账。传输重试耗尽只使本轮失败，保留
  冻结的原号、原载荷，下次同范围交接先续试，不置全局锁。终态回执只结算自身，
  权威代际切换后清除旧代记录。不重复关闭，不跨进程续试。
- 删除成功后清除触及实体的历史项（`delete-entities`：双侧稳定过滤＋按
  grant.unit 摘相交重挂资格＋登记会话内永久拒绝键——同会话内命中键的新单元
  终态拒绝、不复活；实际变化才推进版本并发布，已提交事实与确认水位不清）。
  删除入口接线（W7a）：papers/folders 两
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
  删除成功。每次装库都创建删除足迹 repo 并装配端口，生产没有跳过清除的根。
  删除副作用矩阵（DDL/触发器面——均无历史单元、不参与清除匹配）：ai_notes
  FK 级联；papers/collections 两 anchor_cascade 删 ai_memory/ai_sessions/
  ai_tasks（messages 随 session）；figure_jobs/paper_figures 级联＋磁盘篇
  目录硬删；papers/notes/annotations FTS 触发器自清；change_epochs 自增；
  deletion_events append-only 落账——派生/审计足迹只作验收核对对象，不编
  造可撤销键。篇删只摘 paper_tags 挂接（标签定义行保留）；夹删标签定义随
  tags.folder_id CASCADE 真删；PDF 按 INV-133 最后引用方 .trash 隔离。
  快照导入前置门与竞态防线（W7b）：App 组合根的导入
  前置谓词复合「旧 B8 阻断条件（quitDirty/两域 U/篇链待写——任一仍拦）||
  topicSwitchGateVerdict()!=='pass'」（W6 门件谓词族复用：第零级空课题豁
  免→busy→blocked）；SnapshotImportButton 点击次序与文案零改——被拦=零
  importFromFile 零文件对话框（INV-07 路径只在 main 侧）、仅一次「请先定稿
  保存，再导入快照」，不自动定稿不重试；显式定稿（当前夹凭证建立）
  后重新发起导入。
  互斥口径（R5 裁决）：不新增 structuralImportBusy/importGate 扩面互斥门，
  `topic-snapshot-admission.ts` 不创建——快照导入期间不保证整体互斥，正确
  性由既有机制承担：同进程同步 SQLite 事务串行＋事务内端态裁决＋快照轴防
  复活合同（INV-132），不得声称全期互斥。
  快照应用不增减课题历史单元、不换课题代、不移动水位或定稿边界。实际变化依次发送
  folders、lineage 事件，无变化不广播。命令前若导入改变受保护端态，逆写严格拒绝；
  未触及的项仍可执行。预写已提交而逆写未派发时，须在派发前核对原结构代，取消已分配
  的旧请求号，图命令尚未取号的不留缺口。业务已提交则不得用迟到回显覆盖导入值。
  图请求未知时，原号核账可能是首次执行；若确认提交时结构代已变，须按当前代重读
  原图，不能拿重试前的图当作最终状态。重读失败保留待重读状态，不再发送已提交的命令。
  正式删除登记的拒绝键不能靠导入复活，冻结的旧重做请求仍拒绝。
  文献移动的前置保存门已随 F-STRUCTGATE-01 落地
  renderer 侧：`paper-move.movePaperToFolder` 在任何 await/IPC 前经
  `structural-write-gate` 同步只读检（与 W7b 快照门使用同一 W6 verdict），被拦一次提示、零移动 IPC、不自动保存，显式定稿后重新发起；
  main 侧 lineagePending 互斥（INV-91）不动。
- 课题切换的收口、连续确认和重载顺序见决策 13。主进程按实际课题 ID 换代，
  同课题改名和同代重载不重置请求账本。换代或进程退出后旧会话历史消亡，崩溃后
  不恢复历史。
- 退出先完成窗口关闭握手，再关闭数据库。renderer `runQuitFlush` 收口 notes、
  批注/总评、悬浮笔记、全 registry 图写与 reader tab 写链，等待已派发正向写和
  必要重读但不自动重试 unknown/rollback/conflict；最终按最新 Q/F、forwardWrite、
  reverseUnknown 和草稿查态，U 与裸 error 不单独判脏。仍有未落库或未知结果时
  必须经现有退出确认，取消退出后可以继续编辑；强制退出不表示原操作已取消，
  也不承诺跨重启续办。main 用 `window-all-closed` 与 `will-quit` 的幂等 shutdown
  兜底，数据库只关闭一次，不得在最后一笔提交前从 `before-quit` 先关库。关闭握手
  与取消语义同时见 [ADR-0026](0026-quit-close-unconditional-handshake.md)。

## 影响

统一历史初批新增 `src/renderer/shared/history` 内核、registry 和 run 端口，拆出
`UndoCommandState` 与 `SaveCommandState`，保留兼容的 `HistoryCommandState`；这些
局部机制不再持有生产课题全局可写栈。reader 条件写使用 strict expected，结构事件
经真实 annotations/notes 读重读权威值，快照导入前置检查复用 App 保存聚合与
reader 待写状态。

W1 新增 `src/shared/history/topic-contract.ts`、main 协调器和 renderer 只读投影；
`src/main/composition/topic-history-assembly.ts` 无条件装配 reader/lineage adapter、
首代/换代、删除清除端口和 `src/main/ipc/topic-isolation.ts`，preload 常显七方法桥，
renderer 在组合根完整验桥。W2 的共享传输契约、reader 领域适配器、client 与共享
逆向入口均成为生产路径；W3 独立 node-move 专链和测试入口已退役。W4 的 comment
保存载荷、局部和解命令与响应扩展、reader 适配器 comment 分支、局部文本和解判定、
收口句柄、篇级等待表和关联表保留；`annotation-comment-save` 只对 reader 域
comment 目标生效。W9① 保留总评保存/恢复载荷（reader-topic-contract）、总评领域
执行件（reader-topic-note）、W4 执行体（reader-topic-annotation-save）、总评和解
判定（reader-note-reconcile-judge）、总评写/和解域件（notes-topic-write/
notes-topic-reconcile）与组合端口（note-topic-ports）；adapter 主件只分派。

图正向写归属由 `lineage-topic-forward.ts`、`lineage-forward-request.ts` 和
`lineage-forward-state.ts` 承担，复用 `lineage-topic-isolation-lane.ts` 的 per-graph
owner 与原图串行链；`lineage-session-closeout.ts`、`lineage-closeout-port.ts` 分离
局部定稿和全局收口，`lineage-forward-exit.ts` 向退出/切换提供同一未决事实。结构
失败复用 `lineage-session-loader.ts`、`lineage-reconcile-tail.ts` 的 keyed 权威重读。
退出走 `quit-flush.ts` 与 main 的幂等 `shutdown`。切换时 `workspace-switch.ts` 先收口，
切换成功后 `afterSwitch` 才清历史。F-UNDOHIST-02
跟踪统一历史生产启用与剩余验收，F-DRAFTQUIT-01、F-NOTEFOCUS-01 分别跟踪退出/
草稿与笔记焦点相关约束。

library 范围（2026-11-29 产品裁决收口，取代 2026-11-28 补裁原件；仓外
20261129-undo-global-coordinator/waves/final-product-rulings.md）：

- 文献库数据沿原入口即时提交：元数据、归属/移动、文件夹新建改名、标签、论文
  星标（含图中）不参加课题全局定稿与撤销，不规划逆写；删除不可恢复、不做回收
  站；库改动与页面重读零业务记录。W10 已交付星标跨页投影、已挂载侧板全文笔记/
  片段重读、图侧论文信息与引用预览的失效重读。
- 快照只实现最新版、带版本的恢复证据协议（W7b 已交付），不做旧客户端、旧卷或测试数据兼容；旧格式可拒收。

## 验证

下列测试与探针是行为合约和验收范围；列出不代表本轮已全量通过。最终结论必须
按真实退出码、实际执行数和目标平台记录，常规构建、Windows、正式包与远程 CI
不得互相代签。

- [V02b](../design/2026-12-14_folder-workflow-requirements.md#9-版本验收场景) 分开验证异夹拒写和
  既有历史的处理。W8 真窗在原图仍有撤销或重做记录时核对异夹写被拒、两图数据与原图按键。
  W7–W9 单测用独立提交并结算的原件构造混合历史，核对双向不跳顶、关页只清原实例、删除只清
  实际依赖，保留原号核账和单夹幸存项执行对照。不以两夹同时写成功作为前提。
- `tests/unit/main/topic-history-*.test.ts` 用真实 SQLite 锁定 W1 提交/逆写、生成列
  回显、错回执回滚、版本与栈、请求元数据与终态、同号重试、确认回收、旧代零写、
  发布异常边界和显式代际重绑。逆向顶/版本过期必须在选顶与事务内双侧拒绝，断言
  双向全序、版本、业务 SQL 与真实文字均不变，不移栈、不跳项、无单顶丢弃；正式
  淘汰另由容量、删除、实例边界、定稿和换代用例覆盖。
- `tests/unit/main/reader-topic-adapter.test.ts` 用真实 SQLite 锁定 W2 批注新增、严格撤销/重做、新 UUID、同号单写、并发端态零写和依赖单元精确替换。
- `tests/unit/renderer/topic-history-client.test.ts` 锁定投影乱序回执、`unrecorded`
  不入确认候选、最大连续确认水位，以及同代重载仅从 start 返回的 H 恢复 next=H+1
  和本地确认起点；版本、栈深、不同号重放和未确认缺口不得推号。
- `tests/unit/main/topic-isolation-ipc.test.ts` 锁定 start 只读同代组合根 binding，
  并在同一响应返回 snapshot 与严格必填 H；renderer 迟到回显合约锁定旧 tab 成功/
  失败不写重开同篇。真实桥与静态夹具必须使用同一 start schema。
- `node scripts/run-history-e2e.mjs --group w2` 是显式 opt-in 入口；默认 CI 只保留常规 `out`，不依赖隔离目录。
- `tests/unit/renderer/lineage-forward-retry.test.ts` 与 `w3-epoch-reconcile.test.ts` 分别覆盖未达和已提交丢回执的跨代重试，核对原号、真实行和图态。
- `tests/unit/main/reader-comment-save.test.ts` 用真实 SQLite 锁定 W4 comment 保存 A→B→C 粒度、补写结算取事务内实读行、no_change 零单元、行缺席拒绝、逆写严格整行与非 reader 域拒绝。
- `tests/unit/main/w7-topic-snapshot-characterization.test.ts`（F-UNDOTEST-01① 增量现状锁：真实双签名库＋生产 adapter——卷业务差异/applied 非 noop/updated·deleted 计数、导入对 W1 代际/版本/两侧/原请求终态零接触、同卷二次 noop）、`tests/unit/renderer/w7-topic-snapshot-interleavings.test.ts`（四时点格 A–D＋noop/拒收/双播对照格，R6 红转绿）、`tests/unit/main/w7-topic-snapshot-crosscut.test.ts`（C main admit 排队变体＋F4 跨切片格）、`tests/unit/renderer/w7-snapshot-gate-isolation.test.tsx`＋`w7-snapshot-gate-regular.test.tsx`（App 组合根前门复合谓词矩阵；文件名中的 isolation/regular 为遗留命名，不表示生产双档）；e2e=`tests/e2e/w7-snapshot-isolation.spec.ts`（b 旅程＋四格核心路径受控注入）与 `w7-lifecycle-regular.spec.ts` 常规快照旅程。
- `tests/unit/main/topic-history-reconcile.test.ts` 用真实 SQLite 锁定局部和解完全抵消移栈（可执行顶后移+重挂锚）、端态等于后值零变化、部分抵消改指（全局重做写实际端态）、future 侧拒绝、原位重挂（邻接锚+future 保留+同号重试只插一次）、版本门与两域联验。
- `tests/unit/renderer/w4-comment-isolation.test.ts`、`w4-comment-isolation-rework.test.ts`、`w4-comment-isolation-selection.test.ts`（共享夹具 `tests/utils/w4-isolation-fixture.ts`）锁定生产 comment 全部自动保存路径恰一条
- `tests/unit/main/w9-paper-note.test.ts`（真实迁移 SQLite＋生产 adapter＋协调器）锁定总评缺行/在场空行起步首写、首写撤销=更新同 ID 空行、redo 以空物理行作 expected、A→B/B→C 相邻两项、中插图节点 X 撤序 C→B/X/B→A 与重做对称、同值与缺行空文 no_change 零项零造行、旁路改行/外部真删拒绝、局部和解完全/部分抵消与原位重挂、重叠端态零写移栈、同号重发共享终态、deps=paper+note 与传输 schema 单目标 note 和解。
- `tests/unit/renderer/w9-paper-note-isolation.test.tsx`（同夹具）锁定生产真入口
  每实际保存恰一条单元（零 api.notes.save 降级）、同篇收口/无 blur 卸载收口在途时
  高亮等待且失败立即停高亮、他篇先提交、扣回执新修订留 P、迟到权威读不覆正文、
  空定稿零造行、局部逆写恰一次＋和解完全抵消、W8 撤销 Note 回显（权威重锚/不塞
  tab.annotations/新草稿不覆盖/anchor:null 定位）。同时覆盖单元与意图排在在途写后
  补写、旧写失败冻结值落库、丢回执同号核账、快照换代判废、收口句柄复用、篇级
  等待表、局部撤销移栈与重挂、取消/放弃与业务失败凭据分流、终态后放弃资格复核、
  同号重试不重发取消和派发后回显按 tab 实例。局部 B8 文本栈只在明确的低层夹具中
  验证，不产生第二条课题全局单元，也不作为生产 off 路径。
- `node scripts/run-history-e2e.mjs --group w4` 是 W4/W9① 显式 opt-in 入口；真实编辑器失焦后真实画高亮，断言真实文本、写入顺序和无重复业务 push；W9① 例在登记 spec 内加真实全文笔记输入、实字落库、独立 SQLite 行与 W8 键撤销/重做回读（清单头注不携带固定用例总数）。
- `tests/unit/renderer/w3-history-client.test.ts`、`w3-node-reverse-guard.test.ts`、
  `w3-rework-races.test.ts`、`w3-page-admission.test.tsx` 和
  `w3-two-domain-order.test.ts` 锁定逆向冻结顶、图链身份、同图未知意图核账与
  方向互斥、页面准入、原会话迟到回显、方向错误反馈和两域权威顺序；过期顶不得
  通过本地丢弃继续。
- `tests/unit/renderer/lineage-forward*.test.tsx` 与 `lineage-note-*.test.tsx`
  锁定每图正向 owner、create/text/structure 分型、未派发/未知/回滚/冲突/重读、
  原号原载荷重试、回滚后新号旧基线、结构权威恢复、创建确认前不可写、两步撤销、
  甲乙交接、同笔 idle/IME、失败稿复制与确认放弃。真实 SQLite/真实写世界须核对
  UI 文本、DB 行、请求次数和历史顺序，不能只查按钮消失。
- `tests/unit/renderer/lineage-forward-exits*.test.tsx`、`tests/unit/renderer/quit-gate*.test.ts`、
  `app-shell-workspace-flush.test.tsx` 与 `w7-recovery-boundary.test.tsx` 锁定普通
  重试不定稿、S 捕获期失败即使随后重读也不签成功、失败不被他人 drain 掩盖、
  切换与退出未决阻断、旧会话迟到回执不污染新图。`w7-scope-boundary-retry.test.ts`
  核对 reader 同号续试；两端隔离桥契约测试核对旧图请求拒绝和合法关页请求。
- `reader-save-close-note`、`reader-save-close-equal`、`reader-save-detached-comment`
  和 `reader-note-reverse-confirm` 核对本篇写入结果、回改旧值、离体失败与撤销后确认。
  `reader-scope-interleave`、`reader-scope-handover`、`reader-scope-start` 用真实协调器
  和 SQLite 核对阅读器与图的双侧顺序、关页前后实例和命令冻结；普通真窗入口为
  `tests/e2e/reader-scope-journey.spec.ts`。
- Electron e2e 经项目统一私有显示入口运行，必须断言渲染出的真实文字、真实
  SQLite 行与命令次数；覆盖同代重载、创建/编辑失败、原号重试、撤销重做、异常重启、
  课题切换和退出取消。常规完整轮、Windows 与正式包分别记录，不以定向结果代签。
- `tests/unit/renderer/history-characterization.test.ts` 锁定预写时序、
  FIFO、重基、失败后新输入、非空 redo 保存、实际导入快照保留未触及撤销、
  触及项条件写拒绝和恢复目标隔离。
- 共享内核 conformance 覆盖固定深度、按身份结算、head/tail 重做、文本
  FIFO/rebase、合并、双侧 remap/reanchor、原子 pending、stale 丢顶、无副作用
  读取、generation 水线、三重准入、领域结算和单次发布；其中 stale 丢顶仅是保留
  registry 的低层契约，不适用于 main 权威课题栈。
- 启动测试覆盖缺省与 lineage 无诊断、off/reader/非法/超上限统一回退 lineage
  并诊断、无 theme、dev/production 和重复读取一致性；常规与打包装配均创建 main
  协调器、常显完整桥，renderer 不读 query 档，缺桥/缺方法失败且不回退旧后端。
- reader 条件写测试覆盖合法 expected、缺课题装配、端态不符、同事务回滚和
  缺桥失败不回退；真实面板 + 真实 notes service 覆盖初始缺行输入、空正文
  undo、物理行 redo 和三次 actual expected。快照三时点测试覆盖命令前拒绝、
  预写后未派发失效、main 提交后回显前失效；未触及项仍可撤，已提交写不追认
  为零写。签名快照组件测试覆盖快照删除后缺行历史端态保留、队列旧写 IPC 前
  停止、权威读失败显式保存零写和后续成功读后重试。真实 ReaderNotesPanel 测试
  覆盖自动写零派发以及 Ctrl+S 恰一次携带当前 expected 并显示已保存。真实 UI
  e2e 验证导入前的定稿提示，以及定稿后导入并尝试撤销时仍保留快照正文。签名快照组件测试覆盖旧普通读取、旧计时器和待写回执的交错。
