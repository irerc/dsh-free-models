# 免费模型五通道

一个**源码内联（vendoring）的 bundle**：五个 DSH 生态里现成的模型 provider（OpenCode、WorkBuddy、Qoder、Cursor、Kilo）的完整源码随本包分发，放在 `host/vendor/<目录>/` 下，`package.json` 的 `dependencies` 是**空对象**；`cordis.patch.yml` 里那 5 行的 `name` 直接写相对路径（如 `./host/vendor/dsh-opencode-bridge/lib/index.js`），加载不再经过 profile 的 `node_modules` 解析。

由此带来两个容易误解的现象：

- profile 的 `dsh.profile.bundles` 因此从 35 项减到 **33** 项（移除了 `dsh-connect-workbuddy` 与 `@yeeeck/dsh-connect-qoder` 两个独立 bundle 条目），整个功能只注册**一个**插件包。
- 但客户端加载图的图行仍按**包名**分成 5 行（`dsh-opencode-bridge`、`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription`、`dsh-llm-kilo-gateway`）——`host/vendor/` 里每份副本都自带 `package.json` 与 `dsh.client`，各自注册自己的设置卡片。这是设计使然，不是「注册了 5 个插件」。

业务行自己不注册任何 Service；此外还有两小块自有代码——**兼容层**（`host/fix-code-mode.js`：专门兜住 DSH 自身 API 变更导致 provider 加载失败，宿主正常时什么都不做）和**额度兜底路由**（`host/free-fallback.js`，0.2.6 起：把「额度用尽」换成下一条通道），外加一个零依赖 CLI（`host/free-api.js`，见「当 API 用」）。装完这一个包，模型选择器里多出五家免费/免费额度的模型，其中 **Kilo 连账号都不用给**；五个来源的设置卡片仍在各自位置，源码随本包分发。

## 安装

> **前置**：本包 `engines.node` 是 **`>=20.18.1`**（真实功能下限：用到 `AbortSignal.timeout` / `AbortSignal.any`）。装进宿主后执行的是 **DSH 自带的 Node**（本机实测 Electron 内置 `24.22.3`），通常无需关心；**只有用系统 node 直接跑 `dsh-free-models` CLI 时**才需要看版本，而那时各上游包自己声明的 `engines` 更高：`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription` 是 `^22.19.0 || >=24.0.0`（**23.x 不满足**），`dsh-llm-kilo-gateway` 是 `>=22`，`dsh-opencode-bridge` 是 `>=20.18.1`。pnpm 默认不开 `engine-strict`，这些声明是「告警级别」；`@yeeeck/dsh-connect-qoder` 还静态 import `node:sqlite`（Node ≥ 22.5 才有，较新的 22.x / 24.x 默认启用）。哪一行会缺模型，跑 `dsh-free-models doctor` 最直接。自检：`node -e "require('node:sqlite')"`。

```sh
# 当前版本 0.5.0，以 .tgz 分发（NPM 发布暂缓）
pnpm pack --pack-destination dist
dsh plugin --profile <profile> add file:<绝对路径>/dsh-free-models-<版本>.tgz
```

GUI 里也可以：**设置 → 插件 → 安装 bundle**，选择该 `.tgz`。

> **安装方式的说明。** 0.5.0 起五个 provider 的源码随本包分发在 `host/vendor/` 里，`dependencies` 是空对象，加载走 `cordis.patch.yml` 里的相对路径，不再依赖 profile 的 `node_modules` 解析。旧版本记录过一条「用 `link:` 安装本地目录会缺依赖、报 `ERR_MODULE_NOT_FOUND: Cannot find package 'dsh-opencode-bridge'`」的陷阱，那是依赖型装法的产物；现在这条具体报错的前提已不存在。不过发布与验收仍以 `.tgz` 为准：`link:` 方式在新架构下没有做过端到端验证，不要拿它当等价替代。

安装后**一般不需要重启 DSH**：活跃 profile 的插件行会即时挂载；若插件行没挂上，先刷新一次页面，仍无效再重启一次 DSH。

## 五条通道

| 通道 | 提供方 | 凭据 | 首次可用时间 | 签到 |
| --- | --- | --- | --- | --- |
| **Kilo 免费池** | `dsh-llm-kilo-gateway@1.0.0` | **无需账号、无需 API Key**（匿名层；可选手动 Key，但不突破 200 次/小时/IP） | 安装后立即 | — |
| **OpenCode Zen 免费模型** | `dsh-opencode-bridge` | 无需账号、无需 API Key（匿名层） | 安装后立即 | — |
| **WorkBuddy 免费模型** | `dsh-connect-workbuddy` | 默认浏览器扫码/网页登录一次（本机已装并登录过 WorkBuddy / CodeBuddy 桌面端时自动接管，无需再登录） | 登录后立即 | 自动 |
| **Qoder 免费/折扣模型** | `@yeeeck/dsh-connect-qoder` | 浏览器设备码登录一次（本机已装并登录过 Qoder 桌面端时自动接管） | 登录后立即 | 手动按钮 |
| **Cursor 自有模型** | `dsh-cursor-subscription` | 浏览器 PKCE 登录一次，token 约 2 个月 | 登录后立即 | — |

WorkBuddy 与 Qoder 这两个 vendored 副本各自注册**两个并行供应商**（国内 + 国际）。**没有登录的区域不列出任何模型**——该区域连请求都发不出去，列出来只会点到就失败；只要在该区域登录一次，那一组模型就会出现。两个区域可同时在线，不同会话各选一边互不干扰。

## 为什么这样分

- **Kilo**：上游是 OpenAI 兼容的聚合网关，`dsh-llm-kilo-gateway@1.0.0` 已经做完「拉目录、按 `isFree` 筛、每天刷新、注册成 provider、设置页填可选 Key、把目录状态落盘」这些事，自己再写一遍只会多一份会漂移的实现。它也是唯一一条**不需要任何凭据**的通道，所以放在最前面：装完就有模型可选，可以用来判断「包到底装成了没有」。代价是三道硬限制（200 次/小时/IP、提示词可能被用于训练、名单动态），见下一节。
- **OpenCode**：官方免费档允许匿名调用，但上游会按请求形态判断（工具声明、`<env>` 块、客户端身份头、TLS 密码套件顺序）。`dsh-opencode-bridge` 已经把这层塑形做完，所以它不需要 OpenCode 安装、不需要登录、也不需要 Key，任何一台新设备装完就能用。
- **WorkBuddy**：免费模型同样要过账号这道门——未登录时上游 `/v3/config` 只回 `models: null`，不存在匿名入口，所以**全新设备上这一组在登录前是空的**（Provider 行仍会显示，作为登录入口）。`dsh-connect-workbuddy` 提供「不需要装 WorkBuddy 桌面端」的浏览器登录（`/v2/plugin/auth/state` → 浏览器授权 → 轮询 `/v2/plugin/auth/token`），凭据落在本机，之后所有会话直接可用。如果设备上本来就有 WorkBuddy / CodeBuddy 桌面端登录，插件会直接复用、连这一步都省掉。
- **Qoder**：上游是私有的 COSY 协议（`Bearer COSY.<payload>.<md5>` + `Cosy-*` 头 + 自定义字母表编码的请求体），不是 OpenAI 兼容接口，因此必须复用现成实现而不是手写。选 `@yeeeck/dsh-connect-qoder` 的理由是它**零运行时依赖、无安装脚本、自带 PKCE 设备码登录、同时覆盖国内与国际两个平面**，装进任何平台都不需要额外组件。免费与否由上游 `price_factor === 0` 决定（`is_free` 不可信：0.5 折促销也会标 `true`）。
- **Cursor**：官方端点在 2026 年已从旧的 `StreamUnifiedChatWithTools` 换到 Connect-Protobuf 的 `agent.v1.AgentService/Run`，自己实现帧格式和 protobuf 编解码属于重复造轮子，所以复用已适配新端点的 `dsh-cursor-subscription`。模型清单完全由 `GetUsableModels` 动态下发，插件不预设、也不做 plan 过滤。

## Kilo：零登录通道的实现与限制（0.2.6 新增）

### 端点与目录

- 推理端点 `https://api.kilo.ai/api/gateway`，OpenAI 兼容（`/chat/completions` 形状）。Kilo 文档里另写的 `https://ai-gateway.kilo.ai/api/v1` 与插件用的是同一份目录，只是写法不同——**不要当成两条通道**。
- 目录 `GET https://api.kilo.ai/api/gateway/models`，免鉴权。插件只保留 `isFree === true` 的项：`pricing` 全 0 但 `isFree: false` 的（多为媒体类）会被丢掉，所以**判免费只能看 `isFree`**。
- 刷新间隔 `refreshIntervalMs: 86400000`（一天一次）。实测 469 条目录里 14 条免费；`kilo-auto/free` 是 Kilo 自己的自动路由，在 5 个免费模型间轮转。
- 上下文长度、输出上限、工具支持全部从上游目录读，不硬编码，因此上游上新不需要本包发版。

### 插件行为

- 注册成普通 LLM provider（provider id `kilo`），模型 id 就是上游的 id（如 `kilo-auto/free`、`reflection/beam-free`）。
- 目录状态落盘在 `$DSH_HOME/plugins/kilo-gateway/model-state.json`（文件 `0o600`、目录 `0o700`）。它走内核的 `resolveDshHome()`，**随 `DSH_HOME` 走**，与 `host/free-api.js` 的额度台账 / 目录快照是两套路径，别找错文件。
- 设置 → Kilo 可以填**手动 API Key**（写进 DSH 的 credentials service，页面不回显；留空即匿名）。那不是登录流程：**没有 PKCE、没有设备码、没有回调端口**。
- 有一个本地回环小服务给设置页做即时刷新（`notifyPort`，默认 `9876`）。**端口不协商**：被别的实例占了就报 `EADDRINUSE`、让这个端点失效（插件如此设计），不影响模型调用。

### 三道硬限制

| 限制 | 细节 | 应对 |
| --- | --- | --- |
| **200 次/小时，按出口 IP** | 所有 Kilo 免费模型**共用一个桶**；匿名与登录后也是同一个桶；同一出口 IP 上其他人（公司网关、校园网、云主机、代理）用掉的次数算在你头上。官方的窗口语义（滑动窗口还是整点重置）**查不到** | 短时窗口，等一会儿恢复；别拿它当批量任务主力 |
| **提示词可能被记录并用于训练** | 免费目录里 14 项的 `mayTrainOnYourPrompts` 实测全为 `true` | 别发隐私、凭据、未公开代码；要发就换 WorkBuddy / Qoder / Cursor 或本地模型 |
| **名单动态** | 只保留 `isFree === true`，上游随时上下架；官方文档自己举的 `minimax/minimax-m2.1:free`、`z-ai/glm-5:free` 已不在免费池里 | 以选择器里实际出现的为准，别写死 id |

### 两条容易踩的坑

- ⚠️ **不要用 `@huanx/kilo-zen2dsh` 替代**：它默认会再注册一个 OpenCode Zen 适配器，与本包的 `free-opencode` 形成**双实例**（同一个 provider 注册两次，以先挂载的那份为准，排查很费劲）。非要用就先关掉它的 `zenEnabled`。
- **Kilo 不新增算力**：它把上游各家已免费开放的额度（nvidia / baidu / liquid / openrouter 等来源）聚合成一个网关。所以可用性、延迟、工具调用质量都随上游波动，**并不比直连上游更稳**；它的价值是「另一个独立的免费池 + 独立的限流桶」。

### 与 CLI 的口径差异

`host/free-api.js`（`models` / `ask` / `serve`）**只复刻 OpenCode 的匿名协议**，里面没有 Kilo 代码。所以 Kilo 的模型只在宿主里（GUI 模型选择器 / agent 对话）可用，CLI 的 `models` 也只列 OpenCode 目录——这是有意的取舍，不是漏做。

### 与 OpenCode 免费池的重叠

两条免登录通道的模型清单**部分重叠**（按上游 `id` 与同名模型比对，未实调推理）：

| Zen 免费 id | Kilo 侧同源模型 |
| --- | --- |
| `beam-free` | `reflection/beam-free` |
| `nemotron-3.5-super-vl-free` | `nvidia/nemotron-3.5-super-vl:free` |
| `nemotron-3.5-lightning-free` | `nvidia/nemotron-3.5-lightning:free` |
| `flint-40b-free` | `recursive/flint-v1.0:free`（同为 Recursive Flint 40B，id 不同 → **疑似**同源） |

其余 Zen 免费 id（`big-pickle`、`mimo-v2.6-flash-free`、`deepseek-v4.1-flash-free`、`iceman-free`、`jev-1.13-free`、`hy4-flash-free`、`tidepool-alpha-free`）在 Kilo 侧没有对应项；Kilo 那边另有 10 个 Zen 没有的免费 id。所以两条通道**不能互相替代**：额度桶也不同（Kilo 按出口 IP 每小时 200 次 vs OpenCode 按模型每日一桶）。

至于「同一个上游模型被两家同时转发时，上游是否把两边的调用合并计数」——**查不到**，官方没有写，本次也没有实调推理可验证。所以别指望「从 Zen 换到 Kilo」就一定绕过了上游的免费额度。

## 兼容层：PTC 导出变更

DSH `0.2.3-alpha.2` 的 `@deepseek-ai/dsh-tool-executor-ptc`（包版本同为 `0.2.3-alpha.2`）删除了 `renderToolsSdkPy` 与 `jsonSchemaToPy`（其迁移文档原话：*"The package no longer exports `jsonSchemaToPy` or `renderToolsSdkPy`"*，并建议统一走 TypeScript 的 `renderToolsSdk`）。当时实测的两版（`0.2.2-rc.3` 与 `0.2.3-alpha.2`）的 PTC 都缺这个导出，所以 0.1.3 ~ 0.4.x 这套改写是必需的。

需要区分两件事：**这套兼容逻辑的来历**和**当前运行时的实际判定**。当前宿主（`host/vendor/` 的副本 + 现在这台机器上跑的 DSH）的 PTC 仍然导出 `renderToolsSdkPy`，所以 `host/fix-code-mode.js` 实际报的是 `host-still-provides-export`，不碰任何文件；下面的改写分支保留在代码里，宿主哪天真的移除该导出时才会生效。

问题的来源是 `dsh-opencode-bridge@1.2.2` 的 `lib/code-mode.js` 在模块顶部静态导入旧名字：

```js
import { PtcExecutor, Config, renderToolsSdk, renderToolsSdkPy } from '@deepseek-ai/dsh-tool-executor-ptc';
```

静态导入在模块求值前解析，取不到名字即抛 `SyntaxError: The requested module '…' does not provide an export named 'renderToolsSdkPy'`。后果不是“功能降级”，而是**这一行永远不激活**：`apply()` 不执行 → 不注册 LLM 适配器 → 模型选择器里一个 `OpenCode …` 都没有。工作区里其它行不受影响，所以看起来像“插件装了但没效果”。

本包自 0.1.3 起插入一行 `free-opencode-fix`（`host/fix-code-mode.js`）负责判定与改写。下表是这套判定的完整语义；当前运行时落在第一行（`host-still-provides-export`），只写面包屑、不碰文件。要点是**触发时机**：

| 探测结果（宿主进程内 `import()` PTC 的导出表） | 动作 | `reason` |
| --- | --- | --- |
| 仍导出 `renderToolsSdkPy`（`0.2.2-rc.3` 与 `0.2.3-alpha.2` 当时都不导出；**当前这台宿主就属于这一种**，所以实际判定落在这里） | 不碰任何文件 | `host-still-provides-export` |
| 只剩 `renderToolsSdk`（`0.2.2-rc.3` 与 `0.2.3-alpha.2` 实测都是这个状态；当前宿主不在此列） | 从 import 里删掉旧名字；把 `runtime.language === 'python'` 分支收拢为 `renderToolsSdk(sdk, runtime.programFormat)`，与上游新语义一致；**首次改写时**把原始文件另存为 `code-mode.js.dsh-backup`（后续改写不覆盖这份备份，回滚拿到的是最早那版原始文件）；写入走临时文件 + rename | `patched` |
| 文件已被修过 | 幂等跳过；同一进程内重复调用（修复行本身、以及宿主里可能的重复触发）复用首次结论，不会把 `patched` 覆盖成 `nothing-to-fix` | `nothing-to-fix` |
| PTC 包本身解析不到（pnpm 隔离布局、Linux/Android 打包差异、无宿主依赖的独立进程） | 宿主进程内：按已知变化**照常改写**并置 `speculative: true`（改写结果对宿主版本不敏感，`renderToolsSdk` 在实测两版 `0.2.2-rc.3` / `0.2.3-alpha.2` 都有）；独立 CLI 进程：**不碰任何文件**（记 `probe-unavailable`） | `patched` / `probe-unavailable` |
| 独立 CLI 进程（`status`）里探测可用、确实需要改写 | **不碰任何文件**：只报告该改什么（`wouldChange: true`），要真正动手请显式跑 `fix` | `cli-read-only` |
| 包能 import 但 `renderToolsSdkPy` / `renderToolsSdk` 都没有 | **不碰任何文件**，因为改名已经无从下手 | `ptc-api-unknown` |

要点：

- **探测在运行时**：用 `await import('@deepseek-ai/dsh-tool-executor-ptc')` 读真实导出表，不按目录猜路径（PTC 位于 `app.asar` 内，文件系统里没有对应目录）。
- **改写结果双向可用**：`renderToolsSdk` 在 `0.2.2-rc.3` 与 `0.2.3-alpha.2` 都导出（实测），所以改过的文件在两个版本上都能加载；前后切换 DSH 版本不需要回滚。当时两版 PTC 都缺 `renderToolsSdkPy`，所以那会儿改写是必要的；宿主把旧名补回来之后，判定会自动空转（`host-still-provides-export`，也就是现在这台宿主的情况），不会重复改文件。
- **保守的边界是「结论可信度」而不是「探测成败」**：`ptc-api-unknown` 是确实读到了导出表、确认两个名字都没有，改名无从下手，所以留原样；而探测**失败**只说明“从这个包路径解析不到 PTC”，不代表宿主缺这个导出（pnpm 隔离布局下本包可能看不见 bridge 的依赖）。此时不改的后果是 bridge 整行加载失败、OpenCode 一个模型都没有，而改错的最坏后果只是让一个本来就能加载的文件多走一次 TS 分支——两者不对称，所以宿主进程内选择尽力改写，并把 `speculative` 记进面包屑便于排查。独立 CLI 进程仍保持只读，避免 `status` 顺手改客户文件。
- **判定不全信文件也不全信探测**：改写前校验“确实变了且不再含有旧名字”，否则不写、只记 `rewrite-failed`；找不到 bridge 文件则记 `bridge-not-found`。
- **审计面包屑**：`$DSH_HOME/.dsh-free-models-fix.json`，字段 `version / at / changed / reason / file / probe / speculative / backup / error`（`speculative` 只在探测不可用而照常改写时出现，`backup` 是首次备份的文件路径，`error` 是判定过程抛错时的错误信息），排障先看它。
- **手动入口**：`dsh plugin --profile <p> exec dsh-free-models status`（只读报告，绝不改文件，也不会覆盖宿主写的面包屑）/ `… fix`（人工兜底：探测不可用时也按已知变化改写并记录 `patched`）。

新设备上没有任何额外步骤：装包 → 启动 → 该修的自动修好，不需要的自动空转。

### 为什么现在不需要兼容入口了（0.5.0 起）

0.2.1 到 0.4.x 之间，`free-opencode` 这一行指向的是本包的兼容入口 `host/opencode-bridge-entry.js`：它在同一个模块图里顶层 `await` 修复、再动态 `import('dsh-opencode-bridge')`，用 ESM 求值顺序绕开「patch 里各行是并发 import、书写顺序不构成求值顺序」这个竞态。

改成源码内联（vendoring）之后，这个入口失去了存在意义：

- 运行的就是 `host/vendor/dsh-opencode-bridge/` 里那份副本，文件在本包内、可写，改写不再存在「客户机文件被复原后抢先求值」的窗口。
- Kilo 的两处兼容改写（`lib/index.js` 里那份等价 `assertUsableApiKey`，标记 `DSH_FREE_MODELS_LEGAL_API_KEY`；`lib/client.js` 的注册名改回裸包名）已经**烘进 vendored 副本本身**，运行时的 `host/fix-code-mode.js` 正常情况下对 Kilo 只报 `nothing-to-fix`，不再产生 `.dsh-backup`，也不改写客户机文件。
- bridge 的 `renderToolsSdkPy` 在当前宿主上仍然存在，所以兼容层判定为 `host-still-provides-export`，完全不动手。

因此 `free-opencode` 行现在直接指向 `./host/vendor/dsh-opencode-bridge/lib/index.js`；`free-opencode-fix` 行仍保留在最前面，但只做**诊断面包屑**：把每轮的判定结论（`reason` / `file` / `probe` / `speculative`）写进 `$DSH_HOME/.dsh-free-models-fix.json`，加载失败时错误信息里会附上 `reason=`，不用翻日志猜是兼容层判断错了还是上游又改了 API。

`host/opencode-bridge-entry.js` 文件本身还在磁盘上、`package.json` 的 `exports` 里也还有它，但**已经不再被任何 patch 行引用**，是遗留物；保留只为兼容旧配置，不参与运行。

### Kilo 为什么不复用同一个包装入口（0.2.7）

Kilo 那一行的兼容需求与 bridge 一模一样（也是**静态** `import` 了一个新版宿主没导出的名字），但**不能**照搬包装入口的写法，原因在客户端：

- 客户端模块是按「**行的 name 解析到的那个包的 manifest**」归属的（`dsh-client-modules` 的 `locatePkgJson`：最近的祖先清单说了算）。Kilo 的设置页（API Key、刷新间隔、可用模型列表、Token 统计、变更日志）来自它自己 `package.json` 里的 `dsh.client`；一旦行 name 换成本包的路径，那一行就归属于**本包**的 manifest——本包没有 `dsh.client`，客户端模块直接被丢掉，**设置页会静默消失**。
- 换个做法把 Kilo 的客户端产物（`lib/client.js`，约 64 KB 的自包含 bundle）复制进本包并让本包声明 `dsh.client`，能保住设置页，但那是把第三方代码搬进本包、需要跟随上游版本同步，还要在 `THIRD_PARTY_NOTICES.md` 里交代——为一条判定逻辑付这个代价不值。

所以 Kilo 的 `free-kilo` 行仍直接指向 `dsh-llm-kilo-gateway`，用两条兜底代替确定性的包装入口：

1. **把改写放在任何 `await` 之前。** `runAll()` 现在**先**跑 Kilo（纯同步读写、不探测宿主），**再**跑 bridge。bridge 当年输掉竞态正是因为它第一步就 `await` 探测 PTC；Kilo 一步都不让出。这让本包的模块在求值的第一瞬间就把文件写好了。
2. **万一还是输了，就重新激活那一行。** 宿主里 import 失败**不会**移除条目（`Entry._init` 里 `_reportImport(error)` 后就 `return`，条目留在树上、`fiber` 保持空），而 `Entry.refresh()` 在 `fiber` 为空时会再 `init()` 一次。`apply()` 里在检测到「本轮确实改写过文件」之后做这件事：先等该行**在飞的** `init` 落定（避免与它并发、把同一个 provider 注册两次），确认 `fiber` 仍为空，**清掉 Node ESM 缓存里 Kilo 相关的记录**，再 `refresh()`。最后一步是必须的：一次失败的 `import` 会把这笔失败记进 Node 的 `loadCache`，之后对同一 specifier 的 `import()` 只会重放旧错误——`cordis` 与 `cordis-plugin-loader` 都不碰 `loadCache`（0.2.3-alpha.2 副本已核对），所以只能由我们清。成功时日志是 info「已被重新激活」，救不活则是 warn 并附面包屑，正好把「兼容层判断失误」和「上游又改了 API」区分开。

这也是为什么 Kilo 的面包屑放在 `kilo` 子字段里（顶层仍是 bridge 的判定）：两条修补的判定对象、失败方式、兜底手段都不同，混在一起会让排障的人误读。

上面这段解释了「为什么不包一个入口」，但没解决 Kilo **自己那两处写法**与当前宿主不匹配：`0.2.9` 起同一个 `free-opencode-fix` 行顺手改掉它们，理由与判据见「0.2.9」一节。

### 怎么确认某一行在运行中的宿主里真的激活了（0.2.7）

运行时日志只进控制台、不落盘（`<DSH_HOME>/profiles/<profile>/logs` 下只有插件自己写的文件，`.plugin-manager/logs` 是 pnpm 安装日志），所以「那一行到底 import 成功了没」不能靠翻日志。可靠的办法是问活着的 Loader 树：`cordis_inspect` 的 `Config.listConfigs`（`provider: Config`，`input: { name }` 按插件 name 精确过滤）。它的 `status` 由 `@deepseek-ai/dsh-tool-cordis/lib/types/config.js` 的 `liveConfig()` 现算：

- `tree`：分组/子树节点，没有 fiber；
- `inactive`：`entry.fiber === undefined`（import 失败就落这里，`_reportImport` 之后条目仍在树上）或 `entry.disabled`；
- `absent`：fiber 在，但 `fiber.runtime.Config` 不在；
- `schema`：fiber 在，Config 已装载。

关键判读：`absent` 和 `schema` **都以 fiber 存在为前提**，所以只要状态不是 `inactive`/`tree`，就说明这次 import 成功、行已实例化。本机 0.2.7 装上后的实测：`free-opencode` / `free-workbuddy` / `free-qoder` / `free-cursor` / `free-kilo` 均为 `schema`，`free-opencode-fix` 与 `free-fallback` 为 `absent`（这两个本来就不导出 `Config`），七行无一 `inactive`。0.2.8 起再多一行 `free-models-page`（集中页的宿主半身），它导出 `Config` 后状态应为 `schema`；仍是八行无一 `inactive`。

想再往下证一层「`apply()` 也跑通了」，看插件自己的落盘：Kilo 会把抓到的模型目录写进 `<DSH_HOME>/plugins/kilo-gateway/model-state.json`（字段 `fetchedAt` / `modelIds` / `lastFetchSucceeded`），这个文件在安装后出现即证明 `apply()` 执行且目录抓取成功。反过来，`list_subagent_models` 读的是**子智能体模型选择的白名单**、不是 llm 注册表，它报 `not allowed by the current subagent model selection setting` 不能用来判断 provider 有没有注册。

## 额度兜底：`free-fallback`（0.2.6 新增）

`host/free-fallback.js` 是挂在 Cordis **`llm/stream` 瀑布**上的窄路由器，只做一件事：**如果一条免费通道在原样吐出任何内容之前就报「额度用尽」，就把同一个请求改投下一条配置好的通道**。它不修改请求、不换出口 IP、不动登录态、也不绕过任何配额——只是把「人工换个模型再问一遍」这件事自动化。

### 接缝在哪

- `llm/stream` 是 waterfall：`ctx.on('llm/stream', (options, next) => …)`。不调用 `next()` 就到此为止；调用它才到达**原 provider** 的适配器。所以本插件能先拿到上游的第一批 chunk，再决定要不要换。
- 换通道**不能**用 `ctx.llm.stream()`——那会重新进入这个瀑布，直接死循环。正确做法是 `ctx.llm.prepareCall({ provider, model, … }, signal).stream(可写的 options 副本)`：`prepareCall` 只构造一次调用，绕过瀑布。
- `next()` 不接受任何参数，所以「换掉请求内容」在架构上就不可能——即便想做也传不进去。`options` 对 Agent Loop 请求还是**深冻结**的（只读不改），所以实现里复制一份再改 `provider` / `model`。

### 失败有两种形状，都要接

1. **异常**：`next()` 返回的流在第一次 `next()` 时就抛错（部分 provider 这样实现）。`acquireStream` 用 `try/catch` 接住，并归一化成 `{message, code}`（`quotaFailureOfError` 同时认 `error.code` 与 `error.failure.code`）。
2. **chunk**：适配器把上游错误写成流里的一帧 `{ type: 'finish', reason: { kind: 'error' | 'aborted', failure } }`，而不是抛异常——这是 DSH 的常规形状，也是 `dsh-opencode-bridge` 的实际行为（`quotaFailureOf` 处理这一种）。

两种都必须处理，且只在**还没吐出任何内容**时处理。判据是 `pullHead`：它一直读到「正文块出现 / 正常结束 / 额度类失败」三者之一才返回，期间**一块都不 yield**——所以返回前用户什么都没看到，这正是「可以安全换」的定义。正文块指 `text-delta`、`reasoning-delta`、`tool-call-delta`（空字符串的 delta 不算）。

### 边界（刻意做窄）

| 会切 | 不会切 |
| --- | --- |
| 失败码 ∈ `FREE_USAGE_LIMIT` / `FREE_TIER_GATE` / `QUOTA_EXCEEDED` / `QUOTA_EXHAUSTED`（`QUOTA_CODES`，导出的冻结数组） | `AUTH` 类、上下文超限、本地错误、上游 5xx：换通道也修不好，只会白烧一次额度。**`RATE_LIMIT` 也刻意不在列**——那是短时限流，桥自己会退避重试 |
| 只在「第一块正文之前」切换 | 一旦有正文块吐出，**绝不换**（用户已经看到内容，换掉会串味、还可能重复调用工具） |
| 按 `targets` 顺序试，最多 `maxAttempts` 个（`Math.max(0, Math.min(3, …))`，默认 **2**） | 不重排、不合并、不改写提示词与请求体；工具集沿用原请求，控制字段见下一节 |
| 全部目标都失败 → 把**最初的错误**原样交回（`{type:'finish', reason:{kind:'error', failure}}`） | 不伪造成功、不静默吞掉 |

另外五处细节：

- **目标 provider 不存在/不可用时不让主链路崩**：`fallback()` 对每个目标单独 `try/catch`，失败只打一行 `目标通道 X 不可用：…` 再试下一个，最终仍交回原错误。
- **控制字段必须取 `prepareCall` 解析后的生效值**：`prepareCall` 会把目标模型的默认值（如 `maxTokens`）填进 `prepared.config`，而 `PreparedLlmCall.stream()` 用 `callConfigEquals()` 校验「这次下发的 options 是否还是当初 prepare 的那份配置」（只比 `provider` / `model` / `reasoningEffort` / `temperature` / `maxTokens` / `stop`）。若原请求没写 `maxTokens` 而目标模型有默认值，沿用原始 `options` 里的 `undefined` 就会撞 `INVALID_PREPARED_CALL`——表现为**静默不回退**，很难查。所以实现是从 `prepared.config` 取齐这几个字段再转发。
- **内部调用不参与**：`purpose` 命中 `compaction` / `summarize` / `title` / `memory`（子串匹配，`DEFAULT_EXCLUDED_PURPOSES`）的请求直接放行，不切（这些是宿主后台调用，切通道只是白烧额度）。
- **丢 `replayState`、只透传 `usage`**：`replayState` 是原 provider 的回放凭据，喂给另一个 provider 会串台，所以切换后的流在转发前统一走 `stripReplay`。
- **被丢弃的上游流会显式关闭**（`closeIterator` → `iterator.return()`）：否则响应体不排空、socket 不释放。关闭自身失败也不影响主链路。

### 配置

`cordis.patch.yml` 里相关两行（默认值）：

```yaml
- id: free-kilo                       # 通道本身
  name: dsh-llm-kilo-gateway
  config:
    refreshIntervalMs: 86400000
    notifyOnFirstLoad: true            # 设置页那个本地回环小服务（notifyPort，默认 9876）

- id: free-fallback                   # 兜底路由
  name: dsh-free-models/host/free-fallback.js
  config:
    enabled: true
    from: [ opencode-bridge ]          # 只接管这些 provider 的额度失败
    maxAttempts: 2                     # 钳在 0–3
    targets:
      - provider: kilo
        model: kilo-auto/free
      # - provider: opencode-bridge    # 同 provider 换模型也有效（免费额度按模型分桶）
      #   model: hy4-flash-free
      # - provider: workbuddy
      #   model: <在「设置 → 模型」里看到的 workbuddy 模型 id>
```

- `from` 为空数组或不写 = 接管**所有** provider 的额度失败；写了就只匹配列出的（`options.provider` 必须逐字相等）。
- 目标与原请求 `provider` + `model` 完全相同的会被过滤掉，不会自己切自己。
- `targets` 为空数组等价于没装；`enabled: false` 是彻底关掉。
- 追加目标就把注释那行改成真实配置，`model` 填「设置 → 模型」里看到的 id。

### 代价与可观测性

每次**尝试**切换都会先打一行 warn `[free-fallback] 原通道 X 报告 CODE，尝试切到下一条免费通道`，真正切成功再打一行 `[free-fallback] 已从 <原 provider> 切到 <目标 provider>/<目标 model>（失败码）`（info 级；目标是同样额度不足时另打一行 warn `目标通道 X 同样额度不足，继续下一个`）；没有这些日志时，「这次回答来自另一条通道」对用户是**不可见**的——模型名、`usage`、回答风格都可能变。所以默认只试 2 个目标（`maxAttempts: 2`）且只在额度类失败时动手；想要「回答必须来自我指定的那条通道」，把它关掉即可。

## 当 API 用：至多一次成功调用（仅限本包客户端）

DSH 里的 agent 对话走各 provider 插件注册的适配器（GUI 里那组模型由五个 vendored provider 副本提供）；而 `host/free-api.js` 是**直接照上游协议复刻**的零依赖客户端，只服务 `dsh-free-models ask` / `serve`，且**只复刻 OpenCode 的匿名协议**（Kilo 只在宿主里可用）。这是**两条独立链路**，重试语义不同：本包客户端在显式 `-m` 时严格只发一次，`auto` 时只在 429 / 403 换候选（最多 3 个）；agent 链路的重试由宿主按 bridge 声明的 `providerRetryPolicy` 决定（`maxRetries: 2`，即 429 下单个任务最多 3 次上游请求），本包只在**额度类失败且尚未输出内容**时把请求改投下一条已配置的免费通道（`free-fallback`，见上一节；默认最多 2 个目标，全部失败则交回原错误）。逐条对照见下方「为什么是『至多一次成功调用』」表格。

### 命令行

```powershell
dsh-free-models models                          # 看模型 + 今日额度（只读，不消耗额度；另有 --json / --deprecated）
dsh-free-models ask "问题"                       # 问一次，自动选可用模型，正文进 stdout
dsh-free-models ask -m hy4-flash-free "问题"     # 指定模型：只发一次，失败也不换
dsh-free-models ask -p "问题" --once             # -p|--prompt 直接给提示词；--once 不换候选
dsh-free-models serve --port 8787               # OpenAI 兼容端点（另有 --host 监听地址 / --quiet 静音日志 / --api-key <key>）
dsh-free-models doctor                          # 环境自检（--json / --offline），详见「自检」一节
dsh-free-models status                          # 只跑兼容层并打印判定（不带子命令时的默认行为）
dsh-free-models fix                             # 强制按已知变化改写 dsh-opencode-bridge（CLI 侧本来只探测不动手）
```

前三条是「用」，`doctor` 是「查」，`status` / `fix` 是「修」：`host/fix-code-mode.js` 一被 import 就会执行改写，所以 `models` / `ask` / `serve` / `doctor` 走的是另一条分支、**绝不 import 它**；需要它在独立 CLI 进程里动手时才显式跑 `status` 或 `fix`。

`ask` 的 stderr 会打一行 `（模型：<id>）`，stdout 只有正文，因此可以安全地管道给别的程序；`--json` 输出完整结构（含 `usage`、`finishReason`、`sessionId`、`endpoint`）。

`models` / `serve` 取目录的顺序是「**先刷新 → 失败则回退到内存里的上次成功快照 → 再失败则回退到磁盘快照**」，磁盘快照在 `$DSH_HOME/.dsh-free-models-catalog.json`，用到时会明确提示这是缓存；只有内存与磁盘都没有快照才算真失败。**这是本包 CLI 客户端的行为**，与桥（`dsh-opencode-bridge`）自身「目录只在内存里、不落盘」是两件事——排障时别把 `models` 的磁盘回退误判成不可能发生。

`serve` 起的是标准 OpenAI 形状：`GET /v1/models`（额度用尽的项带 `exhausted_until`，区域受限的项带 `regionBlocked: true`）、`POST /v1/chat/completions`（`stream: true` 与 `stream_options.include_usage` 都支持，`reasoning_content` 原样透传）、`GET /health`。

**（0.2.5 起）状态码语义**：上游在流开始前就失败（4xx / 5xx、连不上、2xx 但没有 body）时，`POST /v1/chat/completions` **直接回对应状态码 + JSON 错误体**（`stream: true` 也一样），**不会先回 200 再断流**；只有上游的流确实到手才写 200，开流之后才出错则用 SSE 的 `event: error` 帧。客户端因此可以按状态码决定是否重试。

**（0.2.5 起）本地端点鉴权按启动参数决定**：设了 `--api-key <key>` 或环境变量 `DSH_FREE_MODELS_API_KEY` 才校验 `Authorization: Bearer <key>`；只绑环回（默认 `127.0.0.1`）且未设 key 时不做任何校验。启动横幅相应地打印「Bearer 已启用（--api-key / DSH_FREE_MODELS_API_KEY）」或「未设鉴权，仅限本机」。**绑非环回地址（如 `--host 0.0.0.0`）而不给 key 会在 `listen` 之前就拒绝启动：退出码 2，且不会发出任何上游请求**——把端点开到 `0.0.0.0` 就是把本机免费额度公开给整个网段。`GET /health` 始终开放、不含密钥，返回 `auth: 'bearer' | 'none'`。上游真正的凭据始终是匿名层，与本机鉴权无关。

### 复刻了哪些协议细节

免费档不认 Key，认**请求形态**。下面这些不是“可选优化”，少一项就会被拒或降级，全部写在 `host/free-api.js` 里：

| 项 | 值 |
| --- | --- |
| 端点 | `https://opencode.ai/inference/v1/chat/completions`（由目录里每个模型的 `provider.api` 决定） |
| 身份头 | `authorization: Bearer public`、`x-opencode-client: cli`、UA `opencode/latest/2.2.0/cli`（逐字节一致） |
| 会话 id | `ses_` + 12 位十六进制**递减**编码（`~(ms*0x1000+counter)`）+ 14 位随机 base62；同一个 id 同时发给 `x-opencode-session`、`x-opencode-session-id`、`x-session-affinity`、`x-session-id` |
| 项目身份 | 有 git remote 时 `sha1("git-remote:" + host/path)`，否则 `sha1("directory:" + realpath)`，再不行 `global` |
| 工具声明 | 上游**拒绝没有 tools 的请求**；若调用方没给，就补一个 `read` 占位声明（描述里写明“不要调用，调用也会被丢弃”） |
| 系统块 | 上游**拒绝没有 `<env>` 块的 system**；把调用方所有 system 折成**唯一一条**，末尾追加 7 行 `<env>`（工作目录、仓库根、是否 git、平台、临时目录建议） |
| 请求体顺序 | `model, messages, tools, stream:true, stream_options:{include_usage:true}, max_completion_tokens` |

名字里有 `deepseek-harness` 的 UA、`x-opencode-request` 头都会被识别为“非官方客户端”——所以这里刻意一个都不发。

### 为什么是「至多一次成功调用」

| 链路 / 输入 | 行为 |
| --- | --- |
| CLI / `serve`：指定了模型 | 严格一次请求（`chatOnce` 内只有一处 fetch），失败直接报错（绝不偷偷换模型） |
| CLI / `serve`：不指定（`auto`） | 读本地额度记账 → 挑一个没被判死的模型 → 发一次；**仅当上游没产出补全**（429/403）才换下一个候选，上限 3 个，`--once` 压到 1 个。实测 `auto` + 429 会发 3 次真实请求 |
| CLI / `serve`：已收到流式内容 | 绝不换模型 |
| **agent 对话（GUI）** | 走各 provider 插件注册的 adapter，不由 `host/free-api.js` 处理；重试由宿主按 bridge 的 `providerRetryPolicy`（`mode: 'normal'`、`maxRetries: 2`、`retryableCodes: ['RATE_LIMIT','EGRESS_COOLING']`）决定，429 下单任务最多 3 次上游请求。**本包只在这一层加了一条额度兜底**（`free-fallback`）：额度类失败且尚未输出内容时，最多再向 2 个配置好的目标通道各发一次；除此之外不增加任何请求 |

额度记账在 `$DSH_HOME/.dsh-free-models-quota.json`，**只在上游真的拒绝时写**，从不主动探测（探测本身就要消耗一次额度）；到点自动失效，无需清理。写入走**临时文件 + rename 原子替换**，`serve` 与 CLI 并发记账不会互相截断（另有一层跨进程 best-effort 锁）；损坏的台账会被改名成 `.dsh-free-models-quota.json.corrupt-<时间戳>` 保留现场，然后按空台账继续并打一行告警。

### 免费额度的真实规则

429 `FreeUsageLimitError` 的 `retry-after` 恰好等于「距下一个 **UTC 零点**」的秒数（实测两次：78635 s ↔ 采样时刻 UTC 02:09:25；53670 s ↔ 2026-11-13T09:05:22Z），即**北京时间每天 08:00 重置**；响应头 `gateway;dur=0` 说明请求在网关就被挡回、没有进入推理。

**额度按模型分桶，不是按出口 IP 计。** 旧版本这里写的是「配额按出口 IP 计算」，那是错误归纳，实测不支持：

- 同一出口 IP、同一台机器上，`hy4-flash-free` 在其它 8 个模型全部 429 的同一分钟里仍能 200——若按 IP 计量，它们会被一起挡掉。
- `proxies` 只影响连通性与链路选择，**不会**「换个 IP 就多一份额度」，它不是额度工具。

至于「某个模型的桶为什么在你这里一开始就是满的」（共享出口的别人用掉了？还是上游对免费池做了全局节流？），从响应里**分辨不出来**，只能确认「这个模型当前没余量」。所以「**换个模型**」是正当且有效的续命方式，「换 IP」不是。

2026-11-24 实测（同一分钟连测 10 个免费模型）：

- `hy4-flash-free` → **200**，`{"text":"ok"}`、`usage.prompt_tokens:335`、`billing_source:"free"`。它属于**独立额度桶**，其它模型都 429 时它仍可用。
- 其余 8 个 → 429 `FreeUsageLimitError`，`retry-after` 78406–78411 s（同一重置点）。
- `beam-free` → 403 `RegionError`（区域限制；本机网络不可用该模型，不是额度问题）。

所以 `models` 里“额度用尽，次日 08:00 恢复”是上游真实状态；换模型（或换一台设备）通常就又有余量。

区域受限项（如 `beam-free` 的 403 `RegionError`）在 `models` 里会**单独标注「本机网络区域受限（403），不参与选路」**：不计入「当前可用」，标题上写「另有 N 个区域受限」，`--json` 里是 `regionBlocked: true`；它们不参与 `auto` 选路。退避下界为**至少 6 小时**（有 `retry-after` 取 `max(6h, retry-after)`，没有则 24 小时），避免在额度问题上做无意义重试。

### 实测（本机，经 `serve` 走 HTTP）

| 请求 | 结果 |
| --- | --- |
| `POST /v1/chat/completions`（非流式，`model: auto`） | 2.5 s，`model=hy4-flash-free`，`1+1等于2。`，`usage: 342/61/403` |
| 同上（`stream: true` + `include_usage`） | 51 行 SSE，聚合文本 `123`，末帧 `usage.total_tokens:458`、`data: [DONE]` |
| `GET /v1/models` | 10 项，9 项带 `exhausted_until`，1 项可用 |

## 自检：`dsh-free-models doctor`（0.2.6 新增）

不打开 GUI、不消耗额度，一条命令把「这个包在本机到底能不能跑」查清楚：

```sh
dsh-free-models doctor            # 人读：逐项 [ OK ] / [WARN] / [FAIL] + 通道可用性 + 结论
dsh-free-models doctor --json     # 机读：整份结果，适合贴进 issue
dsh-free-models doctor --offline  # 跳过目录抓取（没网 / 不想发请求时）
```

退出码只有两种：**0 = 没有阻断项**（可以有 warn）、**1 = 至少一项 fail**。它不写额度台账、不发推理请求；不加 `--offline` 时只发一次目录 `GET`，并把结果写进目录快照（`$DSH_HOME/.dsh-free-models-catalog.json`，与 `models` 同一份缓存，不是「只读不写」）。（其它子命令另有 `2` = 绑非环回却没给 key、拒绝启动，`3` = 额度全无，`4` = 指定的模型不存在。）

### 检查项（按输出顺序）

| id | 级别 | 查什么 | fail/warn 通常意味着 |
| --- | --- | --- | --- |
| `node` | fail | Node 是否 ≥ `20.18.1`（本包底线） | 低于底线：`AbortSignal.timeout` / `AbortSignal.any` 用不了 |
| `node-providers` | warn | Node 是否够得上各 provider **自己声明**的底线 | 三个订阅类是 `^22.19.0 \|\| >=24`、Kilo 是 `>=22`；不满足 → 这些行缺模型，**OpenCode 通道与额度兜底不受影响** |
| `platform` | ok | `platform/arch`、是否安卓、`os.homedir()` | 只作记录 |
| `dsh-home` | fail | `DSH_HOME` 下能不能**原子写**（真写一次临时文件再 rename） | 只读 / 磁盘满 / 权限问题 → 台账、面包屑、目录快照全写不了 |
| `tmpdir` | warn | `os.tmpdir()` 可写（安卓上 `/tmp` 常常不存在） | 会话 id 等临时文件退化 |
| `pkg:<spec>` ×5 | fail/warn | 五个 provider 的源码副本在不在、版本、是否满足该包自己的 Node 底线。解析顺序是**先查 `host/vendor/<目录>/`**，找不到才回退到 profile 的 `node_modules/<pkg>/` | 从安装副本里跑时缺包 = fail；从源码目录跑时缺包 = warn（属正常） |
| `node-sqlite` | warn | `node:sqlite` 能否 import | Qoder 行顶部静态 import 它，缺了那行加载失败 |
| `bridge-code-mode` | ok/warn | `dsh-opencode-bridge/lib/code-mode.js` 是否已改写（数 `renderToolsSdkPy` 与 `renderToolsSdk(` 出现次数）、有没有 `.dsh-backup` | 「未改写」本身是正常状态（宿主启动时兼容层会处理）；长期如此就看面包屑 |
| `breadcrumb` | ok/warn | `$DSH_HOME/.dsh-free-models-fix.json` 的 `reason` | `patched` / `nothing-to-fix` / `host-still-provides-export` / `cli-read-only` = ok；其它 = warn；文件不存在也 warn（宿主还没加载过兼容层） |
| `catalog` | fail | 抓一次免费模型目录（内含磁盘快照回退） | 只有「抓不到且无快照」才 fail；`--offline` 时为 warn |
| `quota` | warn | 读本机台账，算「现在可用 N/M」与最早恢复时间 | 只覆盖 **OpenCode** 的台账 |
| `listen` | fail | 能否在回环上临时监听（`serve` 的前提） | 端口 / 权限限制会让 `serve` 起不来 |
| `api-key` | ok | 只报 `DSH_FREE_MODELS_API_KEY` **是否设置** | **值绝不回显** |

人读输出末尾还有一块「通道可用性」，一行一个通道：`可用（<版本>）` / `已安装 <版本>，但本机环境不满足（该行不出模型）` / `未安装`；最后一行是「结论：无阻断问题，N 项提醒」。

### `--json` 的形状

```json
{
  "version": "0.2.6",
  "ok": true,
  "runtime": { "node": "24.22.3", "platform": "win32", "arch": "x64", "android": false, "home": "C:\\Users\\…\\.dsh" },
  "rows": [{ "id": "dsh-llm-kilo-gateway", "label": "Kilo 免费通道（免登录）", "installed": true, "version": "1.0.0", "usable": true, "lanes": 1, "floor": "22.0.0" }],
  "checks": [{ "id": "node", "level": "ok", "label": "Node 版本", "detail": "24.22.3（本包底线 20.18.1）" }]
}
```

- `version` 从**磁盘上的 `package.json` 现读**，代码里不写死；裁得太狠读不到时是 `"unknown"`（那时别拿它判断版本）。
- `ok` 等价于「没有任何 `level: "fail"`」；`warn` 不影响 `ok`，也不影响退出码。
- `rows[].usable = installed && 本机 Node 满足该包自己的 floor`；`rows[].lanes` 目前恒为 `1`（保留字段，未按区域展开）。
- `checks[].detail` 是人话，字段名稳定，可以直接 grep。

口径提醒：`catalog` / `quota` 两项只覆盖 **OpenCode 的目录与台账**；Kilo / WorkBuddy / Qoder / Cursor 有多少模型由各自插件在宿主里决定，`doctor` 只报「包在不在、版本、Node 够不够」。

## 每日自动签到

本包的 `free-workbuddy` 行带了 `regions.cn.pool.autoCheckin: true`，配合 `dsh-connect-workbuddy` 的签到实现，每天首次启动时自动替**账号池内**的账号签到：

- 签到是**幂等**的，重复调用不重复计、不消耗积分；当天已签过的账号会跳过（状态见 `$DSH_HOME/.workbuddy-auto-checkin.cn.json` 里的 `doneAccountIds`）。
- 生效前提有两层：区域必须是 `cn`（`autoCheckinRegions()` 只返回 `["cn"]`，国际版没有签到），且该区域的账号池**非空**。
- **账号池成员按设备记录，不能随包分发**：全新设备登录后要手动到 **设置 → WorkBuddy → 账号池** 点一次 **「全选」**，把已登录账号加入池子。漏了这一步不会报错，只是不会签到。
- 想让池子服务本机以外的客户端时才需要打开 `pool.enabled`；本包默认不下发它，避免在空池设备上触发 `poolServingOutside` 告警。

**Qoder 没有自动签到**：所选插件 `@yeeeck/dsh-connect-qoder` 全包没有 `autoCheckin`，只提供**手动签到**。它自己的卡片在本机渲染不出来（见上文第 4 条的槽位说明），所以本包集中页的 Qoder 面板里放了**「今日签到」**按钮，POST 到插件的 `/plugins/dsh-connect-qoder/checkin`。两个区域也不对等：

- **国内版（`qoder.cn`）**：登录后点一次「签到」即到账，裸 bearer 直接发。
- **国际版（`qoder.com`）**：上游按**设备风控身份**门控活动（桌面端的 umid / `Cosy-MachineToken`），缺它只回促销横幅、没有可领回合。**没装 Qoder 桌面端的新设备拿不到国际版签到**，国内版照常。
- **要「两个区域都自动签到」**就换成 `@dmh2002/dsh-connect-qoder`：它的自动签到开关与 WorkBuddy 同构（`regions.<region>.pool.autoCheckin: true`，`autoCheckinRegions()` 返回 `["cn","global"]`），代价是**只认 PAT**（在 Qoder 控制台建令牌后粘贴），不再是「一次浏览器登录」。`cordis.patch.yml` 里已把这一行写成注释备选，**两行只能二选一**——同时插会重复注册同一个 provider。**⚠️ 该包既不在本包 `dependencies` 里，也没有对应的 `host/vendor/` 副本**，必须先自己安装（`dsh plugin --profile <profile> add @dmh2002/dsh-connect-qoder`），否则照抄注释行会直接报 `ERR_MODULE_NOT_FOUND`。配置里的 `pat` 是占位符 `<YOUR_PAT>`（换成控制台创建令牌后拿到的真实值）；**凭据只写进 profile 配置——不要写进本包文件、不要提交或打包**。

1. 安装后打开 **设置 → 模型**，或在输入框的模型选择器里查找：
   - `OpenCode …` 开头的模型（免费档）；
   - `GLM / DeepSeek / Kimi …` 且名字后面带 **`x0.00`** 或限免徽标的 WorkBuddy 模型。
2. WorkBuddy 首次使用：**设置 → WorkBuddy**，在「账号」栏点**「扫码登录」**（国内版 tab）或**「网页登录」**（国际版 tab，那边是浏览器登录页、没有二维码）。按钮位于「更多设置」上方，点一下即生效、不经保存；弹窗会自动唤起默认浏览器，被拦截时弹窗内有链接与「重新打开页面」兜底。授权完成后回到 DSH，该区域那组模型出现。浏览器登录得到的凭据落在 `$DSH_HOME/workbuddy-vault/<region>/<accountId>.json`，不用装 WorkBuddy 桌面端，token 到期自动续。

   > **注意**：如果你这台机器装过并登录过 WorkBuddy / CodeBuddy 桌面端，插件会**额外**扫描它的登录文件（Windows 上是 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\Tencent-Cloud.coding-copilot.info`），命中就自动接管该账号——**这条路径不经过 `DSH_HOME`，改 `DSH_HOME` 也屏蔽不掉**。实测后果：把 `DSH_HOME` 指到一个全新空目录，插件仍会从桌面端文件读到账号，并在新 `DSH_HOME` 里刷新出一份新凭据。所以「全新 `DSH_HOME`」并不等于「零凭据」；要在本机模拟干净环境，必须连同该桌面端 auth 文件一起移开。
3. 只挑 **`x0.00`** 或带「限免 / 夜间免费」徽标的模型，就不会产生积分消耗。
4. **Qoder 首次使用**：打开 **设置 → 免费模型**（本包的集中页），最上面的 **「Qoder 面板（直连插件路由）」** 里点**「浏览器登录」**——面板会给出**「打开授权页」**链接，在浏览器里确认后该区域那组模型出现；凭据落在 `$DSH_HOME/.qoder-auth.<region>.json`。区域状态（`qoder-cn` / `qoder` 是否已登录、凭据来源）和**「今日签到」**按钮也在同一个面板里。

   > **为什么不是「插件管理」页 → Qoder 卡片**：设置导航里确实有一项 **「插件管理」**（`dsh-client-ui-plugin-manager` 注册的 `settings.section`，`id: 'plugins'`、`order: 15`、`label: t('settingsEntry')`，中文文案就是「插件管理」——见其 `src/client/locales.ts:11`），点它是**跳到插件面板**（`ctx.layout.selectPanel('plugins')`），不是往设置里塞一个整页。
   >
   > 而 Qoder 插件的设置卡片注册在一个 **本机 DSH 里根本没有声明的槽位** 上：`settings.plugin.item`（其 `lib/client.js:4058` 附近 `registerCard("settings.plugin.item", "qoder")`）。全库对该槽位只有一句注释提及（`dsh-client-ui-settings-models/src/client/slot-contract.ts:11` "the namespace follows `settings.plugin.item`"），**没有任何 `registerFactory` 声明它**。插件面板实际渲染的是 `plugins.item`（Kilo 那一类用的就是它，见 `dsh-llm-kilo-gateway/lib/client.js:1350` 的 `mount("plugins.item", …)`）。槽位没有宿主 → 那张卡片永远不渲染。**这才是「从来没见过 Qoder 界面」的原因，不是登录失败。**（其 `lib/client.js:3937-3943` 的注释也记了同一件事的另一半：原先包着它的 `settingsScope` 服务已经不存在，注入只剩 `["slots","locale"]`。）
   >
   > 但它的**宿主路由是无条件挂载的**：`lib/index.js:10854` 用 `ctx.inject(['webServer'], …)` 把 `/plugins/dsh-connect-qoder/*` 挂上去，与设置页在不在无关（本机实测这些路由都活着）。所以本包的集中页直接同源调用它们：`status`（激活/区域/凭据来源）、`models`（模型清单）、`account`、`usage`、`checkin`、`device-login/start|poll`。

   > 本机已装并登录过 Qoder 桌面端时（`~/.qoder/credentials`、`~/.qoder-cn/credentials`，AES-256-GCM 封装）插件直接接管，登录这步可跳过。国内版与国际版各自独立登录、独立计费。
5. **Cursor 首次使用**：**设置 → Cursor** 点登录，默认浏览器完成 PKCE 授权（浏览器一轮，之后 token 约 2 个月有效、到期再点一次）。登录完成后模型清单由 `GetUsableModels` 下发，**免费档通常只有 Cursor 自有模型**（具体型号与变体随上游目录变动，本包不预设也不写死；以你账号里实际看到的为准），第三方模型（Claude / GPT / Gemini）在免费档一般不可用。

## 免费模型清单（随上游变化）

**Kilo（2026-11-24 实测，目录 469 条里 14 条免费）**：插件读 `https://api.kilo.ai/api/gateway/models`（GET，免鉴权），只保留 `isFree === true`；**判免费以 `isFree` 为准**，`pricing` 全 0 但 `isFree: false` 的（多为媒体类）一律丢掉。每天刷新一次（`refreshIntervalMs: 86400000`）。这 14 条是：`kilo-auto/free`（Kilo 自己的自动路由，在 5 个免费模型间轮转）、`inclusionai/ling-3.2-flash:free`、`baidu/ernie-5.5-flash-preview:free`、`liquid/lfm-3-1.7b:free`、`particle-ai/particle-1:free`、`recursive/flint-v1.0:free`、`dots-studio/dots-3-note-preview:free`、`nvidia/nemotron-3.5-super-vl:free`、`nvidia/nemotron-3.5-lightning:free`、`nvidia/nemotron-3-ultra-550b-a55b:free`、`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`、`reflection/beam-free`、`stealth/glyph-cluster`、`openrouter/free`。**其中今天有、明天可能少几个**（官方文档自己举的 `minimax/minimax-m2.1:free`、`z-ai/glm-5:free` 已不在免费池里），属正常现象；目录状态落在 `$DSH_HOME/plugins/kilo-gateway/model-state.json`，可看「上次什么时候拉到的」。上下文/输出上限/工具支持都从上游读，不硬编码。

**OpenCode（官方价格全为 0 的聊天模型）**：桥读官方客户端同一份目录 `https://models.opencode.ai/api.json`，从 `data.opencode.models` 里筛 `cost.input === 0 && cost.output === 0`，`status: "deprecated"` 默认剔除（目录里另有约 44 个已下架的免费项，被这一条挡掉）。每 5 分钟刷新一次，失败后 60 秒重试并继续沿用上一次快照。实测当前 10 个可用项：`deepseek-v4.1-flash-free`、`mimo-v2.6-flash-free`、`nemotron-3.5-lightning-free`、`nemotron-3.5-super-vl-free`、`big-pickle`、`tidepool-alpha-free`、`iceman-free`、`beam-free`、`flint-40b-free`、`hy4-flash-free`；名单随上游上下架浮动，不要当固定清单。目录只保存在内存、**不落盘**（**指桥自身**：它不做磁盘快照；本包 CLI 的 `models` / `serve` 另有 `$DSH_HOME/.dsh-free-models-catalog.json` 磁盘回退，见「命令行」一节——两者互不矛盾）：全新设备首次启动若访问不到 `models.opencode.ai`，这一组会暂时为空，网络恢复后自动填回（不需重装或重启）。三个高级项可调：`includeDeprecated`（把已下架的也显示出来）、`extraModels`（补上目录里没有的模型 id）、`modelRefreshIntervalMs`（刷新间隔，下限 60 秒）。

**WorkBuddy**：倍率由上游目录下发，插件不写死也不猜，模型名后面直接显示实时倍率。实测 `x0.00` 的有 `deepseek-v4.1-flash`、`hy3`、`step-5-preview`；注意同名的 `deepseek-v4.1-flash-sg` 是 `x0.03` 付费版，只能靠名字后的倍率后缀区分。活动时段显示的是折后价（「夜间折扣」开着时同一行会变成 `x0.06`，活动结束自动回原价，不需要重启），所以以当时屏幕上显示的 `x0.00` 为准。

**Qoder（国内 / 国际）**：模型表实时拉上游 `/algo/api/v2/model/list`，插件不写死。**判免费只能看 `price_factor === 0`**：上游的 `is_free` 字段不可信（0.5 折促销也标 `true`），`price_factor` 是折后价、`before_promotion_price_factor` 才是原价。额度用尽时上游回 HTTP 403 `{"code":"110","Billing daily count exceeded"}`；队列繁忙是另一码 `10605`，两者语义完全不同，别混。Qoder 的「免费」是**签到领 Credits + 错峰折扣**，不是零成本。

**Cursor**：清单由 `GetUsableModels` 动态下发，插件不预设、也不做 plan 过滤，免费账号看到什么就是什么。免费档**通常只有 Cursor 自有模型**（具体型号与变体由上游目录决定、会变，本包不写死；以实际下发的清单为准），第三方模型（Claude / GPT / Gemini）免费档一般不可用——这是 Cursor 现行政策，不是插件 bug。额度用尽时是 HTTP 429 + `resource_exhausted`，错误体里 `debug.details.title/detail` 会给人话原因。**注意兜底风险**：若 `GetUsableModels` 失败，插件会退到内置模型表，那份清单里是 `claude / gpt / gemini` 之类免费档调不通的 id，点了必然报错。

## 验证

### 先跑自检

装完先跑 `dsh-free-models doctor`（或没有系统 node 时用 `dsh plugin --profile <profile> exec dsh-free-models doctor`，让 CLI 在 DSH 自带运行时里执行）：它会把 Node 底线、五个 provider 源码副本是否就位、`node:sqlite`、兼容改写现状、面包屑、目录、台账、回环监听一次列清，`[FAIL]` 项就是必须修的东西。后面这些实测只是「通路真的能打穿上游」，不是替代。

### 端到端一次匿名调用

想确认 OpenCode 通道真的可用，可以在一套隔离环境里跑一句（全新 `DSH_HOME`、只装本包，OpenCode 这条路不需要任何凭据）：

```sh
# Windows PowerShell
$env:DSH_HOME = "D:\tmp\dsh-verify"
dsh headless --help                                   # 从内置模板生成 headless profile
dsh plugin --profile headless add file:<...>/dsh-free-models-<版本>.tgz
# 在 profile 的用户层把默认模型指向免费档
#   - id: agent-default-model
#     config: { provider: opencode-bridge, model: deepseek-v4.1-flash-free }
dsh --profile headless "只回答四个字：免费可用"
```

实测结果：全新 `DSH_HOME` + 一个 tarball，5.9 秒返回「免费可用」，日志里 `[proxy] egress attempt … "egress":"direct (this machine)","status":200`，请求形态是 `authPublic: true`、`urlCredentials: false`——全程没有凭据参与。这条命令同时验证了依赖解析、插件挂载与上游匿名调用三件事。

⚠️ **这条命令证明的是 OpenCode 通道**，不要用它去找 WorkBuddy 的证据：如上所述，若本机装过 WorkBuddy / CodeBuddy 桌面端，插件会绕过 `DSH_HOME` 从桌面端 auth 文件接管账号，于是这个“干净”目录里也会凭空出现 `workbuddy-vault/`。想连 WorkBuddy 一起验零凭据，得先把 `%LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\` 下的登录文件移开。

零登录的 **Kilo** 用同一条路子验，只改默认模型：

```sh
# 在 profile 的用户层把默认模型指向 Kilo
#   - id: agent-default-model
#     config: { provider: kilo, model: kilo-auto/free }
dsh --profile headless "只回答四个字：免费可用"
```

区别在于：Kilo 只有**宿主内**这一条路，`dsh-free-models ask` / `serve` 走不通（CLI 只复刻 OpenCode 的匿名协议）；也正因为不需要任何凭据，这句跑通就同时证明了「Kilo 行挂上了 + 上游目录拉到了 + 200 次/小时那一档还能用」。

WorkBuddy 通道不需要打开 GUI 就能核对，两条只读命令：

```sh
dsh plugin --profile <profile> exec dsh-connect-workbuddy status   # 各区域登录态、积分、宿主 bundle 是否在跑
dsh plugin --profile <profile> exec dsh-connect-workbuddy doctor   # 凭据路径、目录模型数、失败原因分级
```

`status` 会报出每个区域「已登录为谁 / token 何时到期（到期自动续）/ 还剩多少积分」，以及宿主里的 bundle 进程号；`doctor` 额外给出本机凭据的五个分级原因（不存在 / 读不了 / 没有可用 token / 字段已加密且拿不到密钥 / 属于另一个地区）与静态回退目录里各区域的模型数量。另有一条 `logout` 会删掉插件自己的凭据副本（桌面 App 的登录不受影响）。

## 常见问题

- **`FreeUsageLimitError`（429）不代表安装失败。** 上游的配额检查排在身份检查之前，任何请求（包括完全对齐的请求）都会拿到同样的 429。额度是**按模型分桶**、到下一个 UTC 零点（北京时间 08:00）重置，所以某个模型 429 时**换一个模型通常还能用**；注意这**不是**按出口 IP 计量——同一出口、同一台机器上 `hy4-flash-free` 就在其它 8 个模型全部 429 的同一分钟里返回过 200（早期文档写成「按出口 IP 计算」是错误归纳，已更正）。`proxies` 只解决连通性与链路问题，**不会**「换个 IP 就多一份额度」。工具名或工具 schema 形态不合规时也可能回同一个 429——这部分插件已自行规范化。
- **`FreeTierError`（403）** 表示身份形态被上游拒绝，通常意味着上游改了客户端特征，需要等插件更新，重装本包无效。
- **WorkBuddy 目录没有“只看免费”过滤。** 卡片会显示全量模型（含付费倍率），请按名字后的 `x0.00` 或「限免 / 夜间免费 / Free now」徽标挑选。
- **WorkBuddy 设置卡片整块空白、`/plugins/dsh-connect-workbuddy/*` 全部 403 `{"error":"host-not-trusted"}`**：这不是登录问题（DSH 自己的页面和设置都正常）。原因是用对外域名或反代地址打开了 DSH，而插件只信任本机 Host。最简单的解法是**用 `127.0.0.1` 打开页面**；确实要走反代则把那个域名加进插件的 `trustedHosts`。重新登录 WorkBuddy 修不了它。
- **OpenCode 那组模型一个都不出现。** 先看 `$DSH_HOME/.dsh-free-models-fix.json`：`reason` 是 `patched` 说明宿主缺 `renderToolsSdkPy`，兼容层刚把 bridge 修好（若同时有 `"speculative": true`，则是探测不到 PTC 导出、按已知变化尽力改写的结果）——**先刷新一次页面，仍无效再重启一次 DSH**，模型就出来了；`reason` 是 `host-still-provides-export` 说明宿主不需要修，问题在别处。若该文件不存在或 `reason` 为 `bridge-not-found` / `unreadable` / `rewrite-failed` / `probe-unavailable` / `ptc-api-unknown` / `error`，说明兼容层没能安全判定（`probe-unavailable` 只在独立 CLI 进程里出现，宿主内会转成 `patched` + `speculative`；`cli-read-only` 表示该进程探测到需要改写但按只读约定没动手，显式跑 `fix` 才会真正写文件；`ptc-api-unknown` 是刻意不碰文件；`unreadable` / `error` 分别是读不了目标文件与判定过程抛错，`error` 字段里带原始错误信息），把文件内容贴进 issue。其次看网络：模型列表来自 `models.opencode.ai`，抓不到时这组就是空的（这里说的是 **GUI 里桥提供的那组**：桥只在内存里存目录、不落盘，没有本地兜底名单；本包 CLI 的 `models` / `serve` 另有磁盘快照回退，不在此列），恢复后自动填回、不需要重装。若网络正常仍为空，看桥的日志 `$DSH_HOME/logs/dsh-opencode-bridge/dsh-opencode-bridge.log`；注意日志级别默认是 `warn`，**成功的刷新（`[catalog] ready`，INFO）默认根本不落盘**，所以“文件里只有失败行或干脆没有新行”都是正常的，只有 `[catalog] refresh failed; keeping cached models` 这类 WARN 才会出现。想看到成功行，先把「设置 → OpenCode Bridge」的日志级别改成 `info` 或 `debug`。另注意已下架（`deprecated`）的免费项默认不显示，属正常现象。
- **Qoder 那组模型不出现。** 先确认是否登录过该区域（未登录区域不列模型，这是设计）；其次看插件行是否真的激活过——`@yeeeck/dsh-connect-qoder` 顶部静态 `import { DatabaseSync } from "node:sqlite"`，**Node < 22.5 或编译时关掉 SQLite 的运行时会让整行 import 失败**，表现就是「行挂了但一个模型也没有」，且不会给你明显报错。用 `node -e "require('node:sqlite')"` 自检一次即可排除。再次是插件名必须**逐字带 scope**（`@yeeeck/dsh-connect-qoder`），拼错或写成 bare 名时客户端 bundle 会**无错误无日志地丢弃该行**。
- **Cursor 那组模型不出现。** 未登录时为空（正常）；登录窗口只有约 2–3 分钟（150 次轮询），错过了要重新点。若曾经能用后来变了，多半是 Cursor 换了端点或客户端版本头——插件把这个版本号写死在代码里，属上游漂移，重装本包无效。
- **Kilo 那组模型报 429 / 忽然少了几个。** 429 是 Kilo 的**按出口 IP、200 次/小时**限制，所有 Kilo 免费模型共用一个桶，匿名和填了手动 Key 也是同一个桶；官方没写明窗口是滑动还是整点重置，**这一点查不到**，等一会儿再试即可，不要当成装坏了。名单变少是正常的：插件只留 `isFree === true`，上游随时上下架（官方文档自己举的 `minimax/minimax-m2.1:free`、`z-ai/glm-5:free` 已不在免费池），以选择器里实际出现的为准。另外**别把 Kilo 当稳定的生产通道**：免费模型的提示词可能被记录并用于训练（14 项 `mayTrainOnYourPrompts` 实测全为 `true`）。
- **兜底（`free-fallback`）没有生效。** 按顺序排除：① 失败码不在 `FREE_USAGE_LIMIT` / `FREE_TIER_GATE` / `QUOTA_EXCEEDED` / `QUOTA_EXHAUSTED` 里（`AUTH`、上下文超限、本地错误、上游 5xx、`RATE_LIMIT` 都不切）；② 已经吐出过正文 chunk 了（设计上绝不切换，避免串味与重复调用工具）；③ `options.provider` 不在 `from` 列表里（默认只有 `opencode-bridge`）；④ 调用目的是 `compaction` / `summarize` / `title` / `memory`（内部调用不放行）；⑤ `enabled: false` 或 `targets` 为空；⑥ 目标 provider 不可用——日志里会有 `目标通道 X 不可用: …` 一行，然后继续试下一个；⑦ 全部目标都额度不足——日志 `目标通道 X 同样额度不足，继续下一个`，最终交回**最初**的错误。真正切换时必定有一行 `[free-fallback] 已从 <原 provider> 切到 <目标 provider>/<目标 model>（失败码）`，没有这行就是没切。
- **连不上 / 超时**：先排除企业代理拦截；OpenCode 通道支持 `proxies` 配置，WorkBuddy 通道依赖本机浏览器完成登录。

## 边界与风险

- 五条通道都是**非官方接入**，上游随时可能收紧（OpenCode 的匿名额度**按模型分桶、每日**重置；**Kilo 的 200 次/小时按出口 IP**、提示词可能被用于训练；WorkBuddy 已开始对非官方客户端做渠道校验；Qoder 有设备风控与 COSY 签名；Cursor 的推理端点已从旧的 `StreamUnifiedChatWithTools` 迁到 `agent.v1.AgentService/Run`，会随客户端版本漂移）。
- **免费额度是“每日”而不是“一次性”**：当天用尽后要等北京时间 08:00（UTC 零点）重置；`models` 与 `/v1/models` 会如实标出恢复时间，这不是故障。**换模型**是正当且有效的续命方式，「换 IP」不是——额度按模型分桶，不按出口 IP 计量。
- **额度兜底不是免额度手段**：`free-fallback` 只在「还没输出任何内容 + 额度类失败」时把请求改投下一条**你已配置**的通道，不改请求、不换出口 IP、不改登录态、也不绕过任何配额；目标通道同样有各自的额度，全部失败时如实交回原错误。
- `ask` / `serve` 走的是**同一个匿名免费通道**，和 GUI 里的 `OpenCode …` 模型共享**同一个按模型划分的额度桶**（同一个模型 id 在 CLI 与 GUI 里吃的是同一份额度，换成别的模型则是另一份）。每一次**成功补全**都会从额度里扣一次（被 429 拒绝的请求不算消耗）；`ask` 本身不会“预热”或“探测”。Kilo 不在此列：CLI 只复刻 OpenCode 的匿名协议。
- 可能影响账号状态：WorkBuddy 侧存在账号被限制的风险，请自行评估；Qoder 的签到/折扣与 Cursor 的免费额度同样受上游风控约束。官方客户端始终是最安全的选择。
- 本 bundle 不含遥测，也不把凭据发给第三方。凭据由各自插件保管在本机：OpenCode 通道不使用任何凭据；WorkBuddy 凭据写在 `$DSH_HOME/workbuddy-vault/`，Qoder 写在 `$DSH_HOME/.qoder-auth.<region>.json`，Cursor 由该插件自己保管在 `$DSH_HOME` 下。初始来源可能是你自己的浏览器登录，也可能是本机对应桌面端已有的登录文件（WorkBuddy / CodeBuddy 按 `%LOCALAPPDATA%` / `os.homedir()`、Qoder 按 `~/.qoder*` 定位，**不受 `DSH_HOME` 控制**）。
- 免费模型列表、倍率与限免活动**全部来自上游**，本包既不写死也不预测（OpenCode 桥只在内存里保留最近一次目录快照，用于短暂断网期间继续显示）。

## 可移植性（Linux / Android）

> **口径先说清**：以下是**静态审计**结论——逐个扫各包 `package.json` 的 `os` / `cpu` / 原生二进制 / 安装脚本、源码里的平台分支与 `child_process` 调用、`node:` 内置模块用法。**没有在真机 Linux / 安卓上逐项跑通**。能确认的是「代码里有没有无条件阻断」；至于「上游在你这张网络下返不返 403」「你那个 Node 构建带不带 `node:sqlite`」，只能实机验证。

### 结论

审计覆盖 12 项，结果是 **0 条无条件阻断**、**2 条条件性阻断**（B-1 / B-2）、其余是「能跑但降级」（D-1 … D-12）。

这里要把「零依赖」说清楚，0.5.0 之后它只对**本包自有的那四个文件**成立：

- 本包自有代码（`host/fix-code-mode.js`、`host/free-api.js`、`host/free-fallback.js`、`host/opencode-bridge-entry.js`）只依赖 `node:` 内置模块，无原生模块、无安装脚本、无 `powershell` / `reg` 依赖。
- `host/vendor/` 里的第三方源码**有自己的依赖**，不能算进「零依赖」：`dsh-opencode-bridge` 自带 `node_modules/`（`zod`、`socks`、`undici`，以及 `socks` 的 `ip-address` / `smart-buffer`）并随包分发；其余几家依赖的 `@earendil-works/pi-ai`、`react`、`react-dom`、`@deepseek-ai/*` 由宿主提供；`@yeeeck/dsh-connect-qoder` 还依赖运行时的 `node:sqlite`。
- `host/opencode-bridge-entry.js` 现已不再被任何 patch 行引用（保留仅为兼容旧配置），所以它也不参与运行时。

### 两条条件性阻断

| 编号 | 条件 | 表现 | 规避 |
| --- | --- | --- | --- |
| **B-1** | 运行时缺 `node:sqlite`（Node < 22.5，或构建时关掉 SQLite） | `@yeeeck/dsh-connect-qoder` 的 `lib/index.js` 顶层静态 `import … from "node:sqlite"` 失败 → **整行不加载**，Qoder 一个模型都不出现，且不一定有显眼报错 | 换带 SQLite 的 Node（Termux 官方包默认启用）；`doctor` 的 `node-sqlite`、`pkg:@yeeeck/dsh-connect-qoder` 两项会直接指出来 |
| **B-2** | 安装目录只读（打进 `.asar` / 只读分区 / 只读的 `node_modules`，或 `host/vendor/` 只读） | 兼容层无法就地改写 `host/vendor/dsh-opencode-bridge/lib/code-mode.js`，面包屑多半落在 `rewrite-failed`；从 CLI 侧看则是 `cli-read-only`（探测到该改、按只读约定没动手）。注意当前宿主仍导出 `renderToolsSdkPy`，正常情况下判定是 `host-still-provides-export`、完全不写文件，这条阻断要等宿主真的移除该导出才可能触发 | 把包装到可写的目录后重启 DSH；这种情况下 **OpenCode 那行可能没有模型**，其余通道与额度兜底不受影响 |

### 逐项降级

| 编号 | 通道 | 降级表现 |
| --- | --- | --- |
| D-1 | OpenCode | 缺 `@wreq-js/binding-linux-*` 时，Bun 形状的 TLS 传输退回普通 `fetch`（只告警、不抛错）；普通 `fetch` 的 TLS 指纹**可能**被上游 403 |
| D-2 | WorkBuddy | 桌面端加密凭据读不出（解密要 spawn Windows 上的桌面 App）；可用路径是扫码登录、`WORKBUDDY_AUTH_FILE` 或明文凭据文件 |
| D-3 | WorkBuddy | 目录 ACL 加固在非 Windows 整体跳过（不报错） |
| D-4 | WorkBuddy | Turing「真实值设备档」缺失，行为按默认设备处理 |
| D-5 | WorkBuddy | `ps -o lstart=` 在 Android toybox 上可能不存在 → 启动时间探测失败，不影响登录 |
| D-6 | Qoder | DPAPI 解锁被平台门控 → 读不到桌面端凭据（只记失败、不抛错）；机器指纹为空 |
| D-7 | Cursor | 无 `xdg-open` 时 `externalOpened: false`，`authUrl` 照常返回——自己点弹窗里的链接即可 |
| D-8/D-9 | 本包自有代码 | 写状态文件的路径上未统一做 `fsync` / `chmod`；在 f2fs 一类文件系统上「断电后 rename 是否持久」**未验证**（原子替换本身有，见 `probeAtomicWrite`） |
| D-10 | 本包自有代码 | `os.tmpdir()` 在安卓上不一定存在；`doctor` 会真写一次探测，`fix-code-mode.js` 与 CLI 写临时文件时都有回退 |
| D-11 | 本包自有代码 | `git` 缺失时哈希退化为目录遍历（仅影响「判定是否需要改写」的启发式，不影响结论正确性） |
| D-12 | 全局 | 安卓沙箱里 `DSH_HOME=''` 会让本包与上游插件对 home 的判断**不一致**（一个照空串用、一个退回 `~/.dsh`） |

### 安卓上要留意的四件事

- **别把 `DSH_HOME` 指到外部存储**（`/sdcard` 之类）：那是 FUSE，**权限位被忽略**（`chmod 0600` 等于没做），凭据与台账的实际保护会退化。放应用私有目录。
- **`DSH_HOME` 显式设、且别设成空串**：即上面的 D-12，设成真实路径最稳。
- **`os.tmpdir()` 不一定存在**：`doctor` 的 `tmpdir` 项会真写一次探测（warn 级）。
- **安装目录只读时**（即 B-2）：兼容层没法就地改写 `host/vendor/` 下的副本，`doctor` 的 `bridge-code-mode` 会显示「未改写」并提示看面包屑；OpenCode 那行可能没模型，其余通道与兜底不受影响。

### 没有系统 node 也能自检

用 DSH 自带运行时执行 CLI，看到的环境与宿主一致：

```sh
dsh plugin --profile <profile> exec dsh-free-models doctor
```

### Node 底线（容易记错的那几个）

| 对象 | 声明 | 说明 |
| --- | --- | --- |
| 本 bundle | `>=20.18.1` | 真实下限来自 `AbortSignal.timeout` / `AbortSignal.any` |
| `dsh-opencode-bridge` | `>=20.18.1` | 与本包一致 |
| WorkBuddy / Qoder / Cursor 三个 provider | `^22.19.0 \|\| >=24.0.0` | **23.x 被排除**；这三个包自己声明的，不是本包的 |
| `dsh-llm-kilo-gateway` | `>=22` | 只用到全局 `fetch` |
| 宿主里跑 | 用宿主自带的 Electron 内置 Node（本机实测 24.22.3） | 所以「系统 node 版本低」通常不影响 GUI 内使用 |
| 用系统 node 跑 CLI | 受上面的底线约束 | 本包没有 `engine-strict`，npm 只警告不拦截；`node:sqlite` 需要 Node ≥ 22.5 |

### 口径

再强调一次：以上是**静态审计**结论，**没有真机逐项验证**。安卓上的 Node 构建参数、你的出口网络是否被上游 403、某个 ROM 上 `xdg-open` / `ps -o lstart=` 是否存在，都以实机为准；遇到问题先跑 `doctor`。

## 0.2.8：集中设置页、限流兜底与 Qoder 入口定位

### 为什么 Qoder 的两个区域「没看到」

Qoder 插件（`0.8.0`）**没有注册 `settings.section`**：它的设置卡片通过 `plugins.bundle.config` / `plugins.row.config` 挂到「插件」页的 bundle 详情页里，国内版 `qoder-cn` / 国际版 `qoder` 两个区域 tab（`lib/client.js:1790-1820`）也只在那个卡片内渲染。所以在「设置 → 模型」或左侧设置导航里是找不到它们的，这与登录态、`enabledRegions` 配置都无关。

实测证据（活宿主 `cordis_inspect`）：

- `Config.listConfigs(name='@yeeeck/dsh-connect-qoder')` → `free-qoder` 状态 `schema`，host 行正常。
- `Slots.listSubTree(root='plugins.bundle.config')` → Qoder 的两条 occupant（裸名与 scoped 名各一条）`active: true`。
- `C:\Users\lenovo\.qoder\credentials` 有近期写入，登录态存在。
- `enabledRegions` 的判定是「只有显式 `false` 才关」（`lib/index.js:394-399`），键名必须是 **region id**（`qoder-cn` / `qoder`）。0.2.8 的 patch 里写成 `cn` / `global`——不会报错，但永远匹配不上（`Object.hasOwn(map, regionId)` 为假 → 默认 true），于是「我明明配了」的错觉。0.2.9 起已改成真实 id。

Qoder 还额外注册了一个 legacy 槽位 `settings.plugin.item`，但当前宿主（0.2.3-alpha.2）的槽位树里只有 `plugins.item`，那条注册是空操作——这也是旧文档里「设置 → Qoder」说法的来源。

本包的集中设置页会在 Qoder 卡片上给出「在插件页打开 Qoder 详情」的入口，用户不必再猜卡片藏在哪。

### 集中设置页（client.js + host/central.js）

新增一条**裸包名** patch 行（`id: free-models-page`, `name: dsh-free-models`）：

- 路径式行（`dsh-free-models/host/*.js`）不会被 `dsh-client-modules` 当成 client 行（`locatePkgJson()` 对含 `/` 的 specifier 返回 `undefined`）；只有裸名行能激活 `exports["."]`（宿主半身 `host/central.js`）并被发现 `exports["./client"]`（浏览器脚本 `client.js`）。
- 同一个裸包名**只能有一条活跃行**：两条会触发 `client-modules: package X resolves from multiple active Loader sources`，导致整个 Web 客户端启动失败。`.verify/patch-check.mjs` 在发版前检查这一点。
- `host/central.js` 只导出一个顶层 `.volatile()` 布尔 `Config.centralPage`（默认 true）——只有顶层 volatile 字段会同步给浏览器。客户端**不导出 Config**。
- `client.js` 注册一个 `settings.section`（id `free-models`, order 25），五个厂商各一张卡片，只读 Remote：`llm.listProviders()` / `llm.listConfigurableProviders()` / `settings.describe()` / `llm.discoverModels(ns, {provider})`。任何一项失败都只在卡片里降级显示，不会白屏。Kilo / Qoder / Cursor 没有注册 `registerModelDiscovery`，`discoverModels` 抛 `NO_DISCOVERY` 属预期，显示「该厂商不提供发现接口」。
- `centralPage: false` 只把页面内容换成关闭态（留开关 + 一句说明），不注销槽位（避免重复声明守卫报错），而且**无法隐藏其他厂商自带的设置页**——宿主 `ui-settings-general` 全量枚举 `settings.section`，没有过滤钩子。
- **页面内开关（0.2.10 起）**：这条配置只是**默认值**。`client.js` 在页面顶部渲染一个复选框（`id="dsh-free-models-central-switch"`，无 `useId` 依赖，只用 `react`），勾选状态优先取 `localStorage['dsh-free-models.centralPage']`（`'true'`/`'false'`，其它值当没存过），没有覆盖才回落到 `centralPage`。点击时：新状态与默认值相同就 `removeItem`（清除覆盖、重新跟随配置），否则 `setItem`。读写全部包在 try/catch 里，`localStorage` 抛错或整个不存在时页面照常渲染。
  - 为什么不做成宿主 Config 的表单：`plugins.row.config` 槽（行详情页的表单位）**只有第三方自己注册**才会出现，`ui-plugin-manager` 不会为带 Config 的行自动生成表单；要用它就得依赖 `@deepseek-ai/dsh-client-ui-primitives` 的 `SettingsFormModel` + `SettingsFormScope`，会给本包引入新依赖。页面内开关零新依赖、即时生效，且关掉后开关仍在页面上（不会把自己锁死）。
- **没有注册 `@deepseek-ai/dsh-client-ui-primitives` 兼容 shim**：该模块并非缺失，而是被静态链接进 `dsh-web-frontend` 的 shell bundle（`index-7WXiAg4N.js` 中 `HV()` 的 `staticModules` 表），且 `system.ts:161-171` 对重复 id 会抛 `duplicate factory registration`。如果再注册同名 shim，会在浏览器脚本执行期抛错、连带集中页一起消失，还会破坏同样依赖它的 dockkit。`dsh-client-ui-slots` 等「看起来不在包目录里」的模块也是同一机制。

### 限流触发换模型（free-fallback.js）

0.2.8 把兜底判定从「只认额度码」扩展为「额度 + 限流」，主要变化：

| 项目 | 0.2.7 | 0.2.8 |
| --- | --- | --- |
| 额度码 | 含两个宿主里根本不存在的 `QUOTA_EXCEEDED` / `QUOTA_EXHAUSTED` | 用真实码 `QUOTA` / `ACCOUNT_QUOTA`，历史名仅作兼容别名 |
| 限流 | `RATE_LIMIT` 不切换 | `RATE_LIMIT` / `EGRESS_COOLING` / `HTTP 429` 都切换，可跨厂商轮换 |
| 错误形态 | 只检查 `error.code` | 同时检查 `error.code` 与 `error.failure.code`，识别 `status === 429`、`providerRetryAfterMs` |
| 文本兜底 | 无 | 仅当**没有 HTTP status** 且 code 未分类时，narrow 匹配 `429` / `too many requests` / `rate.?limit`；`AUTH` / `CONTEXT_WINDOW_EXCEEDED` 等 veto 码优先，不会被消息里的 429 骗到 |
| 重入保护 | 无（`prepared.stream()` 会重进 `llm/stream` 瀑布，目标失败时会递归轮换） | 转发前以生效后的 `provider\0model` 登记 guard，内层监听命中即放行，流结束/失败时清除 |
| 内容判定 | 只认 `text-delta` / `reasoning-delta` / `tool-call-delta` | 增加 `block-start`（内容块开头出现后绝不切换） |

目标列表仍是 `config.targets` 里显式声明的通道，默认 OpenCode → Kilo；跨厂商轮换只要在列表里多加一条（例如 workbuddy）即可。测试覆盖见 `.verify/fallback/run-fallback.mjs`（82 项断言，含 M1–M6 的限流/veto/跨厂商/重入场景）。

### 发版自检

`.verify/run-all.mjs` 现在包含 13 个步骤：patch 结构自检（含 **9 条功能锚点**）→ 兼容层 7 次运行 → 桥单测 → Kilo 单测 → 集中设置页渲染 → 已安装 profile 的浏览器半身注册名 → **已安装树 vs 源码树（逐字节）** → **客户端模块注册（加载器/兜底/重试）** → doctor 自检 → 额度/限流兜底 → **All Auto** → **额度记账重置（reset）** → **移植性（无 Windows 假设）**；再加 `--pack` 会多跑一个 tarball 结构检查（共 14 步）。缺 profile 的步骤会打 `SKIP`（不算失败）。全部打印 `ALL VERIFY PASS` 才发版。

## 0.3.0：All Auto（跨厂商自动轮换）

### 问题：装完五家之后，模型选择器变成了一个新负担

免费额度是**分桶**的：OpenCode 按模型、Kilo 按出口 IP、WorkBuddy 按积分倍率。于是"今天用哪个"变成每天都要重做一遍的选择题——撞上一个空桶，就得手动换一个模型重问。`free-fallback` 已经在"一个字都没吐"时替你救场，但它是**兜底**：服务的是你没主动选它的那些请求，而且目标列表是写死在配置里的两三条。

用户真正想要的是一句话：**选一个，剩下的自动来。** 这就是 `all-auto`。

### 为什么做成一个真 provider，而不是在 `free-fallback` 里加轮换

模型选择器只能选 `provider + model`（`agent-default-model` 也是这两个字段）。要让「All Auto」能被选中、能被设为默认模型，它就必须是注册进 `llm` 服务的适配器。这里还有一条更硬的理由：**候选池是动态的**——取决于此刻哪些通道登录了、各通道当前下发哪些模型。`llm/stream` 的监听器只看得见"这一次请求"，看不见"可选集合"，也拿不到 `listModels`；只有适配器能让宿主把候选告诉选择器。

于是适配器契约里有三个必须绕开的坑（读 `@deepseek-ai/dsh-llm` 源码确认的）：

| 契约 | 默认行为 | 不处理会怎样 |
| --- | --- | --- |
| `listModels(provider)` | 返回 `[]` | **空数组会让宿主在激活时直接丢弃这个 provider**——选择器里根本不会出现 All Auto。所以它必须返回恰好一个条目（`all-auto` / `All Auto`）。 |
| `resolveModel(provider, model)` | `{provider, id, model}` | 目录构建（`buildModelCatalog`）会对**每个模型**调它一次。在这里刷新候选池 = 一次目录枚举触发 N 次网络刷新。所以它只读缓存，缓存为空时回最小合法值，绝不触发刷新。 |
| `providerRetryPolicy()` | `undefined` → 用宿主默认策略 | 默认是 `maxRetries: 5`。**5 次重试 × N 个候选**会把免费额度成倍烧掉；候选轮换本身已经覆盖了"这个候选现在不行"的场景。所以显式返回 `maxRetries: 0`，把重试的决定权收回到轮换这一层。 |

`badge`（`resolveModel` 的结果里会被 `normalizeModelInfo` 丢掉）只在 `listModels` 里有意义——选择器里那个「自动轮换」徽标就是在这里挂的。

### 费用比率：本包接的通道都没有 price 字段

`LlmModelInfo` 只有 `provider` / `id` / `name` / `description` / `inputModalities` / `badge`。DSH 内核不知道"这个模型多少钱"，也没有任何通道把价格透出来。所以比率只能**推断**，三处来源按优先级取：

1. **配置里的 `cost`**（`通道/模型: 比率`）——显式指定最高优先，估算失准时的兜底手段。
2. **模型名里的倍率**——WorkBuddy 是唯一会把上游倍率写进名字的通道：`GLM-5.3 · x0.79`，免费档是 `Hy3 · x0.00`。
3. **通道默认表**——带 `free` 标记（Kilo / OpenCode 的免费模型）记 0；其余按通道：Kilo / OpenCode / Qoder / Cursor 记 0，WorkBuddy 记 1；都不命中记 1。

两个实现细节是被测试逼出来的：

- **`0` 与"未知"必须分开**。`rateOf()` 匹配不到时返回 `undefined`，不是 `0`。否则"看不出价格"会被当成"免费"，把付费模型排到免费模型前面。
- **倍率前面必须过分隔符**。正则要求 `x` 之前是空白 / `·` / `(` 之类，于是 `x86`、`x1080` 这类**型号名**不会被读成「86 倍」「1080 倍」。误判的代价远大于漏判：误判会把那个模型排到候选池最末（`freeOnly` 下等于静默排除），漏判只是退回通道默认值。

### 轮换与故障转移：三条不变量

**1. 已经吐出内容就绝不换模型。** `text-delta` / `reasoning-delta` / `tool-call-delta` 任一非空出现过，就固定在这个模型上，把它的结局（成功或失败）如实交回。换的话会重复出字、重复调用工具——这是唯一不能犯的错。

**2. 候选刚开始的 `block-start` 先扣住。** 如果候选开了文本块却什么都没吐就失败了，那个空的 `block-start` 已经发给下游了；此时换人，下游会先看到一个空块、再看到另一个块的 delta。所以 `attempt()` 把 `block-start` 扣在手里，等第一个 delta / `block-end` / `finish` 才放行——真正要换人的时候，下游从来没见过那个空块。

**3. 失败尝试的 `usage` 不许上报。** 同理扣住：只有成功那条流的 `usage` 会透传，否则一次失败会被计成一次消耗。

轮换游标（`rotate`）是第 4 条约定：新请求从上次的下一个候选开始，于是几个免费模型被轮流使用，而不是永远先撞最便宜的那个直到它挂掉。

### 日志：界面只说 All Auto，所以换人必须留痕

集中页第一张卡只显示「路由 + 在线通道数 + 命名空间」，**不显示"这次是谁答的"**——适配器没有设置命名空间，候选清单也不在 `@Remote` 里（`llm/listModels` 不是远程方法）。所以可观测性全靠三行日志，缺了就等于「出问题无法复盘」：

| 时机 | 日志 |
| --- | --- |
| 候选池首次建好 | `[dsh-free-models] All Auto 候选 10 个：opencode-bridge 10` |
| 每次换人（下一候选即将开撞） | `[dsh-free-models] All Auto 轮换：opencode-bridge/beam-free 失败（PROVIDER_HTTP_ERROR 403）→ opencode-bridge/big-pickle` |
| 整池全挂 | `[dsh-free-models] All Auto 全部候选失败（3 个）：最后一个是 RATE_LIMIT 429` |

失败描述取 `describeFailure()`：错误码 +（有则）HTTP 状态，即 `RATE_LIMIT 429`、`PROVIDER_HTTP_ERROR 403`。刻意**不打**成功请求——首撞就中时一行都不写，于是「日志干净」与「一次就中」是同一件事；一打就等于每个请求刷一行，反而没人看。

打日志用 `console.info` 而不是 `ctx.logger`：适配器构造函数里拿不到 `ctx`（`apply()` 有，类里没有），而 `console.info` 在宿主里进的是同一个日志流；整段包 `try/catch`，日志失败绝不影响主链路。

### 与 `free-fallback` 的关系：刻意不耦合

考虑过给 All Auto 内部的 `llm.stream` 调用打一个标记（`WeakSet` 或 `AsyncLocalStorage`），让兜底那层直接放行。最后**没有做**：

- `eligibleRequest()` 已经按 `from` 过滤（默认只有 `opencode-bridge`）。候选不是 OpenCode 时兜底本来就直接 `next()`。
- 候选正是 `opencode-bridge` 时，兜底可能先替你换一次——结果仍是"用户拿到答案"，而且兜底的守卫键（`guards` 集合，键是 `provider\0model`）挡的就是它自己转发出去的那一条，不会递归。
- 为此引入跨模块共享的可变状态，等于多一条要维护的不变量。收益是省掉一次"本来就会成功"的转发，不划算。

（技术上确实做得到：`llm/stream` 的瀑布传的是**同一个 options 对象引用**，`dsh-llm` 自己的 `AGENT_LOOP_REQUESTS` 就是一个 `WeakSet`。这属于"以后确实需要再说"。）

### 配置

| 字段 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | `false` = 不注册这个 provider（选择器里就没有 All Auto） |
| `freeOnly` | `true` | 只挑比率为 0 的候选；`false` 时付费模型排在免费之后，只在免费池全挂时才动 |
| `rotate` | `true` | 每个新请求从上次的下一个候选开始 |
| `providers` | `[]` | 非空 = 白名单（只从这些通道里挑） |
| `exclude` | `[]` | 整条通道或 `通道/模型` 都能排除 |
| `cost` | `{}` | 显式比率，`{ "workbuddy/glm-5.3": 0.79 }` |
| `refreshMs` | `600000` | 候选池缓存；到期才重新问各通道要清单 |
| `maxAttempts` | `0` | 单次请求最多试几个候选，`0` = 整池 |

候选池排序：比率升序 → 通道次序（`VENDOR_ORDER`）→ **通道自己给出的顺序**。第三项不是字母序：`LlmRuntime.listModels()` 的契约就是 "adapter-preferred order"，按它排更贴近"这个通道自己推荐先撞哪个"，而且完全确定。

### 自检：`.verify/all-auto-unit.mjs`（85 项断言）

`host/all-auto.js` 依赖 `@deepseek-ai/dsh-llm` 与 `@deepseek-ai/schemastery`，这两个裸标识符**只有 DSH 的 profile 解析器**（`dsh-app-boot/src/profile-resolution/resolver.ts`）才解得开——裸 `node` 下必然 `ERR_MODULE_NOT_FOUND`。所以测试把源码复制到临时目录，只把这两行换成同目录的桩模块，**其余一个字节不改**地导入：测的仍然是真实实现，只是宿主缺席。

- **P 组（纯逻辑）**：倍率解析（含 `x86` / `max0.5` 反例）、比率优先级、排序、白名单/黑名单、`freeOnly`、自递归防护、轮换游标、模态排序。
- **A 组（适配器）**：`listModels` 非空与形状、`providerInfo.id` 必须等于 route、`providerRetryPolicy` 关掉外层重试、未知模型 `INVALID_MODEL`、`resolveModel` 绝不同步刷新、跨请求轮换、**同请求内 429 换人**、**吐字后不换**、扣住 `block-start`、失败不计 `usage`、全败时的错误码保留、`maxAttempts`、空池报错、请求内容原样透传（`messages` / `tools` / `signal` 引用不变）、`apply` 的注册与注销、**换人与全败都必须留日志**（A8e / A11g：`captureInfo()` 截获 `console.info`，断言那行里同时出现旧候选、新候选与失败码；顺带保证首撞成功时一行不打）。

过程中被测试抓到两个真 bug：

1. 倍率正则太松，`x86` 被读成「86 倍」——会把型号名判成天价，静默排除。
2. 排序的最后一档用了字母序，把通道自己声明的优先顺序毁了（`kilo-auto/free` 会排在 `aurora` 后面）。改成保留通道给出的原始顺序。

`run-all.mjs` 现在 9 步；`tarball-check.mjs` 的 insert 行数断言改成 9 行，并新增「patch 含 All Auto 行」「exports 暴露 all-auto」「peerDependencies 与源码一致」等断言；`client-page.mjs` 新增 P13/P14 两组（卡片内容 + 空池提示）。

## 0.2.11：本机覆盖的说明，以及一个自检盲区

### 页面开关多了「配置默认值」提示

0.2.10 的开关把状态存在 `localStorage`。这带来一个新困惑：用户改了 `cordis.patch.yml` 里的 `centralPage`，页面却没反应——因为本机覆盖优先。0.2.11 在开关下多一行：

```
本机已覆盖配置默认值：开
```

只在覆盖真的存在时出现（没有覆盖、或点回默认值清掉覆盖后都不显示）。文案里的「开/关」取的是**配置里的默认值**，不是当前显示状态，这样「我改了 YAML 为什么没用」一眼就有答案。

### `.verify/tarball-check.mjs` 补了新鲜度断言（真实踩坑）

打包命令写错路径（`runtime\runtime` 多写一层）时 `pnpm pack` 直接失败，但 tarball 检查**照样通过**——它只看包内结构，不跟磁盘源码比时间。于是「装了旧包、测试全绿、页面还是旧的」这个组合是可能的。现在多一条：

- 取本包会打包的 15 个文件（`package.json`、`cordis.patch.yml`、README/DETAIL/NOTICES、`locale/*.json`、6 个源码文件）里 mtime 最新的那个，要求 **tarball 的 mtime 不早于它**；否则 FAIL 并指出是哪个文件比 tarball 新。
- 这条断言在负例上验证过：把 tarball 的 mtime 往前拨 3 小时后跑，正确报 `TARBALL CHECK FAIL (1)`。

## 0.2.10：集中页的开关搬进页面里

用户在设置里找不到 `centralPage` 的开关——因为**它本来就没有 GUI**。0.2.8/0.2.9 只把它做成宿主 Config 字段，而宿主不会为带 Config 的行自动生成表单：`@deepseek-ai/dsh-client-ui-plugin-manager` 的行详情页只渲染 `plugins.row.config` 槽（`PluginManagerPage.tsx` `RowDetail`），这个槽**只有第三方自己注册**才会出现（forge 的 `WorktreeSettings` 就是自己注册并自管表单的）。所以 0.2.9 及以前的 `centralPage` 只能改 YAML，提示语里那句「开关在插件页 → dsh-free-models 卡片」是错的。

0.2.10 的做法：不改配置机制，把开关放进**页面顶部**。

| 项目 | 0.2.9 及以前 | 0.2.10 |
| --- | --- | --- |
| 开关位置 | 只能改 `cordis.patch.yml` | 页面顶部复选框「集中显示所有厂商的模型设置」，点一下即时生效 |
| 持久化 | 配置文件 | `localStorage['dsh-free-models.centralPage']`（`'true'`/`'false'`） |
| 配置项的作用 | 唯一来源 | **默认值**：本地没存过覆盖时按它来 |
| 关闭后的样子 | 一句「已停用」提示 | 同一个开关 + 一句说明，随时能勾回来（不会把自己锁死） |
| 依赖 | — | 零新依赖（只用 `react`；没有引入 primitives 的 `SettingsFormModel`） |

实现要点：

- 覆盖值与配置值的合成在渲染期完成（`override === null ? configured : override`），所以配置变化仍会经 `config.centralPage.subscribe` 触发重渲染。
- 点击时若新状态与默认值相同，就 `removeItem` 清掉覆盖（重新跟随配置），否则 `setItem`——避免本地存值把后续的配置修改永久盖住。
- 本机覆盖存在时，开关下面会多一行「本机已覆盖配置默认值：开/关」。这是为了让「我改了 YAML 页面却没变」这种情况一眼能看出原因，不必去翻 `localStorage`。
- `readCentralOverride` / `writeCentralOverride` 全包在 try/catch 里；`localStorage` 不存在（Node/SSR）或抛错（隐私模式）时页面照常渲染，开关退化为「只影响本次渲染」。
- 测试从 40 项扩到 63 项：默认态、点击写覆盖、再点清覆盖、覆盖优先于配置、覆盖提示语（含「配置默认值是开/关」两侧）、脏值回落、`localStorage` 抛错与缺失两种降级。

## 0.2.9：Kilo 的浏览器半身注册名、Qoder 双区域行

### Kilo 的 `lib/client.js` 用错了模块注册名

装完 0.2.8 后，设置页顶上会出现一条红字横幅：

```
本页面的插件未能完成同步；服务端的启用状态保持不变。
dsh-llm-kilo-gateway: Error: client-modules: could not load "dsh-llm-kilo-gateway":
plugins/…?dsh-llm-kilo-gateway/client.js&rev=…: loaded without registering
"dsh-llm-kilo-gateway" via __ModuleLoader__.load
```

不是本包的法，但只能由本包兜住。根因：`@deepseek-ai/dsh-client-modules` 加载一个包时，**期望它在 `__ModuleLoader__.load()` 里用包名注册自己**（`src/client/system.ts:221`，`id` 来自 `BootModuleRow.id`，即包名），而 `dsh-llm-kilo-gateway@1.0.0` 的 `lib/client.js` 第 2 行写的是：

```js
{ id: "dsh-llm-kilo-gateway/client", ... }   // ← 多了 /client
```

于是加载器把整行判为失败（Kilo 的配置卡片不渲染），并且这条失败被驻留在「本页未同步的插件」里。同一宿主上 workbuddy / qoder / cursor / opencode-bridge 的浏览器半身都用裸包名，所以这是 Kilo 单方面的写法偏差。

修法（`host/fix-code-mode.js` 的第三个分支 `runKiloClientFix`）：命中 `id: "…/client"` 这一个字符串就改回包名，原子写盘、首次改写留 `lib/client.js.dsh-backup`、幂等；面包屑在 `.dsh-free-models-fix.json` 的 `kiloClient` 子字段（`patched` / `nothing-to-fix` / `kilo-client-not-found` / `read-only-install` / `rewrite-failed`）。上游改对后判定自动空转。

两点必须知道：

- **必须刷新页面**：插件页那个「重试本页同步」拿的是先前失败的驻留记录，磁盘上文件改好也不会自愈。
- 判定不做版本白名单：只要字符串还在就改。这比按版本号猜稳——上游可能只改了版本号却没改这行。

### Qoder 两个区域在集中页上单独列行

0.2.8 的集中页只显示「Qoder」一张卡，用户看不出国内版 / 国际版到底哪个在线。0.2.9 把 `VENDORS.qoder.regions` 声明出来，并与活数据 `llm.listProviders()` 合并：

- 每行形如 `已启用 · qoder-cn · Qoder CN`；判据是**该区域的 provider 是否在线**（Qoder 关掉区域后 provider 会整个消失，所以这就是插件里那个开关的真实状态，不是另抄一份配置）。
- 三项状态：`已启用` / `未启用` / `无法判断`。`listProviders()` 本身失败时显示**无法判断**而不是误报未启用（0.2.9 之前会把「读不到」说成「没启用」，这是错的）。
- 两个区域都不在线时补一句「两个区域都不在，去插件页的 Qoder 卡片里打开」。
- 同样的合并逻辑也会给 WorkBuddy 列出 `workbuddy` / `workbuddy-global` 两行——它的两个区域本来就是两个 provider，标签取 provider 的 `name`，内容准确。

测试两个新增套件：

- `.verify/client-page.mjs`：用替身 `window.__ModuleLoader__` + 迷你 React（带状态重渲染）+ 假 `ctx`/Remote + Map 版 `localStorage` **真跑一遍 client.js**，117 项断言覆盖注册项元数据、五张卡 + All Auto 那张（P13：标题、命名空间、通道计数 `6 / 6 个通道在线`、已注册标记、费用比率/轮换两行说明、且排在 Kilo 之前）、空池提示（P14：`providers: []` 时显示 `0 / 6 个通道在线` 与「当前一个通道都没在线」）、**P15：候选勾选写回（ns/op/path/revision/value 逐项断言）、优先级 ↑↓ 写回、写回失败的提示与回落、无视图时的静态降级**、**P16（0.4.2）：按 `RemoteResult` 信封回的读路径、冲突重读重试一次、非冲突拒绝不重试、裸值容错**、Qoder 两区域行（已启用/未启用/无法判断三种）、Remote 整体不可用、重复注入幂等，以及页面内开关的完整生命周期（默认态、点击写覆盖、再点清覆盖、覆盖优先于配置、覆盖提示语两侧、脏值回落、`localStorage` 抛错/缺失都不崩）。这类失败全在运行时，静态 grep 抓不到。
- `.verify/client-ids.mjs`：**在已安装的 profile 上**求值每个浏览器半身的顶层，从替身 `__ModuleLoader__.load` 捕获运行时 id，断言 id 恰等于包名。它抓的正是 Kilo 那类偏差（字面量写错），而且能覆盖本包 `load({ id: MODULE_ID })`（id 是常量、grep 不到）与别家 `id: "包名/client"` 两种写法；顺带断言 Kilo 的 `.dsh-backup` 里仍是原始的错写法，证明改动来自兼容层而非上游恰好发版。0.2.10 起它还会比对**已装版本与源码版本**、以及已装 `client.js` 里是否真的带着页面内开关——防「改了源码忘了重新打包安装」这种静默漂移（此时其余断言全绿，用户看到的却还是旧页面）。

## 0.4.0：All Auto 设置页 + 模型总览 + 额度自愈

### 需求：All Auto 不能只有一个开关

0.3.0 的 All Auto 只能改 YAML：`exclude` / `providers` / `cost` 全在 `cordis.patch.yml` 里。用户要的是一句话——**「给我个地方把模型勾掉」**，而且默认应当是「全都参与，便宜的先用」。

难点不在勾选本身，在**数据从哪来**：客户端拿不到宿主内存里的候选池。`llm` 远程面只有 `listProviders` / `listConfigurableProviders` / `discoverModels`，**没有 `listModels`**——而候选池是 All Auto 在宿主里算出来的私有状态。

三条路，选第三条：

| 方案 | 否决原因 |
| --- | --- |
| 客户端自己调 `discoverModels` 再本地排序 | 会在页面加载时对每个通道发一轮发现请求，且与 All Auto 真实候选池**不一致**（用户勾的和实际跑的不是一份） |
| 宿主起一个本地 HTTP 服务给页面读 | 多一个端口、多一份鉴权、多一处能挂的东西，只为传一个数组 |
| **宿主把候选发布成自己那行的 volatile 字段** | 复用设置页已有的通道：ConfigEditor 本来就会把 volatile 写回 profile patch，不需要新接口 |

选第三种的连带好处是**写也走同一条路**：`excludeModels` / `priority` 是 All Auto 自己 Config 上的 volatile 字段，页面用 `settings.mutate('free-all-auto', [{op:'set', path:['excludeModels'], value:[…]}], revision)` 写，宿主侧读 `this.config.excludeModels` 即可，零新增服务。

读这一侧有个容易踩的契约细节（0.4.2 才改对，见下）：这些远程方法**不返回裸值**，一律回 `RemoteResult` 信封。

两个必须处理的细节：

- **整体 `set`，不是逐条 add/remove**：设置服务只认 `{op:'set'|'unset'}` + 路径（`dsh-api-settings-controller`），没有"往数组里加一项"的操作。整体写正好等价于"这就是我想要的名单"，幂等且可读。
- **写回失败要回落**：`mutate` reject 时丢掉本地覆盖、回到宿主视图的值，并显示原因。**不能**让界面停在一个"看起来保存成功了"的状态——那比报错更糟。

### 循环必须被打断：volatile 是只读引用，发布只能走 ConfigEditor

0.4.x 最初把 `candidates` 当成"可以自己写的变量"：`publish()` 先判 `typeof ref.set === 'function'`，再调 `ref.set(snapshot)`。**这段代码一次都没生效**——`@deepseek-ai/cosmokit` 的 `createVolatile(value)` 返回的是 `Object.freeze({ get, [Symbol.for('cosmokit.volatile.write')]: … })`：只有 `get` 和一个写符号，**没有 `.set`**。于是守卫恒真、`publish()` 每次都从里面静默返回，页面上永远"还没有候选数据"。

更麻烦的是它为什么一直是绿的：`.verify/all-auto-unit.mjs` 的替身给 ref 塞了个 `.set`，死代码在测试里"通过"了。**替身比真实更宽松时，测出来的绿是假的**——这与上面 0.4.1 的加载器 bug 是同一类错误（测试替身与真实契约不一致）。

真实的数据通路只有一条：**改配置项**。`ctx.configEditor.edit(entry, change)` 会跑 `fiber.resolveConfig` → loader 的 `update()` → `_commitVolatile()` → `updateVolatile(ref, source)` → `emit('loader/volatile-update', paths)`；ref 的当前值由 loader 自己推进，插件只能提供"新的配置对象"。宿主侧没有"插件写自己 volatile 字段"的 API，所以这条路不是权宜之计，而是唯一解。

于是两处一起改：

- `publish()` 不写 ref，而是把快照并进配置值，交给 `configEditor.edit()`；`mergeCandidates(current, inherited, snapshot)` 明确保留 `excludeModels` / `priority`（用户写的，不许被候选池覆盖）。
- `flushPool()` 单飞（并发触发只跑一次）；写失败时清掉 `published` 让下次重试，并 `console.warn` 出原因——静默失败正是 0.4.x 那个 bug 的形态。

循环仍然必须打断，而且现在要防的是"自己触发自己"：`edit()` 会推进配置 revision → `loader/volatile-update` → 若监听器无脑重算 → 再 `edit()` → 无限循环。

处理：监听器只清缓存（`invalidate()` 清 `candidates` / `candidatesAt`），**不**直接重算；重算统一由 `collect()` 驱动。`publish()` 里对快照做 **JSON 相等判断**，内容没变就不写。两道闸一起上，循环消失。

还有一条连带代价必须写明：**内容真的变了时，这一次 `edit()` 会把整行配置落到 profile 的 `cordis.patch.yml`**，与官方设置页写 volatile 字段是同一类行为；又因为 `edit()` 的语义是"与继承值逐键比较、相等则从文件里删掉"，落盘的键集合可能与用户手写的略有出入。写频率被"内容相等就不写" + `refreshMs`（默认 10 分钟）两道限制压住。不要为此改成部分合并：部分合并反而会丢掉用户刚勾的 `excludeModels`。

同理，`candidates` 里存的 `until`（恢复时间）在过期时就写 `0`，避免"过期时间戳"被当成有效值一直排序。

### 额度耗尽：排到后面，不删

`deprioritizeExhausted()` 的判据来自两处：宿主候选里的 `status`（如 `429`）+ 本地记账 `$DSH_HOME/.dsh-free-models-quota.json`。

- 有新鲜的候选 → 耗尽的排到末尾（按 `until` 升序），日志写明「N 个候选额度耗尽，已排到后面；最近 HH:mm 恢复」。
- **全部耗尽** → 保持原顺序，日志写「仍按顺序尝试；最近 HH:mm 恢复」。这一条是刻意的：如果此时把候选清空，用户看到的是"没有可用模型"，而实际上只是"现在都在冷却"——前者会让人去查配置，后者等一会儿就好。

### `reset`：只清本地记账，不做额度伪造

`node bin.js reset [-m 通道/模型]` 删掉 `$DSH_HOME/.dsh-free-models-quota.json`（或其中一条）。

必须写清楚的边界：**它只清本包自己写的那份记账**，让 All Auto 重新按上游返回的顺序试一遍；它**不会**让上游多出任何免费额度，也**不做**任何身份层面的动作（不换 IP、不清/换设备标识、不新起匿名会话、不多开账号）。上游说"到 HH:mm 恢复"就还是到 HH:mm 恢复。文档与 README 都按这个口径写，避免被理解成"重置工具"。

### 客户端加载器健壮性：`loaded without registering "dsh-free-models"`

用户报的这个错是：

```
dsh-free-models: Error: client-modules: could not load "dsh-free-models":
plugins/??dsh-free-models/client.js&rev=fa39ee1b88b6:
loaded without registering "dsh-free-models" via __ModuleLoader__.load
```

> **0.4.0 在这里给出的结论是错的，0.4.1 才修好。** 留着这段是因为"错误的诊断过程"本身有价值：它就是下面「先修症状、再找根因」的反面教材。0.4.0 当时把成因归给**加载顺序**（认为宿主注入 `__ModuleLoader__` 晚于模块求值），于是加了 R3 的 50ms 轮询重试，还额外加了 `globalThis.__DSH_FREE_MODELS_PAGE_LOADED__` 幂等旗标——而**那个旗标本身就是故障主因**，等于往伤口上按了一下。用户换到 `rev=68bdb37b57af` 后报错原样复现，这才定位到真因。

真正的原因：宿主按**多入口 URL** 载入本模块——`plugins/??dsh-free-models/client.js&rev=<sha>`（`??` 是 esbuild 的多入口写法，一个 URL 可以带多个入口）。于是**同一个 `client.js` 会在不同 URL 下被求值多次**：页面首次加载、点「重试本页同步」后 `rev` 变了再载一次、bundle 预热等。

而幂等旗标挂在 `globalThis` 上，**跨模块实例共享**：

```js
if (globalThis.__DSH_FREE_MODELS_PAGE_LOADED__ === true) { return }   // ← 致命
globalThis.__DSH_FREE_MODELS_PAGE_LOADED__ = true
```

第一次求值把旗标置 `true`（它自己注册成功了）；第二次求值直接 `return`，**一次 `load()` 都没调用**——而宿主等的正是这一次。于是报"加载了但没注册"。旗标在 `globalThis` 上还让故障**稳定复现**：点「重试本页同步」必然再失败，看起来像"插件根本修不好"。

**0.4.1 的修法（`client.js` 顶部注释与 `.verify/client-register.mjs` 的 R7/R8 钉住）：**

- **删掉旗标，每次求值都调用 `load()`**。防重复不再靠"跳过注册"，而是**靠 loader 自己判重**。
- **把 loader 的判重当成成功**：`load()` 抛出的错误文案命中 `duplicate|already|registered` 时走 `console.info`（"already registered; ignoring duplicate load"）而不是 `console.error`。第二次求值于是既真正注册过、也不会让控制台看起来像崩了。
- 教训写进注释：**任何"整段 return 掉注册"的幂等逻辑，在会被多次求值的模块里都是致命的**。ESM 的 `import` 缓存只保证同一 URL 不重复求值——换 `?rev=` 就绕过了缓存。

0.4.0 那六条加固**保留**（R1–R6），它们是真实存在的其他失败面，只是**都排在"有没有走到那一步"之后**：旗标一 `return`，R1–R6 全部不会被执行。所以顺序是"先保证一定会 `load()`，再谈加载器晚到怎么等"。

1. **R1 正常路径**：`window.__ModuleLoader__` → `globalThis.__ModuleLoader__` → `self.__ModuleLoader__` 三处依次找，命中即注册。
2. **R2 工厂抛错也不能不注册**：先 `load()` 注册成功，**再**在渲染时兜住异常，页面显示 `initFailedTitle` + 错误栈。否则一个渲染期异常会让整页变成"模块没注册"。
3. **R3 加载器晚到**：50ms 轮询、最多 20 次（1s）；期间不阻塞、不报错，注册成功即停。
4. **R4 始终不来**：`console.error` 明确写 `__ModuleLoader__ is unavailable`，而不是静默失败——静默失败最难排查。
5. **R5 locale 注册抛错**：`apply(ctx)` 里 `ctx.locale.register` 炸了也不能把注册带崩——页面照常注册成 `free-models`，错误原文进 console。这是线上故障的**第二个可能位置**：`factory` 成功、初始化中途异常，没 try/catch 就会留下半注册页面，症状和原始故障一模一样。
6. **R6 slots 注册抛错**：同上，`ctx.slots.register` 炸了只记录不抛。
7. **R7 同一份脚本求值两次（换 URL 再载）：两次都必须 `load()`**，且 `id` 恒为包名、不出现"跳过注册"的日志。这条是本次故障的**直接回归点**，反向验证过：把旗标加回去立刻 `FAIL R7.every.evaluation.registers`。
8. **R8 loader 判重时当成功**：`load()` 抛 `duplicate factory registration` → 不产生 `registration failed` 的 error，而是产出一条 info。

### 0.4.1：把 0.4.0 的错诊断改对

0.4.1 只做两件事，都围绕上一条：

1. **去掉 `__DSH_FREE_MODELS_PAGE_LOADED__` 早退**，改成"每次求值都 `load()` + 判重当成功"（见上）。
2. **测试语义反转**：`.verify/client-page.mjs` 的 P10 原本断言"再次注入不重复注册"（`registerCalls` 长度不变），现在断言"**再次注入仍然注册**"（给假 loader 加了 `loaderCalls` 计数，因为原来的 `registerCalls` 记的是另一件事，用它断言等于测了个空）。这条期望的反转是本次修复的核心，写错了就等于把 bug 当成规格钉住。

顺带把 `free-all-auto` 的默认优先顺序钉进 patch 默认值（`priority` 里依次是 `opencode-bridge/hy4-flash-free`、`kilo/kilo-auto/free`），`.verify/patch-check.mjs` 增加**有序**断言——因为 `priority` 的格式是 `provider/model`，写错格式不报错、只静默不生效。反向验证过：两条对调立刻 `exit=1` 并指名实际顺序。

### 0.4.8：统一的本地限额重置（覆盖 OpenCode 与 Kilo）

目标是把「上游限额导致用不了、想一直有得用」落到可执行且不虚假的动作上。先做了只读调研，确认了硬边界：

- **Kilo**：插件里没有设备 ID / 指纹文件，也没有冷却或额度计数表；唯一落盘的是 token 统计（`plugins/kilo-gateway/model-state.json`，字段 `fetchedAt/modelIds/modelDetails/lastFetchSucceeded/lastError/tokenStats/changeLog`）。上游限流按 IP（匿名）或账号（API Key）+ provider 并发计；`429` 的 `retry-after` 只作为错误元数据（`providerRetryAfterMs`）透传、不落盘。HTTP 只有独立回环的 `GET /`、`/notify`、`/state`，没有写/重置路由，没有 Connection RPC，没有导出的重置函数。本地唯一能做的是改凭据引用 `KILO_API_KEY` 或 `maxRetries` / `requestTimeoutMs`，以及换渠道。
- **OpenCode**：`clear-cooldowns` RPC（`opencode-bridge-proxies/clear-cooldowns`，`/api` 通道）已一次清掉两处本地状态——出口池每个 slot 的 `coolingUntil/failures/lastCode`（`ProxyPool.clearCooldowns`）与遗留 `RequestWaitStore` 的内存表 + `request-waits-<scope>.json`（`RequestWaitStore.clear`）。其余本地状态（dispatcher 缓存、session/sessionBaselines LRU、目录 `retryAt/failed`、日志缓冲）都属非额度状态，清了对额度零增益，且换会话是 `CAMOUFLAGE.md:64` 明确不做的事。上游按「出口 IP × 模型 × 每日桶」计（由文档与 retry-after 反推，非服务端源码证据），`retry-after`≈距下个 UTC 零点，只能等它到点；没有 device id 文件。清本地状态后立刻重发等于无视 retry-after，桥刻意把 `FreeUsageLimitError` 设为不重试正是为此。

结论：**上游额度在本地没有可重置的对象**，本地重置只能清自己的冷却与记账；持续可用的正道是自动换渠道（All Auto / free-fallback）。

实现（`client.js`，UI 内仍只 `require('react')`）：

- 新增 `LimitResetPanel`（`panel-limit-reset`），一键 `limit-reset-all` 并行做两件事：① 走 Connection RPC 清 OpenCode 冷却；② 走同源 `POST /plugins/dsh-free-models/quota/reset` 清本机 429/403 记账（含 Kilo/OpenCode 所有条目）。两路各自回显清了几条、互不阻塞，清完 `onChanged` 重取候选池。
- 文案 `lrHint` 明说：只清本机、不会让上游多给额度；Kilo/OpenCode 都没有设备标识文件、上游额度按 IP/账号/每日桶计、只能等它恢复；想「一直有得用」用 All Auto 自动换渠道（两家额度桶彼此独立）。
- 原来的 `OpenCodeResetPanel`（`opencode-reset-device`）与 `QuotaPanel`（`quota-reset-all` / 单条）保留为细分面板，给只想清单项的用户。分区顺序更新为：模型总览 → 账号 → Qoder → **本地限额重置** → OpenCode 冷却 → 本地额度记账 → All Auto → 各厂商配置卡片。
- 验证：`.verify/client-page.mjs` 新增 P22 组（面板存在、诚实边界、按钮、两路调用、双回显、不假称重置设备额度），并把 P20b 的分区清单加上 `panel-limit-reset`。230/230 通过。

### 0.4.7：单一设置页内联配置与账号/模型同屏

这一版把集中页从「只读总览 + 指路」升级成唯一操作入口。

- **一个入口，不再跳转**：去掉「打开厂商设置页 / 左侧导航打开」这类跳转。Kilo、OpenCode、WorkBuddy、Qoder（国内 / 国际双区域）、Cursor 五家方案的账号登录/退出/签到、模型清单、额度状态、可编辑配置全部收进本页各自的一张分区卡片里。MIUIX 与通用风格共用同一套结构和位置，只换外观，默认 MIUIX；0.4.5 的 `AccountPanel` 与 0.4.6 的分区顺序照旧保留。
- **内联配置编辑器（schema 驱动）**：数据源是 `remote.settings.describe()` 返回的每个命名空间视图里的 `schema` 字段——schemastery 的 `toJSON()` envelope 形状 `{ uid, refs: { … } }`，子节点都是 uid 引用。编辑器**只展开 volatile 字段**（可热改字段），按类型渲染成统一的 Switch / 文本框 / 数字框 / 枚举下拉 / 键值行 / 数组行；字段说明优先取 schema 的 `meta.description`（可能是多语言字典）。写入走 `remote.settings.mutate(ns, ops, revision)`：`path` 是字符串数组，op 只有 `set` / `unset` 两种；命中 `settings/conflict` 时重读一次 revision 再原样重试一次，第二次仍失败或别的拒绝则显示原因并**回落到宿主真实值**，绝不假装保存成功。
- **凭据编辑器**：凭据值不进 settings，走独立的 `remote.credentials.describe(refs)` / `set(ref, value)` / `unset(ref)`。密钥**只写不读**，页面只显示「已设置 / 未设置」，不回显、也不塞进配置视图。三条容易踩的口径：Kilo 的 `apiKeyEnv` 是**凭据引用名**而不是密钥本身（留空即匿名，对应的普通字符串凭据 `KILO_API_KEY` 可在本页直接写入/清除）；Cursor 的 OAuth 凭据引用名是 `CURSOR_SUBSCRIPTION_OAUTH`，但它是**结构化 JSON**（插件 `assertOAuthCredential` 校验 access/refresh），手写字符串会破坏它，所以卡片里**只读显示状态**，真正的写入走上面的账号登录面板；WorkBuddy 的账号 token 来自桌面应用登录文件，不进配置。五个插件都没有 schema 声明的 secret 字段，所以表单里没有需要猜测的密码框。
- **各厂商可热改字段**（来自各插件 Config 的 volatile 声明；非 volatile 字段本页不展开，仍要改 `cordis.patch.yml` 并重载插件）：

  | 方案 | 可热改（volatile） | 非 volatile / 备注 |
  | --- | --- | --- |
  | Kilo | 6 个：`apiKeyEnv`、`refreshIntervalMs`、`notifyPort`、`notifyOnFirstLoad`、`maxRetries`、`requestTimeoutMs` | `baseURL` / `catalogUrl` 非 volatile，需重载插件，仍走 `cordis.patch.yml` |
  | OpenCode | `trimCompletedReasoning` 1 个 | 其余 30 个字段非 volatile |
  | WorkBuddy | 21 个顶层 volatile + 嵌套对象：`accounts.cn` / `accounts.global`、`regions.cn.*` / `regions.global.*`（含 `enabledModelIds`、`imageModelIds`、`pool` 等）、`sidebarPanel`、`channelPerturbation`、`usageIdentity`、`stableConversationId`、`sessionConversationId`、`wireProfile`、`pollIntervalMs`、`deviceSdkEnabled`、`deviceToken`、`keepPromptLast`、`extraInjectedPrefixes`、`dropForeignThinking`、`dropAllThinking`、`trustedHosts`、`sessionTitle`、`channelRejectContinue`、`cliBridge.*`；`authFile` 也是 volatile | — |
  | Qoder | 5 个**全部** volatile：`useMaximumContextWindow`、`imageOverrides`、`enabledModelIds`、`enabledRegions`、`patienceTier` | 国内 / 国际两个区域的开关就是 `enabledRegions`，改完即时生效；Qoder 没有国际站之外的第三个站点 |
  | Cursor | 5 个**全部** volatile：`maxToolRounds`、`retryCount`、`retryIntervalMs`、`retryHttpStatusCodes`、`replayHistoryEachStep` | — |

- **边界不变**：OpenCode 的「重置本地冷却」只清本机内存冷却与遗留等待表；上游按「出口 IP × 模型 × 每日桶」计的额度清不掉（0.4.5 的口径照旧）。不做设备指纹、多账号刷额度、伪造身份或 IP 轮换。All Auto 仍按「反代通道准入」轮换，费用比率只决定顺序。
- **实现说明**：学习 DSH 官方设置页（`SettingsDescribeMirror` + `ConfigFormController` + `schema.rehydrate` / `nodeAtPath` + `SettingsPathOp`）的**数据契约思路**，不是复用其代码。本页仍只 `require('react')`，控件全部手写，沿用 `--dsw-alias-*` 主题变量；遵守第三方插件不 require Harness 包的约束，没有引入 `@deepseek-ai/dsh-client-ui-primitives` 之类的依赖（0.2.8 记录的重复注册风险照旧）。

### 0.4.6：MIUIX/通用风格切换与厂商分区统一

- **页面级风格切换**：集中设置页（`client.js`）新增分段按钮 `style-switch:miuix` / `style-switch:generic`，偏好存浏览器本地 `localStorage` 键 `dsh-free-models.style`，默认 **miuix**。切换只作用于本页视觉层，**不改任何数据或行为**，也**不写宿主配置**（`cordis.patch.yml` 里没有对应键）；选 generic 时沿用 0.4.x 的细边框外观。
- **参考设计语言、重新实现、非复用代码**：MIUIX 风格参考开源非官方组件库 [compose-miuix-ui/miuix](https://github.com/compose-miuix-ui/miuix)（Apache-2.0，Compose Multiplatform 的 MIUIX 风格组件库）的分组卡片、强调竖条、分段切换、填充按钮等设计语言，用本页统一的 `--dsw-alias-*` 主题变量重新实现；**只参考设计语言，不复用上游代码**（没有引入依赖，也没有拷贝其组件/CSS），与 0.4.5 的 `AccountPanel` 做法一致。
- **所有功能/厂商分区统一结构与顺序**：每个 section 都带 `data-section="dsh-free-models"` 与 `data-style="miuix|generic"`，内部统一为 **标题（`SectionHeader`，MIUIX 下带强调竖条）→ 状态/字段 → 动作按钮行（`SectionActions`）→ 说明（`SectionNote`）**；顺序固定为 **模型总览 → 账号（WorkBuddy / Cursor）→ Qoder → OpenCode 本地冷却 → 本地额度记账 → All Auto → 各厂商配置卡片**，切换风格不改变这个顺序。
- **边界**：风格切换只换样式；签到、登录、额度重置、All Auto 勾选与优先级等读写路径完全不变。页面内开关 `dsh-free-models.centralPage`（0.2.10 起）与本开关相互独立。

### 0.4.5：统一账号面板、只轮换反代、OpenCode 本地限额重置

用户三条诉求逐条落地：

1. **Qoder 两个区域各自有按钮**：原面板把 `status.regions[0]` 当唯一区域，只有一套登录/签到按钮，所以用户只看到国内站、以为「没有国际站」。现在按 `status.regions` 逐区渲染，每个区带自己的状态、浏览器登录、授权链接与轮询、今日签到，按钮 id 形如 `qoder-login:qoder-cn` / `qoder-login:qoder`；登录成功即重取状态，凭据来源立即刷新。
2. **统一账号面板**：新增可复用的 `AccountPanel`，把 WorkBuddy（同源 HTTP `/plugins/dsh-connect-workbuddy/{usage,oauth,checkin}`）与 Cursor（Connection RPC `/cursor-subscription/{status,login/start,login/status,logout}`）收进同一页，同一套状态词汇（加载中/读取失败/未登录/已登录）与按钮。`connection` 服务走局部 `ctx.inject(['connection'], …)`，拿不到只显示「连不上该厂商的连接服务」，不拖垮整页。Kilo、OpenCode 无需登录，故没有账号面板。样式借鉴各插件的做法但重新实现，只用统一的主题变量（`--dsw-alias-*`），不复制其 CSS/组件。
3. **All Auto 只轮换反代**：准入规则从「倍率必须为 0」改成「是不是反代」。新增显式白名单 `PROXIED_VENDORS`（`host/all-auto-catalog.js`）与 `isProxied()`，配置新增 `proxiedOnly: z.boolean().default(true)`，页面有对应复选框（`mutateAllAuto('proxiedOnly', …)`）。WorkBuddy 的 `x0.79` 积分档因此参与轮换，只是按倍率排后面；自建官方 API 通道默认不进池。老 `freeOnly: true` 保留为「额外要求倍率为 0」的兼容开关。
4. **OpenCode 本地限额重置（用户强调非常重要）**：新增 `OpenCodeResetPanel`，调用桥的 Connection RPC `('/api', 'opencode-bridge-proxies/clear-cooldowns')`。实测（`recon-opencode`）确认本机**没有**任何 OpenCode 设备标识/匿名账号/安装指纹：凭据是常量 `Bearer public`，会话 `ses_…` 与项目 id 都不落盘；能本地清的只有出口池冷却（`ProxyPool.clearCooldowns`，内存）与遗留的 `request-waits-<scope>.json`（`RequestWaitStore.clear`），二者由该端点一次清掉。上游按「出口 IP × 模型 × 每日桶」的额度清不掉，只能等 `retry-after`（实测≈距下一个 UTC 零点）。面板文案把这条边界写明，绝不声称给了新额度。

测试：`.verify/client-page.mjs` 累计 151 例（新增 P16h 反代开关写回、P17i2–i4 双区域按钮、P18 OpenCode RPC 与「无桥」失败、P19 两家账号面板的传输分派与登录）；`.verify/all-auto-unit.mjs` 136 例（新增 P11 反代准入/官方通道排除/关开关放行、P12 老 freeOnly 兼容）。

### 0.4.4：补上真正能用的 Qoder 界面与本地额度重置

0.4.3 解决了「Remote 不可用」之后，用户反馈集中在三点：多数模型设置页仍然看不到数据、Qoder 从来没见过界面、OpenCode 的额度重置找不到。这一版逐条落地：

1. **Remote 通道再加固**：`bindRemote()` 在 `apply()` 时用 `ctx.inject(['remote'], …)` 拿到**隔离作用域里的** Remote（0.4.3 只在取数时探测，注入路径没接上），到位后通过 waiter 触发一次重取，不需要用户手动点刷新。模块级 `inject` 仍是 `['slots']`——Remote 缺失时页面照常显示静态说明，不会把整页卡在 PENDING。
2. **Qoder 面板（页面顶部）**：把 Qoder 插件挂在宿主 webServer 上的路由直接搬进本页——状态、区域与凭据来源、浏览器登录（POST `device-login/start` → 给出授权链接，GET `device-login/poll` 确认）、今日签到、模型清单。这是用户在**任何**设置页里都看不到的 Qoder 界面，因为插件把卡片注册在未被声明的 `settings.plugin.item` 槽位上（见第 4 条），而插件面板渲染的是 `plugins.item`；但它的宿主路由是 `ctx.inject(['webServer'], …)` 无条件挂载的，不受设置页影响。
3. **本地额度记账面板**：GET `/plugins/dsh-free-models/quota` 列台账，POST `/plugins/dsh-free-models/quota/reset`（可带 `{ model }` 单条）清本机 429/403 记账，清完自动重取候选池。路由由 `host/all-auto.js` 在 `apply()` 里调用 `registerQuotaRoutes(ctx, …)` 挂上，**在 `enabled === false` 的早退之前**——All Auto 关掉也能清。清的只是 `$DSH_HOME/.dsh-free-models-quota.json`，下一次请求重新问上游，**不会让上游多给额度**。CLI `node bin.js reset` 行为不变。
4. **「更多」分组的真相**：本机 DSH（0.2.3-alpha.2）的设置导航没有分组——`dsh-client-ui-settings-general/src/client/index.ts:176` 只有 `order` 升序，`SettingsRoot.tsx:83` 把全部条目平铺进单个 `.navList`，没有 group 字段、没有阈值。导航里那项「插件管理」是 `dsh-client-ui-plugin-manager` 的 `settings.section`（`id:'plugins'`、`order:15`、中文文案「插件管理」），点它跳到插件面板，不是渲染 Qoder 卡片。因此「统一放进更多页」在本版无处可放，Qoder 与额度重置只能放进本页；`SECTION_ORDER` 保持 25（位于 20 与 30 之间）。

测试：客户端渲染 `.verify/client-page.mjs` 新增 P17 组 15 例（Qoder 状态/登录/签到/模型清单、额度重置全清与单清、路由缺失时的诚实提示）；宿主路由 `.verify/quota-route-unit.mjs` 18 例（含 `all-auto.js` 接线护栏）。

### 0.4.3：页面拿不到 `remote`，整页退化成静态说明

0.4.2 装上后，设置页能渲染出「免费模型总览」和五张厂商卡片，但每张卡都是「未知 / 读取中… / 无法判断」，页面底部一条红字：`客户端 Remote 服务不可用，页面只能显示静态说明。` 宿主侧的候选池发布链路是好的（0.4.2 已单测过），断点全在客户端取服务这一步。

**根因：只声明了 `inject: ['slots']`。**

cordis 的上下文代理对**未注入**的属性访问直接抛错（`cordis/src/reflect.ts:185`）：

```ts
const error = new Error(`cannot get property "${prop}" without inject`)
```

而 `ctx.get(name)` 走的是另一条路（`reflect.ts:269`）——它按 isolate 键读 store，且**默认 strict**，要求提供方 fiber 处于 ACTIVE。本页原来的 `remoteOf()` 只有这两条路，于是两条都空：属性访问抛错被 `catch` 吞掉，`get('remote')` 返回 `undefined`，函数最终返回 `undefined`，`useEffect` 直接把整页设成静态说明。

**修法：四条路径依次尝试，并把失败原因显示出来。**

1. `ctx.remote`——需 `inject`，本插件不声明（见下）；
2. `ctx.get('remote')`——严格模式；
3. `ctx.get('remote', false)`——非严格，只要服务已注册即可；
4. `ctx.reflect.get('remote', false)`——`reflect` 未混入 `ctx` 时跳过。

**为什么不把 `remote` 加进 `inject`。** 这是本次唯一需要克制的地方：声明 inject 会让 cordis 在服务缺失时把插件停在 PENDING，设置页**整个消失**；而本页的设计前提是"缺 remote 也要能说清楚缺什么"。官方 `dsh-client-ui-settings-models` 确实声明了 `inject: ['slots','locale','remote',…]`，那是因为它离开 remote 就没有存在意义；本页不是。四条路径已经覆盖官方插件的全部访问方式，缺服务时的降级反而更有信息量。

**顺带把诊断写进页面。** 失败时红字后面追加实际尝试结果，例如：

```text
客户端 Remote 服务不可用，页面只能显示静态说明。（ctx.remote：cannot get property "remote" without inject；ctx.get("remote") 为空；…）
```

0.4.2 之前这里只有一句「不可用」，线上无法区分"服务没装""服务没起来""插件没注入"三种情况——这次就是被这句糊住了。

**关于「看不到 Qoder 的设置界面」。** 这不是本包的页面缺失：Qoder 的区域开关在**插件页 → Qoder 卡片**，由 `@yeeeck/dsh-connect-qoder` 提供（`client.js` 的 `qoderRegionsHint` 原文就是这么写的）。本 profile 的 `node_modules` 里只有 `dsh-connect-workbuddy`、`dsh-cursor-subscription`、`dsh-free-models`，**没有装 Qoder 插件**，所以插件页没有 Qoder 卡片、宿主也没有 `llm-qoder` 设置命名空间。本页的 Qoder 卡片是只读状态 + 指路，不提供令牌输入（`remote.credentials` 在本页未被使用）；要真正配置 Qoder，需要先装 `@yeeeck/dsh-connect-qoder`。

### 0.4.2：一次发布没生效、一次读取读错了字段

0.4.1 装上后 All Auto 设置页仍然是"还没有候选数据"，勾选框一个都不出现。查下来是**两个独立的错**，都在宿主与页面之间的那份契约上。

**其一：宿主发布候选池的代码从来没跑起来。**

`publish()` 里写的是：

```js
if (typeof ref.set !== 'function') return   // ← 恒真，每次都在这里返回
ref.set(snapshot)
```

真实 ref 没有 `.set`（见上一节）。所以候选池一次都没被发布过，页面拿到的 `candidates` 永远是空数组。修法：发布改走 `configEditor.edit()`（唯一通路），`flushPool()` 单飞 + 失败重试 + 出声。

**其二：页面把远程返回值当裸值读。**

`ctx.remote.<ns>.<method>()` 在真实宿主里恒回 `RemoteResult`：成功 `{ ok: true, value }`，被拒 `{ ok: false, error: { code, message } }`，且**拒绝是返回值、不是抛异常**。而 `client.js` 一直这样写：

```js
providers = await remote.llm.listProviders()          // 信封，不是数组
namespaces = described.namespaces                     // 信封上没有这个字段
```

结果是 `Array.isArray(信封) === false` → `providersKnown` 恒 false；`described.namespaces` 恒 `undefined` → `[]`。于是不管宿主发布成没成功，页面都停在"还没有候选数据"，模型总览也一行都渲染不出来。

契约不是猜的，三处官方调用点写法一致：

| 出处 | 写法 |
| --- | --- |
| `dsh-client-ui-settings/src/client/settings-mirror.ts` | `response.ok ? { view: response.value } : { failure: response.error.message }` |
| `dsh-client-ui-settings-models/src/client/store.ts` | `if (!registered.ok) failLoad(registered.error.message)` |
| `dsh-client-ui-settings-models/src/client/operations.ts` | `if (!response.ok) … code === 'settings/conflict' ? conflict : refused` |

`@deepseek-ai/dsh-api-remotes` 只是把 `RemoteResult` 类型再导出，**没有**提供解包帮助函数——每个消费者自己判 `ok`。

修法（`client.js`）：

- 新增 `unwrapRemote(response)`：`ok === true` 取 `value`；`ok === false` 抛一个带 `code` 的 `Error`（`messageOf` 照旧能显示）。**容错**：不像信封的返回值（非对象 / `ok` 不是布尔 / 既无 `value` 也无 `error`）原样返回——既保住旧替身，也避免把 `SettingsNamespaceView`（它自己就带一个 `value` 字段）误判成信封。
- 四个读点全部改成 `unwrapRemote(await …)`：`llm.listProviders`、`llm.listConfigurableProviders`、`settings.describe`、`llm.discoverModels`。
- `mutateAllAuto` 的收尾原来是"promise 解析了就 `done(true)`"——于是 `{ ok:false, error }` 被当成**保存成功**，界面显示勾上了而宿主根本没写。现在 `ok === false` 一律抛错走失败路径。
- **乐观锁冲突只重试一次**：候选池发布本身会推进 settings revision，用户手里那个 revision 可能刚好过期。命中 `error.code === 'settings/conflict'` 时重新 `settings.describe()` 取新 revision，再**原样**发一次同样的 ops；第二次仍冲突就放弃并显示原因。不重试的后果是：用户第一次勾选若恰好撞上宿主刚发布过候选池，会静默失败。
- 成功后用 mutate 回复里的视图替换本地那一行（`adopt`），下一次保存带的才是新 revision，而不是陈旧的那个。

这里有个判据陷阱值得单独记一笔：线上 code 是 **`'settings/conflict'`（斜杠）**，`settings-conflict` 只出现在散文与 README 里。照后者判，重试逻辑永远不触发——而且不会有任何报错，只是"偶尔勾选不生效"。

**替身与真实不一致，是这两次 bug 能一起活到线上的共同原因。** 所以测试也一起改：`.verify/client-page.mjs` 的假 Remote 现在默认**按信封回**（`envelope: false` 才回裸值，保留一条容错回归），并新增 P16（24 项）：

- P16a 信封下的读路径：命名空间读得到（`模型总览` 出现）、模型读得到、已排除数对、勾选框存在。
- P16b `describe` 被拒（`ok:false`）→ 显示原因，不假造表格。
- P16c 首次写回冲突 → 重读 → **只重试一次** → 成功且不显示"保存失败"，revision 7 → 8，两次 ops 完全相同。
- P16d 重试又冲突 → 不再重试（恰好 2 次写），显示"保存失败"，并回落宿主视图。
- P16e 非冲突拒绝（`settings/refused`）→ 不重试，显示 code 与原因。
- P16f 裸值仍容错（旧替身/回退时仍能写成功）。
- P16g 静态护栏：源码里不许再出现"裸 `await remote.*`"、`CONFLICT_CODE` 必须等于 `'settings/conflict'`、必须有 `response.ok === false` 分支。

反向验证过：把 `settings.describe()` 那一处 `unwrapRemote` 去掉，P15 立刻崩（勾选框都找不到），P16a 全红。

### 测试

- `.verify/patch-check.mjs` 从「只查裸包名唯一」扩到 **9 条功能锚点**：每个历史功能其实都靠某一行 patch 的某个 config 键在支撑——WorkBuddy 每日自动签到靠 `regions.cn.pool.autoCheckin`、Qoder 双区域靠 `enabledRegions` 的 `qoder-cn`/`qoder` 两个键、额度兜底靠 `from`/`targets`、All Auto 靠 `enabled`/`freeOnly`/`rotate`、集中页靠 `centralPage`。这些键被删或改错时**代码不会报错，功能只是静默消失**，所以钉住它们；要改配置可以，但得同时改断言，让删除变成一次显式决定。反向验证过：把 `autoCheckin: true` 改成 `FALSE` 后立刻 `exit=1` 并指名「行 free-workbuddy 里少了 autoCheckin: true」。
- `.verify/all-auto-unit.mjs` 132 项：A18–A31 覆盖 `priority` 排序（含未上榜模型排在最后）、`excludeModels` 与 `providers`/`freeOnly` 的叠加、候选快照发布（`until`/`status` 归一、`0` 表示已恢复）、JSON 相等不重复写、`invalidate()` 不清 `published`、以及"全部耗尽保持原序"。A18m 是 0.4.2 加的：替身 ref 改成**真实形态**（`Object.freeze({ get, [Symbol.for('cosmokit.volatile.write')] })`，没有 `.set`），并用假 `configEditor` 抓 `edit()` 的入参；另有静态钉禁止源码里再出现 `ref.set(`、要求发布必须经过 `editor.edit(entry`。0.4.x 的死代码连同那个宽松替身一起被删掉了。
- `.verify/reset-unit.mjs` 13 项：在临时 `DSH_HOME` 里真跑 `node bin.js reset`，断言全清 / 单条清 / 文件不存在时不报错 / 不触碰其他文件。
- `.verify/portability.mjs` 89 项：把 Linux/安卓上必然不同的变量全换掉（带空格与中文的 `DSH_HOME`、只改 `USERPROFILE`/`HOME`、幂等、`doctor`），并静态禁止盘符/`%APPDATA%`/`powershell`/`.cmd`/手写分隔符拼接、禁止 README 带 BOM。
- `.verify/client-register.mjs` 29 项：上面 R1–R8 八条路径。R1–R4 是加载器本身的四条，R5/R6 是**「注册成功了，但初始化内部炸了」**（R5 让 `ctx.locale.register` 抛、R6 让 `ctx.slots.register` 抛）——若没有 try/catch 就会留下半注册的页面，症状和原始故障一模一样；断言三件事：`apply` 不抛、页面**仍然注册**成 `free-models`、错误原文**进了 console**（不吞）。R7/R8 是 0.4.1 新加的两条，直接钉住本次线上故障：**同一份脚本换 URL 求值两次，两次都必须 `load()`**（反向验证：把幂等旗标加回去立刻失败），以及**loader 判重时必须当成功**（不许报 `registration failed`）。
- `.verify/client-page.mjs` 117 项（P1–P16）：P15 用假 `settings.mutate` 记录调用，断言**写到哪一行（`free-all-auto`）、哪个 op/path、哪个 revision、什么值**；写回失败时页面显示「保存失败」且回落到宿主视图；没有 `free-all-auto` 视图时退回静态卡片不崩。P16（24 项，0.4.2）把假 Remote 改成**按 `RemoteResult` 信封回**（`envelope: false` 才回裸值），覆盖信封下的读路径、`describe` 被拒、冲突重试一次 / 重试仍冲突 / 非冲突拒绝不再重试、裸值容错，外加三条静态护栏（不许裸 `await remote.*`、冲突 code 必须是 `settings/conflict`、必须有 `ok === false` 分支）。
- `.verify/installed-tree.mjs`：逐文件 sha256 比对**已安装树与源码树**。`client-ids.mjs` 的 I6 只比 `package.json` 的 version，同版本号重打包或「改了源码忘了重装」时版本号是一样的，跑得却是旧代码——这个套件专门堵它，顺便断言没有多余文件（装了别的版本会露出来）。

## 依赖与许可

五个 provider 的源码以内联副本（`host/vendor/<目录>/`）随本包分发，版本与许可如下（均为 MIT）：

- [`dsh-llm-kilo-gateway`](https://github.com/aqiu817/dsh-llm-kilo-gateway) 1.0.0（Kilo 免费通道）
- [`dsh-opencode-bridge`](https://github.com/Vikrant-Aleph/dsh-opencode-bridge) 1.2.2
- [`dsh-connect-workbuddy`](https://github.com/dingminhua/dsh-connect-workbuddy) 5.31.1
- `@yeeeck/dsh-connect-qoder` 0.8.0
- `dsh-cursor-subscription` 0.6.12

`host/free-api.js` 里的上游协议常量（端点、UA、会话 id 编码、工具占位声明、`<env>` 块格式）**移植自 `dsh-opencode-bridge@1.2.2`（MIT）** 的 `lib/` 实现，未引入其运行时依赖；移植范围与原始版权声明见 `THIRD_PARTY_NOTICES.md`。

完整版权与移植声明见 `THIRD_PARTY_NOTICES.md`。本包自身亦为 MIT。