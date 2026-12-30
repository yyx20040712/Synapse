# ADR-0038：笔记公式的离线排版与分发

日期：2026-12-26。状态：**已采纳，三类笔记已接入共享预览**。关联工单：F-FOLDERFLOW-01。KaTeX 0.19.2 只在本地排版单式。片段引文不排版。图侧详情只读，按 D9 从总评或批注公式进入阅读器原编辑器。独立悬浮笔记在原图编辑。正式安装包和 V08k 尚未验收。

## 问题与选择

[UI05](../design/2026-12-14_folder-workflow-requirements.md#ui05-笔记公式的编辑与展示) 与 [D9](../design/2026-12-14_folder-workflow-requirements.md#83-阅读与笔记的决定和未决事项) 要求三类笔记查看时排版，编辑、复制与导出时保留可修改的原文。每个编辑器对组词、失焦、撤销和写入失败已有不同处理。新库只负责把单个数学表达式排到预览节点中，不能成为另一个编辑器或存储格式。

- **选用 KaTeX 的浏览器模块。** [公开接口](https://katex.org/docs/api)可以按表达式创建 DOM，单独指定行内或独立排版。可以在本地带齐脚本、样式与字体，不需要命令行、外部服务或系统排版程序。
- **不引入第二套编辑或排版组件。** MathLive 也提供静态排版；现有需求不使用它的数学输入框或虚拟键盘。没有已确认的功能缺口需要同时维护两套排版、字体和错误处理。只用手写映射生成 MathML 则须自己维护 D9 的命令解析、嵌套与排版，不采用这条路线。
- **不做整页自动识别。** `contentMd`、`comment`、`content` 各自仍是正文。由应用切分原串，明确排除引文、PDF、自动生成的评估和其余界面。不开启自动扫描、复制扩展或化学扩展，不把展示标记写回数据库、快照或 [ADR-0011 语料](0011-md-corpus-interface-contract.md)。

## 依赖与构建边界

`package.json` 在 `dependencies` 中精确固定 `katex: 0.19.2`。这是随产品交付的能力，计入[运行时依赖预算](../security.md#5-供应链)。版本变更须重核下列材料和试验，不自动追随最新版。

| 对象 | 已核事实 | 使用边界 |
| --- | --- | --- |
| [katex@0.19.2](https://registry.npmjs.org/katex/0.19.2) | 发布包的 SHA-512 与锁文件和 npm `dist.integrity` 相符。导入入口是 `dist/katex.mjs`，类型随包发布。声明 `commander: ^15.0.0`，没有安装生命期脚本。 | 只在 renderer 的 `note-formula-render.ts` 导入 `render` 和 `katex/dist/katex.min.css`。并发的各式共用首次动态导入，避免后续公式在样式到达前发布。 |
| [commander@15.1.0](https://registry.npmjs.org/commander/15.1.0) | 锁定在 `node_modules/katex/node_modules/commander`，许可 MIT，Node ≥22.12.0，无下级运行时依赖。KaTeX 的浏览器 ESM 不导入它。 | `@electron/asar` 仍使用 `commander@5.1.0`，不得用全局覆盖强行合并。保留根 `engines` 和 Volta 设置，不承诺传递包支持所有 Node 22 小版本。 |
| `electron.vite.config.ts`、`electron-builder.yml` | renderer 沿用相对资源路径。含 `dist/katex.mjs` 的输出文件保留改编声明。`files` 收入 `out/**`，排除 `node_modules/katex/**` 及其内嵌的命令行依赖。 | 不从主进程或 preload 导入，不排除其他包所用的版本。保留 `better-sqlite3`、`zod`、原生绑定及既有 `extraResources`。正式入口接入后再核对实际分发文件。 |

以发布包内文件大小比较：`dist/katex.min.js`、`dist/katex.min.css` 和全部 WOFF2 合计 557795 字节；原样式还引用 WOFF、TTF，三种格式全带时合计 1374575 字节。首选保留上游样式和原字体，不裁字、不改名、不改写字体。前述数值不等于 Vite 输出、首屏加载量或安装包增量。用同一构建条件记录引入前后 `out/renderer`、ASAR、安装包和实际请求；检查字体引用、文件或内联数据逐一可用，无主进程副本、CDN、远端回退或源码目录依赖。

## 许可核对与分发条件

核对范围是 KaTeX 0.19.2 的浏览器模块、样式、原字体及模块中的字形路径。即使首版不开放某条数学命令，也要核对随模块交付的内容。只用于上游生成字体的程序、宏包和未打包的扩展不作为应用组件分发。以下路径除特别说明外均相对于 KaTeX 发布包。

### 分发清单

`build/third-party/katex/` 保存下列文本，`electron-builder.yml` 的 `extraResources` 指定将它们复制到 `resources/third-party/katex/`。安装后应能直接阅读，不依赖源码目录、解开 ASAR 或访问网址。

| 文件 | 内容和来源 |
| --- | --- |
| `KATEX-MIT.txt` | 主库 `LICENSE` 原件，含 © 2013–2020 Khan Academy and other contributors 及 MIT 全文。 |
| `REACT-APACHE-2.0.txt` | 改编函数适用的 [Apache License 2.0 全文](https://github.com/react/react/blob/v0.11.1/LICENSE)，不以应用自身使用的 React 的许可替代。 |
| `AMS-OFL.txt` | [AMSFonts 的 OFL.txt 原件](https://mirrors.ctan.org/fonts/amsfonts/doc/OFL.txt)，含 AMS 署名、保留字体名和 SIL Open Font License 1.1（OFL）全文。其他 OFL 字体和字形共用许可正文，各自署名单列。这里的 AMS 保留名不是应用字体清单。 |
| `ATTRIBUTIONS.txt` | 按下述来源列明原作者、保留名和改编关系，指明各项适用的许可文件。这是应用汇总的声明，不称为上游的 `NOTICE`。 |

### 改编函数

[KaTeX 的引入补丁](https://github.com/KaTeX/KaTeX/commit/7df5b4bba846f20bd7e506adad8c82f8821a9474)和 `src/utils.ts` 都注明 `hyphenate`、`escape` 改编自 Apache 2 许可的 Facebook React。补丁没有指明取材标签。同期 React v0.11.1 的 [hyphenate.js](https://github.com/react/react/blob/v0.11.1/src/vendor/core/hyphenate.js) 与 [escapeTextForBrowser.js](https://github.com/react/react/blob/v0.11.1/src/utils/escapeTextForBrowser.js) 的替换规则和转义逻辑与补丁相符，均署 `Copyright 2013-2014 Facebook, Inc.`。该版[完整源码树](https://api.github.com/repos/react/react/git/trees/v0.11.1?recursive=1)及[截至引入时的根 NOTICE 历史](https://api.github.com/repos/react/react/commits?path=NOTICE&until=2014-09-13T00:59:26Z&per_page=1)未见单独的 `NOTICE`。结论限于所核材料，不推定其他版本没有声明。

保留上述署名和原许可说明，注明 KaTeX 对函数名称、封装和字符串转换的改动。按 Apache 2.0 §4 核实含改编代码的交付文件有醒目的改动说明，不能只检查压缩前的注释。若实际来源另附适用的 `NOTICE`，须一并提供其中相关署名。

### 字体和字形

- **KaTeX 字体。** `dist/katex.min.css` 引用的 WOFF2、WOFF 和 TTF 共 60 个文件。按名称表第 13 项保留 12 个字体族各自的声明，含 © 2009–2010 Design Science, Inc.、© 2014–2018 Khan Academy 和保留字体名。原字体随软件分发，不单卖、不改字形或字体名称。`dist/katex.mjs` 中由字体改编的伸缩字形另保留 `src/stretchy.ts` 的 OFL 声明，其中 Khan Academy 的年份为 **2014–2017**。
- **AMS 符号和 Euler Fraktur。** [AMSFonts 的说明](https://ctan.org/tex-archive/fonts/amsfonts)将 Type 1 字体及 AMS 原创的 Metafont 文件置于 OFL 下。`src/fonts/Makefile` 和 `makeFF` 将 `msam10`、`msbm10` 的字形映射到 AMS、Main 和 Size4 等字体。[msbm10.mf](https://mirrors.ctan.org/fonts/amsfonts/source/msbm10.mf) 经 [amsyb.mf](https://mirrors.ctan.org/fonts/amsfonts/source/amsyb.mf) 引入 [xbbold.mf](https://mirrors.ctan.org/fonts/amsfonts/source/xbbold.mf)，KaTeX 为避免溢出改写了阈值判断。按 [msam10.mf](https://mirrors.ctan.org/fonts/amsfonts/source/msam10.mf) 和 `msbm10.mf` 的原始声明，保留 American Mathematical Society 的 1995、2009 年署名及 `MSAM10`、`MSBM10` 保留名。Fraktur 的 [EUFM10](https://mirrors.ctan.org/fonts/amsfonts/afm/eufm10.afm) 和 [EUFB10](https://mirrors.ctan.org/fonts/amsfonts/afm/eufb10.afm) 另列 1997、2009、2011 年署名及各自保留名。不得把原始保留名用于改编字体的主名称。
- **Computer Modern 与 RSFS。** `makeFF` 以 `KaTeX_` 开头的名称输出字体。[Computer Modern](https://ctan.org/pkg/cm) 按 [Knuth 许可](https://ctan.org/license/knuth)保留 Donald E. Knuth 署名和修改后改名的条件。`KaTeX_Script-Regular` 的大写字母来自 `rsfs10`，按 [RSFS 作者说明](https://mirrors.ctan.org/fonts/rsfs/README)保留改名要求并署 Ralph Smith。
- **MnSymbol。** `src/svgGeometry.ts` 标明 `overgroup`、各档 `tilde` 和 `widehat` 的来源，`widecheck` 由 `widehat` 翻转。[MnSymbol 作者的 README](https://ctan.org/tex-archive/fonts/mnsymbol)明确声明整个归档属于公有领域。注明 Achim Blumensath、PostScript 字体贡献者 Michael Zedler 和改编关系。该声明不替代 KaTeX 自身的许可。

### 内置反应箭头与化学扩展

`dist/katex.mjs` 含 `xrightleftarrows`、`xrightequilibrium` 和 `xleftequilibrium`。这三种箭头不依赖化学扩展。[最初的实现](https://github.com/KaTeX/KaTeX/pull/1078)早于该扩展。[作者 Ron Kok 说明](https://github.com/KaTeX/KaTeX/pull/1078#issuecomment-359285098)鱼叉形箭头取自 KaTeX 字体，[后续修订](https://github.com/KaTeX/KaTeX/commit/12dcb0520960a374d2a466647c58ccfead27620c)的左右箭头主要取自 `KaTeX_Main`。[加入化学扩展时](https://github.com/KaTeX/KaTeX/commit/64745b5c8a5533f671e1a9faa7ea174defad8c2b)只在核心字形中修正了一处笔画坐标。上述变更可逐一对上本版三种箭头所用的六个 SVG 路径定义。

`src/svgGeometry.ts` 注释引用 `mhchem.sty` 的间距写法，未注明所参照的版本。声明中注明 Ron Kok 和 [Martin Hensel 的 mhchem](https://ctan.org/tex-archive/macros/latex/contrib/mhchem)，区分参考的偏移与留白参数、KaTeX 的实现和字体改编。内置箭头按主库及伸缩字形声明处理。`contrib/mhchem/mhchem.js` 标明从 MathJax 改编，另含解析器及 `\ce`、`\pu` 注册；不将该文件或 LaTeX 宏包随本方案交付，不据此给内置箭头套用扩展的版本或许可。若产物中出现这些扩展材料，先另核其许可与声明。

### 接入与分发停点

采纳只确定排版方案，不授予安装、实施或发布权限。获准接入后逐一比对锁定版本、实际构建文件、字体和声明；若分发 `commander`，另附对应版本的 MIT 原件。必须检查安装后的文件和压缩后的改编说明。发现额外材料、许可或版本不符、声明缺失时停止接入或分发，先核清差异。

## 内容与资源限制

按[安全设计 §2](../security.md#2-内容边界机检csp-断言)处理来自手写、粘贴、重开和快照的正文。预览不增加网络主机、IPC、剪贴板读取、文件权限或 CSP 例外。

1. 切分与排版分离。先按 D9 识别界符、转义和原文范围，给单式限定可解释的命令与工作量。仅传内部表达式，未闭合、含未转义 `%`、超限或不支持的整式按纯文本回显。不能把注释吞掉的后文当作合法结果。
2. 用 `render` 写入脱离文档的临时节点，`throwOnError: true`、`strict: 'error'`、`globalGroup: false`，每式独立的空宏表。拒绝用户宏定义、外部资源、链接、任意 HTML 和改变界面样式的命令。`trust` 回调始终拒绝并记录本式被拒；即使渲染没有抛错也丢弃这份部分结果。不使用拼接 HTML、动态执行或内部解析 API。
3. 共享预览每式最多处理 4096 个 UTF-16 代码单元（不含界符），花括号和 `\left`、`\right` 的分组深度最多 32。拒绝指定尺寸的命令，另设 `maxExpand: 128`、`maxSize: 12`（em）。这些限制只决定能否排版，不限制输入、保存或复制。超限或必填参数留空（如 `\frac{a}{}` 缺分母）时保留原串。分隔命令与后文的空分组不是缺失参数，`\alpha{}x` 正常排版。正式编辑面仍须用 D9 正例及边界负例在目标环境核定。
4. 只发布当前正文的成功结果。加载、排版或字体失败时可读原文，编辑和交稿不等排版。日志和提示不回传原始输入、错误栈或排版器生成的 HTML。字体和大小例外只限于数学预览内部；不得放宽普通文字及编辑源码的字号、字重约束。

## 验证与退出条件

- 选型试验说明了逐式处理的必要性：未经处理时裸 `%` 会截断表达式，禁用命令可能只显示命令名，复用宏表会改变下一式。共享预览用实际 ESM、原样式和本地字体核实拒绝与回显、长公式首尾、标点和下标。用独立入口验证的构建不能替代正式编辑器、Electron 安全验收或安装包核对。
- 按[专项 RW6](../superpowers/plans/2026-12-23-reading-and-notes.md#rw6-编辑保存与展示)分步验证。依赖变更遵循[安全设计 §5](../security.md#5-供应链)，核 `npm ci`、依赖树、CI 生产依赖审计和 `[dep-change]` 申报。只用合成数据离线验证真实 CSP、安装包内资源及声明。缺证、组件冲突或安全检查失败不交付。
- 不改变现有存储、历史或导出契约。若停用 KaTeX，移除该路线的导入、样式、依赖和打包配置，原文仍可编辑。没有合格的替代排版方案时，V08k 仍未完成。
