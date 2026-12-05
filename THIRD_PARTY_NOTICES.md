# 第三方声明

本包以**配置型 bundle** 为主体：把五个第三方插件挂进同一个 profile，并附带一小段本包自己的运行时代码（兼容修复、免费模型直连客户端、额度兜底路由）。以下项目版权归各自作者所有，均以 MIT 许可发布。依赖的许可证随依赖安装落地（装进 profile 的 `node_modules` 里即带各自的 `LICENSE`）；本包**移植**了 `dsh-opencode-bridge` 的协议常量与请求塑形逻辑，故随包附带其版权行与 MIT 许可全文（见文末「随包附带的版权行与许可全文」）。

## 本包自有的运行时片段

### host/fix-code-mode.js

本包原创，MIT。作用：在宿主进程内探测 `@deepseek-ai/dsh-tool-executor-ptc` 的真实导出表，必要时把 `dsh-opencode-bridge` 中已失效的 `renderToolsSdkPy` 导入改写为两版都有的 `renderToolsSdk`；判定不确定时不改任何文件。安装目录只读（`EROFS`/`EACCES`）时明确报出该原因，而不是静默失败。

### host/free-fallback.js

本包原创，MIT。作用：挂 `llm/stream` 瀑布，仅在“来源通道报免费额度用尽、且尚未向调用方输出任何内容”时，把同一请求改投到下一条**已配置**的通道（默认 Kilo）。不改写请求内容、不更换出口 IP、不触碰任何登录态，也不做任何绕过配额的操作；已输出内容后绝不切换。该文件不含任何第三方代码。

### host/free-api.js（移植部分）

本包原创代码，但其中**上游协议常量与请求塑形规则移植自 `dsh-opencode-bridge@1.2.2`（MIT，作者 Vikrant-Aleph）** 的 `lib/` 实现，用于让本包能在不引入其运行时依赖的前提下直接调用同一免费通道。移植范围：

- 推理端点与 `provider.api` 的取值方式（`https://opencode.ai/inference/v1/chat/completions`）
- 客户端身份头（`authorization: Bearer public`、`x-opencode-client: cli`、`user-agent: opencode/latest/2.2.0/cli`）
- 会话 id 编码（`ses_` + 递减十六进制 + 随机 base62）与 `x-opencode-session*` / `x-session-*` 头的发法
- 项目身份哈希（`git-remote:` / `directory:` / `global` 三种前缀的 sha1）
- 工具占位声明（`read` 锚点）的字段与文案
- `<env>` 系统块的行格式与追加位置
- 请求体的字段顺序（`model, messages, tools, stream, stream_options, max_completion_tokens`）

未复制：其目录缓存策略、代理池、Bun/TLS 形态、PTC 相关代码。原始仓库与许可证：https://github.com/Vikrant-Aleph/dsh-opencode-bridge

## 运行依赖

### dsh-opencode-bridge 1.2.2

- 作者：Vikrant-Aleph（其 `package.json` 未填 `author` 字段，此处取自仓库 owner）
- 版权：Copyright (c) 2026 dsh-opencode-free contributors（其随包 `LICENSE` 原文）
- 仓库：https://github.com/Vikrant-Aleph/dsh-opencode-bridge
- 许可证：MIT（全文见文末「随包附带的版权行与许可全文」）
- 提供：OpenCode Zen 免费模型的匿名通道（模型目录发现、请求塑形、可选 Bun 形态 TLS）
- 说明：其 `TECHNICAL.md` 记录了本包所依赖的匿名准入结论（客户端身份头、工具声明、`<env>` 块、TLS 密码套件顺序）及其证据日期。

### dsh-connect-workbuddy 5.31.1

- 作者：LaoDing（dingminhua）
- 仓库：https://github.com/dingminhua/dsh-connect-workbuddy
- 版权：Copyright (c) 2026 LaoDing（其 `package.json` 的 `copyright` 字段与随包 `LICENSE` 一致）
- 许可证：MIT（全文见文末「随包附带的版权行与许可全文」）
- 提供：WorkBuddy 国内版 / 国际版模型接入，含不需要桌面端的浏览器扫码登录（`/v2/plugin/auth/state` → `/v2/plugin/auth/token` → `/v2/plugin/account`）、积分倍率读取与模型管理
- 其自身的致谢名单（本包不复制其代码，仅按要求转述来源）包括：`corrinehu/dsh-workbuddy-connect`、`Sliverkiss/workbuddy2api`、`hawklithm/workbuddy2api`、`dingminhua/dsh-connect-trae`、`franksong2702/dsh-codex-connect` 等，详见其仓库的 `THIRD_PARTY_NOTICES.md`。

### @yeeeck/dsh-connect-qoder 0.8.0

- 作者：YeEeck
- 许可证：MIT（npm 元数据 `license: MIT`）；该包发布物**未随包附带 `LICENSE` 文件**（本机 `node_modules/@yeeeck/dsh-connect-qoder/` 内没有），故没有可引用的版权行与许可正文，此处仅按 npm 元数据与作者署名记录
- 提供：Qoder 国内版（`qoder.cn`；`qoder.com.cn` 为同一站点的别名，实测两者均 200 且同站）与国际版（`qoder.com`）模型接入；自带 PKCE 设备码登录（授权路由见其 `lib/client.js`，host 侧实现在 `lib/index.js`），登录态落盘 `$DSH_HOME/.qoder-auth.<region>.json`；零运行时依赖、无安装脚本
- 已知平台限制（上游实现如此，非本包改动）：读取 Qoder 桌面端既有登录态的实现仅覆盖 Windows（非 win32 直接返回“暂无受支持的钥匙串路径”）；顶部静态 `import { DatabaseSync } from "node:sqlite"`，要求 Node ≥ 22.5 且构建启用 SQLite
- 签到：只有卡片上的手动「签到」按钮，无自动签到开关

### dsh-cursor-subscription 0.6.12

- 作者：orrinzeng
- 版权：Copyright (c) 2026 dsh-cursor-subscription contributors（其随包 `LICENSE` 原文）
- 许可证：MIT（随包 `LICENSE` 保留在 `node_modules/dsh-cursor-subscription/`，全文见文末「随包附带的版权行与许可全文」）
- 提供：Cursor 模型接入；通过 `ctx.llm.registerAdapter(['cursor-subscription'], …)` 注册适配器，模型清单由 `GetUsableModels` 动态下发；登录为浏览器 PKCE 授权，token 约 2 个月有效期
- 端点形态：Connect-Protobuf over HTTP/2（`agent.v1.AgentService/Run`），带 `content-type: application/connect+proto`、`connect-protocol-version: 1`、`te: trailers`、`x-cursor-client-type: cli` 等头；HTTP/1.1 回退为 `RunSSE` + `BidiService/BidiAppend`
- 唯一运行依赖：`@deepseek-ai/schemastery`（纯 JS）；无原生模块、无安装脚本
- 注意：其内置兜底模型表为付费档 id（`claude / gpt / gemini` 系列），仅在 `GetUsableModels` 失败时使用；`x-cursor-client-version` 为硬编码值，可能随上游客户端发版而失效

### dsh-llm-kilo-gateway 1.0.0

- 作者：aqiu817（https://github.com/aqiu817）
- 版权：Copyright (c) 2026 aqiu817（其随包 `LICENSE` 原文）
- 仓库：https://github.com/aqiu817/dsh-llm-kilo-gateway
- 许可证：MIT（随包 `LICENSE` 保留在 `node_modules/dsh-llm-kilo-gateway/`，全文见文末「随包附带的版权行与许可全文」）
- 提供：Kilo Gateway 的免费模型接入；从 Kilo Gateway 模型目录自动发现 `isFree` 模型（默认每日刷新），匿名即可用（无需登录），也可在设置页填入自己的 Kilo API Key（写入宿主凭据，或环境变量 `KILO_API_KEY`）；端点默认 `https://api.kilo.ai`
- 零运行时依赖、无原生模块、无安装脚本
- 注意（上游免费层的性质，非本包改动）：匿名访问按**出口 IP** 计 200 请求/小时，同一出口 IP 上的其他用户/设备会互相挤占；其 `README` 自述一次实测目录共 401 个模型、其中 16 个免费，且这 16 个**全部**标注 `mayTrainOnYourPrompts: true` —— **不要向这些模型发送敏感内容**；免费清单会轮换（部分模型带明确到期日），插件按 `refreshIntervalMs` 刷新自愈；上游还会对部分免费模型做并发限流（`429`）
- 已知平台边界：其通知端点默认占用 `127.0.0.1:9876`，**两个宿主同时运行时旧进程会占住端口**，新进程的端点会保持关闭（可在设置页把端口改为 `0` 关闭该端点）
- **本包对它的运行时改动（0.2.6 起）**：`@deepseek-ai/dsh-llm` 在 0.2.3-alpha.2 移除了 `assertUsableApiKey` 导出，而该包 1.0.0 仍静态导入它，导致整行在导入阶段失败。本包的兼容层 `host/fix-code-mode.js` 会在加载前把安装副本 `lib/index.js` 里的**一个导入名字**摘掉，并在同一语句位置**追加一段本包自写的等价实现**（约 40 行：`trim` 后非空、只允许可打印 ASCII，报错用 `LlmError` + `INVALID_CREDENTIAL_CODE`，不回显凭据），原文件备份为 `lib/index.js.dsh-backup`。这属于为兼容运行环境而对第三方代码做的本地修补，**不改变该包的任何功能语义**；本包不重新分发该包，`npm`/`pnpm` 安装时仍是从上游取得的原版。若上游后续自行修复，该改写会自动空转（记为 `nothing-to-fix`）
- 同类包辨析：`@huanx/kilo-zen2dsh` 会把 OpenCode Zen 再注册一遍（与本包的 `dsh-opencode-bridge` 行重复），故不采用

## 上游服务

- OpenCode Zen：https://opencode.ai/docs/console/models/
- WorkBuddy（腾讯）国内版：https://www.codebuddy.cn ；国际版：https://www.workbuddy.ai
- Qoder 国内版：https://qoder.cn （`qoder.com.cn` 为同一站点的别名，实测两者均 200）；国际版：https://qoder.com
- Cursor：https://cursor.com
- Kilo：https://kilo.ai （API 端点为 `https://api.kilo.ai`，模型目录与免费层说明见其站点）

本包与 OpenCode、腾讯、WorkBuddy、Qoder、Cursor、Kilo、DeepSeek 均无关联，也未获其授权或认可；文中出现的名称仅用于描述兼容关系，商标权利归各自所有。

## 随包附带的版权行与许可全文

五个依赖插件均以 MIT 发布，其许可证随依赖安装落地在本机 profile 的 `node_modules/<pkg>/LICENSE`；本包真正**移植**的是 `dsh-opencode-bridge` 的协议常量与请求塑形逻辑（范围见上文「host/free-api.js（移植部分）」），因此按 MIT 要求在包内附带其版权行与许可全文。各包版权行均取自其 `package.json` / 随包 `LICENSE` 原文，未作推断：

- `dsh-opencode-bridge` 1.2.2：`Copyright (c) 2026 dsh-opencode-free contributors`（仓库维护者 Vikrant-Aleph）
- `dsh-connect-workbuddy` 5.31.1：`Copyright (c) 2026 LaoDing`
- `dsh-cursor-subscription` 0.6.12：`Copyright (c) 2026 dsh-cursor-subscription contributors`
- `dsh-llm-kilo-gateway` 1.0.0：`Copyright (c) 2026 aqiu817`
- `@yeeeck/dsh-connect-qoder` 0.8.0：作者 YeEeck；npm 元数据 `license: MIT`，但该包发布物未附带 `LICENSE` 文件，故没有可引用的版权行

### MIT License（`dsh-opencode-bridge`，本包移植其协议常量与请求塑形逻辑）

MIT License

Copyright (c) 2026 dsh-opencode-free contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.