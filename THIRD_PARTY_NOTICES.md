# 第三方声明

本包以**源码内联（vendoring）** 方式再分发以下五个 MIT 项目：`dsh-opencode-bridge`、`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription`、`dsh-llm-kilo-gateway`。这五个项目的源码整棵复制在本包的 `host/vendor/<dir>/` 目录内，随本包一起分发；它们的版权归各自作者所有，均以 MIT 许可发布，因此本包按 MIT 的要求随包附带各项目的版权声明与许可全文（见文末「随包附带的版权行与许可全文」）。除这五个 vendored 项目外，本包自己的运行时代码（兼容修复、免费模型直连客户端、额度兜底路由、All Auto 轮换）为原创。

## 源码内联（vendoring）说明

此前本包是「配置型 bundle」：在自己的 `package.json` 里把上述五个插件列为 npm 依赖，由 profile 分别安装，再用 `cordis.patch.yml` 把它们挂进同一个 profile。现在改为源码内联：

- 为什么这么做：整个功能只注册**一个**插件（本包），不再需要在 profile 里为每个上游各装一个独立插件包，也不再依赖 profile 的 `node_modules` 里恰好存在某一版本。
- 放在哪：五个项目的源码在 `host/vendor/dsh-opencode-bridge/`、`host/vendor/dsh-connect-workbuddy/`、`host/vendor/dsh-connect-qoder/`、`host/vendor/dsh-cursor-subscription/`、`host/vendor/dsh-llm-kilo-gateway/`，目录名与真实包名不完全相同（Qoder 的包名带 `@yeeeck/` scope）。
- 如何加载：`cordis.patch.yml` 里对应行的 `name` 指向 `./host/vendor/<dir>/lib/index.js`，加载器解析到的是本包内的这份副本，而不是 `node_modules` 里的另一份。
- 上游更新怎么跟进：没有自动同步机制。上游发版后需要人工把新的源码复制进 `host/vendor/<dir>/`，核对 `package.json`（名称、版本、许可证、依赖）与本文件记录的版权行，并重新套用下文提到的本包兼容补丁；本包的 `package.json` 的 `dependencies` 已清空，`npm` / `pnpm` 不会代为更新这些副本。

## 宿主提供的依赖

`@earendil-works/pi-ai` 是 `dsh-connect-workbuddy` 与 `@yeeeck/dsh-connect-qoder` 的运行依赖，但**不在**本包的 `host/vendor/` 里，由宿主环境（`$DSH_HOME/node_modules`）提供，本包不随包分发它，也不对它做任何改写。

## 本包自有的运行时片段

### host/fix-code-mode.js

本包原创，MIT。作用：在宿主进程内探测 `@deepseek-ai/dsh-tool-executor-ptc` 的真实导出表，必要时把 `dsh-opencode-bridge` 中已失效的 `renderToolsSdkPy` 导入改写为两版都有的 `renderToolsSdk`；判定不确定时不改任何文件。查找目标时**先查本包自带的 vendored 副本**（`host/vendor/<dir>/`，也就是 patch 行实际加载的那一份），找不到才回退到 profile 的 `node_modules/<pkg>/`（旧安装或从源码目录运行的场景）。`dsh-llm-kilo-gateway` 的两处兼容改动已经直接落在 vendored 副本里（见下文该包小节），因此这一项在正常情况下只报 `nothing-to-fix`，该文件在此仅作为诊断与兜底。安装目录只读（`EROFS`/`EACCES`）时明确报出该原因，而不是静默失败。

### host/free-fallback.js

本包原创，MIT。作用：挂 `llm/stream` 瀑布，仅在“来源通道报免费额度用尽、且尚未向调用方输出任何内容”时，把同一请求改投到下一条**已配置**的通道（默认 Kilo）。不改写请求内容、不更换出口 IP、不触碰任何登录态，也不做任何绕过配额的操作；已输出内容后绝不切换。该文件不含任何第三方代码。

### host/free-api.js（移植部分）

本包原创代码，但其中**上游协议常量与请求塑形规则移植自 `dsh-opencode-bridge@1.2.2`（MIT，作者 Vikrant-Aleph）** 的 `lib/` 实现，用于让本包拥有一份不依赖其运行时的直连客户端（OpenCode Zen 匿名通道，另提供 OpenAI 兼容服务与自检）。这段移植与本包的 vendoring 是两件事：vendored 副本是完整的第三方源码，`host/free-api.js` 则是本包自己的实现。移植范围：

- 推理端点与 `provider.api` 的取值方式（`https://opencode.ai/inference/v1/chat/completions`）
- 客户端身份头（`authorization: Bearer public`、`x-opencode-client: cli`、`user-agent: opencode/latest/2.2.0/cli`）
- 会话 id 编码（`ses_` + 递减十六进制 + 随机 base62）与 `x-opencode-session*` / `x-session-*` 头的发法
- 项目身份哈希（`git-remote:` / `directory:` / `global` 三种前缀的 sha1）
- 工具占位声明（`read` 锚点）的字段与文案
- `<env>` 系统块的行格式与追加位置
- 请求体的字段顺序（`model, messages, tools, stream, stream_options, max_completion_tokens`）

未复制：其目录缓存策略、代理池、Bun/TLS 形态、PTC 相关代码。原始仓库与许可证：https://github.com/Vikrant-Aleph/dsh-opencode-bridge

## 随包再分发的五个项目

### dsh-opencode-bridge 1.2.2

- 目录：`host/vendor/dsh-opencode-bridge/`
- 作者：Vikrant-Aleph（其 `package.json` 未填 `author` 字段，此处取自仓库 owner）
- 版权：Copyright (c) 2026 dsh-opencode-free contributors（其随包 `LICENSE` 原文）
- 仓库：https://github.com/Vikrant-Aleph/dsh-opencode-bridge
- 许可证：MIT，许可全文与版权行随包附带在 `host/vendor/dsh-opencode-bridge/LICENSE`（全文另见文末）
- 提供：OpenCode Zen 免费模型的匿名通道（模型目录发现、请求塑形、可选 Bun 形态 TLS）
- 说明：其 `TECHNICAL.md` 记录了本包所依赖的匿名准入结论（客户端身份头、工具声明、`<env>` 块、TLS 密码套件顺序）及其证据日期。

### dsh-connect-workbuddy 5.31.1

- 目录：`host/vendor/dsh-connect-workbuddy/`
- 作者：LaoDing（dingminhua）
- 版权：Copyright (c) 2026 LaoDing（其 `package.json` 的 `copyright` 字段与随包 `LICENSE` 一致）
- 仓库：https://github.com/dingminhua/dsh-connect-workbuddy
- 许可证：MIT，许可全文与版权行随包附带在 `host/vendor/dsh-connect-workbuddy/LICENSE`（全文另见文末）
- 提供：WorkBuddy 国内版 / 国际版模型接入，含不需要桌面端的浏览器扫码登录（`/v2/plugin/auth/state` → `/v2/plugin/auth/token` → `/v2/plugin/account`）、积分倍率读取与模型管理
- 运行依赖：`@earendil-works/pi-ai` 由宿主提供（见上文「宿主提供的依赖」），不在本包的 vendored 目录里
- 其自身的致谢名单（本文件仅按要求转述来源）包括：`corrinehu/dsh-workbuddy-connect`、`Sliverkiss/workbuddy2api`、`hawklithm/workbuddy2api`、`dingminhua/dsh-connect-trae`、`franksong2702/dsh-codex-connect` 等，详见其仓库的 `THIRD_PARTY_NOTICES.md`。

### @yeeeck/dsh-connect-qoder 0.8.0

- 目录：`host/vendor/dsh-connect-qoder/`（包名带 `@yeeeck/` scope，目录名不带）
- 作者：YeEeck
- 仓库：https://github.com/YeEeck/dsh-connect-qoder
- 版权：其上游发布物**未附带 `LICENSE` 文件**，故没有可引用的版权行原文；本包按 MIT 标准文本补齐许可全文，版权行取自其 `package.json` 的 `author` 字段（YeEeck），并在文末单独标注这一节的来源（见「`@yeeeck/dsh-connect-qoder`：上游发布物未附带 LICENSE 文件…」）。
- 许可证：MIT（npm 元数据 `license: MIT`）
- 提供：Qoder 国内版（`qoder.cn`；`qoder.com.cn` 为同一站点的别名，实测两者均 200 且同站）与国际版（`qoder.com`）模型接入；自带 PKCE 设备码登录（授权路由见其 `lib/client.js`，host 侧实现在 `lib/index.js`），登录态落盘 `$DSH_HOME/.qoder-auth.<region>.json`；零运行时依赖、无安装脚本
- 已知平台限制（上游实现如此，非本包改动）：读取 Qoder 桌面端既有登录态的实现仅覆盖 Windows（非 win32 直接返回“暂无受支持的钥匙串路径”）；顶部静态 `import { DatabaseSync } from "node:sqlite"`，要求 Node ≥ 22.5 且构建启用 SQLite
- 签到：只有卡片上的手动「签到」按钮，无自动签到开关

### dsh-cursor-subscription 0.6.12

- 目录：`host/vendor/dsh-cursor-subscription/`
- 作者：orrinzeng
- 版权：Copyright (c) 2026 dsh-cursor-subscription contributors（其随包 `LICENSE` 原文）
- 仓库：https://github.com/orrinzeng/dsh-cursor-subscription
- 许可证：MIT，许可全文与版权行随包附带在 `host/vendor/dsh-cursor-subscription/LICENSE`（全文另见文末）
- 提供：Cursor 模型接入；通过 `ctx.llm.registerAdapter(['cursor-subscription'], …)` 注册适配器，模型清单由 `GetUsableModels` 动态下发；登录为浏览器 PKCE 授权，token 约 2 个月有效期
- 端点形态：Connect-Protobuf over HTTP/2（`agent.v1.AgentService/Run`），带 `content-type: application/connect+proto`、`connect-protocol-version: 1`、`te: trailers`、`x-cursor-client-type: cli` 等头；HTTP/1.1 回退为 `RunSSE` + `BidiService/BidiAppend`
- 唯一运行依赖：`@deepseek-ai/schemastery`（纯 JS）；无原生模块、无安装脚本
- 注意：其内置兜底模型表为付费档 id（`claude / gpt / gemini` 系列），仅在 `GetUsableModels` 失败时使用；`x-cursor-client-version` 为硬编码值，可能随上游客户端发版而失效

### dsh-llm-kilo-gateway 1.0.0

- 目录：`host/vendor/dsh-llm-kilo-gateway/`
- 作者：aqiu817（https://github.com/aqiu817）
- 版权：Copyright (c) 2026 aqiu817（其随包 `LICENSE` 原文）
- 仓库：https://github.com/aqiu817/dsh-llm-kilo-gateway
- 许可证：MIT，许可全文与版权行随包附带在 `host/vendor/dsh-llm-kilo-gateway/LICENSE`（全文另见文末）
- 提供：Kilo Gateway 的免费模型接入；从 Kilo Gateway 模型目录自动发现 `isFree` 模型（默认每日刷新），匿名即可用（无需登录），也可在设置页填入自己的 Kilo API Key（写入宿主凭据，或环境变量 `KILO_API_KEY`）；端点默认 `https://api.kilo.ai`
- 零运行时依赖、无原生模块、无安装脚本
- 注意（上游免费层的性质，非本包改动）：匿名访问按**出口 IP** 计 200 请求/小时，同一出口 IP 上的其他用户/设备会互相挤占；其 `README` 自述一次实测目录共 401 个模型、其中 16 个免费，且这 16 个**全部**标注 `mayTrainOnYourPrompts: true` —— **不要向这些模型发送敏感内容**；免费清单会轮换（部分模型带明确到期日），插件按 `refreshIntervalMs` 刷新自愈；上游还会对部分免费模型做并发限流（`429`）
- 已知平台边界：其通知端点默认占用 `127.0.0.1:9876`，**两个宿主同时运行时旧进程会占住端口**，新进程的端点会保持关闭（可在设置页把端口改为 `0` 关闭该端点）
- **本包对它的兼容改动（已烘入 vendored 副本）**：`@deepseek-ai/dsh-llm` 在 0.2.3-alpha.2 移除了 `assertUsableApiKey` 导出，而该包 1.0.0 仍静态导入它，导致整行在导入阶段失败。此前（0.2.6 起）的做法是运行时改写客户机 `node_modules` 里的文件并留 `.dsh-backup` 备份；现在这两处改动直接落在随包分发的源码里：`host/vendor/dsh-llm-kilo-gateway/lib/index.js` 不再静态导入该名字，而是在同一位置内联一份本包自写的等价实现（约 40 行：`trim` 后非空、只允许可打印 ASCII，报错用 `LlmError` + `INVALID_CREDENTIAL_CODE`，不回显凭据）；`lib/client.js` 里的浏览器模块注册名也已是裸包名 `dsh-llm-kilo-gateway`，与加载器按包名认行的规则一致。改动的**内容与语义与以前完全相同**，改变的是载体：从“运行时改写安装副本”变成“vendored 副本本身就带改动”，不再有运行时写入、也不再有新增的 `.dsh-backup`。该目录内以 `.dsh-backup` 结尾的文件是上游原件，仅作对照留存，运行时不加载。上游后续发版时，这两处改动需要人工重新套用到新的副本上；若上游已自行修复，则直接采用上游写法即可。
- 同类包辨析：`@huanx/kilo-zen2dsh` 会把 OpenCode Zen 再注册一遍（与本包的 `dsh-opencode-bridge` 行重复），故不采用

## 上游服务

- OpenCode Zen：https://opencode.ai/docs/console/models/
- WorkBuddy（腾讯）国内版：https://www.codebuddy.cn ；国际版：https://www.workbuddy.ai
- Qoder 国内版：https://qoder.cn （`qoder.com.cn` 为同一站点的别名，实测两者均 200）；国际版：https://qoder.com
- Cursor：https://cursor.com
- Kilo：https://kilo.ai （API 端点为 `https://api.kilo.ai`，模型目录与免费层说明见其站点）

本包与 OpenCode、腾讯、WorkBuddy、Qoder、Cursor、Kilo、DeepSeek 均无关联，也未获其授权或认可；文中出现的名称仅用于描述兼容关系，商标权利归各自所有。

## 随包附带的版权行与许可全文

以下五个项目均以 MIT 发布，本包随包再分发了它们的源码，因此按 MIT 要求在包内附带版权声明与许可全文：其中四个项目的许可全文与版权行来自其随包 `LICENSE`，随 vendored 副本一起位于 `host/vendor/<dir>/LICENSE`；`@yeeeck/dsh-connect-qoder` 的上游发布物没有 `LICENSE` 文件，其版权行取自 `package.json` 的 `author` 字段，许可全文按 MIT 标准文本补齐（见下一小节）。各版权行均照抄原文，未作推断：

- `dsh-opencode-bridge` 1.2.2：`Copyright (c) 2026 dsh-opencode-free contributors`（仓库维护者 Vikrant-Aleph）—— `host/vendor/dsh-opencode-bridge/LICENSE`
- `dsh-connect-workbuddy` 5.31.1：`Copyright (c) 2026 LaoDing` —— `host/vendor/dsh-connect-workbuddy/LICENSE`
- `dsh-cursor-subscription` 0.6.12：`Copyright (c) 2026 dsh-cursor-subscription contributors` —— `host/vendor/dsh-cursor-subscription/LICENSE`
- `dsh-llm-kilo-gateway` 1.0.0：`Copyright (c) 2026 aqiu817` —— `host/vendor/dsh-llm-kilo-gateway/LICENSE`
- `@yeeeck/dsh-connect-qoder` 0.8.0：作者 YeEeck；npm 元数据 `license: MIT`，发布物未附带 `LICENSE` 文件，版权行取自其 `package.json` 的 `author` 字段 —— 见下一小节

### `@yeeeck/dsh-connect-qoder`：上游发布物未附带 LICENSE 文件，此处按 MIT 标准文本补齐，版权行取自其 `package.json` 的 `author` 字段（YeEeck）

本包再分发了 `@yeeeck/dsh-connect-qoder` 0.8.0 的源码（`host/vendor/dsh-connect-qoder/`）。该包的发布物内没有 `LICENSE` 文件，只在 npm 元数据里声明了 `license: MIT`，因此没有可照抄的版权行原文。为满足 MIT 关于「随副本附带版权声明与许可声明」的要求，这里按 MIT 标准文本补齐许可全文，版权行取 `package.json` 的 `author` 字段值：

Copyright (c) 2026 YeEeck

这一行是依据 `author` 字段补齐的，不是上游 `LICENSE` 原文；若上游日后补充了自己的 `LICENSE`，应以该文件为准替换本节。

### MIT License（以下五个项目相同）

上述五个项目（`dsh-opencode-bridge`、`dsh-connect-workbuddy`、`@yeeeck/dsh-connect-qoder`、`dsh-cursor-subscription`、`dsh-llm-kilo-gateway`）均以 MIT 许可发布，许可全文相同，各项目分别适用上文列出的对应版权行：

MIT License

Copyright (c) 2026 dsh-opencode-free contributors
Copyright (c) 2026 LaoDing
Copyright (c) 2026 YeEeck
Copyright (c) 2026 dsh-cursor-subscription contributors
Copyright (c) 2026 aqiu817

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
