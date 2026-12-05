# DSH 插件 dsh-free-models 换机交接文档（版本 0.4.13）

## 1. 迁移概述

- **当前运行环境**：Windows 电脑 DSH Desktop，Web GUI 曾运行在 `http://127.0.0.1:56621`，当前 GUI 端口可能已变，以实际 `http://127.0.0.1:<PORT>` 为准。
- **迁移目标**：Android 设备（DSHA，Linux）上运行同一插件。
- **插件名称**：`dsh-free-models`
- **版本号**：`0.4.13`
- **源码所在目录**：`D:\DSH\反代`

核心文件清单：
- `package.json`（插件清单与依赖声明）
- `cordis.patch.yml`（Cordis 补丁/配置，含 All Auto 轮换参数）
- `bin.js`、`client.js`、`host/*.js`、`locale/*.json`、`icon.svg`、`README.md`、`docs/*.md`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`.verify/*.mjs`
- `dist\dsh-free-models-0.4.13-all-files.zip`（如存在，全部文件打包）
- `dist\dsh-free-models-0.4.13.tgz`（如存在，pnpm pack 产物，优先用于安装）
- `dist\dsh-free-models-0.4.12.tgz`（如存在，紧急回滚用）

## 2. Windows 端导出

### 要拷走的目录/文件

从 `D:\DSH\反代` 拷取以下内容到 Android/Linux 设备：

| 范围 | 说明 |
|------|------|
| 插件源码根目录 | `package.json`、`cordis.patch.yml`、`bin.js`、`client.js`、`host/*.js`、`locale/*.json`、`icon.svg`、`README.md`、`docs/`、`LICENSE`、`THIRD_PARTY_NOTICES.md` |
| 打包产物 | `dist\dsh-free-models-0.4.13-all-files.zip`（如有） |
| pnpm pack 产物 | `dist\dsh-free-models-0.4.13.tgz`（如有，推荐直接用于安装） |
| 回滚产物 | `dist\dsh-free-models-0.4.12.tgz`（如有，保留以备降级） |

### 不要拷的内容

- `node_modules/` —— 依赖在目标设备上由宿主/平台提供，不随插件迁移。
- DSH 运行时 `app.asar` —— 属于 DSH 宿主运行时，目标设备自行安装 DSHA/DSH 后已包含，不应拷贝。
- 已安装的 DSH profile —— profile 属于设备级配置，不直接拷贝 Windows 上的 `.dsh` 目录；凭据与配置按第 3 章单独迁移。

## 3. DSH 凭据与配置迁移

### 3.1 认证 Cookie 算法

换机后 GUI 端口可能不同，必须按新 authority 重新 mint auth Cookie，旧 Cookie 无效。

- **authority**：`127.0.0.1:<PORT>`（目标设备上的实际 DSH 端口）
- **Cookie 名**：`dsh-auth-` + `base64url(sha256(authority))`
- **签名密钥**：从 `~/.dsh/.credentials.yaml`（Android/Linux 对应位置；Windows 原路径 `C:\Users\lenovo\.dsh\.credentials.yaml`）的 `client-connection/browser-session.secret` 读取，base64url 解码后得到 32 字节密钥。
- **body**：`base64url(JSON {version:1, authority, issuedAt, expiresAt})`
- **Cookie value**：`v1.<body>.<base64url(HMAC-SHA256(secret, body))>`

### 3.2 Android/Linux 上 `.dsh` 目录对应位置

- 通常对应路径：`~/.dsh`
- 需要随设备/平台迁移或重新生成的文件：
  - `.credentials.yaml`（含 `browser-session.secret`，用于 mint 新 Cookie）
  - `dsh-free-models-quota.json`（插件配额台账文件）
  - 所在 profile 目录下的 `cordis.patch.yml`

### 3.3 重要提醒

换机后 GUI 端口可能变化，旧 authority 对应的 auth Cookie 在新设备上无效。必须用新的 `127.0.0.1:<PORT>` 重新计算并写入 Cookie，才能正常访问 Web GUI。

## 4. Android (DSHA) / Linux 安装步骤

1. **在 Linux 上安装运行环境**

   ```bash
   # 安装 Node.js ≥20.18.1 与 pnpm（示例，以发行版包管理器为准）
   sudo apt update
   sudo apt install -y nodejs npm
   npm install -g pnpm
   node -v   # 确认 ≥20.18.1
   pnpm -v
   ```

2. **把源码拷到设备**

   将 `D:\DSH\反代` 的源码（不含 `node_modules/`、`app.asar`）拷贝到 Android/Linux 设备上的工作目录，例如：

   ```bash
   mkdir -p ~/dsh-free-models
   cd ~/dsh-free-models
   ```

3. **安装依赖**

   ```bash
   pnpm install
   ```

   说明：仅 peer dependencies `@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery` 由宿主提供，本插件自身不需安装这两项。

4. **生成安装包**

   ```bash
   pnpm pack --pack-destination dist
   # 生成 dist/dsh-free-models-0.4.13.tgz
   ```

   如直接使用 Windows 端已打包好的 tgz，可跳过此步，使用 `dist/dsh-free-models-0.4.13.tgz`。

5. **用 DSH CLI 安装插件**

   ```bash
   dsh plugin --profile <profile> add file:./dist/dsh-free-models-0.4.13.tgz
   ```

   `<profile>` 以目标设备实际情况为准。

6. **确认 profile 路径（Android 上通常不同）**

   ```bash
   dsh profile list
   ```

   以输出的实际 profile 路径/名称为准，不要沿用 Windows 上的 profile 路径。

7. **启用 `include:free-models-page`**

   热重载方式：

   ```bash
   plugin_manager set_plugin include:free-models-page enabled:false
   plugin_manager set_plugin include:free-models-page enabled:true
   ```

   或直接重启 DSH 使配置生效。

## 5. All Auto 轮换参数（0.4.13 新增）

三项参数均在 `cordis.patch.yml` 的 `free-all-auto` 行 config 里修改，或在 DSH 设置页「更多设置」中调整：

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `stallTimeoutMs` | `120000`（2 分钟） | 当前候选在这个时间内没吐出任何内容，就判定为“无响应”并换下一个。设 0 或负数关掉此判断。 |
| `maxConsecutiveStalls` | `3` | 同一个模型连续这么多次无响应后，进入冷却不再参与轮换。 |
| `stallCooldownMs` | `10800000`（3 小时） | 达到连续无响应次数后，该模型冷却多久不参与轮换。 |

## 6. 已知限制 / 不可隐藏项

DSH 0.2.3-alpha.2 没有 API 隐藏其它插件的设置导航入口，因此「设置 → 免费模型总览」是单一操作页，但 Qoder、Cursor、WorkBuddy、Kilo、OpenCode 各自的独立设置页仍会保留在侧栏。这是宿主限制，非本插件 Bug。

## 7. 验证清单

安装完成后，按以下项确认生效：

- [ ] `settings.describe` 可查到 `free-models-page` 命名空间。
- [ ] `modelCatalog` 能看到 `kilo`、`all-auto`、`qoder-cn`、`workbuddy`、`cursor-subscription`、`opencode-bridge` 等 provider。
- [ ] 页面刷新后不应出现「免费模型总览 · 渲染异常」兜底卡片。

## 8. 紧急回滚

如果新版本（0.4.13）有问题，降回 `0.4.12`：

- 优先：若 `dist\dsh-free-models-0.4.12.tgz` 仍在，直接执行 `add file:` 覆盖安装即可降级。
- 否则：git 回退到 `0.4.12` 标签或对应提交，重新打包并安装。

---

## 交接确认

接收方签字：______________________

日期：______________________
