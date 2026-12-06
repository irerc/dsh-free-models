# dsh-free-models

把 **Kilo / OpenCode / WorkBuddy / Qoder（国内+国际）/ Cursor** 的**免费模型**一键接进 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）。

一个包，五条通道（Qoder 一条同时覆盖国内 / 国际双区域；Kilo 是唯一一条连账号都不用给的），装完即用。0.5.0 起五个 provider 的源码随本包分发（`host/vendor/`），`dependencies` 为空，只注册一个插件包；五个来源的设置卡片仍在各自位置：

| 通道 | 凭据 | 首次可用 | 每日签到 |
| --- | --- | --- | --- |
| Kilo 免费池（`kilo-auto/free` 等，名单动态） | **无需账号、无需 API Key**（匿名层；按出口 IP 限流 200 次/小时） | 安装后立即 | — |
| OpenCode Zen 免费模型 | 无需账号、无需 API Key（匿名层） | 安装后立即 | — |
| WorkBuddy 免费模型（国内 + 国际） | 默认浏览器扫码/网页登录一次（本机已装并登录过 WorkBuddy / CodeBuddy 桌面端时自动接管） | 登录后立即 | **自动**（「账号池」里点一次「全选」后每天自动） |
| Qoder 免费/折扣模型（国内 qoder.cn + 国际 qoder.com） | 浏览器设备码登录一次（本机已装并登录过 Qoder 桌面端时自动接管其登录态） | 登录后立即 | **手动**（插件卡片上的「签到」按钮，无自动开关） |
| Cursor 自有模型（如 Grok / Composer 系列，型号随上游变动） | 浏览器 PKCE 登录一次，token 约 2 个月 | 登录后立即 | — |

各家的模型都**分区域/分账号独立出现**：哪个区域登录了，那一组才列出来，没登录的那组根本不出现——因为该区域一个请求也发不出去，列出来只会点了就失败。登录一次后凭据落在本机，长期免登录（token 到期自动续）。

> 关于「免费」的口径：**Kilo** 与 OpenCode 是官方定价为 0 的免费档（Kilo 的代价是「提示词可能被记录用于训练」+ 200 次/小时/IP，见下一节）；WorkBuddy 看名字后的 `x0.00` 或限免徽标；**Qoder 是「签到领 Credits + 错峰折扣」**，`price_factor` 是折后价、`before_promotion_price_factor` 才是原价，所以别把它说成"完全免费"；Cursor 免费档通常只下发 Cursor 自有模型（具体型号由上游目录决定、会变），第三方模型（Claude / GPT / Gemini）在免费档一般调不通。

## Kilo：唯一一条不用登录的通道

第五条通道（`dsh-llm-kilo-gateway`）是**唯一一条不需要注册、不需要绑卡、也不需要 API Key** 的：匿名就能调，装完直接出现在模型选择器里。代价是限制很硬，用之前必须知道三条：

- **每小时 200 次，按出口 IP 合计。** 这个额度是「**所有** Kilo 免费模型共用一个桶」，不是每个模型各 200 次；匿名与登录后共用同一个桶；同一个出口 IP 上的其他人（公司网关、校园网、云主机、代理）用了多少也算在你头上。它是**短时窗口**，等一会儿就恢复——与 OpenCode 那种「当天用尽、要等次日 08:00」不是一回事，两者的额度互不相干。
- **免费模型的提示词可能被上游记录并用于训练。** 目录里 14 个免费项的 `mayTrainOnYourPrompts` 目前全是 `true`。别发隐私、凭据、未公开代码；要发敏感内容请换用你自己账号下的 WorkBuddy / Qoder / Cursor，或者用本地模型。
- **名单是动态的。** 插件每天拉一次目录、只保留 `isFree === true` 的项（今天约 14 个），上游换血后自动跟上，**某个模型今天有、明天消失属正常**，不需要等本包发新版。

其余几条：

- 端点是 `https://api.kilo.ai/api/gateway`，OpenAI 兼容（`/chat/completions` 形状），插件只是把它注册成一个普通的 LLM provider。Kilo 官方文档里写的另一个地址 `https://ai-gateway.kilo.ai/api/v1` 与插件用的是同一份目录，只是写法不同。
- 想更稳一点可以在 **设置 → Kilo** 填**手动 API Key**（到 `app.kilo.ai` 个人资料页复制粘贴即可，没有 PKCE / 设备码这类流程）。⚠️ 它**不会**突破上面那个 200 次/小时的门槛：官方文档对这个限制的措辞对匿名与登录一视同仁，登录后是否有额外额度**查不到**。
- ⚠️ **不要改用 `@huanx/kilo-zen2dsh`**：它默认会**再注册一个 OpenCode Zen 适配器**，与本包的 `opencode-bridge` 行形成双实例（同一个 provider 被注册两次，以先挂载的那份为准，排查起来很费劲）。非要用那个包，请先关掉它的 `zenEnabled`。
- Kilo 本质是**把上游各家已经免费开放的额度聚合成一个网关**（nvidia / baidu / liquid / openrouter 等来源），不是凭空多出新算力；`kilo-auto/free` 背后也是一组上游模型的自动路由。所以它的可用性、延迟、工具调用质量随上游波动，**并不比直连上游更稳**——它的价值是「**另一个独立的免费池 + 独立的限流桶**」，不是「更多算力」。
- **与 OpenCode 免费池部分重叠，但两条通道不能互相替代**：按模型 id 比对，有 3 个同源（`reflection/beam-free` ↔ `beam-free`、`nvidia/nemotron-3.5-super-vl:free` ↔ `nemotron-3.5-super-vl-free`、`nvidia/nemotron-3.5-lightning:free` ↔ `nemotron-3.5-lightning-free`），另有 1 个疑似（`recursive/flint-v1.0:free` ↔ `flint-40b-free`）；Zen 剩下的 7 个免费 id Kilo 没有，Kilo 另有 10 个 Zen 没有的。额度桶也不同（Kilo 按出口 IP / 每小时 vs OpenCode 按模型 / 每日）。但「同一个上游模型被两家同时转发时上游会不会合并计数」**查不到**——所以别指望「从 Zen 换到 Kilo」就一定绕过了上游的免费额度。
- 已知的口径差异：本包 CLI 的 `ask` / `serve` **只复刻 OpenCode 匿名协议**，所以它们**只服务 OpenCode 那一条通道**；Kilo 的模型只在宿主里（GUI 模型选择器 / agent 对话）可用。这是有意的取舍，不是漏做。
- **DSH ≥ 0.2.3 需要兼容层动一次手（0.2.7 起自动完成；0.5.0 起改写已烘进随包源码）**：`@deepseek-ai/dsh-llm` 在 0.2.3-alpha.2 去掉了 `assertUsableApiKey` 这个导出，而 Kilo 1.0.0 仍静态 `import` 它 → 那一行在**导入阶段**就 `SyntaxError`，表现是「Kilo 一个模型都没有，日志里只有一行 warning」。0.2.7 起 `host/fix-code-mode.js` 会把这一个名字从导入列表里摘掉、并在文件内注入一份等价实现（校验规则与原实现一致：`trim` 后非空、只允许可打印 ASCII，报错用 `LlmError` + `INVALID_CREDENTIAL_CODE`，**不回显 key**），原文件备份为 `lib/index.js.dsh-backup`。更早的宿主本来就不缺这个导出，改写同样成立；上游哪天自己修好，这一步会自动变成「无需修正」。**这一步只改第三方包里的一个导入语句，不改它的行为**。0.5.0 起 Kilo 的源码以 vendored 副本随本包分发，这两处等价改写已经直接落在 `host/vendor/dsh-llm-kilo-gateway/` 里（`lib/index.js` 内联 `DSH_FREE_MODELS_LEGAL_API_KEY` 的等价实现，`lib/client.js` 注册名已是裸包名），运行时的兼容层正常情况下对 Kilo 只报 `nothing-to-fix`，不再产生 `.dsh-backup`，也不改写客户机文件。
- 同一机制在 0.2.6 之前只服务 OpenCode 那条通道；Kilo 加进来之后有一处**并发**细节值得知道：patch 里的行是**并发** import 的，所以「修复行写在 Kilo 前面」不构成求值顺序。0.2.7 的兜底是两条——把 Kilo 的改写放在**任何 `await` 之前**（争取在对方链接前落盘），以及万一对方先失败就**重新激活那一行**（宿主里 import 失败的条目会留在树上、`fiber` 为空，可再 `init()` 一次；重试前会清掉 Node ESM 缓存里 Kilo 相关的失败记录，否则同一 specifier 只会重放旧错误）。抢修成功的日志是 info「已被重新激活」。

## 安装

> **前置**：本包自称的 `engines.node` 是 **`>=20.18.1`**（这是真实功能下限：代码用到 `AbortSignal.timeout` / `AbortSignal.any`）。装进宿主后真正执行的是 **DSH 自带的 Node**（本机实测 Electron 内置 `24.22.3`），一般不需要你操心；**只有你用系统 node 直接跑 `dsh-free-models` 这个 CLI 时才需要看版本**——而且此时各上游包自己声明的 `engines` 比本包高：`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription` 都是 `^22.19.0 || >=24.0.0`（**23.x 不满足**），`dsh-llm-kilo-gateway` 是 `>=22`，`dsh-opencode-bridge` 是 `>=20.18.1`。另外 `@yeeeck/dsh-connect-qoder` 在模块顶层静态 import `node:sqlite`，运行时必须提供这个内建模块（Node 22.5 起才有，较新的 22.x / 24.x 默认启用、不需要开关）。pnpm 默认**不**因 `engines` 不满足而拒装（没开 `engine-strict`），这些声明实际上是「告警级别」；想知道到底哪一行会缺模型，跑一次 `dsh-free-models doctor`（见「自检」一节）。自检：`node -e "require('node:sqlite')"`。

> **名称**：npm 上的无 scope 名 `dsh-free-models` 已被他人占用，本包以 **`@irerc/dsh-free-models`** 发布。

```sh
# 从 npm 安装（发布后）
dsh plugin --profile <profile> add @irerc/dsh-free-models
# 或 pnpm / npm 直接装到 profile
pnpm add -D @irerc/dsh-free-models

# 本地构建 .tgz 安装（无需 npm 账号）
pnpm pack --pack-destination dist
dsh plugin --profile <profile> add file:<绝对路径>/irerc-dsh-free-models-<版本>.tgz
```

GUI 等价操作：**设置 → 插件 → 安装 bundle**，选中该 `.tgz`。

> **安装方式的一点说明。** 0.5.0 起五个 provider 的源码随本包分发在 `host/vendor/` 里，`package.json` 的 `dependencies` 是空对象，`cordis.patch.yml` 里那 5 行的 `name` 直接写相对路径，加载不再经过 profile 的 `node_modules` 解析。旧版本记录过一条「用 `link:` 安装本地目录不会安装依赖，加载即报 `ERR_MODULE_NOT_FOUND: Cannot find package 'dsh-opencode-bridge'`」的陷阱，那是依赖型装法的产物，现在这条具体报错的前提已不存在。不过发布与验收仍以 `.tgz` 为准：`link:` 方式在新架构下没有做过端到端验证，不要拿它当等价替代。

装完**一般不需要重启**（活跃 profile 会即时挂载插件行）；若插件行没挂上，先刷新一次页面，仍无效再重启一次 DSH。

## 兼容修复：换版本也不用手工打补丁

DSH `0.2.3-alpha.2` 的 `@deepseek-ai/dsh-tool-executor-ptc`（包版本同为 `0.2.3-alpha.2`）**删掉了 `renderToolsSdkPy`**（其 MIGRATION 文档原话：*"The package no longer exports `jsonSchemaToPy` or `renderToolsSdkPy`"*）。当时本机实际运行的宿主经 `Runtime.getVersion()` 实测就是 `0.2.3-alpha.2`，其 PTC 确实不再有这个导出；而 `dsh-opencode-bridge@1.2.2` 的 `lib/code-mode.js` 在文件顶部静态 import 了这个名字：

```js
import { PtcExecutor, Config, renderToolsSdk, renderToolsSdkPy } from '@deepseek-ai/dsh-tool-executor-ptc';
```

于是整个模块一 import 就抛 `SyntaxError: The requested module '…' does not provide an export named 'renderToolsSdkPy'`。插件行**挂载了却永远不激活**（不注册 LLM 适配器），表现就是「模型选择器里一个 OpenCode 模型都没有」——不是网络问题，不是登录问题，也不是装错了。

上面这段是这套兼容层当初的成立前提。**当前这台宿主的 PTC 仍然导出 `renderToolsSdkPy`**，所以运行时判定结果是 `host-still-provides-export`：兼容层不碰任何文件，只把结论记进面包屑。改写分支仍然保留在代码里，宿主哪天真的移除该导出时它会生效。

0.1.3 起本包自带一行 `free-opencode-fix`（`host/fix-code-mode.js`），**先**判定再挂 bridge。下表是这套判定逻辑的完整语义，按「当时实测到的情况」写成；当前运行时实际落在第一行（`host-still-provides-export`），`patched` 那一支保留着，宿主哪天真的移除该导出时才会用上。

| 宿主 PTC 的导出 | 动作 | 面包屑 `reason` |
| --- | --- | --- |
| 仍导出 `renderToolsSdkPy`（`0.2.2-rc.3` 与 `0.2.3-alpha.2` 当时都不导出；但**当前这台宿主就属于这一种**，兼容层因此报 `host-still-provides-export`） | 什么都不改，文件保持原样 | `host-still-provides-export` |
| 只剩 `renderToolsSdk`（`0.2.2-rc.3` 与 `0.2.3-alpha.2` 实测都是这个状态时，兼容层会走这一支；当前宿主不在此列） | import 里删掉旧名字，python 分支收拢为 `renderToolsSdk(sdk, runtime.programFormat)`（与上游新语义一致），**首次改写时**把原始文件另存为 `code-mode.js.dsh-backup`（后续改写不覆盖这份备份，回滚拿到的是最早那版原始文件），原子替换 | `patched` |
| 已经修过 | 幂等跳过（0.2.3 起同一进程内重复调用直接复用首次结论，不会把 `patched` 覆盖成 `nothing-to-fix`） | `nothing-to-fix` |
| 探测不到 PTC 包本身（pnpm 隔离布局、Linux/Android 打包差异、无宿主依赖的独立进程里都会如此） | 0.2.3 起：宿主进程内按已知变化**照常改写**并标记 `speculative`——改写对宿主版本不敏感，`renderToolsSdk` 新旧版都在，不改反而会让能加载的 bridge 白坏；独立 CLI 进程（`status`）：**不动文件**（只记 `probe-unavailable`） | `patched` / `probe-unavailable` |
| 独立 CLI 进程（`status`）里探测可用、确实需要改写 | **不动文件**：只报告该改什么（`wouldChange: true`），要真正动手请显式跑 `fix` | `cli-read-only` |
| 两个名字都没有（上游又一次大改 API） | **不动文件**，报出来 | `ptc-api-unknown` |

面包屑 `reason` 的全部取值：`patched`（刚改写）、`nothing-to-fix`（已修过或无需修）、`host-still-provides-export`（宿主仍导出旧名，不碰文件）、`bridge-not-found`（找不到桥文件）、`unreadable`（桥文件读不了）、`rewrite-failed`（改写后校验没过，未写盘）、`probe-unavailable`（独立进程探测不到 PTC）、`ptc-api-unknown`（两个导出名都不存在，刻意不碰）、`cli-read-only`（独立 CLI 进程只报告不改文件，要动手请显式跑 `fix`）、`error`（判定过程抛错，原始错误在 `error` 字段里）。

保守与进取的分界在「探测结论是否可信」而不是「探测是否成功」：`ptc-api-unknown` 是真的探测到了导出表、确认两个名字都不存在，改了也没有意义，所以留原样；而探测**失败**说明的只是「从这个包路径解析不到 PTC」，并不等于宿主缺这个导出，此时盲改的代价（bridge 已经废了）远大于收益。

探测方式是**在宿主进程里运行时 `import()`** 那个包再读它的导出表，不猜路径（PTC 在 `app.asar` 内）。改写结果实测在 `0.2.2-rc.3` 与 `0.2.3-alpha.2` 上均能加载（`renderToolsSdk` 两版都有），所以升级/降级 DSH 都不需要回滚。当时这两版 PTC 都缺 `renderToolsSdkPy`，改写是必要的；**现在这台宿主的 PTC 又把旧名导出了**，判定因此空转成 `host-still-provides-export`，不会重复改文件。

### Kilo 的两处写法偏差（0.2.9 起一并修掉）

同一行 `free-opencode-fix` 还负责修 `dsh-llm-kilo-gateway@1.0.0` 的两个文件。两处都不是我们的代码，但都会让 Kilo 那一组模型在界面上看起来「没装上」：

| 文件 | 偏差 | 症状 | 面包屑字段 / `reason` |
| --- | --- | --- | --- |
| `lib/index.js` | 仍从 `@deepseek-ai/dsh-llm` 静态 import 宿主已删除的 `assertUsableApiKey` | import 阶段就抛错 → 整行不激活，模型选择器里一个 Kilo 模型都没有，只在宿主日志留一行 warning | `kilo`：`patched` / `nothing-to-fix` / `rewrite-failed` / `kilo-not-found` |
| `lib/client.js` | 用 `id: "dsh-llm-kilo-gateway/client"` 注册浏览器半身 | 设置页顶上一条「本页面的插件未能完成同步」+ `could not load "dsh-llm-kilo-gateway"`，Kilo 的配置卡片不渲染 | `kiloClient`：`patched` / `nothing-to-fix` / `kilo-client-not-found` |

第二处的判据不是猜的：宿主 `@deepseek-ai/dsh-client-modules` 里图行的 id 就是**包名**（`src/client/system.ts:221` 的 `loaded without registering "${id}"`，`id` 即 `BootModuleRow.id`），而同一宿主上 workbuddy / qoder / cursor / opencode-bridge 的浏览器半身都用裸包名——所以这是 Kilo 单方面的写法偏差，不是装载器的兼容缺口。改法是**只改那一个字符串**，上游哪天改对，判定自动变回 `nothing-to-fix`。

⚠️ 改完必须**刷新页面**：插件页那个「重试本页同步」按钮拿到的是先前失败的驻留记录，不会因为磁盘上的文件已经改好就自愈。

### 顺序为什么不能只靠「插在前面」

patch 里各行的模块是**并发** import 的，而上面这个探测本身要 `await import()`——所以单靠「修复行排在 bridge 前面」并不构成真正的先后保证，实测会输掉这个竞态（插件重装后磁盘文件回到原样，bridge 先读到旧文件，整行照旧加载失败）。

0.2.1 到 0.4.x 的历史解法是让 `free-opencode` 这一行指向本包的**兼容入口** `host/opencode-bridge-entry.js`：它在同一个模块图里顶层 `await` 修复、再动态 `import('dsh-opencode-bridge')`，顺序由 ESM 求值规则保证。

0.5.0 改成源码内联后，这个入口**不再被任何 patch 行引用**，也不再参与运行，原因有三条：

- 运行的是 `host/vendor/dsh-opencode-bridge/` 里那份副本，文件在本包内、可写，不存在「客户机文件被复原后抢先求值」的窗口。
- Kilo 的两处兼容改写已经**烘进 vendored 副本本身**（`lib/index.js` 内联了一份等价实现，标记 `DSH_FREE_MODELS_LEGAL_API_KEY`；`lib/client.js` 的注册名已是裸包名），运行时的兼容层正常情况下对 Kilo 只报 `nothing-to-fix`，不再产生 `.dsh-backup`，也不改写客户机文件。
- bridge 的 `renderToolsSdkPy` 在当前宿主上仍然存在，兼容层判定为 `host-still-provides-export`，完全不动手。

所以 `free-opencode` 行现在直接指向 `./host/vendor/dsh-opencode-bridge/lib/index.js`。`free-opencode-fix` 行仍保留在最前面，但只做**诊断面包屑**：加载失败时错误信息里会附上修复结论（`reason=`），不用再翻日志猜是兼容层判断错了还是上游又改了 API。`host/opencode-bridge-entry.js` 文件本身还在磁盘上、`package.json` 的 `exports` 里也还有它，属于遗留物，保留仅为兼容旧配置。

每次判定都会写一份面包屑到 `$DSH_HOME/.dsh-free-models-fix.json`（字段 `version` / `at` / `changed` / `reason` / `file` / `probe` / `speculative` / `backup` / `error`；Kilo 的两次判定分别放在 `kilo` 与 `kiloClient` 子对象里，顶层字段仍是 bridge 那一次，排查就先看这一个文件）。手动复查或重跑：

```sh
dsh plugin --profile <profile> exec dsh-free-models status
dsh plugin --profile <profile> exec dsh-free-models fix
```

`status` 只读报告、**不会改动任何文件**，也不会覆盖宿主写好的面包屑（CLI 子进程里探测不到 PTC 是常态，此时它按保守分支保持原样）；`fix` 是人工兜底，探测不可用时也按上面已知的变化改写，并记录一次 `patched`。

新设备上**不需要任何手动步骤**：装上就是修好的状态，修复只是在启动时把上游已废弃的 API 名字收敛掉。

## 验证

隔离环境一条命令即可确认通道真的可用：

```powershell
$env:DSH_HOME = "D:\tmp\dsh-verify"
dsh headless --help
dsh plugin --profile headless add file:<...>\dsh-free-models-<版本>.tgz
# 用户层加： - id: agent-default-model / config: {provider: opencode-bridge, model: deepseek-v4.1-flash-free}
dsh --profile headless "只回答四个字：免费可用"
```

实测：全新 `DSH_HOME` + 单个 tarball → 5.9 秒返回「免费可用」，日志显示 `egress: direct (this machine)`、`status: 200`、`authPublic: true`，全程无凭据参与。这条验证的是 **OpenCode 通道**。想单独验 Kilo（它连凭据都没有，最容易分辨「装成了没」）：把用户层那行的 `provider` / `model` 换成 `kilo` / `kilo-auto/free` 再跑一次即可。

> ⚠️ 别用它去验 WorkBuddy：若本机装过并登录过 WorkBuddy / CodeBuddy 桌面端，插件会**绕过 `DSH_HOME`**，从 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\` 的登录文件接管账号，于是这个"干净"目录里也会凭空出现 `workbuddy-vault/`。要一并验零凭据，先把这个 auth 目录移开。

**验 All Auto（0.3.0 起）用同一套流程**：全新 `DSH_HOME` 里 Kilo 与 OpenCode 都是匿名直连，所以候选池天然非空，不需要任何登录——

```powershell
$env:DSH_HOME = "D:\tmp\dsh-allauto"
dsh plugin --profile headless add file:<...>\dsh-free-models-0.4.2.tgz
# 用户层加： - id: agent-default-model / config: {provider: all-auto, model: all-auto}
dsh --profile headless "只回答四个字：自动轮换"
```

这句命令实测跑通并返回了「自动轮换」，日志里是两行：

```
[dsh-free-models] All Auto 候选 25 个：kilo 14 / opencode-bridge 10 / workbuddy 1
[dsh-free-models] All Auto 轮换：kilo/baidu/ernie-5.5-flash-preview:free 失败（RATE_LIMIT 429）→ kilo/dots-studio/dots-3-note-preview:free
```

第一行是候选池（**三家通道 25 个模型**，WorkBuddy 那个因为名字里带倍率而被排到免费模型之后），第二行说明最便宜的那个撞上了 **429 免费额度耗尽**、于是同一次请求内换到下一个。这一次调用同时证明了：适配器注册上了（默认模型能解析到 `all-auto`）、`listModels` 没被宿主当空列表丢弃、候选池真的建起来了（各通道的模型清单读到了）、跨厂商轮换与「失败且没有产出时换人」都按设计工作，而且下游只看到**一份**答案（没有重复正文、没有重复 `usage`）。整池全挂时还会有第三行 `[dsh-free-models] All Auto 全部候选失败（N 个）：最后一个是 <错误码> <状态>`。

WorkBuddy 侧不用开 DSH 就能查（无需 GUI）：

```sh
dsh plugin --profile <profile> exec dsh-connect-workbuddy status   # 各区域登录状态、积分、宿主 bundle 是否在跑
dsh plugin --profile <profile> exec dsh-connect-workbuddy doctor    # 目录模型数、凭据路径、失败原因分级
```

`status` 会说清每个区域是否已登录、token 何时到期（到期自动续）、还剩多少积分；`doctor` 额外报告「本机凭据在哪、为什么没读成」以及静态回退目录里各区域有多少个模型。

## 自检：`dsh-free-models doctor`（0.2.6 起）

一条命令分清「装坏了」还是「就是没额度」：不打开 GUI 也能跑，**不消耗任何额度**（它会抓一次目录，那是免鉴权的只读目录请求；顺带把结果写进本机目录快照，`--offline` 可完全跳过）。

```sh
dsh-free-models doctor            # 人读版：每项 [ OK ] / [WARN] / [FAIL]，末尾一行结论
dsh-free-models doctor --json     # 给脚本或 issue 用
dsh-free-models doctor --offline  # 跳过联网抓目录（断网 / 离线排查时用）
```

退出码：**0** = 没有阻断项（允许有 WARN）；**1** = 至少一项 FAIL。

| 检查项 | 说明 |
| --- | --- |
| Node 版本 | 是否满足本包底线 `20.18.1` |
| 订阅类 provider 行的 Node 要求 | WorkBuddy / Qoder / Cursor 要 22.19+ 或 24+，Kilo 要 22+；不满足只是 WARN——只影响那几行出不出模型，OpenCode 通道与额度兜底路由不受影响 |
| 运行环境 | 平台 / 架构、是否是安卓（Termux 类）环境、`homedir` |
| `DSH_HOME` | 目录真的可写，且**支持「临时文件 + rename」原子替换**（安卓沙箱里不一定） |
| 临时目录 | `os.tmpdir()` 同样做一次原子写探测（安卓上 `/tmp` 常常不存在） |
| 五个 provider | 逐个报「源码副本在不在 / 什么版本 / 本机 Node 够不够它自己声明的 `engines`」；解析时先查 `host/vendor/<目录>/`，找不到才回退 profile 的 `node_modules/<pkg>/` |
| `node:sqlite` | Qoder 那行顶层静态 import 它，缺了整个那一行加载失败 |
| 桥的 `code-mode.js` | 兼容改写是否已生效（旧导出 0 处且 `renderToolsSdk()` 至少 1 处）、备份在不在 |
| 兼容层面包屑 | `$DSH_HOME/.dsh-free-models-fix.json` 里的 `reason` 与时间 |
| 免费模型目录 | 能否抓到 OpenCode 目录、几个免费模型、磁盘快照多旧（**只讲 OpenCode 这一条**，Kilo 的名单由它自己的插件每天拉） |
| 额度台账 | 现在几个可用、最早什么时候恢复 |
| 本机监听能力 | 真绑一次 `127.0.0.1:0`，确认 `serve` 起得来 |
| `serve` 鉴权配置 | 只报「设没设 `DSH_FREE_MODELS_API_KEY`」，**不回显密钥** |

`--json` 的形状（`rows` 就是「通道可用性」那五行，`checks` 是上面那批检查项）：

```json
{
  "version": "<磁盘上 package.json 的版本>",
  "ok": true,
  "runtime": { "node": "…", "platform": "…", "arch": "…", "android": false, "home": "…" },
  "rows": [{ "id": "dsh-opencode-bridge", "label": "OpenCode 免费通道", "installed": true, "version": "1.2.2", "usable": true, "lanes": 1, "floor": "20.18.1" }],
  "checks": [{ "id": "node", "level": "ok", "label": "Node 版本", "detail": "…" }]
}
```

`level` 只有 `ok` / `warn` / `fail` 三档，只有 `fail` 会让退出码变成 1；`usable` 同时看「装没装」与「本机 Node 够不够」。人读版最后另打一段「通道可用性：」（每条通道一行）与一行「结论：」。

> `version` 是从**磁盘上的 `package.json` 现读**的，代码里不写死；极端裁剪的安装读不到时显示 `unknown`，那时别拿它判断版本。另外注意：`doctor` 的「免费模型目录」与「额度台账」两项只覆盖 **OpenCode 的目录与台账**，Kilo / WorkBuddy / Qoder / Cursor 的模型数量由各自插件在 GUI 里决定，`doctor` 只报它们的包在不在、版本与 Node 是否匹配。

## 用法

1. **Kilo**：什么都不用做——装完模型选择器里就有 `Kilo …` 的免费模型。想填手动 API Key 就 **设置 → Kilo**（`app.kilo.ai` 个人资料页复制，粘贴即生效、不需要保存按钮以外的步骤）。额度限制见上面「Kilo」一节。
2. **OpenCode**：直接在模型选择器挑 `OpenCode …` 的免费模型，无需任何设置。
3. **WorkBuddy**：**设置 → WorkBuddy → 扫码登录**（国内版 tab）／**「网页登录」**（国际版 tab），按钮就在「更多设置」上方，点一下即生效、不需要保存。弹窗会自动唤起默认浏览器打开授权页，授权完成后回 DSH 即可。凭据留在本机（`$DSH_HOME/workbuddy-vault/<region>/`，一账号一文件），之后不用再登录，token 到期会自动续。
4. **Qoder**：两个区域（国内版 `qoder-cn` / 国际版 `qoder`）的 tab **不在「设置」里，而在「插件」页 → Qoder bundle 的详情页**（Qoder 插件只注册到插件管理器，没有独立的设置导航项）。在详情页选国内版（`qoder.cn`）或国际版（`qoder.com`）tab，点**登录**——插件走设备码/浏览器授权，弹窗会给出授权地址并自动唤起浏览器；授权完成后该区域那组模型出现。本机已装并登录过 Qoder 桌面端时，插件**直接接管已有登录态**，这一步都不用做。凭据落在 `$DSH_HOME/.qoder-auth.<region>.json`。若装了本包的集中设置页（下节），也可在那里一眼看到两个区域的登录状态并找到入口。
5. **Cursor**：**设置 → Cursor** 点登录，浏览器完成 PKCE 授权（`cursor.com` 页面，约 2–3 分钟窗口内完成，否则要重新点）。模型清单由 Cursor 的 `GetUsableModels` 动态下发，**插件不预设、也不按 plan 过滤**，所以免费账号能看到什么就是什么。
6. **只看免费**：Kilo 的免费名单由插件按目录里的 `isFree` 筛过，选择器里出现的就是免费的；WorkBuddy 模型名后面带 `x0.00` 的是免费档；带「限免 / 夜间免费 / Free now」徽标的是限时免费。挑这两类不会花积分。Qoder 的卡片会显示每个模型的 `price_factor`（折后价，`0` 才是免费档）与 `before_promotion_price_factor`（原价），别只看「折扣」两个字。

> **0.4.7 起：上面这些操作都能在本包集中页里做了。** 集中页不再给出「打开厂商设置页 / 左侧导航打开」这类跳转——Kilo、OpenCode、WorkBuddy、Qoder（国内/国际）、Cursor 五家的登录/退出/签到、模型清单、额度状态与可编辑的 volatile 配置都在本页各自的卡片里（见下「集中设置页」一节）；上面写的各厂商设置页入口仍存在，只是不再是必经步骤。

## All Auto：一个选项轮换所有免费模型（0.3.0 起）

**它是什么**：模型选择器里多出来的一个选项 **All Auto**（provider id `all-auto`）。选它之后你不用再挑具体厂商的模型——每次请求打哪个由它决定，用完一个自动换下一个。

**它怎么挑**：

- **候选池 = 本机此刻真的注册了的那些通道的全部模型**（Kilo / OpenCode / WorkBuddy / Qoder 国内+国际 / Cursor）。没登录的通道不在池子里，所以池子会随登录状态变化；已经关掉或没装的通道也不会被"猜"出来。
- **按费用比率从低到高排**。比率取三处里最先命中的那个：
  1. 配置里的 `cost`（`通道/模型: 比率`）——显式指定优先；
  2. 模型名里的倍率：WorkBuddy 会把上游倍率写进名字（`GLM-5.3 · x0.79`、免费的 `Hy3 · x0.00`）；
  3. 带 `free` 标记（Kilo / OpenCode 的免费模型）记 0；都没有就退到**通道默认值**（Kilo / OpenCode / Qoder / Cursor 记 0，WorkBuddy 记 1）。
- **同一次请求内换人**：候选额度用尽、被 429 限流、或通道报错时立刻换下一个，最多把整池试一遍（`maxAttempts: 0` 的含义）。
- **跨请求轮换**：每个新请求从上次的下一个候选开始（`rotate`），于是几个免费模型被轮流使用，而不是永远撞同一个。

**它绝不做什么**（这些是刻意写死的边界）：

- **已经吐出内容就绝不换模型**：`text-delta` / `reasoning-delta` / `tool-call-delta` 任一非空出现过，就固定在这个模型上，把它的结局（成功或失败）如实交回。否则会重复出字、重复调用工具。为了不浪费换人机会，候选刚开始的 `block-start` 会**先扣住**，等它真吐出内容才放行；什么都没吐就失败的话，下游根本看不到那个空块。
- **不改请求内容**：`messages` / `tools` / `signal` / `sessionId` 原样透传，只替换 `provider` 与 `model`。
- **不跨账号、不换出口 IP、不绕过配额**：只是在你本来就能用的免费通道之间挑一个。费用比率是**推断值**（不是账单），估得不准最坏是先用掉一个额度更贵的模型。
- **失败尝试不计费**：失败候选的 `usage` 不会往上报，只有成功那次的 `usage` 会透传。
- **绝不把自己放进候选池**（`all-auto` 永远被跳过），否则一次失败就会递归调用自己。

**怎么配**（`cordis.patch.yml` 的 `free-all-auto` 行）：

```yaml
    - id: free-all-auto
      name: dsh-free-models/host/all-auto.js
      config:
        enabled: true       # false = 不注册这个 provider（模型选择器里就没有 All Auto）
        freeOnly: true      # true = 只挑费用比率 0 的；false = 免费池全挂时才动付费模型
        rotate: true        # 每个新请求从上次的下一个候选开始
        providers: []       # 非空 = 只从这些通道里挑（如 [kilo, workbuddy]）
        exclude: []         # 整条通道或 通道/模型 都能排除（如 [cursor, workbuddy/glm-5.3]）
        cost: {}            # 显式比率：{ "workbuddy/glm-5.3": 0.79 }
        refreshMs: 600000   # 候选池缓存（毫秒），到期才重新问各通道要清单
        maxAttempts: 0      # 单次请求最多试几个候选，0 = 整池
```

几个要点：

- **`freeOnly: false` 时付费模型排在免费模型之后**（仍按比率升序），所以只会在免费池全挂时才动它们。
- 候选池在宿主里缓存 `refreshMs`；刚登录完一个通道，最多等一个缓存周期就会出现，或在总览页点右上角刷新（刷新只重画总览，候选池按自己的 TTL 走）。
- **总览页第一张卡片就是它（0.4.0 起带勾选清单）**：上半张显示「路由是否注册」与「几个通道在线（N / M）」；下半张是**可勾选的模型清单**——宿主把此刻真正的候选池（含倍率、免费标记、额度恢复时间）发布过来，默认全选、免费且倍率低的在前，取消勾选即把它从轮换里去掉。清单为空时显示「还没有候选数据」，因为池子要等第一次真实对话才建得起来。

  > **0.4.1：这个设置页此前根本没加载过。** 0.4.0 的 `client.js` 里有个"已经载入过就跳过注册"的全局旗标，而宿主会按带 `rev=` 的多入口 URL 把同一份脚本求值多次——第二次求值被旗标挡回去、一次 `__ModuleLoader__.load()` 都没调，宿主就报 `loaded without registering`，设置页因此**整个不见了**。下面所有 0.4.0 起算的 UI 功能，实际是从 **0.4.1** 才能在界面上看到。详见 `docs/DETAIL.md` 的同名小节。

> **0.4.2：页面加载出来了，但永远是「还没有候选数据」。** 两个独立的错：① 宿主发布候选池的那段代码判断 `typeof ref.set === 'function'` 后才调用 `.set()`，而 volatile ref **只有 `get`**（没有 `.set`），于是每次都从守卫里静默返回，池子一次都没发布出去；② 页面把 `ctx.remote.*` 的返回值当裸值读，真实宿主恒回 `{ ok, value }` 信封，于是 `providers` 恒非数组、`namespaces` 恒 `[]`。现在发布改走 `configEditor.edit()`，四个读点全部解包信封，写回撞上乐观锁（`settings/conflict`）时重读 revision 并重试一次。同一个教训写进测试：**替身必须与真实契约一致**，否则测出来的绿是假的。详见 `docs/DETAIL.md` 的「0.4.2」。
- **与「额度 / 限流兜底」可以同时开，职责不同**：All Auto 是**你选的那个模型**（一次请求内自己轮换）；兜底是**你没选它时**在通道之间救场。候选不是 `opencode-bridge` 时兜底直接放行（`from` 不含它）；候选正是 `opencode-bridge` 时兜底可能先替你换一次，此时 All Auto 看到的是一次成功、不会再换。不会递归轮换——兜底的守卫键挡的就是它自己转发出去的同一条 `provider/model`。

## 集中设置页：五家通道一页看清（0.2.8 起）

装好本包后，「设置」左侧导航会多一项 **免费模型总览**：一张卡片一家通道，集中显示 provider 是否注册、配置/密钥是否已设置、模型清单数量与各厂商页面的入口。Kilo / Qoder / Cursor 中某家没有注册模型发现接口时，卡片会明确写「该厂商不提供发现接口」，不会报错或白屏。

**列表最上面那张卡片是 All Auto（0.3.0 起）**：它显示「路由是否注册」与「几个通道在线（N / M）」，并给出一句话说明与配置项指引。它没有 `ns` / 凭据 / 发现接口三行，因为它是虚拟 provider——自己不持有凭据、也没有设置命名空间（写出来只会是三个「—」）。0.4.0 起这张卡片还多了**可勾选的候选清单**（见下节「模型总览」）。

## 模型总览：一个界面统管各来源的同厂商模型（0.4.0 起）

设置页顶部新增一张**模型总览**表，把各通道「发现」到的模型摊平成一行一个来源，用来回答两个问题：**我到底有哪些模型**、**哪些在参与轮换**。

| 列 | 含义 |
| --- | --- |
| 模型 | 模型 id（`通道/模型` 形式，`provider` 由通道反解而来） |
| 来源 | 哪个通道（Kilo / OpenCode / WorkBuddy / Qoder 国内·国际 / Cursor） |
| 倍率 | 费用比率；算不出来显示「—」（客户端不猜没有依据的数字） |
| 额度与恢复时间 | `已耗尽 · HH:mm 恢复` / 正常；数据来自宿主与本地额度记账 |
| 参与轮换 | 复选框，勾上=在池子里；取消即写进 `excludeModels` |
| 优先级 | ↑↓ 调顺序，写进 `priority`；排得越前越先用 |

几个要点：

- **一行一个来源，不合并同名模型**：两个通道都叫 `qwen3-coder-plus` 就是两行——它们的倍率、额度、恢复时间本来就不一样，合并会丢掉关键信息。
- **默认全部参与，且免费、倍率低的在前**：顺序是「优先级 → 费用比率 → 通道顺序」，所以开箱即用的排列就是「先花最便宜的」。
- **额度耗尽的不删，只排到后面**：全部耗尽时保持原顺序并说明「仍按顺序尝试；最近 HH:mm 恢复」——不制造"没有候选可用"的假死状态。
- **这一页只读模型属性，不回写各厂商配置**：改的只有本包的 `excludeModels` / `priority` 两个 volatile 字段（写在 `$DSH_HOME` 的 profile patch 里，不动别人的插件行）。

## 额度用尽后的自动恢复（0.4.0 起）

- **自动**：额度恢复时间由宿主给出（`retry-after`），到点后候选自动回到队首原位置，不用人工干预；本地记账 `$DSH_HOME/.dsh-free-models-quota.json` 只做"短期避免重复撞墙"，不改上游任何计数。
- **手动重置本地记账**：`node bin.js reset`（可带 `-m 通道/模型` 只清一条）；**或者（0.4.4 起）在设置页点按钮**——「额度记账」面板里的「重置全部」／每条后面的「重置这一条」。两条路径清的是同一个文件，效果相同。它只清**本地**那份记账，让 All Auto 重新按上游返回的顺序试——**不会**、也不可能让上游多出免费额度。

```bash
node bin.js reset                 # 清空全部本地额度记账
node bin.js reset -m kilo/free    # 只清某一条
```

**Qoder 的两个区域在卡片里单独列出来（0.2.9 起）**：国内版（`qoder-cn`，Qoder CN）与国际版（`qoder`，Qoder）各占一行，带 `已启用 / 未启用 / 无法判断` 状态。判据是该区域的 provider 路由是否在线——Qoder 关掉某区域后它的 provider 会整个消失，所以这就是插件里那个区域开关的真实状态，不是另抄一份配置。两个都关掉时卡片会补一句提示；读取失败时显示「无法判断」而不是误报「未启用」。

- **开关（页面内，0.2.10 起）**：这一页顶部有一个复选框 **「集中显示所有厂商的模型设置」**。取消勾选后本页只留这一个开关（和一句说明），重新勾上立刻恢复。开关状态存在浏览器本地（`localStorage` 键 `dsh-free-models.centralPage`），**不用改配置文件**；`cordis.patch.yml` 里 `free-models-page` 行的 `centralPage` 只是**默认值**——本地没存过覆盖时按它来，存过就以本地为准（点回与默认值相同的状态会清掉本地覆盖，重新跟随配置）。本机覆盖生效时，开关下面会写一行「本机已覆盖配置默认值：开/关」，免得改了 YAML 却看不出为什么页面没变。
- **Qoder 面板（0.4.4 起，直连插件路由）**：页面最上面多了一块 **「Qoder 面板（直连插件路由）」**——激活状态、已启动区域、每个区域的凭据来源、**「浏览器登录」**（给出授权链接）、**「今日签到」**、以及上游下发的模型清单。

  它存在的理由是：`@yeeeck/dsh-connect-qoder` 把设置卡片注册在 **`settings.plugin.item`** 这个槽位上（其 `lib/client.js:4058` 附近），而**本机这版 DSH 全库没有声明过这个槽位**（只在 `dsh-client-ui-settings-models/src/client/slot-contract.ts:11` 的一句注释里被提到，没有任何 `registerFactory`）。插件面板渲染的是另一个槽位 `plugins.item`（Kilo 用的就是它）。槽位没有宿主，卡片就永远不渲染——**「从来没见过 Qoder 界面」是这个原因，不是没登录成功**；设置导航里那一项叫 **「插件管理」**（`order: 15`，点它只是跳转到插件面板）。
   
   而插件的宿主路由是无条件挂载的（其 `lib/index.js:10854` 的 `ctx.inject(['webServer'], …)`），所以本页直接同源调用 `/plugins/dsh-connect-qoder/{status,models,account,usage,checkin,device-login/start|poll}`，把这些能力搬到用户能看见的地方。路由不在时（旧宿主/未装插件）面板会明确写「这个宿主没有挂载 Qoder 路由」，而不是空着或假装「读取中」。

- **统一账号面板（0.4.5 起）**：Qoder、WorkBuddy、Cursor 的账号/登录/签到都收进这一个页面，共用一套状态词汇（未登录/加载中/失败/已登录）和按钮样式。Qoder 的国内版与国际版**各有自己的登录与签到按钮**——之前只给第一个区域一个按钮，所以用户只能看到国内站、以为「没有国际站」。WorkBuddy 的国内/国际两套账号、Cursor 的订阅登录也在同一页完成，不必再跳去各自插件页。Kilo 与 OpenCode 无需登录，所以没有账号面板。
- **OpenCode 本地限额重置（0.4.5 起，重要）**：页面里新增 **「OpenCode 免费通道限额 → 重置本地冷却」** 按钮。它调用桥的 `opencode-bridge-proxies/clear-cooldowns`，清的是**本机**出口池冷却/退避与遗留的 `request-waits-<scope>.json`。必须说清：**OpenCode 没有任何设备标识文件可重置**（凭据是常量 `Bearer public`、会话 `ses_…` 每次现铸不落盘、项目 id 由工作目录派生），上游按「出口 IP × 模型 × 每日桶」计的额度**清不掉**，只能等上游给的 `retry-after`（约到下一个 UTC 零点）自行恢复。所以这个按钮**不会、也没有给你新额度**，只是别再白撞已冷却的本地状态。
- **All Auto 只轮换反代通道（0.4.5 起）**：页面里新增开关 **「只轮换反代通道」**（默认开）。反代＝把第三方厂商的免费额度代理进来，用不用都不产生账单，只是有的要消耗厂商积分（WorkBuddy 的 `x0.79` 就是）。勾上时积分档也参与轮换，只是按倍率排在免费档后面；倍率只决定「先撞谁」，不再决定「谁能进来」。取消勾选才会把你自己加的官方 API 通道也算进来——那才真会产生账单。老配置里的 `freeOnly: true` 仍然额外要求倍率为 0。
- **页面风格切换（0.4.6 起）**：页面顶部有一组 **MIUIX / 通用** 分段按钮（`style-switch:miuix` / `style-switch:generic`），默认 **MIUIX**。选择只作用于**当前这个页面**，存在浏览器本地（`localStorage` 键 `dsh-free-models.style`），**不写任何宿主配置**；切换只换样式，**不改任何数据或行为**。选「通用」即沿用 0.4.x 的细边框外观。MIUIX 风格参考开源非官方组件库 [compose-miuix-ui/miuix](https://github.com/compose-miuix-ui/miuix)（Apache-2.0，Compose Multiplatform 的 MIUIX 风格组件库）的设计语言——分组卡片、强调竖条、分段切换、填充按钮——用本页统一的 `--dsw-alias-*` 主题变量**重新实现**，**参考设计语言、重新实现、非复用上游代码**。
- **所有分区统一结构与顺序（0.4.6 起）**：所有功能/厂商分区现在共用同一套结构与位置——标题（`SectionHeader`，MIUIX 下带强调竖条）→ 状态/字段 → 动作按钮行（`SectionActions`）→ 说明（`SectionNote`），每个 section 带 `data-section="dsh-free-models"` 与 `data-style="miuix|generic"`。顺序固定为：**模型总览 → 账号（WorkBuddy / Cursor）→ Qoder → OpenCode 本地冷却 → 本地额度记账 → All Auto → 各厂商配置卡片**，不随风格切换改变。
- **统一到一个入口、配置也搬进卡片（0.4.7 起）**：不再提供「打开厂商设置页 / 左侧导航打开」这类跳转。Kilo、OpenCode、WorkBuddy、Qoder（国内/国际双区域）、Cursor 五家方案的账号登录/退出/签到、模型清单、额度状态与可编辑配置都在本页各自的一张分区卡片里；MIUIX 与通用风格共用同一套结构和位置，只换外观（默认 MIUIX）。新增内联配置编辑器：按 `remote.settings.describe()` 里的 schema 只展开 volatile（可热改）字段，渲染 Switch / 文本框 / 数字框 / 枚举下拉 / 键值行 / 数组行，写入走 `remote.settings.mutate(ns, ops, revision)`，撞上 `settings/conflict` 会重读一次、重试一次，保存失败显示原因并回落到宿主真实值。凭据单独走 `remote.credentials`，**密钥只写不读**，页面只显示「已设置/未设置」；Kilo 的 `apiKeyEnv` 是凭据引用名而非密钥本身（空即匿名，其普通字符串凭据 `KILO_API_KEY` 可在本页写入/清除），Cursor 的 `CURSOR_SUBSCRIPTION_OAUTH` 是结构化 OAuth JSON，卡片里只读显示状态、写入走账号登录面板，WorkBuddy 账号 token 来自桌面应用登录文件、不进配置。各厂商可热改字段清单（Kilo 6 个、`baseURL`/`catalogUrl` 仍需重载；OpenCode 仅 `trimCompletedReasoning`；WorkBuddy 21 个顶层 volatile + 嵌套；Qoder 与 Cursor 各 5 个全 volatile）见 `docs/DETAIL.md` 的「0.4.7」一节。实现只学官方设置页的数据契约思路、**不复用其代码**，本页仍只 `require('react')`。
- **统一的本地限额重置（0.4.8 起）**：页面新增 **「本地限额状态重置 → 重置全部本地状态」** 按钮，一次同时清两处本机状态——① 走 Connection RPC 清 OpenCode 桥的出口池冷却/退避与遗留等待表；② 走同源路由清本机 429/403 额度记账（含 Kilo/OpenCode 所有条目）。两路并行、各自回显、互不阻塞，清完重取候选池。调研确认 **Kilo 与 OpenCode 都没有「设备标识」文件**：Kilo 本地只落盘 token 统计、上游按 IP（匿名）或账号（API Key）限流；OpenCode 凭据是常量 `Bearer public`、会话现铸不落盘、上游按「出口 IP × 模型 × 每日桶」计。因此这个按钮只清本机的冷却与记账、让下一次请求重新去问上游，**不会、也不可能让上游多给额度**；要「一直有得用」的正道是在模型选择器里选 **All Auto**，某个渠道被限额时它会自动换下一个可用渠道（Kilo 与 OpenCode 的额度桶彼此独立）。原来的「OpenCode 本地冷却」「本地额度记账」两个细分面板仍保留，供只想清单项时使用。
- **边界**：这一页是集中操作台（Qoder / WorkBuddy / Cursor 的登录签到、本地额度与 OpenCode 本地冷却重置、All Auto 勾选与优先级），不代替各厂商更细的设置（如 WorkBuddy 的账号池/模型倍率、Cursor 的运行设置）。**这个开关不会隐藏各厂商自带的设置页**（宿主按全量枚举生成导航，没有过滤钩子），它只管本页显示不显示集中内容。0.4.8 仍不改变边界：本地重置只清本机内存冷却/遗留等待/本机记账，上游按「出口 IP × 模型 × 每日桶 / IP / 账号」的额度清不掉；不做设备指纹/多账号刷额度/伪造身份/IP 轮换，All Auto 仍按反代通道准入轮换。
- **完整 MIUIX 风格页面 + 单入口说明（0.4.9 起）**：页面级改为 MIUIX 页面容器（大标题 + 版本徽标）+ 分组标题（蓝色强调竖条）+ list-item 行（图标 + 标题/副标题 + 值/开关）+ 34×20 圆角开关，全部走 `--dsw-alias-*` 主题变量、跟随深/浅色；统一入口开关与风格切换收进「入口设置」分组。新增「关于设置入口」分组，如实说明免费模型的配置/账号/模型/额度都已内联本页、其它插件的设置入口无法由本插件隐藏或移动（DSH 侧栏由各插件自行注册，没有跨插件过滤钩子）。**设置页空白修复**：整页套一层 React ErrorBoundary（`SettingsPageErrorBoundary`），任何渲染期异常都被降级卡片（显示错误原文）兜住，不再让框架的 `settings.section` list 槽位以 `abdicate: true` 退让本条注册——根治「有导航项、右侧一片空白」。
- **额度兜底长链 + Qoder 限流回退（0.4.9 起）**：`free-fallback` 的兜底目标从单条 Kilo 扩成四条独立额度桶长链 **Kilo → WorkBuddy 免费档 → Cursor 订阅 → Qoder 国内版**，`maxAttempts` 相应放宽到 4（代码硬上限 3→8）；`from` 加入 `qoder-cn`，使 Qoder 上游偶发的 `RESOURCE_LIMIT` 排队（以 `rate_limit` 码上报）也能自动改投下一条通道，不再静默空流。Qoder 的 `patienceTier` 调到最短的 `2m` 档（idle 60s），并关闭用户没有的国际站区域（`enabledRegions.qoder: false`，只保留 `qoder-cn`）。经受控实验证实 Qoder 的 shim→上游链路本身正常（大 system/多工具/多轮历史/100KB 文本均秒级成功），所谓「大预设不可用」实为上游 `p2/RESOURCE_LIMIT` 的间歇排队，恰好在测试窗口命中；本方案以「快速上报 + 自动回退」规避，不改插件包源码。
- **All Auto 切换报错修复（0.4.9 起）**：`all-auto` 适配器 `resolveModel()` 现在总是声明合法的 `context.contextWindow`（默认 200000，可用配置覆盖），候选池为空/元数据失败时也有兜底，根治切换模型时 `dsh-compaction-basic` 报的 `no context capacity for all-auto/all-auto`。
- **账号轮询提示不再误报成功（0.4.11 起）**：账号面板轮询授权尚未完成时，「刷新状态…」这一进行中提示改用中性色（ `--dsw-alias-label-tertiary`）显示，只有真正的登录/签到/退出成功提示才用绿色成功色，避免把「等待授权」误读成「已登录」。
- **厂商切换 + 更多设置折叠 + credentials 注入修复（0.4.12 起）**：主界面顶部新增 MIUIX 分段式「模型厂商」切换（总览 / Kilo / OpenCode / WorkBuddy / Qoder / Cursor），选中厂商后主区只显示该厂商的配置卡片与匹配的账号面板，模型总览与 All Auto 常驻，切换模型始终可用；入口开关、风格切换、本地限额重置等不常用项收进默认收起的「更多设置」，主界面只留常用功能。修复 `remote.credentials` 渲染异常：cordis 的 remote 子命名空间须逐名注入，插件导出的 `inject` 增加 `remote`/`remote.credentials`/`remote.settings`/`remote.llm`，凭据读取加安全访问器兜底，服务缺失时凭据区降级显示而不拖垮整页。说明：DSH 无跨插件隐藏/嵌入其它 `settings.section` 的钩子，本页仍是通过官方 `remote.*` / `configForms` 服务驱动的单一 MIUIX 总览，参考官方设置页的数据契约思路、不复制其完整界面代码。
- **All Auto 无响应看门狗（0.4.13 起）**：轮换语义按用户要求收紧为三条——①当前模型可用就不换（首撞成功即结束，不再无谓轮换）；②当前候选 **2 分钟没有输出**就换下一个（`stallTimeoutMs`，默认 `120000`，设 0 或负数关掉）；③同一个模型**连续 3 次无响应**就临时 **3 小时**不换它（`maxConsecutiveStalls` 默认 `3`、`stallCooldownMs` 默认 `10800000`）。看门狗只在**尚未吐出任何内容**时生效，一旦出字就绝不换模型（避免重复调工具/重复计费）；成功出字或正常结束时把该候选的连续无响应计数清零，冷却中的候选在建池后被排除、到期自动恢复（全部候选都在冷却时退回原池，不会无模型可撞）。三个参数都是普通配置字段，出现在设置页对应行的可编辑表单里（宿主 schema 自动枚举），也可直接写进 `cordis.patch.yml`。

## 额度 / 限流兜底：用尽或被 429 限流后自动改投下一条（0.2.6 起，0.2.8 支持限流与跨厂商）

**它做的事**：当某条通道回「免费额度用尽」**或**被短时限流（HTTP 429 / `RATE_LIMIT` / `EGRESS_COOLING`）、而且**还没向界面吐出任何内容**时，把同一个请求送给下一条**你也能用的**免费通道（默认投给 Kilo，它不需要登录），于是你不需要再手动「换个模型再问一遍」。目标列表跨厂商也有效（例如 OpenCode → Kilo → WorkBuddy 依次接管）。这就是它的全部职责。

**它不做什么**（这些是刻意写死的边界，不是待办）：

- **不改请求内容**：`options` 对 Agent Loop 请求是**深冻结**的，插件只读不写；提示词、system、工具集沿用原样，`temperature` / `maxTokens` / `stop` / `reasoningEffort` 取目标模型解析后的生效值（不这么取会撞内核的 `INVALID_PREPARED_CALL`，表现为静默不回退）。
- **不改出口 IP、不动登录态、不绕过配额**：只是换一个同样免费的池子。而且两条免费通道的桶口径不同（OpenCode 按模型 / 每日，Kilo 按出口 IP / 每小时），**换通道都不等于「多要一份」**。
- **已经吐过内容就绝不切换**：`text-delta` / `reasoning-delta` / `tool-call-delta` 任一非空出现过，就不再重放——否则会重复出字、重复调用工具。
- **只在额度 / 限流类失败时切换**：额度码 `FREE_USAGE_LIMIT` / `FREE_TIER_GATE` / `QUOTA` / `ACCOUNT_QUOTA`（后两个是宿主真实码）；限流码 `RATE_LIMIT` / `EGRESS_COOLING` / HTTP 429；未分类错误仅在**没有 HTTP 状态**且消息里明确含 `429` / `too many requests` / `rate limit` 时才兜底切换。认证失败（`AUTH`）、上下文超限、`INVALID_PREPARED_CALL` 等本地错误**一律 veto**，即使消息里写着 429 也不切。
- **目标也额度不足或限流就继续试下一个**，最多 `maxAttempts` 次（默认 2，取值夹在 0–3）；**全部失败则把原始错误如实交回**，不伪装成别的错误。转发目标重入 `llm/stream` 瀑布时有守卫键直接放行，不会递归轮换浪费配额。
- **压缩 / 摘要 / 起标题 / 记忆这类内部调用不参与回退**（`compaction` / `summarize` / `title` / `memory`，按子串匹配），否则只会平白多烧额度。
- **切换后丢弃目标通道的 `replayState`**（那是原模型的回放凭据，喂给别的模型会串味），只透传 `usage`。

默认配置已经在 `cordis.patch.yml` 里了（`from: [opencode-bridge]`、目标 `kilo` / `kilo-auto/free`、`maxAttempts: 2`、`enabled: true`）。想改就改那一段：

```yaml
    - id: free-fallback
      name: dsh-free-models/host/free-fallback.js
      config:
        enabled: true              # false = 彻底关掉兜底（插件直接放行）
        from: [opencode-bridge]    # 只对这几条上游通道的额度失败做兜底
        maxAttempts: 2             # 最多试几个目标（0–3）
        targets:
          - provider: kilo
            model: kilo-auto/free
          # - provider: opencode-bridge   # 同一家换模型同样有效：免费额度是**按模型**的桶
          #   model: hy4-flash-free
          # - provider: workbuddy
          #   model: <在「设置 → 模型」里看到的 workbuddy 模型 id>
```

几个要点：

- **免费额度是「一个模型一个桶」，UTC 00:00（北京时间 08:00）重置，不是按出口 IP 分。** 所以「同一个 provider 换一个模型」是完全正当的续命方式（`opencode-bridge` + `hy4-flash-free` 就是独立桶）。
- 目标要填**设置 → 模型**里真实存在的 `provider` / `model` id（GUI 里的 provider id 是 `opencode-bridge` / `workbuddy` / `kilo` / `qoder…`，不是包名）。
- 不想让它插手：`enabled: false`，或者把 `targets` 留空（留空等于不生效，插件直接放行原请求）。
- 每次切换都会在日志里留一行 `[free-fallback] 已从 <原 provider> 切到 <目标 provider>/<目标 model>（额度/限流 失败码）`，想知道它到底有没有动手就看这一行。
- 这条兜底只作用于**宿主里的 agent 对话（GUI）**那条链路；`ask` / `serve` 是另一条链路，它自己那套「429/403 换候选」逻辑与这里无关（见下一节）。

## 当 API 用：至多一次成功调用（仅限本包客户端）

**这条保证只对 `dsh-free-models ask` / `serve` 成立**：显式 `-m <模型>` 时严格只发一次；`auto` 时只在上游**根本没产出补全**（429 额度用尽 / 403 区域限制）时换下一个候选，最多 3 个，`--once` 压到 1 个。DSH 里的 agent 对话是**另一条链路**（走 `dsh-opencode-bridge` 注册的 provider），重试由宿主按该 provider 的策略决定；本包本身不替它发请求，但**额度兜底路由在切换时确实会再发一次**——那是「换一条通道」，不是「重试同一条」，两次请求打的是不同的额度池。两条链路的具体数字见下方表格。

另外要注意口径：`ask` / `serve` 复刻的是 **OpenCode 匿名协议**，所以它们**只支持 OpenCode 那一条通道**，`models` 列出的也只是 OpenCode 的目录与额度台账；Kilo / WorkBuddy / Qoder / Cursor 的模型只在宿主里（GUI / agent 对话）可用。

```powershell
# 1) 看模型与今日额度（只读，不消耗额度）
dsh-free-models models
# 加 --json 给脚本用；额度用尽的项会带 exhaustedUntil；区域受限（403）的项带 regionBlocked: true
# 加 --deprecated 把已下架的免费项也列出来
# 目录（catalog）刷新失败时：先回退到内存里的上次成功快照，再回退到磁盘快照
#   $DSH_HOME/.dsh-free-models-catalog.json，并在输出里标出「这是缓存」；
#   只有内存与磁盘都没有快照时才真失败。磁盘回退是本包 CLI 客户端的能力，
#   与桥自身「目录不落盘」不冲突（桥不落盘 ≠ 本包客户端不落盘）。

# 2) 问一次（默认 auto：至多一次成功调用——先按记账挑一个还能用的模型，遇 429/403 最多换 3 个候选）
dsh-free-models ask "用一句话解释 rebase 和 merge 的区别"
#   ⇒ （模型：hy4-flash-free）   <- 打到 stderr，正文在 stdout，可直接管道
#   也支持 -m <模型> / -p|--prompt <提示词> / --system <人设> / --max-tokens / --temperature / --json / --once
#   没写提示词或写 - 时从 stdin 读：Get-Content prompt.txt | dsh-free-models ask

# 3) 起一个 OpenAI 兼容端点（本地 HTTP）
dsh-free-models serve --port 8787
#   serve 还支持 --host <监听地址>（默认 127.0.0.1）/ --quiet（不逐条打印请求日志）/ --api-key <key>
#   （0.2.5 起）鉴权：--api-key <key> 或环境变量 DSH_FREE_MODELS_API_KEY。
#     - 绑非环回地址（如 --host 0.0.0.0）却没给 key → listen 之前就拒绝启动，退出码 2，且不发任何上游请求；
#     - 只绑环回（默认 127.0.0.1）且未设 key → 保持零鉴权，横幅打「未设鉴权，仅限本机」；
#     - 设了 key → 横幅打「Bearer 已启用（--api-key / DSH_FREE_MODELS_API_KEY）」；
#     - GET /health 始终开放、不含密钥，返回 auth: 'bearer' | 'none'。
#   ⚠️ --host 0.0.0.0 等于把这台机器的免费额度暴露给整个网段，务必同时给 --api-key。
#   base URL: http://127.0.0.1:8787/v1
```

```powershell
# OpenAI SDK / curl 都能直接用
curl.exe http://127.0.0.1:8787/v1/chat/completions -H 'content-type: application/json' `
  -d '{"model":"auto","messages":[{"role":"user","content":"1+1=?"}]}'
```

端点提供 `GET /v1/models`（额度用尽的项带 `exhausted_until`，区域受限的项带 `regionBlocked: true`）、`POST /v1/chat/completions`（支持 `stream: true` 与 `stream_options.include_usage`）、`GET /health`。

**（0.2.5 起）状态码语义**：上游在流开始前就失败（4xx / 5xx、连不上、2xx 但没有 body）时，`POST /v1/chat/completions` **直接返回对应的状态码 + JSON 错误体**（`stream: true` 也一样），不会先回 200 再断流；只有上游的流确实到手才写 200，**开流之后**才出错才用 SSE 的 `event: error` 帧收尾。所以客户端看状态码就能判断该不该重试。

鉴权（0.2.5 起）见上方注释：默认只绑环回、零鉴权；设了 `--api-key` 或 `DSH_FREE_MODELS_API_KEY` 才校验 `Authorization: Bearer`；**绑非环回地址而不给 key 会在 `listen` 之前就拒绝启动，退出码 2，且不会发出任何上游请求**。`GET /health` 始终开放、不含密钥，返回 `auth: 'bearer' | 'none'`；启动横幅也按此动态打印「Bearer 已启用（--api-key / DSH_FREE_MODELS_API_KEY）」或「未设鉴权，仅限本机」。

**两条链路各自能保证到什么程度**：

| 链路 / 场景 | 行为 |
| --- | --- |
| CLI / `serve`：显式 `-m <模型>`（或请求体里写死 `model`） | 严格只发 **一次** 请求（`chatOnce` 内只有一处 fetch），失败也不偷偷换模型 |
| CLI / `serve`：不指定（`auto`） | 先查本地额度记账 → 挑一个**没被判死**的模型 → 发一次；仅当上游**根本没产出补全**（429 / 403）才换下一个候选，最多 3 个，`--once` 压到 1 个。**实测 `auto` + 429 时一个任务会发 3 次真实请求**（3 个候选各一次） |
| CLI / `serve`：已经产生过任何流式内容 | 绝不换模型 |
| **DSH agent 对话（GUI 输入框）** | 不走 `host/free-api.js`，走 `dsh-opencode-bridge`；请求次数由宿主按该 provider 自己声明的 `providerRetryPolicy { mode: 'normal', maxRetries: 2, retryableCodes: ['RATE_LIMIT','EGRESS_COOLING'] }` 决定——429 下单个任务最多 **3 次**上游请求。本包自己不发请求；唯一可能的额外请求来自额度兜底（上一节）：原通道**一个字都没吐出来**时报额度用尽，才改用下一个目标通道再发一次，上限 `maxAttempts`（默认 2） |

所以别把 429 下看到的多次请求当成「插件在偷偷重试」：那是候选切换（CLI `auto`）、宿主按 bridge 的重试策略（agent 链路），或者额度兜底换了一条通道——三者都有明确上限，不存在无上限的重试。

额度记账落在 `$DSH_HOME/.dsh-free-models-quota.json`（只记账、**从不主动探测**；探测本身就是一次消耗额度的请求）。记账到点自动失效，不需要你清理。**写入走原子替换**（临时文件 + rename），所以 `serve` 与 CLI 并发记账不会互相截断（另有一层跨进程 best-effort 锁）；台账若损坏会被改名成 `.dsh-free-models-quota.json.corrupt-<时间戳>` 保留现场，并按空台账继续、同时打一行告警。

**免费额度的真实规则（实测）**：429 `FreeUsageLimitError` 带的 `retry-after` 恰好等于“距下一个 **UTC 零点**”的秒数（实测 78635 秒 ↔ UTC 02:09:25），也就是**每天 08:00（北京时间）重置**。2026-11-24 实测：10 个免费模型里 9 个当天额度已用尽（同一条 `gateway;dur=0` 的 429），只有 `hy4-flash-free` 属于独立额度桶、仍然可用；`beam-free` 返回 403 `RegionError`（区域限制，本机网络不可用）。所以 `models` 里那些“额度用尽，次日 08:00 恢复”是上游真实状态，**不是装坏了**。

`models` 会把 `beam-free` 这类被 403 区域限制的项**单独标成「本机网络区域受限（403），不参与选路」**：不计入「当前可用」，列表标题上会写「另有 N 个区域受限」，`--json` 里是 `regionBlocked: true`。这类项的退避下界是**至少 6 小时**（响应头给了 `retry-after` 就取 `max(6h, retry-after)`，没给则 24 小时），所以不会在短时间内被反复重试。

## 每日自动签到

本包已经打开 WorkBuddy 国内版（`cn`）的自动签到开关（`regions.cn.pool.autoCheckin: true`）：

- **本机已配好**：账号已在账号池里（`memberAccountIds` 非空），每天首次启动 DSH 时自动替池内账号签到，签到幂等、不消耗积分；当天已签过会跳过。
- **全新设备还需要一步**：账号池成员是**按设备**记录的，没法随包发出去。登录 WorkBuddy 后到 **设置 → WorkBuddy → 账号池**，点一次 **「全选」**（把已登录账号加进池子），之后每天自动签到。不点这一步不会报错，只是不会签到。
- 顶部「自动签到」开关保持默认开启即可；关掉它等于放弃每日签到。

状态落在 `$DSH_HOME/.workbuddy-auto-checkin.<region>.json`（当天已签的账号 id、池大小、失败次数）。

**Qoder 目前没有自动签到**：所选插件（`@yeeeck/dsh-connect-qoder`）只提供卡片上的**手动「签到」按钮**，全包没有 `autoCheckin` 开关。两个区域的行为也不一样：

- **国内版（cn）**：登录后点一次「签到」即到账（裸 bearer 直接发）。
- **国际版（global）**：上游按**设备风控身份**（桌面端的 umid / `Cosy-MachineToken`）门控活动，只回促销横幅、没有可领回合。也就是说**没装 Qoder 桌面端的新机器，国际版拿不到签到**，国内版照常。
- 如果你要的是「两个区域都自动签到」，本包预留了切换方式：把 `cordis.patch.yml` 里的 `llm-qoder` 行换成注释里给出的 `@dmh2002/dsh-connect-qoder` 行即可（同作者同源架构，支持的正是 `regions.<region>.pool.autoCheckin`，但**它只认 PAT**，需要你在 Qoder 控制台创建令牌后粘贴，不再是「一次浏览器登录」）。**⚠️ 该包既不在本包的 `dependencies` 里，也没有对应的 `host/vendor/` 副本**：照抄注释行会在加载时报 `ERR_MODULE_NOT_FOUND`，必须先自己安装（`dsh plugin --profile <profile> add @dmh2002/dsh-connect-qoder`）。**两行只能二选一**，同时插会重复注册同一个 provider。示例里的 `pat` 是占位符 `<YOUR_PAT>`；**凭据只写进 profile 配置——不要写进本包文件、不要提交或打包**。

## 免费模型（随上游变化，插件不写死）

- **Kilo**：插件读 `https://api.kilo.ai/api/gateway/models`（GET，免鉴权），只保留 `isFree === true` 的项，其余（含 `pricing` 全 0 但 `isFree: false` 的媒体类模型）全部丢掉。**判免费以 `isFree` 为准，不要只看 pricing。** 每天刷新一次（`refreshIntervalMs: 86400000`），目录里的上下文/输出上限/工具支持都从上游读、不硬编码，所以上游上新不用等本包发版。实测 469 条目录里免费 14 条：`kilo-auto/free`（Kilo 自己的自动路由，在 5 个免费模型间轮转）、`inclusionai/ling-3.2-flash:free`、`baidu/ernie-5.5-flash-preview:free`、`liquid/lfm-3-1.7b:free`、`particle-ai/particle-1:free`、`recursive/flint-v1.0:free`、`dots-studio/dots-3-note-preview:free`、`nvidia/nemotron-3.5-super-vl:free`、`nvidia/nemotron-3.5-lightning:free`、`nvidia/nemotron-3-ultra-550b-a55b:free`、`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`、`reflection/beam-free`、`stealth/glyph-cluster`、`openrouter/free`。**这 14 个里今天有、明天可能少几个**（官方文档自己举的 `minimax/minimax-m2.1:free`、`z-ai/glm-5:free` 已经不在免费池里了），属正常现象。插件还把目录状态记在 `$DSH_HOME/plugins/kilo-gateway/model-state.json` 里，方便看「上次什么时候拉到的」。
- **OpenCode**：桥读的是官方客户端同一份目录 `https://models.opencode.ai/api.json`（取 `data.opencode.models`），筛选 `cost.input === 0 && cost.output === 0`，`status: "deprecated"` 默认剔除——目录里另有约 44 个已下架的免费项，就是被这一条挡掉的。每 5 分钟刷新一次，失败后 60 秒重试并继续沿用上一次快照。实测当前 10 个：`deepseek-v4.1-flash-free`、`mimo-v2.6-flash-free`、`nemotron-3.5-lightning-free`、`nemotron-3.5-super-vl-free`、`big-pickle`、`tidepool-alpha-free`、`iceman-free`、`beam-free`、`flint-40b-free`、`hy4-flash-free`；名单随上游上下架浮动，别当固定清单用。目录只存在内存里、**不落盘**（**这是说桥自身**：它不做磁盘快照；本包 CLI 的 `models` / `serve` 另有磁盘快照回退，见「当 API 用」一节——两者不冲突，别混为一谈）：全新设备首次启动需要能访问 `models.opencode.ai`，否则这一组会暂时为空，网络恢复后自动出现（不必重装或重启）。
- **WorkBuddy**：倍率由上游目录下发，插件不写死也不猜，模型名后面直接显示实时倍率。实测倍率为 `x0.00` 的有 `deepseek-v4.1-flash`、`hy3`、`step-5-preview`；注意还有个同名同描述的 `deepseek-v4.1-flash-sg` 是 `x0.03` 付费版，**只能靠名字后的倍率后缀区分**。活动时段显示的是折后价（「夜间折扣」开着时同一行会变成 `x0.06`，活动结束自动回原价），所以**以你屏幕上那一刻的 `x0.00` 为准**。
- **Qoder（国内 / 国际）**：模型表实时拉上游 `/algo/api/v2/model/list`，插件不写死。**判定是否免费只能看 `price_factor === 0`**——上游的 `is_free` 字段不可信（0.5 折促销也会标 `true`），而 `price_factor` 是折后价、`before_promotion_price_factor` 才是原价。额度用尽时上游回 HTTP 403 `{"code":"110","Billing daily count exceeded"}`（排队是另一码 `10605`，语义完全不同）；签到发的是 Credits，需要你就去点签到。
- **Cursor**：清单由 `GetUsableModels` 动态下发，插件不预设、也不做 plan 过滤，免费账号看到什么就是什么。免费档**通常只下发 Cursor 自有模型**（具体型号与变体由上游目录决定、会变，本包既不预设也不写死——以你账号里实际看到的清单为准），第三方模型（Claude / GPT / Gemini）在免费档一般不可用；这是 Cursor 现行订阅政策，不是插件 bug。额度用尽时是 HTTP 429 + `resource_exhausted`，错误体里带 `debug.details.title/detail` 的人话原因。

## 结构

```
package.json           # dsh.bundle → cordis.patch.yml；dependencies 是空对象，exports 里有 "./host/vendor/*"
cordis.patch.yml       # 插入九行（1 行兼容修复 + 5 行 provider + 1 行额度兜底 + 1 行 All Auto + 1 行集中页）：
                       #   free-opencode-fix / opencode-bridge / dsh-connect-workbuddy / llm-qoder
                       #   / cursor-subscription / kilo-gateway / free-fallback / free-all-auto / free-models-page
                       #   后五个行 id 必须等于各自上游期望的 settings 命名空间
client.js              # Web 端集中设置页（单文件、无构建，注册 settings.section；首张卡片是 All Auto）
host/central.js        # 集中页的宿主半身：只导出可同步的 Config（centralPage）
host/fix-code-mode.js  # 兼容修复：三处（bridge 的 PTC 导出名、Kilo 的 lib/index.js 导入、Kilo 的 lib/client.js 注册名）；
                       # 找目标文件时先查 host/vendor/<目录>/，找不到才回退 profile 的 node_modules/<pkg>/
host/opencode-bridge-entry.js  # 已不再被任何 patch 行引用，保留仅为兼容旧配置（不参与运行）
host/free-fallback.js  # 额度兜底路由：挂在宿主 llm/stream 上的窄路由器（只在还没输出内容时换通道）
host/all-auto.js       # All Auto：虚拟 provider（注册到 llm 服务），跨通道轮换 + 同请求内故障转移
host/all-auto-catalog.js  # All Auto 的纯逻辑：费用比率推断、候选池排序/筛选、轮换游标（零 DSH 依赖，可单测）
host/free-api.js       # 免费模型直连客户端 + OpenAI 兼容服务 + doctor 自检（零第三方依赖）
host/vendor/dsh-opencode-bridge/         # 1.2.2，随包分发（含自带 node_modules：zod / socks / undici / ip-address / smart-buffer）
host/vendor/dsh-connect-workbuddy/       # 5.31.1
host/vendor/dsh-connect-qoder/           # @yeeeck/dsh-connect-qoder 0.8.0，目录名是裸名
host/vendor/dsh-cursor-subscription/     # 0.6.12
host/vendor/dsh-llm-kilo-gateway/        # 1.0.0，两处兼容改写已烘进副本
bin.js                 # dsh-free-models models|ask|serve|doctor|status|fix
locale/{zh,en}.json    # 插件卡标题、简介与详情页入口
icon.svg               # 本包图标
docs/DETAIL.md         # 插件详情页正文
THIRD_PARTY_NOTICES.md
```

除兼容修复与自检外，本包的业务代码只有三处：`host/free-api.js`（OpenCode 免费模型的直连客户端 + OpenAI 兼容服务，复刻上游匿名推理协议，因此**零第三方运行时依赖**）、`host/all-auto.js` + `host/all-auto-catalog.js`（All Auto：一个虚拟 llm provider，候选池来自各通道**实际注册**的模型，排序与轮换逻辑是纯函数）、`host/free-fallback.js`（额度/限流兜底）。GUI 里的模型全部由五个 vendored 副本提供（协议、登录、签到逻辑不重复实现）；其中 Kilo 那行是最省事的——它连登录都没有，纯匿名直连。

「零依赖」这个说法只对本包自有的那几个文件成立：`host/fix-code-mode.js`、`host/free-api.js`、`host/free-fallback.js`（以及已不参与运行的 `host/opencode-bridge-entry.js`）只用 `node:` 内置模块。`host/vendor/` 里的第三方源码有自己的依赖——`dsh-opencode-bridge` 自带 `node_modules/`（`zod`、`socks`、`undici`、`ip-address`、`smart-buffer`），其余几家依赖的 `@earendil-works/pi-ai`、`react` / `react-dom` / `@deepseek-ai/*` 由宿主提供，Qoder 还依赖运行时的 `node:sqlite`。

## 风险与边界

- 五条通道都是**非官方接入**：上游随时可能变更（Kilo 的免费池与 200 次/小时限额由上游随时调整、OpenCode 的免费额度**按模型**分桶且**每日**重置、WorkBuddy 已对非官方客户端做渠道校验、Qoder 有设备风控与 COSY 签名、Cursor 的主端点已从旧的 `StreamUnifiedChatWithTools` 换到 `agent.v1.AgentService/Run`，会随客户端版本漂移）。
- OpenCode 通道的 **429 `FreeUsageLimitError` 不等于装坏了**：配额检查先于身份检查，额度是**按模型一个桶**、每天 08:00（北京时间，即 UTC 零点）重置。当天额度用尽时 10 个免费模型会只剩几个独立桶里的可用（实测 2026-11-24 只有 `hy4-flash-free`）；403 `RegionError` 则是该模型对你这张网络做了区域限制（实测 `beam-free`）。插件的 `proxies` 配置只管连通性（给连不上上游的网络用），**不是额度工具**：本包不提供「换出口 IP 刷额度」，也不会自动换 IP。
- **Kilo 的 200 次/小时是按出口 IP 合计的**（匿名与登录共用同一个桶，所有免费模型共用），所以共享出口（公司网关、校园网、云主机、代理）上别人用掉的次数也算在你头上。这个限制是**短时窗口**，等一会儿恢复，与 OpenCode 的每日桶互不相干。
- **Kilo 免费模型的提示词可能被上游记录并用于训练**（目录里 14 个免费项的 `mayTrainOnYourPrompts` 目前全是 `true`）：别往里发隐私、凭据、未公开代码。这一点与「用自己的账号登录 WorkBuddy / Qoder / Cursor」不同，使用 Kilo 前请自行判断内容敏感度。
- WorkBuddy 目录**没有“只看免费”过滤**：卡片显示全量模型，按 `x0.00` / 限免徽标挑。
- WorkBuddy 侧存在账号被限制的风险，请自行评估。官方客户端始终是最安全的选择。
- **Qoder 的「免费」是签到领 Credits + 错峰折扣**，不是零成本；国际版的签到活动按设备身份门控，没装 Qoder 桌面端的新机器拿不到。
- **Cursor 免费档通常只有 Cursor 自有模型**（具体型号随上游目录变动，本包不写死）。若插件在 `GetUsableModels` 失败时退到内置兜底清单，那份清单里是 `claude / gpt / gemini` 之类**免费档调不通**的 id，点了会报错——这不是本包能修的。
- 无遥测；凭据由各自插件保管在本机。Kilo 与 OpenCode 默认不用凭据（纯匿名；Kilo 若填了手动 Key，则由插件经宿主的凭据服务保存、不会回显）；WorkBuddy 凭据写在 `$DSH_HOME/workbuddy-vault/`，Qoder 写在 `$DSH_HOME/.qoder-auth.<region>.json`，Cursor 由插件自己保管（`$DSH_HOME` 下）。初始来源可能是你的浏览器登录，也可能是本机对应桌面端已存在的登录文件（WorkBuddy / CodeBuddy 按 `%LOCALAPPDATA%`、Qoder 按 `~/.qoder*` 定位，**不受 `DSH_HOME` 控制**）。本包不收集任何数据。
- **额度兜底会让「哪条通道答的」变得不明显**：切换只在原通道一个字都没吐出来时发生，日志里有一行 `[free-fallback] …`，但界面里看到的就是模型自己给出的回答。如果你在排查「为什么这个模型今天怪怪的」，先看日志确认是不是被换到了目标通道。All Auto 同理：界面只显示 `All Auto`，真正干活的是某个具体通道的某个模型。它的日志有两类：候选池首次建好时打一行 `[dsh-free-models] All Auto 候选 5 个：kilo 2 / workbuddy 3`（每通道几个），**每次换人**再打一行 `[dsh-free-models] All Auto 轮换：kilo/beam-free 失败（PROVIDER_HTTP_ERROR 403）→ workbuddy/glm-5.3`；整池全挂时是 `[dsh-free-models] All Auto 全部候选失败（N 个）：最后一个是 RATE_LIMIT 429`。首撞就成功时一行都不打，所以日志干净与「一次就中」是同一件事。
- **All Auto 的费用比率是推断值，不是账单**：比率来自模型名里的倍率、模型 id 里的 `free` 标记与一张通道默认表（WorkBuddy 记 1，其余记 0），三者都不命中时按 1 处理。它只决定「先撞谁」；本包接的全是免费/订阅通道，估得不准最坏是先用掉一个额度更贵的模型。要精确控制就写 `cost`。
- 免费与否、倍率与限免时间**全部来自上游**，本包不做预测。

## 可移植性（Linux / 安卓 DSH-A）

> **口径先说清楚**：下面是**静态审计**的结论——扫描各包 `package.json` 的 `os` / `cpu` / 原生二进制 / 安装脚本、源码里的平台分支与 `child_process` 调用、`node:` 内置模块用法。**没有在真机 Linux / 安卓上逐项跑通**。能确认的是「代码里有没有无条件阻断」；「上游在你那张网络下返不返 403」「你那个 Node 构建有没有带 `node:sqlite`」这类外部事实，只能实机验证。

本包**不使用任何原生模块或安装脚本**，可直接在 Linux 内核的安卓端（Termux 类 / DSH-A 环境）运行；审计结论是**没有无条件阻断项**，但有两条**条件性**阻断，以及一串「能跑但降级」：

| 通道 | Linux 桌面 | 安卓（平台仍报 `linux`） |
| --- | --- | --- |
| **Kilo**（0.2.6 新增） | **可用**：无原生依赖、无平台分支、原生 `fetch`、匿名即用 | **可用**：同上，只受出口 IP 的 200 次/小时限制。前提 Node ≥ 22 |
| **OpenCode** | **可用**：装到 `@wreq-js/binding-linux-*` 时走更接近官方客户端的 TLS 传输，缺了就退回普通 `fetch`（只告警、不抛错）。**风险**：普通 `fetch` 的 TLS 指纹可能被上游 403 | **可用（arm64）/ 降级（armv7、x86_64 无 binding → 普通 fetch）**；若真被 403，等同不可用。代码层无阻断 |
| **WorkBuddy** | **降级**：① 桌面端加密凭据读不出（解密 key 要 spawn Windows 上的桌面 App）② 目录 ACL 加固在非 Windows 整体跳过 ③ Turing「真实值设备档」缺失。**可用路径**：扫码登录、`WORKBUDDY_AUTH_FILE`、明文凭据文件 | **降级**：同 Linux，另加 `ps -o lstart=` 在 toybox 上可能没有（启动时间探测失败，不影响登录） |
| **Qoder** | **降级**：DPAPI 解锁被平台门控 → 读不到桌面端凭据（只记失败、不抛错）；机器指纹为空。**可用路径**：设备码 / 浏览器授权、`PAT` 环境变量 | **降级**，且**前提是运行时带 `node:sqlite`**：缺了就从「降级」升级为**阻断**（整行加载失败）。Termux 官方 Node 包默认启用 |
| **Cursor** | **可用**：`xdg-open` 打开授权页、PKCE 轮询、无本地回调端口 | **可用 / 轻微降级**：没有 `xdg-open` 时 `externalOpened: false`，但 `authUrl` 照常返回——自己点弹窗里的链接即可，不报错 |
| **额度兜底 + 本包自有代码** | **可用**：纯 `node:` 内置模块；`git` 缺失只是降级成目录哈希 | **可用**：`doctor` 内置安卓识别与四项探针（临时目录可写、原子 rename、回环监听、`node:sqlite`）。两条环境条件见下 |

安卓上尤其要留意的四件事：

- **别把 `DSH_HOME` 指到外部存储**（`/sdcard` 之类）：那是 FUSE，**权限位被忽略**（`chmod 0600` 等于没做），凭据与台账的实际保护会退化。放应用私有目录。
- **`DSH_HOME` 要显式设、且别设成空串**：`DSH_HOME=''` 时本包自有代码与上游插件对「home」的判断会**不一致**（一个照着空串用、一个退回 `~/.dsh`），于是会出现「刚登录的凭据找不到」这类怪事。设成真实路径最稳。
- **`os.tmpdir()` 在安卓上不一定存在**：`doctor` 会真写一次探测；本包自己写临时文件时都有回退。
- **安装目录只读时**（打包进 `.asar` / 只读分区）：兼容层没法就地改写 `dsh-opencode-bridge` 的 `code-mode.js`，`doctor` 的「桥的 code-mode.js」一项会报 `[WARN] 未改写` 并提示看面包屑；此时 OpenCode 那行可能没有模型，其余通道与额度兜底不受影响。

**0.4.0 起，上面这张表里「本包自有代码」那一行不再只是静态审计**：`.verify/portability.mjs` 会把 Linux/安卓上**必然不同**的变量全部换掉再跑一遍真代码——`DSH_HOME` 指向带空格与中文的目录、完全不设 `DSH_HOME` 而只改 `USERPROFILE`/`HOME`、连跑两次验幂等、`reset` 全清与单条清、以及在干净环境里跑 `doctor`。它同时静态扫描源码，出现盘符路径（`C:\`）、`%APPDATA%` / `%LOCALAPPDATA%`、`powershell`、`.cmd`、或手写 `/` 拼路径就直接判失败。这条是**本机可复现**的，不属于「只能实机验证」那部分；上游是否 403、你的 Node 有没有 `node:sqlite`，仍然要实机。

**没有系统 node 也能自检**——用 DSH 自带的运行时执行 CLI，看到的环境与宿主一致：

```sh
dsh plugin exec dsh-free-models doctor
```

再强调一次口径：以上是**静态审计**结论，**没有真机逐项验证**。安卓上的 Node 构建参数、你的出口网络是否被上游 403、某个 ROM 上 `xdg-open` / `ps -o lstart=` 是否存在，都以实机为准；遇到问题先跑 `doctor`。

## 许可

本包 MIT。随包内联的五个 provider 源码均为 MIT：`dsh-opencode-bridge`、`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription`、`dsh-llm-kilo-gateway`；版权、移植范围与协议出处声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。