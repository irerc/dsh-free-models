/**
 * `dsh-free-models` 的浏览器半身：一个集中的「免费模型总览」设置页。
 *
 * 设计与边界（依据见各注释里的 path:line）：
 *
 * - 只注册**一个** `settings.section` 条目，id `free-models`、order 25；
 *   **不声明任何 `children` 子槽位**（避开未验证的子槽位声明守卫）。
 * - 只 `require('react')`；不 require 任何 `@deepseek-ai/*` 包。原因：这些包
 *   要么是 shell 的基线静态模块（`ui-primitives` / `ui-slots` 等），要么根本
 *   不该从插件里 require。本文件的全部 UI 都用手写 `react.createElement` +
 *   内联样式 + `--dsw-alias-*` 主题变量。
 * - **不导出 Config schema**：客户端导出 Config 会触发
 *   `client-modules: the Client face of ${id} exports a Config schema; synced
 *   configuration requires the Host schema alone`
 *   （`dsh-client-modules/src/client/entries.ts:116-117`）。配置只由
 *   `host/central.js` 导出，浏览器侧通过 `apply(ctx, config)` 的第二参读取。
 * - `apply()` 内部全程 try/catch：客户端插件激活失败会被桌面端当成致命
 *   web-boot 错误（"web boot: N entry did not activate"）。
 * - 数据全部来自已存在的**只读 `@Remote`** 方法，不新增宿主能力：
 *   `remote.llm.listProviders()` / `remote.llm.listConfigurableProviders()` /
 *   `remote.llm.discoverModels(ns, req)` / `remote.settings.describe()` /
 *   `remote.settings.mutate(ns, ops, revision)`。
 * - 这些方法**不抛错**，一律返回 `RemoteResult` 信封
 *   （`{ ok: true, value }` / `{ ok: false, error: { code, message } }`，
 *   定义在 `@deepseek-ai/dsh-api-gateway/client`；官方设置页 `settings-mirror.ts`
 *   与 `settings-models/src/client/store.ts` 的每个调用点都按 `response.ok` 读）。
 *   所以每次调用都必须经 `unwrapRemote()`——直接当裸值用会静默读到 `undefined`。
 *
 * 重复载入：宿主的 URL 形如 `plugins/??dsh-free-models/client.js&rev=<sha>`，同一个文件会在
 * 不同 URL 下被求值多次；因此**每次求值都必须调用 `load()`**，重复注册由 loader 判重。
 * 绝不能用「全局旗标 + return」来防重复——那会让某一次求值完全跳过注册，宿主报
 * `loaded without registering`。历史上就是为了这个踩过坑（见文件内注释）。
 */

(function () {
  'use strict'

  /** 当前版本（与 package.json 同步，便于页面上做诊断）。 */
  const VERSION = '0.4.15'

  /** 模块 id：与包名一致，`<包名>/client` 与裸包名会归一化到同一图行。 */
  const MODULE_ID = 'dsh-free-models'
  /** locale 命名空间。 */
  const NS = 'free-models-page'
  /** 设置页条目 id（导航身份：id + order）。 */
  const SECTION_ID = 'free-models'
  /** 导航排序；比厂商自带页（20/30/35）略靠后，避免抢位。 */
  const SECTION_ORDER = 25
  /** All Auto 那一行的设置命名空间（= 行 id `free-all-auto`）。 */
  const ALL_AUTO_NS = 'free-all-auto'
  /** `settings.mutate` 的乐观锁冲突码（`dsh-api-settings-controller` 的 `settings-conflict` 线上值）。 */
  const CONFLICT_CODE = 'settings/conflict'

  /**
   * Qoder 插件挂在宿主 `webServer` 上的路由前缀。
   *
   * 为什么走 HTTP 而不是 Remote：Qoder 自带的设置卡片注册在 `settings.plugin.item`
   * 槽位上，而这个槽位由 `@deepseek-ai/dsh-client-ui-settings-plugins` 渲染——
   * 本机这版 DSH 里**没有那个包**（`dsh/node_modules/@deepseek-ai` 下 351 个目录
   * 里不存在它），于是 Qoder 自己的界面永远不会出现。但它的宿主路由是用
   * `ctx.inject(['webServer'], …)` 无条件挂上的（见其 lib/index.js:10854），
   * 与设置页在不在无关，所以浏览器可以直接同源调用。
   */
  const QODER_BASE = '/plugins/dsh-connect-qoder'
  /** 本包自己在宿主上挂的路由前缀（额度记账查询/重置）。 */
  const SELF_BASE = '/plugins/dsh-free-models'

  /**
   * 界面风格：本地存储键与两个取值。默认 `miuix`（用户明确偏好 MIUIX 风格），
   * 可切到 `generic`（0.4.x 的通用细边框外观）。切换只影响本页渲染，不写入宿主配置。
   */
  const STYLE_STORAGE_KEY = 'dsh-free-models.style'
  const STYLE_MIUIX = 'miuix'
  const STYLE_GENERIC = 'generic'

  /**
   * 同源 JSON 调用。**不抛错给渲染层**：返回 `{ ok, status, body, error }`。
   *
   * `credentials: 'same-origin'` 与 `accept: application/json` 是这类路由的
   * 硬要求（`credentials:'same-origin'` 让 loopback 来源校验通过；accept 决定
   * 宿主用 JSON 而不是 HTML 错误页回答）。
   * @param {string} path 同源路径。
   * @param {object} [options] `{ method, body }`。
   * @returns {Promise<{ok: boolean, status: number, body: any, error: (string|undefined)}>} 结果。
   */
  async function fetchJson(path, options) {
    const settings = options === null || options === undefined ? {} : options
    const init = {
      method: typeof settings.method === 'string' ? settings.method : 'GET',
      headers: { accept: 'application/json' },
      credentials: 'same-origin',
    }
    if (settings.body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(settings.body)
    }
    let response
    try {
      response = await fetch(path, init)
    } catch (error) {
      return { ok: false, status: 0, body: undefined, error: messageOf(error) }
    }
    let body
    let text = ''
    try {
      text = await response.text()
      body = text === '' ? undefined : JSON.parse(text)
    } catch (error) {
      body = undefined
    }
    if (response.ok !== true) {
      const detail = body !== null && typeof body === 'object' && typeof body.error === 'string'
        ? body.error
        : (text !== '' ? text.slice(0, 200) : 'HTTP ' + String(response.status))
      return { ok: false, status: response.status, body: body, error: detail }
    }
    return { ok: true, status: response.status, body: body, error: undefined }
  }

  // 注意：这里**刻意没有**「已经载入过就 return」的全局旗标。
  //
  // 曾经的写法是 `if (globalThis.__DSH_FREE_MODELS_PAGE_LOADED__) return`，理由是
  // "避免重复注册"。它在真实宿主里是致命的：宿主按 `plugins/??dsh-free-models/client.js&rev=<新>`
  // 这样的多入口 URL 载入本模块，**同一个文件会在不同 URL 下被求值多次**（页面首载、
  // 「重试本页同步」换 rev 再载、bundle 预热）。第一次求值把旗标置 true，第二次求值
  // 直接 return，于是那一次**一次 `load()` 都没调用**，宿主只看到
  // `loaded without registering "dsh-free-models" via __ModuleLoader__.load` —— 见 0.4.x
  // 线上报错。旗标在 `globalThis` 上还会跨模块实例共享，所以点「重试」只会稳定复现。
  //
  // 现在的原则：**每次求值都要调用 `load()`**，重复注册交给 loader 判重
  // （见 `registerWhenReady` 里对 duplicate 的处理），绝不用"跳过注册"来防重复。

  // ---------------------------------------------------------------------------
  // 文案
  // ---------------------------------------------------------------------------

  const zh = {
    title: '免费模型总览',
    refresh: '刷新',
    loading: '读取中…',
    route: '路由',
    config: '配置',
    credential: '凭据',
    models: '模型',
    entry: '入口',
    registered: '已注册',
    unregistered: '未注册',
    unknown: '未知',
    notServed: '未找到对应的设置项',
    configured: '已配置',
    partial: '部分缺失',
    empty: '尚未配置',
    noDiscovery: '该厂商没有提供模型发现接口，模型需手动配置',
    modelsUnit: '个',
    set: '已设置',
    unset: '未设置',
    sectionAt: '在左侧导航打开',
    pluginPage: 'Kilo 把配置放在「插件」页：打开插件页里的 Kilo 卡片',
    noSection: '未发现该厂商的设置页（可能未安装或未启用）',
    regions: '区域',
    regionOn: '已启用',
    regionOff: '未启用',
    regionUnknown: '无法判断',
    qoderRegionsHint: 'Qoder 的区域开关由 Qoder 插件自身管理。本机 DSH 未提供插件设置页，下面的面板改为直接读取该插件的宿主路由，显示区域、登录、签到与模型清单。',
    qoderPanelTitle: 'Qoder 面板（直连插件路由）',
    qoderPanelHint: '数据来自 Qoder 插件自身的宿主路由，其中状态读取 /plugins/dsh-connect-qoder/status。',
    qoderActivated: '已激活',
    qoderNotActivated: '未激活',
    qoderStarted: '已启动区域',
    qoderCredential: '凭据来源',
    qoderLogin: '浏览器登录',
    qoderLoggingIn: '等待授权…',
    qoderCheckin: '今日签到',
    qoderCheckinDone: '今日已签到',
    qoderCheckinNoActivity: '今天这个区域没有签到活动。',
    qoderCheckinSignIn: '这个区域还没登录，先在下面点一次登录再签到。',
    qoderPoll: '已完成授权，点此刷新状态',
    qoderRegionCn: '国内版',
    qoderRegionGlobal: '国际版',
    qoderNoRegions: '宿主没有报告任何 Qoder 区域。可检查 Qoder 这一行的区域配置是否启用。',
    qoderOpen: '打开授权页',
    qoderModels: '模型清单',
    qoderNoRoute: '这个宿主没有挂载 Qoder 路由（插件未安装或版本过旧）',
    quotaPanelTitle: '本地额度记账',
    quotaPanelHint: '此按钮清除本机的冷却与记账（$DSH_HOME/.dsh-free-models-quota.json），下一次请求会重新询问上游，不会增加上游额度。Kilo 与 OpenCode 没有设备标识文件，上游额度按出口 IP、账号与每日时间桶计算，需要等待上游自行恢复。需要跨通道兜底时，可在模型选择器中选择 All Auto。',
    quotaResetAll: '重置全部',
    quotaResetOne: '重置这一条',
    quotaEmpty: '台账里没有未恢复的条目',
    quotaRow: '{0} → {1} 恢复',
    resetting: '重置中…',
    resetOk: '已清除 {0} 条记账',
    resetFailed: '重置失败',
    regionsMissing: '没有发现可用的 Qoder 区域，可确认 Qoder 这一行处于启用状态。',
    centralToggle: '集中显示各通道的模型设置',
    centralToggleHint: '关掉后本页只留这个开关；这是免费模型设置的统一入口，不会改动其它插件的设置页。',
    styleLabel: '界面风格',
    styleMiuix: 'MIUIX',
    styleGeneric: '通用',
    styleHint: '各厂商使用同一套分区卡片：标题、状态、操作、说明。MIUIX 为卡片分组与圆角外观，主题跟随系统深浅色；通用风格沿用细边框外观。切换只影响本页。',
    // 厂商切换 + 更多设置：主界面只保留常用功能，累赘项折叠进「更多设置」。
    vendorSwitchTitle: '模型厂商',
    vendorSwitchHint: '在这里切换厂商，主界面只显示该厂商的配置；「总览」按通道分组显示已发现的模型',
    vendorTabAll: '总览',
    moreSettingsTitle: '更多设置',
    moreSettingsHint: '入口开关、风格切换、本地限额重置等不常用设置',
    moreSettingsOpen: '展开更多设置',
    moreSettingsClose: '收起更多设置',
    // 本机覆盖生效时说明「配置默认值是什么」，免得用户改了 YAML 却发现页面没变。
    localOverride: '本机已覆盖配置默认值：{0}',
    valueOn: '开',
    valueOff: '关',
    disabled: '集中显示已关闭。打开上面的开关即可恢复——它只影响本页，各插件自带的设置入口不受影响。',
    singleEntryTitle: '关于设置入口',
    singleEntryHint: '免费模型的配置、账号、模型总览与额度都在本页，不需要切换页面。Kilo、OpenCode、WorkBuddy、Qoder、Cursor 的独立设置入口已从侧栏移除，登录、签到与配置并入下方分组。',
    aboutTitle: '关于',
    aboutHint: '本插件内联了以下开源项目的源码（放在 host/vendor/，随本包一起分发），本页设计也参考了它们。点击可查看项目主页。',
    aboutProject: '{0} · {1}',
    loadFailed: '读取失败',
    remoteDown: '客户端 Remote 服务不可用，页面只能显示静态说明。',
    allAutoTitle: 'All Auto',
    allAutoPool: '免费池',
    allAutoChannels: '个通道在线',
    allAutoHint: '把下面已登录通道的免费模型汇成一个选项。每次请求按费用比率从低到高选择一个通道；当额度用尽、被 429 限流或通道故障时，会在同一次请求内切换到下一个通道，新的请求从上次之后的通道继续。开始输出内容后不会再切换模型。',
    allAutoEmpty: '当前一个通道都没在线：先在下面登录任意厂商，再点右上角刷新。',
    allAutoModels: '参与轮换的模型',
    allAutoModelsHint: '默认全部参与，费用比率低的排在前面。逐条勾选与分组开关在下面的「模型总览」里，两处改的是同一份轮换名单。',
    allAutoGoOverview: '下面「模型总览」里有逐条清单、分组开关与按费率筛选；这里只按通道汇总参与数量。',
    allAutoFree: '免费',
    allAutoSelectAll: '全选',
    allAutoSelectNone: '全不选',
    allAutoNoCandidates: '还没有候选数据。先发起一次对话，候选池建好后这里会列出可勾选的模型。',
    allAutoExcludedCount: '已排除 {0} 个',
    allAutoSaveFailed: '保存失败：{0}',
    allAutoProxiedOnly: '只轮换反代通道',
    allAutoProxiedOnlyHint: '反代是把第三方厂商的免费额度代理进来。这类通道不增加账户扣费，但部分通道会消耗厂商积分，例如 WorkBuddy 的 x0.79。勾选后只包含这类通道，这是默认状态；取消勾选后，自己添加的官方 API 通道也会加入轮换，可能产生费用。倍率只影响尝试顺序。',
    // All Auto「无响应」看门狗：两分钟没输出就换；连续多次无响应则冷却该模型。
    allAutoStallTitle: '无响应看门狗',
    allAutoStallHint: '当前模型可用时保持不换；两分钟没有输出就换下一个；同一模型连续多次无响应时暂时跳过三小时。以上参数可在下面调整。',
    stallTimeoutMs: '无响应阈值（毫秒）',
    stallTimeoutHint: '当前候选在这个时间内没吐出任何内容，就判定为“无响应”并换下一个。默认 120000（2 分钟）。设 0 或负数关掉此判断。',
    maxConsecutiveStalls: '连续无响应次数',
    maxConsecutiveStallsHint: '同一个模型连续这么多次无响应后，临时不换它。默认 3。',
    stallCooldownMs: '临时不换的时长（毫秒）',
    stallCooldownHint: '达到连续无响应次数后，该模型冷却多久不参与轮换。默认 10800000（3 小时）。',
    ocPanelTitle: 'OpenCode 免费通道限额',
    ocResetButton: '重置本地冷却',
    ocPanelHint: '此操作只清除本机的出口池冷却、退避记录与遗留的模型等待记录。OpenCode 的设备标识文件不存在，凭据为固定值 public，会话在每次使用时生成且不写入磁盘。上游额度按出口 IP、模型与每日时间桶计算，无法在此清除，需等待上游的 retry-after 时间（约为下一个 UTC 零点）后恢复。此操作不会增加额度。',
    ocResetOk: '已清除 {0} 项本地冷却，下一次请求会重新出口。上游额度不变。',
    ocNoBridge: '连不上 OpenCode 桥：请确认 dsh-opencode-bridge 已启用且页面为同一来源。',
    lrPanelTitle: '本地限额状态重置',
    lrButton: '重置全部本地状态',
    lrOcCleared: 'OpenCode 本地冷却已清 {0} 项',
    lrOcFailed: 'OpenCode 本地冷却清除失败',
    lrLedgerCleared: '本机额度记账已清 {0} 条',
    lrLedgerFailed: '本机额度记账清除失败',
    lrResetting: '重置中…',
    lrHint: '此按钮清除本机的冷却与记账，使下一次请求重新询问上游，不会增加上游额度。Kilo 与 OpenCode 没有设备标识文件，上游额度按出口 IP、账号与每日时间桶计算，需要等待其自行恢复。若希望持续可用，可在模型选择器中选择 All Auto，某个渠道达到限额时它会自动切换到下一个可用渠道。',
    accPanelTitle: '账号与签到',
    accSignedIn: '已登录',
    accNotSignedIn: '未登录',
    accLoadFailed: '读取失败',
    accLogin: '浏览器登录',
    accSignout: '退出登录',
    accCheckin: '今日签到',
    accRefresh: '刷新状态',
    accOpen: '打开授权页',
    accActionOk: '已完成，状态已刷新。',
    accNoConnection: '连不上该厂商的连接服务（RPC 未注入）。',
    accWorkBuddyHint: '国内版与国际版是两个独立供应商，各有自己的账号与积分；国内版支持每日签到。',
    accCursorHint: 'Cursor 订阅走浏览器登录；登录链接由插件在本机打开，完成后点「刷新状态」。',
    initFailedTitle: 'All Auto 设置页初始化失败',
    initFailedHint: '下方为原始错误信息。修正插件后刷新页面即可；若反复出现，可把这段内容一并附上。',
    modelTableTitle: '模型总览',
    modelTableHint: '同一通道的同一家模型收在一组里，组内严格按倍率从低到高排；点组标题可折叠，右侧按钮一键开关整组。顶部可切「按通道 / 按厂商 / 按费率」，「按费率」是一条可拖动的区间条，把区间外的模型一次性排除。勾选只写「参不参与轮换」，不改厂商自己的配置。',
    modelTableEmpty: '还没有候选数据：宿主建池后才会发布候选快照，第一次真实请求之后再看这一页。',
    overviewByChannel: '按通道',
    overviewByVendor: '按厂商',
    overviewByCost: '按费率',
    overviewStat: '参与 {0} / 共 {1}',
    overviewExpandAll: '全部展开',
    overviewCollapseAll: '全部收起',
    overviewAllOn: '全开',
    overviewAllOff: '全关',
    overviewCrossTitle: '跨渠道同款',
    overviewCrossCount: '共 {0} 组，勾选即同时开关它在所有通道里的条目',
    overviewCrossHint: '这些模型在多个通道里是同一个东西。勾上/取消就是一次性把它在每个通道里的条目一起加进或移出轮换。',
    overviewChannelsUnit: '个通道',
    overviewUnlabeledVendor: '未标注厂商',
    overviewRangeApply: '排除区间外 {0} 个',
    overviewRangeKeep: '只留区间内 {0} 个',
    overviewRangeNow: '当前参与 {0} / 共 {1}',
    overviewRangeHint: '滑条按真实倍率档位走，共 {0} 档。只挑范围，点按钮才真正落盘：改的是轮换名单（excludeModels），不动厂商配置。',
    quotaNone: '—',
    quotaUntil: '{0} 恢复',
    quotaRegion: '区域受限，{0}',
    allAutoConfig: 'All Auto 的设置页就在下面：勾选哪些模型参与轮换。开关类配置（enabled / freeOnly / rotate / providers / exclude / cost / refreshMs / maxAttempts）仍写在插件配置里。',
    cfgTitle: '可编辑配置（即时生效）',
    cfgEmpty: '这个方案没有可即时修改的字段：其余配置需要在插件配置文件里改并重载。',
    cfgSave: '保存配置',
    cfgReset: '恢复默认',
    cfgSaved: '配置已保存，已按新值生效。',
    cfgNoChanges: '没有改动。',
    cfgSaveFailed: '配置保存失败',
    cfgInvalidNumber: '请输入有效数字。',
    cfgOutOfRange: '数字超出允许范围。',
    cfgInvalidJson: '不是有效的 JSON（对象/数组请写 JSON）。',
    cfgInvalidInteger: '请输入整数。',
    cfgHint: '只列出插件声明为可热改的字段；「恢复默认」会清掉你写过的覆盖值，回到继承值。保存失败时这里会显示原因并恢复宿主的真实值。',
    saving: '保存中…',
    credTitle: '凭据（只写不读）',
    credSave: '写入',
    credClear: '清除',
    credSet: '已设置',
    credUnset: '未设置',
    credPlaceholder: '输入新值后点「写入」',
    credSaved: '已写入，凭据值不会回显。',
    credNoService: '当前宿主没有提供凭据服务，无法读写凭据。',
    credHint: '凭据为只写字段，不会显示原值，只显示是否已设置。Kilo 的 apiKeyEnv 填写凭据引用名而非密钥本身，留空表示匿名；Cursor 的 OAuth 凭据引用为 CURSOR_SUBSCRIPTION_OAUTH。',
  }

  const en = {
    title: 'Free models',
    refresh: 'Refresh',
    loading: 'Loading…',
    route: 'Route',
    config: 'Config',
    credential: 'Credential',
    models: 'Models',
    entry: 'Where',
    registered: 'registered',
    unregistered: 'not registered',
    unknown: 'unknown',
    notServed: 'no settings namespace',
    configured: 'configured',
    partial: 'partly set',
    empty: 'not configured',
    noDiscovery: 'this vendor offers no discovery API',
    modelsUnit: '',
    set: 'set',
    unset: 'unset',
    sectionAt: 'Open in the left navigation:',
    pluginPage: 'Kilo keeps settings on the Plugins page: open the Kilo card there',
    noSection: 'No settings page found for this vendor (not installed or disabled)',
    regions: 'Regions',
    regionOn: 'enabled',
    regionOff: 'disabled',
    regionUnknown: 'unknown',
    qoderRegionsHint: 'Qoder keeps its region switches on its own plugin card (Plugins page → Qoder). This build of DSH has no Plugins page, so the panel below calls the routes the Qoder plugin mounts on the host webServer and brings its regions, sign-in, check-in and model roster here.',
    qoderPanelTitle: 'Qoder panel (talks to the plugin routes)',
    qoderPanelHint: 'Everything here comes from the Qoder plugin’s own host routes; status is read from /plugins/dsh-connect-qoder/status.',
    qoderActivated: 'activated',
    qoderNotActivated: 'not activated',
    qoderStarted: 'regions started',
    qoderCredential: 'credential source',
    qoderLogin: 'Sign in with a browser',
    qoderLoggingIn: 'waiting for approval…',
    qoderCheckin: 'Daily check-in',
    qoderCheckinDone: 'Already checked in today',
    qoderCheckinNoActivity: 'This region has no check-in activity today.',
    qoderCheckinSignIn: 'This region is not signed in; sign in once here first, then check in.',
    qoderPoll: 'I approved — refresh',
    qoderRegionCn: 'China edition',
    qoderRegionGlobal: 'Global edition',
    qoderNoRegions: 'The host reported no Qoder region; check that this row enables enabledRegions.',
    qoderOpen: 'Open the approval page',
    qoderModels: 'Model roster',
    qoderNoRoute: 'This host mounts no Qoder route (plugin missing or too old)',
    quotaPanelTitle: 'Local quota bookkeeping',
    quotaPanelHint: 'This clears the local 429/403 record ($DSH_HOME/.dsh-free-models-quota.json). The next request asks upstream again. Quota is managed upstream and recovers on its own schedule; clearing this record does not increase it.',
    quotaResetAll: 'Reset all',
    quotaResetOne: 'Reset this one',
    quotaEmpty: 'No unrecovered entries in the ledger',
    quotaRow: '{0} → back at {1}',
    resetting: 'resetting…',
    resetOk: 'Cleared {0} entries',
    resetFailed: 'Reset failed',
    regionsMissing: 'No region route was found; check that the Qoder row is enabled.',
    centralToggle: 'Show all vendors’ model settings on one page',
    centralToggleHint: 'Turn it off and this page keeps only this switch; it is the single entry for free-model settings and leaves every other plugin’s settings untouched.',
    styleLabel: 'Interface style',
    styleMiuix: 'MIUIX',
    styleGeneric: 'Generic',
    styleHint: 'Every vendor uses the same section layout: title → status → actions → note. MIUIX uses grouped cards, 14px corners, a blue accent bar and list-item rows (icon + title + subtitle + value/switch), following the system light/dark theme. Generic keeps the earlier thin-border look. This only affects this page.',
    // Vendor switcher + collapsible secondary settings.
    vendorSwitchTitle: 'Model vendor',
    vendorSwitchHint: 'Switch vendors here; the main view shows only that vendor’s config. “Overview” shows everything.',
    vendorTabAll: 'Overview',
    moreSettingsTitle: 'More settings',
    moreSettingsHint: 'Entry switch, interface style, local quota reset and other less-used settings',
    moreSettingsOpen: 'Expand more settings',
    moreSettingsClose: 'Collapse more settings',
    localOverride: 'Local setting overrides the config default: {0}',
    valueOn: 'on',
    valueOff: 'off',
    disabled: 'Aggregation is off. Flip the switch above to restore it — it only affects this page; other plugins keep their own settings entries.',
    singleEntryTitle: 'About settings entries',
    singleEntryHint: 'All free-model configuration, accounts, the model roster and quota tools live in this single page; you do not need to switch pages. The standalone settings entries registered by Kilo / OpenCode / WorkBuddy / Qoder / Cursor have been collapsed out of the sidebar, and their sign-in, check-in, configuration and model rosters are inlined in the groups below.',
    aboutTitle: 'About',
    aboutHint: 'This plugin vendors the source of the open-source projects below under host/vendor/ and ships them with the package; this page design also draws on them. Click a link for the homepage.',
    aboutProject: '{0} · {1}',
    loadFailed: 'read failed',
    remoteDown: 'The client Remote service is unavailable; showing static notes only.',
    allAutoTitle: 'All Auto',
    allAutoPool: 'free pool',
    allAutoChannels: 'channels online',
    allAutoHint: 'One option that rotates across every free model below. Each request tries the cheapest by cost ratio first; if that channel is out of quota, rate-limited (429) or unavailable, it switches within the same request, and a new request resumes after the previous one. It does not switch once content has been emitted.',
    allAutoEmpty: 'No channel is online yet: sign in to any vendor below, then press Refresh.',
    allAutoModels: 'Models in rotation',
    allAutoModelsHint: 'Everything takes part by default, cheapest cost ratio first. The per-model list and group switches live in the Model overview below; both edit the same rotation list.',
    allAutoGoOverview: 'The Model overview below has the per-model list, group switches and rate filtering; this block only summarises participation per channel.',
    allAutoFree: 'free',
    allAutoSelectAll: 'All',
    allAutoSelectNone: 'None',
    allAutoNoCandidates: 'No candidates yet: start any conversation and the selectable models appear here once the host has built its pool.',
    allAutoExcludedCount: '{0} excluded',
    allAutoSaveFailed: 'Save failed: {0}',
    allAutoProxiedOnly: 'Rotate proxied channels only',
    allAutoProxiedOnlyHint: 'Proxied means the plugin proxies a third-party vendor\'s free allowance into DSH. Using these channels does not produce a bill, though some consume the vendor\'s credits (WorkBuddy\'s x0.79 is one). Ticked includes only these channels, which is the default. Unticked also includes official API channels you added yourself, which may produce charges. In both cases the rate only affects the order in which channels are tried, not which channels are included.',
    allAutoStallTitle: 'No-output watchdog',
    allAutoStallHint: 'While a model is usable All Auto keeps it; if the current model produces no output for two minutes it switches to the next one; if the same model keeps producing nothing several times in a row it is temporarily skipped for three hours. All three are adjustable below.',
    stallTimeoutMs: 'No-output threshold (ms)',
    stallTimeoutHint: 'When a candidate emits nothing for this long, it counts as unresponsive and the next candidate is tried. Default 120000 (2 minutes). Set 0 or a negative value to turn this check off.',
    maxConsecutiveStalls: 'Consecutive unresponsive limit',
    maxConsecutiveStallsHint: 'How many unresponsive attempts in a row a model is allowed before it is temporarily skipped. Default 3.',
    stallCooldownMs: 'Temporary skip duration (ms)',
    stallCooldownHint: 'How long a model stays out of the rotation after hitting the consecutive limit. Default 10800000 (3 hours).',
    ocPanelTitle: 'OpenCode free-channel quota',
    ocResetButton: 'Reset local cooldowns',
    ocPanelHint: 'This clears local state only: egress-pool cooldowns/backoff and the legacy model-wait file. OpenCode has no device-identity file to reset; the credential is a constant public token and sessions are created fresh in memory each time. The upstream allowance (per egress IP, model and daily bucket) cannot be cleared here and recovers when the upstream retry-after (about the next UTC midnight) elapses. This does not increase quota.',
    ocResetOk: 'Cleared {0} local cooldown(s); the next request will try egress again. Upstream quota is unchanged.',
    ocNoBridge: 'Cannot reach the OpenCode bridge: make sure dsh-opencode-bridge is enabled and this page is same-origin.',
    lrPanelTitle: 'Reset local quota state',
    lrButton: 'Reset all local state',
    lrOcCleared: 'Cleared {0} OpenCode local cooldown entries',
    lrOcFailed: 'Failed to clear OpenCode local cooldowns',
    lrLedgerCleared: 'Cleared {0} local quota ledger entries',
    lrLedgerFailed: 'Failed to clear the local quota ledger',
    lrResetting: 'Resetting…',
    lrHint: 'This button clears local cooldowns and ledger entries so the next request asks the upstream again. It does not add quota. Kilo and OpenCode have no device-identity file: their quota is counted per egress IP, account and daily time bucket, so it can only recover on its own. For continuous availability pick All Auto in the model picker; when one channel hits its limit it moves to the next available one.',
    accPanelTitle: 'Accounts & check-in',
    accSignedIn: 'Signed in',
    accNotSignedIn: 'Not signed in',
    accLoadFailed: 'Load failed',
    accLogin: 'Browser sign-in',
    accSignout: 'Sign out',
    accCheckin: 'Daily check-in',
    accRefresh: 'Refresh status',
    accOpen: 'Open sign-in page',
    accActionOk: 'Done; status refreshed.',
    accNoConnection: 'Cannot reach this vendor\'s connection service (RPC not injected).',
    accWorkBuddyHint: 'China and Global are two independent vendors with separate accounts and credits; daily check-in is available on China only.',
    accCursorHint: 'Cursor subscription signs in through the browser. The plugin opens the link locally; press Refresh status once you approved it.',
    initFailedTitle: 'All Auto settings page failed to initialise',
    initFailedHint: 'The original error is shown below. Refresh the page after correcting the plugin; if the message keeps appearing, you can share this text with the developer.',
    modelTableTitle: 'Model overview',
    modelTableHint: 'Models from the same vendor on the same channel sit in one group, sorted strictly by rate, cheapest first. Click a group title to fold it; the buttons on the right toggle the whole group. The top switch offers by channel / by vendor / by rate, where "by rate" is a draggable range that excludes everything outside it in one go. A checkbox only decides rotation membership; it never writes to the vendor config.',
    modelTableEmpty: 'No candidate data yet: the host publishes its candidate snapshot after the pool is first built, so check back after one real request.',
    overviewByChannel: 'By channel',
    overviewByVendor: 'By vendor',
    overviewByCost: 'By rate',
    overviewStat: 'in {0} / {1}',
    overviewExpandAll: 'Expand all',
    overviewCollapseAll: 'Collapse all',
    overviewAllOn: 'All on',
    overviewAllOff: 'All off',
    overviewCrossTitle: 'Same model, several channels',
    overviewCrossCount: '{0} groups; one checkbox toggles every channel at once',
    overviewCrossHint: 'These are the same model offered on several channels. Ticking or clearing adds or removes all of its channel entries from the rotation at once.',
    overviewChannelsUnit: 'channels',
    overviewUnlabeledVendor: 'Unlabeled vendor',
    overviewRangeApply: 'Exclude {0} outside',
    overviewRangeKeep: 'Keep only {0} inside',
    overviewRangeNow: 'in {0} / {1}',
    overviewRangeHint: 'The sliders step through the {0} real rate tiers. They only pick a range; the buttons do the writing. What changes is the rotation list (excludeModels), never the vendor config.',
    quotaNone: '—',
    quotaUntil: 'back {0}',
    quotaRegion: 'region blocked, {0}',
    allAutoConfig: "All Auto's settings are right below: tick which models take part in the rotation. The switches (enabled / freeOnly / rotate / providers / exclude / cost / refreshMs / maxAttempts) stay in the plugin config.",
    cfgTitle: 'Editable settings (live)',
    cfgEmpty: 'This scheme has no live-editable fields: the rest needs a config-file edit and plugin reload.',
    cfgSave: 'Save settings',
    cfgReset: 'Reset',
    cfgSaved: 'Saved; new values are already in effect.',
    cfgNoChanges: 'Nothing changed.',
    cfgSaveFailed: 'Save failed',
    cfgInvalidNumber: 'Enter a valid number.',
    cfgOutOfRange: 'Number is out of range.',
    cfgInvalidJson: 'Not valid JSON (write objects/arrays as JSON).',
    cfgInvalidInteger: 'Enter a whole number.',
    cfgHint: 'Only fields declared live-reloadable are shown. Reset removes your override and falls back to the inherited value. On failure the reason is shown and the host value is restored.',
    saving: 'Saving…',
    credTitle: 'Credentials (write-only)',
    credSave: 'Set',
    credClear: 'Clear',
    credSet: 'set',
    credUnset: 'not set',
    credPlaceholder: 'Type a new value, then press Set',
    credSaved: 'Written; the value is never read back.',
    credNoService: 'This host exposes no credential service; credentials cannot be edited.',
    credHint: 'Credentials are write-only: the original value is not shown, only whether one is set. Kilo apiKeyEnv is a credential reference name rather than the key itself; empty means anonymous. Cursor OAuth uses the CURSOR_SUBSCRIPTION_OAUTH reference.',
  }

  // ---------------------------------------------------------------------------
  // 厂商表
  //
  // `settingsNs` 只是**兜底**猜测，真正的命名空间运行时解析（见 resolveVendor）：
  // 各厂商的 settings namespace 可能由 Loader 行 id 推导（WorkBuddy 就是
  // `ctx.fiber.entry?.options.id ?? NS`，见 dsh-connect-workbuddy/lib/index.js:13947）
  // 或经 `listConfigurableProviders()` 的 `settingsNs` 暴露。
  //
  // `sectionIds` 是该厂商设置页条目的 id，用于在运行时对照
  // `ctx.slots.entries('settings.section')` 的真实导航项。
  // ---------------------------------------------------------------------------

  const VENDORS = [
    {
      key: 'kilo',
      title: 'Kilo',
      // providerId：宿主真实注册的 provider 名。`key` 只是本页的内部短名。
      // 两者不一致时（cursor vs cursor-subscription、qoder vs qoder-cn），
      // 任何「按 key 当 provider 用」的地方都会静默失配。
      providerId: 'kilo',
      settingsNs: 'kilo-gateway',
      sectionIds: ['kilo-gateway'],
      location: 'plugins',
      // Kilo 的 apiKeyEnv 是「凭据引用名」而非密钥本身，留空表示匿名。
      credentials: [{ ref: 'KILO_API_KEY', label: 'KILO_API_KEY' }],
    },
    {
      key: 'opencode',
      title: 'OpenCode',
      providerId: 'opencode-bridge',
      settingsNs: 'opencode-bridge',
      sectionIds: ['opencode-bridge'],
      location: 'settings',
    },
    {
      key: 'workbuddy',
      title: 'WorkBuddy',
      providerId: 'workbuddy',
      settingsNs: 'dsh-connect-workbuddy',
      sectionIds: ['dsh-connect-workbuddy'],
      location: 'settings',
    },
    {
      key: 'qoder',
      title: 'Qoder',
      // 主 provider 取国内版：它是默认启用的那个区域，国际版是同一条厂商行下的另一个 provider。
      providerId: 'qoder-cn',
      settingsNs: 'llm-qoder',
      sectionIds: ['llm-qoder', 'qoder'],
      location: 'plugins',
      hintKey: 'qoderRegionsHint',
      // Qoder 把两个区域做成**两个独立 provider**（`REGIONS` 见
      // @yeeeck/dsh-connect-qoder/lib/index.js:5451-5482）：`qoder-cn` 是国内版
      // （Qoder CN），`qoder` 是国际版（Qoder）。两者可以同时在线，所以「选项」
      // 必须在 UI 里显式列出来 —— 只写一行既看不出版本差异，也看不出谁没启用。
      //
      // 这里是**声明式**兜底：即使 `listProviders()` 拿不到（Remote 不可用、插件
      // 尚未激活），两个选项也要出现在页面上；拿到时再用真实 provider 名与在线
      // 状态覆盖。
      regions: [
        { id: 'qoder-cn', label: '国内版' },
        { id: 'qoder', label: '国际版' },
      ],
    },
    {
      key: 'cursor',
      title: 'Cursor',
      providerId: 'cursor-subscription',
      settingsNs: 'cursor-subscription',
      sectionIds: ['cursor-subscription'],
      location: 'settings',
      // Cursor 的 OAuth 是**结构化 JSON 凭据**（插件 `assertOAuthCredential` 校验 access/refresh），
      // 手写字符串会破坏它：这里只显示状态，不提供写入框。真正的登录走 AccountPanel 的 OAuth 流程。
      credentials: [{
        ref: 'CURSOR_SUBSCRIPTION_OAUTH',
        label: 'CURSOR_SUBSCRIPTION_OAUTH',
        readonly: true,
        note: '结构化 OAuth 凭据，由上方账号面板的登录流程写入',
      }],
    },
  ]

  // ---------------------------------------------------------------------------
  // 通用工具
  // ---------------------------------------------------------------------------

  /**
   * 把任意抛出物整理成一句话。
   * @param {unknown} error 抛出物。
   * @returns {string} 可展示的错误文本。
   */
  function messageOf(error) {
    if (error === null || error === undefined) return 'unknown error'
    if (typeof error === 'string') return error
    if (typeof error.message === 'string' && error.message !== '') return error.message
    if (typeof error.code === 'string') return error.code
    return String(error)
  }

  /**
   * 解开 Host 远程方法的应答信封。
   *
   * `ctx.remote.*` 的方法**不抛错**：成功是 `{ ok: true, value }`，失败是
   * `{ ok: false, error: { code, message } }`（`@deepseek-ai/dsh-api-gateway` 的
   * `RemoteResult`）。0.4.1 及以前本页把它当裸返回值用，于是
   * `Array.isArray(providers)` 恒为 false、`described.namespaces` 恒为 undefined，
   * 页面永远拿不到数据。这里统一解包：成功给 `value`，失败抛出带 `code` 的 Error。
   * 裸值（非信封）原样返回，兼容旧替身与未来变更。
   * @param {unknown} response 远程方法的应答。
   * @returns {any} 信封里的 value，或原样的裸值。
   */
  function unwrapRemote(response) {
    if (response === null || typeof response !== 'object') return response
    if (typeof response.ok !== 'boolean') return response
    const hasValue = Object.prototype.hasOwnProperty.call(response, 'value')
    const hasError = Object.prototype.hasOwnProperty.call(response, 'error')
    if (!hasValue && !hasError) return response
    if (response.ok === true) return response.value
    throw remoteFailure(response)
  }

  /**
   * 把 `{ ok: false, error }` 变成带 `code` 的 Error。
   * @param {any} response 失败的应答信封。
   * @returns {Error} 带 `code` 的错误。
   */
  function remoteFailure(response) {
    const error = response !== null && typeof response === 'object'
      && response.error !== null && typeof response.error === 'object'
      ? response.error
      : {}
    const message = typeof error.message === 'string' && error.message !== ''
      ? error.message
      : (typeof error.code === 'string' && error.code !== '' ? error.code : 'remote call failed')
    const failure = new Error(message)
    if (typeof error.code === 'string' && error.code !== '') failure.code = error.code
    return failure
  }

  /**
   * 取应答信封里的错误码。
   * @param {any} response 远程方法的应答。
   * @returns {string|undefined} `error.code`；成功应答或裸值返回 undefined。
   */
  function remoteCodeOf(response) {
    if (response === null || typeof response !== 'object' || response.ok !== false) return undefined
    const error = response.error
    if (error === null || typeof error !== 'object') return undefined
    return typeof error.code === 'string' && error.code !== '' ? error.code : undefined
  }

  /**
   * 最近一次 Remote 解析失败的原因（诊断用，直接显示在页面上）。
   * 空串表示还没试过或已成功。
   */
  let lastRemoteError = ''

  /**
   * 经 `ctx.inject(['remote'], …)` 真正注入后拿到的 Remote 服务。
   *
   * 这是**唯一**可靠的取法：cordis 的 `remote` 提供在隔离作用域里，只有把服务
   * 写进注入声明（模块级 `inject` 或局部 `ctx.inject`）才能跨过边界。凭空
   * `ctx.get('remote')` 在隔离服务上拿到的是 undefined，`ctx.remote` 属性更会
   * 直接抛 `cannot get property "remote" without inject`——0.4.3 及以前本页
   * 退化成一屏静态说明，根因就在这里。
   *
   * Remote 的命名空间服务是 `remote.<ns>`，需逐个子服务单独声明注入：拿到
   * `remote` 并不自动放行 `remote.credentials` / `remote.settings` / `remote.llm`
   * 的属性访问（cordis `reflect.locate` 按属性名逐一检查 fiber.inject）。
   */
  let remoteBound

  /**
   * 经 `ctx.inject(['connection'], …)` 注入的 Connection 服务。
   *
   * OpenCode 桥只有 `/api` 上的 RPC 通道（没有同源 HTTP 路由），而清冷却的
   * `opencode-bridge-proxies/clear-cooldowns` 就在那条通道上。它是可选能力：
   * 拿不到连接时面板显示「桥未连接」，不拖垮整页。
   */
  let connectionBound

  /** 绑定 Connection 服务（失败只记诊断，不让插件 activate 失败）。 */
  function bindConnection(ctx) {
    if (ctx === null || ctx === undefined || typeof ctx.inject !== 'function') return
    try {
      ctx.inject(['connection'], function (scope) {
        const service = scope === null || scope === undefined ? undefined : scope.connection
        connectionBound = service === undefined || service === null ? undefined : service
        notifyRemote()
      })
    } catch (error) {
      console.error('[dsh-free-models] connection injection failed:', error)
    }
  }

  /**
   * 等待 Remote 注入就绪的渲染方（页面挂载早于注入回调时靠它补一次重载）。
   * 每一项是 `() => void`，注入成功或作用域重建时逐个调用。
   */
  const remoteWaiters = []

  /**
   * 通知所有等待者：Remote 服务已经（重新）可用。
   * @returns {void}
   */
  function notifyRemote() {
    for (let index = 0; index < remoteWaiters.length; index += 1) {
      try {
        remoteWaiters[index]()
      } catch (error) {
        console.error('[dsh-free-models] remote waiter failed:', error)
      }
    }
  }

  /**
   * 用局部注入把 Remote 服务绑进来，并在作用域重建时重新绑定。
   *
   * 模块级 `inject` 已声明本页用到的 remote.<ns> 服务（宿主提供，故可声明）；
   * 这里再走一次局部 `ctx.inject` 是为了拿到「绑定时刻」的作用域引用并在服务
   * 到位/重建时通过 notifyRemote 触发重渲染。绑定拿不到服务时不抛错，页面照旧
   * 渲染降级说明。
   * @param {any} ctx 客户端上下文。
   * @returns {void}
   */
  function bindRemote(ctx) {
    if (ctx === null || ctx === undefined || typeof ctx.inject !== 'function') return
    // 本页用到 remote 下三个命名空间子服务；cordis 按属性名逐一放行，缺一项
    // 就会在读取 remote.credentials/settings/llm 时抛 without inject。
    const services = ['remote', 'remote.credentials', 'remote.settings', 'remote.llm']
    try {
      ctx.inject(services, function (scope) {
        if (scope === null || scope === undefined) {
          lastRemoteError = 'ctx.inject(remote) 回调里没有作用域'
          console.error('[dsh-free-models] remote injected but empty:', lastRemoteError)
          return
        }
        const service = scope.remote
        if (service === undefined || service === null) {
          lastRemoteError = 'ctx.inject(remote) 回调里没有 remote 服务'
          console.error('[dsh-free-models] remote injected but empty:', lastRemoteError)
          return
        }
        remoteBound = service
        lastRemoteError = ''
        notifyRemote()
      })
    } catch (error) {
      lastRemoteError = 'ctx.inject(remote)：' + messageOf(error)
      console.error('[dsh-free-models] remote injection failed:', error)
    }
  }

  /**
   * 取客户端的 Remote 服务；不可用时返回 undefined。
   *
   * 先看注入结果，再退回到四条"猜"的路径（都不可靠，只作为诊断信息的来源）：
   * 1. `ctx.remote` 属性——需要插件声明 `inject`，否则 cordis 抛
   *    `cannot get property "remote" without inject`；
   * 2. `ctx.get('remote')`——严格模式，要求提供方 fiber 处于 ACTIVE；
   * 3. `ctx.get('remote', false)`——非严格，只要求服务已注册；
   * 4. `ctx.reflect.get('remote', false)`——`reflect` 未混入 ctx 时跳过。
   * @param {any} ctx 客户端上下文。
   * @returns {any} Remote 服务或 undefined。
   */
  function remoteOf(ctx) {
    lastRemoteError = ''
    if (remoteBound !== undefined && remoteBound !== null) return remoteBound
    if (ctx === null || ctx === undefined) {
      lastRemoteError = '客户端上下文缺失'
      return undefined
    }
    const attempts = []
    try {
      if (ctx.remote !== undefined && ctx.remote !== null) return ctx.remote
      attempts.push('ctx.remote 为空')
    } catch (error) {
      attempts.push('ctx.remote：' + messageOf(error))
    }
    try {
      if (typeof ctx.get === 'function') {
        const viaGet = ctx.get('remote')
        if (viaGet !== undefined && viaGet !== null) return viaGet
        attempts.push('ctx.get("remote") 为空')
      } else {
        attempts.push('ctx.get 不可用')
      }
    } catch (error) {
      attempts.push('ctx.get("remote")：' + messageOf(error))
    }
    try {
      if (typeof ctx.get === 'function') {
        const loose = ctx.get('remote', false)
        if (loose !== undefined && loose !== null) return loose
        attempts.push('ctx.get("remote", false) 为空')
      }
    } catch (error) {
      attempts.push('ctx.get("remote", false)：' + messageOf(error))
    }
    try {
      const reflect = ctx.reflect
      if (reflect !== null && reflect !== undefined && typeof reflect.get === 'function') {
        const viaReflect = reflect.get('remote', false)
        if (viaReflect !== undefined && viaReflect !== null) return viaReflect
        attempts.push('ctx.reflect.get 为空')
      }
    } catch (error) {
      attempts.push('ctx.reflect.get：' + messageOf(error))
    }
    lastRemoteError = attempts.join('；') + '（注入通道也未就绪）'
    console.error('[dsh-free-models] remote lookup failed:', lastRemoteError)
    return undefined
  }

  /**
   * 文本是否提到某厂商（大小写不敏感）。
   * @param {unknown} text 待检文本。
   * @param {{key: string, title: string}} vendor 厂商。
   * @returns {boolean} 命中返回 true。
   */
  function mentions(text, vendor) {
    if (typeof text !== 'string' || text === '') return false
    const lowered = text.toLowerCase()
    return lowered.indexOf(vendor.key) >= 0 || lowered.indexOf(vendor.title.toLowerCase()) >= 0
  }

  /**
   * 解析某厂商的设置命名空间与 provider 路由 id。
   *
   * 顺序：`listConfigurableProviders()` 的 `settingsNs` → 已服务命名空间的名字
   * → 内置兜底。这样即使某厂商用 Loader 行 id 当命名空间（WorkBuddy 即如此），
   * 也能正确命中。
   *
   * @param {{key: string, title: string, settingsNs: string}} vendor 厂商。
   * @param {any[]} configurable `listConfigurableProviders()` 结果。
   * @param {any[]} namespaces `settings.describe()` 的命名空间视图。
   * @returns {{ns: (string|undefined), providerId: string}} 解析结果。
   */
  function resolveVendor(vendor, configurable, namespaces) {
    const listed = Array.isArray(configurable) ? configurable : []
    for (let index = 0; index < listed.length; index += 1) {
      const entry = listed[index]
      if (entry === null || typeof entry !== 'object') continue
      const hit = entry.provider === vendor.key || mentions(entry.provider, vendor) || mentions(entry.displayName, vendor)
      if (hit && typeof entry.settingsNs === 'string' && entry.settingsNs !== '') {
        return {
          ns: entry.settingsNs,
          providerId: typeof entry.provider === 'string' && entry.provider !== '' ? entry.provider : providerIdOf(vendor),
        }
      }
    }
    const views = Array.isArray(namespaces) ? namespaces : []
    for (let index = 0; index < views.length; index += 1) {
      const view = views[index]
      if (view === null || typeof view !== 'object' || typeof view.ns !== 'string') continue
      if (view.ns === vendor.settingsNs || mentions(view.ns, vendor)) {
        return { ns: view.ns, providerId: providerIdOf(vendor) }
      }
    }
    return { ns: vendor.settingsNs, providerId: providerIdOf(vendor) }
  }

  /**
   * 厂商行对应的真实 provider id。
   *
   * 历史坑：早期版本直接拿 `vendor.key`（UI 短名）当 provider 用，于是
   * `cursor` / `qoder` / `opencode` 三个 key 与真实 provider 名
   * （`cursor-subscription` / `qoder-cn` / `opencode-bridge`）失配，
   * 发现结果与在线状态全部落空。现在统一走这里，`providerId` 缺省才回落到 key。
   *
   * @param {{key: string, providerId?: string}} vendor 厂商行。
   * @returns {string} provider id。
   */
  function providerIdOf(vendor) {
    if (vendor === null || typeof vendor !== 'object') return ''
    if (typeof vendor.providerId === 'string' && vendor.providerId !== '') return vendor.providerId
    return typeof vendor.key === 'string' ? vendor.key : ''
  }

  /**
   * 判断某厂商路由是否已在宿主注册。
   * @param {{key: string, title: string}} vendor 厂商。
   * @param {string} providerId 解析出的 provider id。
   * @param {any[]} providers `listProviders()` 结果。
   * @returns {(boolean|null)} 列表不可用时为 null。
   */
  function isRegistered(vendor, providerId, providers) {
    if (!Array.isArray(providers)) return null
    for (let index = 0; index < providers.length; index += 1) {
      const entry = providers[index]
      if (entry === null || typeof entry !== 'object') continue
      if (entry.id === providerId || entry.id === vendor.key) return true
      if (mentions(entry.id, vendor) || mentions(entry.name, vendor)) return true
    }
    return false
  }

  /**
   * 把命名空间视图折叠成配置状态。
   * @param {any} view `settings.describe()` 的单个命名空间视图。
   * @returns {('configured'|'partial'|'empty'|null)} 无视图时为 null。
   */
  function configStateOf(view) {
    if (view === null || typeof view !== 'object') return null
    const user = view.user
    const hasUser = user !== null && typeof user === 'object' && Object.keys(user).length > 0
    const secrets = Array.isArray(view.secrets) ? view.secrets : []
    if (!hasUser && secrets.length === 0) return 'empty'
    for (let index = 0; index < secrets.length; index += 1) {
      const secret = secrets[index]
      if (secret === null || typeof secret !== 'object') continue
      if (secret.set !== true) return 'partial'
    }
    return 'configured'
  }

  /**
   * 把某厂商拆成若干「区域行」。
   *
   * 两种来源合并，声明在前、运行时补齐在后：
   *
   * 1. `vendor.regions` —— 声明式兜底。远程服务不可用时也能把选项画出来，
   *    否则用户看到的就是「只有一行 Qoder」，正是他要找的两个选项不见了。
   * 2. `listProviders()` 里 id 等于厂商 key 或以 `${key}-` 开头的路由 —— 运行时
   *    真相：`present` 即该区域路由是否在线（Qoder 关掉某区域后其 provider
   *    就不再注册，见 @yeeeck/dsh-connect-qoder/lib/index.js:403-405）。
   *
   * @param {{key: string, title: string, regions?: Array<{id: string, label: string}>}} vendor 厂商。
   * @param {any[]|null} providers `listProviders()` 结果；不可用时为 null/非数组。
   * @returns {Array<{id: string, label: string, name: (string|undefined), present: (boolean|null)}>} 区域行。
   */
  function regionRowsOf(vendor, providers) {
    const rows = []
    const push = function (id, label) {
      for (let index = 0; index < rows.length; index += 1) {
        if (rows[index].id === id) return
      }
      rows.push({ id: id, label: label, name: undefined, present: null })
    }

    const declared = Array.isArray(vendor.regions) ? vendor.regions : []
    for (let index = 0; index < declared.length; index += 1) {
      const region = declared[index]
      if (region === null || typeof region !== 'object' || typeof region.id !== 'string') continue
      push(region.id, typeof region.label === 'string' ? region.label : region.id)
    }

    const list = Array.isArray(providers) ? providers : null
    if (list !== null) {
      const prefix = vendor.key + '-'
      for (let index = 0; index < list.length; index += 1) {
        const entry = list[index]
        if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
        if (entry.id !== vendor.key && entry.id.indexOf(prefix) !== 0) continue
        const label = typeof entry.name === 'string' && entry.name !== '' ? entry.name : entry.id
        push(entry.id, label)
        for (let cursor = 0; cursor < rows.length; cursor += 1) {
          if (rows[cursor].id !== entry.id) continue
          rows[cursor].present = true
          if (typeof entry.name === 'string' && entry.name !== '') rows[cursor].name = entry.name
        }
      }
      // 列表可用时，声明过却不在列表里的区域就是「未启用」，而不是「未知」。
      for (let cursor = 0; cursor < rows.length; cursor += 1) {
        if (rows[cursor].present === null) rows[cursor].present = false
      }
    }

    return rows
  }

  /**
   * All Auto 的候选池规模：声明过几个通道、其中几个在线。
   *
   * All Auto 本身没有设置页（它没有 settings namespace），所以这里只报**事实**：
   * 声明了多少个通道、运行时真的注册了几个。Qoder 的两个区域各算一个通道，
   * 因为它们确实是两个独立 provider。
   * @returns {number} 声明过的通道总数。
   */
  function declaredChannelCount() {
    let total = 0
    for (let index = 0; index < VENDORS.length; index += 1) {
      const vendor = VENDORS[index]
      const regions = Array.isArray(vendor.regions) ? vendor.regions : []
      total += regions.length > 0 ? regions.length : 1
    }
    return total
  }

  /**
   * 统计已注册的通道数（`listProviders()` 里命中的条目）。
   * @param {any[]|null} providers `listProviders()` 结果；不可用时为 null。
   * @returns {(number|null)} 在线通道数；列表不可用时 null（表示「无法判断」）。
   */
  function onlineChannelCount(providers) {
    if (!Array.isArray(providers)) return null
    let count = 0
    for (let index = 0; index < providers.length; index += 1) {
      const entry = providers[index]
      if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
      for (let cursor = 0; cursor < VENDORS.length; cursor += 1) {
        const vendor = VENDORS[cursor]
        const prefix = vendor.key + '-'
        const regions = Array.isArray(vendor.regions) ? vendor.regions : []
        if (entry.id === vendor.key || entry.id.indexOf(prefix) === 0) {
          count += 1
          break
        }
        let matched = false
        for (let region = 0; region < regions.length; region += 1) {
          if (regions[region] !== null && typeof regions[region] === 'object' && regions[region].id === entry.id) {
            matched = true
            break
          }
        }
        if (matched) {
          count += 1
          break
        }
      }
    }
    return count
  }

  /**
   * All Auto 那一行的设置视图。
   *
   * 行的设置命名空间就是**行 id**（宿主 `dsh-settings` 里 `ns: entry.options.id`），
   * 所以这里是 `free-all-auto`。兼容 `all-auto` 是为了万一以后行 id 改名，页面不至于
   * 直接失去整块设置界面。
   * @param {any[]} namespaces `settings.describe()` 的命名空间视图。
   * @returns {any} 视图；没有则 undefined。
   */
  function allAutoViewOf(namespaces) {
    if (!Array.isArray(namespaces)) return undefined
    for (let index = 0; index < namespaces.length; index += 1) {
      const view = namespaces[index]
      if (view === null || typeof view !== 'object') continue
      if (view.ns === ALL_AUTO_NS || view.ns === 'all-auto') return view
    }
    return undefined
  }

  /**
   * 读设置视图里的用户勾选（`excludeModels`）。
   *
   * 视图里的 `value` 是宿主 live 配置经 `plainConfig()` 解包后的普通值，所以这里
   * 拿到的就是数组本身（不是 volatile 引用）。
   * @param {any} view 设置视图。
   * @returns {string[]} 被排除的 `provider/model` 列表。
   */
  function excludedOf(view) {
    if (view === null || typeof view !== 'object') return []
    const value = view.value
    if (value === null || typeof value !== 'object') return []
    const list = value.excludeModels
    if (!Array.isArray(list)) return []
    return list.filter(function (entry) { return typeof entry === 'string' && entry !== '' })
  }

  /**
   * 候选池（宿主发布到 `candidates` 的快照）。
   * @param {any} view 设置视图。
   * @returns {any[]} 候选列表；没有则空数组。
   */
  function candidatesOf(view) {
    if (view === null || typeof view !== 'object') return []
    const value = view.value
    if (value === null || typeof value !== 'object') return []
    return Array.isArray(value.candidates) ? value.candidates : []
  }

  /**
   * 自定义优先级（`provider/model` 列表）。
   * @param {any} view 设置视图。
   * @returns {string[]} 优先级列表；没有则空数组。
   */
  function priorityOf(view) {
    if (view === null || typeof view !== 'object') return []
    const value = view.value
    if (value === null || typeof value !== 'object') return []
    if (!Array.isArray(value.priority)) return []
    return value.priority.filter(function (entry) { return typeof entry === 'string' && entry !== '' })
  }

  /**
   * All Auto 的「只轮换反代通道」开关（`proxiedOnly`）。
   *
   * 与 `excludeModels` 不同，这是**普通配置字段**，页面直接改它。缺省视为 true：
   * 宿主 schema 的默认值是 true，视图里没这个键就说明还是默认。
   * @param {any} view 设置视图。
   * @returns {boolean} 当前值。
   */
  function proxiedOnlyOf(view) {
    if (view === null || typeof view !== 'object') return true
    const value = view.value
    if (value === null || typeof value !== 'object') return true
    return value.proxiedOnly !== false
  }

  /**
   * provider id → 可读名字。
   * @param {string} provider 通道 id。
   * @returns {string} 显示名。
   */
  function vendorLabelOf(provider) {
    for (let index = 0; index < VENDORS.length; index += 1) {
      const vendor = VENDORS[index]
      if (vendor.key === provider) return vendor.title
      // 真实 provider 名可能和 UI 短名不同（cursor-subscription / opencode-bridge / qoder-cn），
      // 不认这里就会把生 id 直接印在「来源」列上。
      if (typeof vendor.providerId === 'string' && vendor.providerId === provider) return vendor.title
      const regions = Array.isArray(vendor.regions) ? vendor.regions : []
      for (let cursor = 0; cursor < regions.length; cursor += 1) {
        const region = regions[cursor]
        if (region !== null && typeof region === 'object' && region.id === provider && typeof region.label === 'string') {
          return vendor.title + ' · ' + region.label
        }
      }
    }
    return provider
  }

  /**
   * 一个候选的费用标签。
   *
   * 费用比率是宿主的**推断值**（模型名倍率 / `free` 标记 / 通道默认表，见 README），
   * 所以这里如实呈现数字，不加工成"贵/便宜"这种主观词——排序已经表达了便宜在前。
   * @param {any} entry 候选。
   * @param {string} freeLabel 「免费」文案。
   * @returns {string} 标签文本。
   */
  function costLabelOf(entry, freeLabel) {
    const cost = entry !== null && typeof entry === 'object' && typeof entry.cost === 'number' ? entry.cost : 1
    if (cost === 0) return '×0.00 ' + freeLabel
    return '×' + String(cost)
  }

  // ---------------------------------------------------------------------------
  // 配置表单数据契约（纯数据推导，不 require 任何 Harness 包）
  //
  // `remote.settings.describe()` 给每个命名空间一份 `schema`：schemastery 的
  // `toJSON()` envelope —— `{ uid, refs: { [uid]: node } }`，节点里的 `dict` /
  // `inner` / `list` 都是指向 refs 的 uid。官方客户端用 `new Schema(json)`
  // rehydrate 后再 nodeAtPath 遍历（dsh-client-ui-settings/src/client/schema.ts:50-84）；
  // 本包只被允许 require('react')，所以这里手写等价的**只读展开**，只取渲染
  // 表单需要的字段。依据：dsh-settings/src/types.ts:22-45、schemastery/src/index.ts:311-322。
  // ---------------------------------------------------------------------------

  /**
   * 展开 schemastery 的 toJSON() envelope 成可遍历的树。
   * 循环引用用 cache 打断（refs 里允许递归 schema）。
   * @param {any} serialized describe() 视图里的 `schema`。
   * @returns {(any|undefined)} schema 树；认不出时 undefined。
   */
  function rehydrateSchema(serialized) {
    if (serialized === null || serialized === undefined || typeof serialized !== 'object') return undefined
    // 测试替身/未来版本可能直接给展开后的树。
    if (typeof serialized.type === 'string' && serialized.refs === undefined) return serialized
    const refs = serialized.refs
    if (refs === null || refs === undefined || typeof refs !== 'object') return undefined
    const cache = {}
    const resolve = function (value) {
      if (value === null || value === undefined) return undefined
      if (typeof value !== 'number' && typeof value !== 'string') return value
      const key = String(value)
      if (Object.prototype.hasOwnProperty.call(cache, key)) return cache[key]
      const raw = refs[key]
      if (raw === null || raw === undefined || typeof raw !== 'object') return undefined
      const node = {
        type: raw.type,
        meta: raw.meta !== null && raw.meta !== undefined && typeof raw.meta === 'object' ? raw.meta : {},
      }
      cache[key] = node
      if (raw.dict !== null && raw.dict !== undefined && typeof raw.dict === 'object') {
        node.dict = {}
        for (const field of Object.keys(raw.dict)) node.dict[field] = resolve(raw.dict[field])
      }
      if (raw.inner !== undefined) node.inner = resolve(raw.inner)
      if (raw.sKey !== undefined) node.sKey = resolve(raw.sKey)
      if (Array.isArray(raw.list)) node.list = raw.list.map(resolve)
      if (raw.value !== undefined) node.value = raw.value
      if (raw.bits !== undefined && raw.bits !== null && typeof raw.bits === 'object') node.bits = raw.bits
      return node
    }
    return resolve(serialized.uid)
  }

  /**
   * 枚举 schema 里可内联编辑的叶子字段。`volatileForm()` 已经只留下可热改字段
   * （dsh-settings/src/schema.ts:37-47），这里只负责把它们摊平成路径列表。
   * @param {any} schema rehydrate 后的树。
   * @returns {Array<{path: string[], node: any, kind: string, options?: any[]}>} 字段列表。
   */
  function editableFieldsOf(schema) {
    const fields = []
    const walk = function (node, path, depth) {
      if (node === null || node === undefined || typeof node !== 'object' || depth > 6) return
      const meta = node.meta !== null && node.meta !== undefined && typeof node.meta === 'object' ? node.meta : {}
      if (meta.hidden === true || meta.disabled === true) return
      if (node.type === 'object') {
        const dict = node.dict !== null && node.dict !== undefined && typeof node.dict === 'object' ? node.dict : {}
        for (const key of Object.keys(dict)) walk(dict[key], path.concat([key]), depth + 1)
        return
      }
      // 动态键的 dict / 数组：逐项输入容易写坏结构，按整体 JSON 编辑。
      if (node.type === 'dict' || node.type === 'array' || node.type === 'tuple' || node.type === 'intersect') {
        fields.push({ path: path, node: node, kind: 'json', meta: meta })
        return
      }
      let kind = 'json'
      let options
      let integer = false
      if (node.type === 'boolean') kind = 'boolean'
      else if (node.type === 'number' || node.type === 'natural' || node.type === 'percent') {
        kind = 'number'
        if (node.type === 'natural') integer = true
      } else if (node.type === 'string' || node.type === 'is' || node.type === 'date'
        || node.type === 'regExp' || node.type === 'arrayBuffer') kind = 'text'
      else if (node.type === 'const') { kind = 'const'; options = [node.value] }
      else if (node.type === 'union') {
        const values = []
        const list = Array.isArray(node.list) ? node.list : []
        for (const child of list) {
          if (child !== null && child !== undefined && child.type === 'const') values.push(child.value)
        }
        if (values.length > 0 && values.length === list.length) { kind = 'enum'; options = values }
      } else if (node.type === 'bitset' && node.bits !== null && node.bits !== undefined && typeof node.bits === 'object') {
        kind = 'enum'
        options = Object.keys(node.bits)
      }
      fields.push({ path: path, node: node, kind: kind, meta: meta, options: options, integer: integer })
    }
    walk(schema, [], 0)
    return fields
  }

  /** 按字符串键/数组下标路径读值。 */
  function valueAtPath(root, path) {
    let current = root
    for (const key of path) {
      if (current === null || current === undefined) return undefined
      if (Array.isArray(current)) { current = current[Number(key)]; continue }
      if (typeof current !== 'object') return undefined
      current = current[key]
    }
    return current
  }

  /** 路径是否存在（「存在但为默认值」也算覆盖，官方表单同样按存在性判定）。 */
  function hasAtPath(root, path) {
    if (path.length === 0) return root !== undefined
    const parent = valueAtPath(root, path.slice(0, -1))
    if (parent === null || parent === undefined || typeof parent !== 'object') return false
    return Object.prototype.hasOwnProperty.call(parent, path[path.length - 1])
  }

  /** description 可能是字符串或多语言字典，取一个能显示的版本。 */
  function descriptionOf(meta) {
    const value = meta !== null && meta !== undefined && typeof meta === 'object' ? meta.description : undefined
    if (typeof value === 'string') return value
    if (value !== null && value !== undefined && typeof value === 'object') {
      for (const key of ['zh', 'zh-CN', 'zh_CN', '', 'en']) {
        if (typeof value[key] === 'string' && value[key] !== '') return value[key]
      }
      const first = Object.keys(value)[0]
      if (first !== undefined && typeof value[first] === 'string') return value[first]
    }
    return ''
  }

  /** 表单输入 → schema 字段值。转换失败抛错，绝不把坏值写回宿主。 */
  function parseFieldValue(field, raw, t) {
    if (field.kind === 'boolean') return raw === true
    if (field.kind === 'number') {
      if (typeof raw === 'number') return raw
      const num = Number(raw)
      if (!Number.isFinite(num)) throw new Error(t('cfgInvalidNumber'))
      const meta = field.meta !== undefined && field.meta !== null ? field.meta : {}
      if (typeof meta.min === 'number' && num < meta.min) throw new Error(t('cfgOutOfRange'))
      if (typeof meta.max === 'number' && num > meta.max) throw new Error(t('cfgOutOfRange'))
      if (field.integer === true && !Number.isInteger(num)) throw new Error(t('cfgInvalidInteger'))
      return num
    }
    if (field.kind === 'json') {
      try {
        return JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw))
      } catch (error) {
        throw new Error(t('cfgInvalidJson'))
      }
    }
    if (field.kind === 'const' || field.kind === 'enum') {
      const options = Array.isArray(field.options) ? field.options : []
      const asNumber = Number(raw)
      for (const option of options) {
        if (option === raw) return option
        // <option> 的 value 总是字符串：true/false/null 之类的选项要按字符串匹配回原类型。
        if (typeof raw === 'string' && String(option) === raw) return option
        if (typeof option === 'number' && raw !== '' && !Number.isNaN(asNumber) && option === asNumber) return option
      }
      return raw
    }
    return typeof raw === 'string' ? raw : (raw === null || raw === undefined ? '' : String(raw))
  }

  /** 字段值 → 输入框文本。 */
  function displayFieldValue(field, value) {
    if (value === undefined || value === null) return ''
    if (field.kind === 'boolean') return value === true
    if (field.kind === 'json' || typeof value === 'object') return JSON.stringify(value)
    return String(value)
  }

  /** 简单深比较（字段值都是 JSON 数据，字符串化足够）。 */
  function sameValue(left, right) {
    if (left === right) return true
    if (left === null || left === undefined || right === null || right === undefined) return false
    if (typeof left !== typeof right || typeof left !== 'object') return false
    try {
      return JSON.stringify(left) === JSON.stringify(right)
    } catch (error) {
      return false
    }
  }

  // ---------------------------------------------------------------------------
  // 跨渠道归一化 + 分组树（由 tools/model-groups.snippet.js 内联而来）
  //
  // 为什么放在模块作用域：它不依赖任何宿主服务，纯函数，ModelOverview 直接调用。
  // 语法刻意限制在 ES5/ES2015 安全子集（全 var、无箭头函数/可选链/模板串），
  // 因为目标运行时是 Android WebView，并且这里不能 require 任何 @deepseek-ai 包。
  // ---------------------------------------------------------------------------

/* ============================================================================
 * 免费模型总览 · 跨渠道同名模型归一化 + 分组树 —— 可内联片段
 * ----------------------------------------------------------------------------
 * 目标环境：Android WebView + 宿主模块加载器
 * 语法基线：ES5 / ES2015 安全子集
 *   - 只用 var + 普通 function 声明；不用 => / ?. / ?? / 模板串 / class 私有字段
 *   - 不用 import / export / 顶层 await
 *   - 不用 String.includes / Array.find / Array.from / Object.assign（老 WebView 不保证）
 * 只暴露两个顶层名字：normalizeModelKey、groupModelsForUi
 * vendorOf 挂在 groupModelsForUi.vendorOf 上（也给 normalizeModelKey.vendorOf）
 * ========================================================================= */

/* ---------------------------------------------------------------------------
 * 1) normalizeModelKey(providerId, modelId, modelName) -> string
 *    name 优先（渠道会把 id 折叠/加后缀，name 才是人看到的型号）；
 *    同一套规则再算一遍 id，只借 id 末位判断一个特例：max（见 DISCRIMINATOR）
 * ------------------------------------------------------------------------ */
var normalizeModelKey = (function () {
  'use strict';

  /* --- 词表 ------------------------------------------------------------- */

  // 括号里出现这些词 = 纯元信息，整个括号丢弃（free / 版本尾巴 / 上下文长度 / 计费说明）
  var NOISE_WORDS = {
    'free': 1, '免费': 1, '多模态': 1, 'multimodal': 1, '预览': 1, 'preview': 1,
    '即将下线': 1, '轻量': 1, '仅积分制': 1, '积分制': 1, '内置思考': 1,
    '视觉': 1, 'vision': 1, '错峰': 1, 'no': 1, 'zdr': 1, 'nzdr': 1,
    '1m': 1, '2m': 1, '4m': 1, '32k': 1, '64k': 1, '128k': 1, '200k': 1, '256k': 1,
    '4k': 1, '8k': 1, '16k': 1, '仅直连可用': 1, 'agent': 1, '循环会': 1,
    '413': 1, '超限': 1, '直连': 1
  };

  // 作为独立 token 出现时不区分模型 -> 直接删
  var NOISE_TOKENS = { 'free': 1, 'preview': 1 };

  // 尾部上下文长度
  var CONTEXT_TOKENS = {
    '1m': 1, '2m': 1, '4m': 1, '8k': 1, '16k': 1, '32k': 1, '64k': 1,
    '128k': 1, '200k': 1, '256k': 1, '4k': 1
  };

  // 尾部档位/推理预算：不参与归一（同一模型的推理档，不是另一个模型）
  var TIER_TOKENS = {
    'medium': 1, 'high': 1, 'xhigh': 1, 'low': 1, 'minimal': 1,
    'fast': 1, 'thinking': 1, 'exp': 1
  };

  // 占位 / 路由 / 套餐：不是模型，加 @provider 后缀，绝不跨渠道合并
  var PLACEHOLDER_KEYS = {
    'auto': 1, 'default': 1, 'router': 1, 'all-auto': 1,
    'openrouter-models-router': 1, 'ultimate': 1, 'efficient': 1,
    'sonus': 1, 'cantus': 1
  };

  // id 末位若是这些词，说明 id 携带了 name 没写的「身份」→ 拼进 key
  // 依据：lead 拍板 kimi-k3-max 是独立大参数版，与 workbuddy kimi-k3-1 不合并
  var DISCRIMINATOR = { 'max': 1 };

  var BUILD_STAMP_RE = /^\d{4,}$/;
  var COST_TAIL_RE = /\s*[·•]\s*x\s*\d+(?:\.\d+)?[\s\S]*$/i;
  var PAREN_RE = /\(([^)]*)\)|（([^）]*)）/g;
  var BRAND_PREFIX_RE = /^[A-Za-z][A-Za-z0-9 .&'+]{0,28}:\s+/;
  var CJK_BRAND_PREFIX_RE = /^(千帆|智谱|百度|阿里|腾讯|字节|月之暗面|深度求索|商汤)\s*/;
  var DOTTED_BRAND_PREFIX_RE = /^[^·:()（）]{1,20}·\s*/;
  var BRAND_WORD_PREFIX_RE =
    /^(?:xiaomi|baidu|nvidia|liquidai|meta|moonshot|alibaba|anthropic|openai|amazon|cohere|mistral|stepfun|zhipu)\s+/i;

  /* --- 小工具 ----------------------------------------------------------- */

  function has(obj, k) {
    return Object.prototype.hasOwnProperty.call(obj, k);
  }

  // 把 "a·b,c d" 切成小写 token
  function splitParenTokens(text) {
    var out = [];
    var parts = String(text).split(/[·•,，;；、\/|\s]+/);
    for (var i = 0; i < parts.length; i++) {
      var t = parts[i];
      if (t) out.push(t.toLowerCase());
    }
    return out;
  }

  // 括号内容：全是元信息 -> null；否则返回要保留的限定词
  function classifyParen(inner) {
    var tokens = splitParenTokens(inner);
    if (!tokens.length) return '';
    var kept = [];
    for (var i = 0; i < tokens.length; i++) {
      if (!has(NOISE_WORDS, tokens[i])) kept.push(tokens[i]);
    }
    if (!kept.length) return '';
    return kept.join('-');
  }

  /* --- 主体：把一段人类可读文本归一到 key -------------------------------- */

  function canonicalize(text) {
    var s = String(text === null || text === undefined ? '' : text);
    s = s.replace(/^\s+|\s+$/g, '');
    if (!s) return '';

    // (a) 计费倍率尾巴 "· x0.30" / "· x0.20 错峰"
    s = s.replace(COST_TAIL_RE, ' ');

    // (b) 括号 —— 必须在品牌前缀之前！
    //     反例：'智谱 GLM-4.7-Flash（免费·200K）' 先剥品牌会把括号里的 · 当分隔符
    var qualifiers = [];
    s = s.replace(PAREN_RE, function (m, half, full) {
      var inner = half !== undefined && half !== null ? half : full;
      var kept = classifyParen(inner);
      if (kept) qualifiers.push(kept);
      return ' ';
    });

    // (c) 品牌前缀（4 种形态）
    s = s.replace(BRAND_PREFIX_RE, '');
    s = s.replace(CJK_BRAND_PREFIX_RE, '');
    s = s.replace(DOTTED_BRAND_PREFIX_RE, '');
    s = s.replace(BRAND_WORD_PREFIX_RE, '');

    // (d) 统一分隔符；保留 . 作为版本点（glm-5.3 !== glm-53）
    s = s.toLowerCase();
    s = s.replace(/[:：]/g, '-');
    s = s.replace(/[\s_\/\\]+/g, '-');
    s = s.replace(/[^a-z0-9.\-\u4e00-\u9fff]+/g, '-');

    // (e) 切 token
    var rawTokens = s.split('-');
    var tokens = [];
    for (var i = 0; i < rawTokens.length; i++) {
      var t = rawTokens[i];
      if (!t) continue;
      if (has(NOISE_TOKENS, t)) continue;
      tokens.push(t);
    }

    // (f) 只从尾部剥构建戳 / 上下文长度 / 档位（中段的数字是型号身份）
    var guard = 0;
    while (tokens.length > 1 && guard++ < 8) {
      var last = tokens[tokens.length - 1];
      if (has(CONTEXT_TOKENS, last) || has(TIER_TOKENS, last) || BUILD_STAMP_RE.test(last)) {
        tokens.pop();
      } else {
        break;
      }
    }

    var key = tokens.join('-').replace(/^-+|-+$/g, '');

    // (g) 括号里真正区分模型的限定词
    if (qualifiers.length) {
      key = key + '+' + qualifiers.join('+');
    }
    return key;
  }

  /* --- 厂商归类 --------------------------------------------------------- */

  function startsWith(s, p) {
    return s.length >= p.length && s.substring(0, p.length) === p;
  }

  // 归一 key 首段 -> 展示名。首段是小写 id，直接印出来是 `composer` / `nvidia`
  // 这种生 id；这里把能确定的厂商名补齐，查不到的仍走首段原样兜底。
  var VENDOR_TITLES = {
    anthropic: 'Anthropic',
    openai: 'OpenAI',
    google: 'Google',
    xai: 'xAI',
    baidu: 'Baidu',
    composer: 'Cursor Composer',
    cursor: 'Cursor',
    kilo: 'Kilo',
    liquid: 'LiquidAI',
    muse: 'Muse',
    nemotron: 'NVIDIA',
    nvidia: 'NVIDIA',
    openrouter: 'OpenRouter',
    particle: 'Particle AI',
    recursive: 'Recursive',
    reflection: 'Reflection',
    scaledown: 'ScaleDown',
    seaglass: 'Seaglass',
    stealth: 'Stealth',
    subq: 'SubQ',
    tidepool: 'Tidepool',
    flint: 'Flint',
    iceman: 'Iceman',
    big: 'Big Pickle',
    space: 'Space',
    step: 'StepFun',
    workbuddy: 'WorkBuddy',
  };

  // vendorOf(modelKey, label) -> 品牌显示名
  function vendorOf(modelKey, label) {
    var k = String(modelKey || '').toLowerCase();
    if (startsWith(k, 'claude')) return 'Anthropic';
    if (startsWith(k, 'gpt') || startsWith(k, 'codex')) return 'OpenAI';
    if (startsWith(k, 'gemini')) return 'Google';
    if (startsWith(k, 'grok')) return 'xAI';
    if (startsWith(k, 'glm')) return '智谱';
    if (startsWith(k, 'qwen') || startsWith(k, 'qwq')) return '阿里';
    if (startsWith(k, 'deepseek')) return 'DeepSeek';
    if (startsWith(k, 'kimi')) return '月之暗面';
    if (startsWith(k, 'minimax')) return 'MiniMax';
    if (startsWith(k, 'mimo')) return '小米';
    if (startsWith(k, 'hy4')) return 'WorkBuddy';
    // 其余按首段查表，查不到就原样
    var seg = k.split(/[-+]/)[0];
    if (seg && has(VENDOR_TITLES, seg)) return VENDOR_TITLES[seg];
    return seg || String(label || '其他');
  }

  /* --- 对外：normalizeModelKey ------------------------------------------ */

  function normalizeModelKey(providerId, modelId, modelName) {
    var vendor = String(providerId === null || providerId === undefined ? '' : providerId);
    vendor = vendor.toLowerCase();

    var nameKey = canonicalize(modelName);
    var idKey = canonicalize(modelId);

    var key = nameKey;
    if (!key) key = idKey;
    if (!key || key.length < 2) key = idKey || key;
    if (!key) key = 'unknown';

    // 特例：id 末位是身份词（目前只有 max），而 name 没写 -> 拼上，避免把
    // kimi-k3-max（大参数版）和 kimi-k3-1（标准版，name 都叫 Kimi-K3）合成一个
    if (idKey) {
      var idTokens = idKey.split('-');
      var tail = idTokens[idTokens.length - 1];
      if (tail && has(DISCRIMINATOR, tail)) {
        var suffix = '-' + tail;
        if (key.length < suffix.length || key.substring(key.length - suffix.length) !== suffix) {
          key = key + suffix;
        }
      }
    }

    // 占位 / 路由 / 套餐：按渠道隔离
    var isPlaceholder = has(PLACEHOLDER_KEYS, key) || key === 'auto' || key === 'default';
    if (!isPlaceholder) {
      var segs = key.split('-');
      for (var i = 0; i < segs.length; i++) {
        if (segs[i] === 'auto' || segs[i] === 'router') { isPlaceholder = true; break; }
      }
    }
    if (isPlaceholder && vendor) return key + '@' + vendor;
    return key;
  }

  normalizeModelKey.vendorOf = vendorOf;
  return normalizeModelKey;

})();

/* ---------------------------------------------------------------------------
 * 2) groupModelsForUi(rows, options) -> { channels, byModel }
 *    rows: [{ provider, id, name, cost, free, until, status, checked }]
 *    options: {
 *      providerTitles: { 'qoder-cn': 'Qoder CN', ... },
 *      crossChannelMin: 2          // byModel 只留跨 >= N 个通道的 key
 *    }
 * ------------------------------------------------------------------------ */
var groupModelsForUi = (function () {
  'use strict';

  var vendorOfFn = normalizeModelKey.vendorOf;
  var normalizeFn = normalizeModelKey;

  function isNil(v) {
    return v === null || v === undefined || (typeof v === 'number' && isNaN(v));
  }

  // cost 升序，null/未知排最后
  function cmpCost(a, b) {
    var an = isNil(a), bn = isNil(b);
    if (an && bn) return 0;
    if (an) return 1;
    if (bn) return -1;
    return a - b;
  }

  function cmpStr(a, b) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }

  function minMax(costs) {
    var lo = null, hi = null;
    for (var i = 0; i < costs.length; i++) {
      var c = costs[i];
      if (isNil(c)) continue;
      if (lo === null || c < lo) lo = c;
      if (hi === null || c > hi) hi = c;
    }
    return { min: lo, max: hi };
  }

  function tally(nodes) {
    var totalCount = 0, totalChecked = 0, costs = [];
    for (var i = 0; i < nodes.length; i++) {
      totalCount += nodes[i].totalCount;
      totalChecked += nodes[i].totalChecked;
      if (!isNil(nodes[i].costMin)) costs.push(nodes[i].costMin);
      if (!isNil(nodes[i].costMax)) costs.push(nodes[i].costMax);
    }
    var mm = minMax(costs);
    return { totalCount: totalCount, totalChecked: totalChecked, costMin: mm.min, costMax: mm.max };
  }

  function byKeyThenCost(a, b) {
    var c = cmpCost(a.costMin, b.costMin);
    if (c !== 0) return c;
    c = cmpCost(a.costMax, b.costMax);
    if (c !== 0) return c;
    return cmpStr(a.key, b.key);
  }

  function groupModelsForUi(rows, options) {
    var opts = options || {};
    var titles = opts.providerTitles || {};
    var minChannels = typeof opts.crossChannelMin === 'number' ? opts.crossChannelMin : 2;
    var list = Array.isArray(rows) ? rows : [];

    // ---- 1) 规范化 + 按 ref 去重（同一 ref 只留第一条） ----
    var seenRef = {};
    var items = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r) continue;
      var provider = r.provider === null || r.provider === undefined ? '' : String(r.provider);
      var id = r.id === null || r.id === undefined ? '' : String(r.id);
      var ref = r.ref ? String(r.ref) : provider + '/' + id;
      if (hasOwn(seenRef, ref)) continue;
      seenRef[ref] = 1;

      var label = r.name ? String(r.name) : id;
      var modelKey = normalizeFn(provider, id, r.name);

      items.push({
        ref: ref,
        provider: provider,
        id: id,
        label: label,
        cost: isNil(r.cost) ? null : Number(r.cost),
        checked: !!r.checked,
        until: r.until === undefined ? 0 : r.until,
        status: r.status === undefined ? '' : r.status,
        modelKey: modelKey,
        vendor: vendorOfFn(modelKey, label)
      });
    }

    // ---- 2) 通道 -> 厂商 -> 模型 ----
    var channelMap = {};
    var channelOrder = [];
    for (var j = 0; j < items.length; j++) {
      var it = items[j];
      var ch = channelMap[it.provider];
      if (!ch) {
        ch = { key: it.provider, models: [], vendorMap: {}, vendorOrder: [] };
        channelMap[it.provider] = ch;
        channelOrder.push(it.provider);
      }
      ch.models.push(it);
      var vn = it.vendor;
      if (!ch.vendorMap[vn]) {
        ch.vendorMap[vn] = { key: vn, models: [] };
        ch.vendorOrder.push(vn);
      }
      ch.vendorMap[vn].models.push(it);
    }

    // ---- 3) 模型排序：cost 升序（null 最后），同 cost 按 label 字典序 ----
    function sortModels(arr) {
      arr.sort(function (a, b) {
        var c = cmpCost(a.cost, b.cost);
        if (c !== 0) return c;
        c = cmpStr(String(a.label).toLowerCase(), String(b.label).toLowerCase());
        if (c !== 0) return c;
        return cmpStr(a.ref, b.ref);
      });
    }

    function toModelNode(it) {
      return {
        ref: it.ref,
        provider: it.provider,
        id: it.id,
        label: it.label,
        cost: it.cost,
        checked: it.checked,
        until: it.until,
        status: it.status,
        modelKey: it.modelKey
      };
    }

    var channels = [];
    for (var ci = 0; ci < channelOrder.length; ci++) {
      var chLike = channelMap[channelOrder[ci]];
      var vendors = [];
      for (var vi = 0; vi < chLike.vendorOrder.length; vi++) {
        var vn2 = chLike.vendorOrder[vi];
        var vgrp = chLike.vendorMap[vn2];
        sortModels(vgrp.models);

        var vCosts = [], vChecked = 0;
        var vModels = [];
        for (var mi = 0; mi < vgrp.models.length; mi++) {
          var m = toModelNode(vgrp.models[mi]);
          if (m.checked) vChecked++;
          vCosts.push(m.cost);
          vModels.push(m);
        }
        var vmm = minMax(vCosts);
        vendors.push({
          key: vgrp.key,
          title: vgrp.key,
          totalChecked: vChecked,
          totalCount: vModels.length,
          costMin: vmm.min,
          costMax: vmm.max,
          models: vModels
        });
      }
      vendors.sort(byKeyThenCost);

      var vt = tally(vendors);
      channels.push({
        key: chLike.key,
        title: titles[chLike.key] || chLike.key,
        totalChecked: vt.totalChecked,
        totalCount: vt.totalCount,
        costMin: vt.costMin,
        costMax: vt.costMax,
        vendors: vendors
      });
    }
    channels.sort(byKeyThenCost);

    // ---- 4) byModel：只留跨 >= minChannels 个通道的 key ----
    var byModelMap = {};
    var byModelOrder = [];
    for (var k = 0; k < items.length; k++) {
      var itk = items[k];
      var bm = byModelMap[itk.modelKey];
      if (!bm) {
        bm = { modelKey: itk.modelKey, label: itk.label, count: 0, channels: [], refs: [], checkedCount: 0, _chSeen: {} };
        byModelMap[itk.modelKey] = bm;
        byModelOrder.push(itk.modelKey);
      }
      bm.count++;
      if (!hasOwn(bm._chSeen, itk.provider)) {
        bm._chSeen[itk.provider] = 1;
        bm.channels.push(itk.provider);
      }
      bm.refs.push(itk.ref);
      if (itk.checked) bm.checkedCount++;
    }

    var byModel = [];
    for (var bi = 0; bi < byModelOrder.length; bi++) {
      var g = byModelMap[byModelOrder[bi]];
      if (g.channels.length < minChannels) continue;
      byModel.push({
        modelKey: g.modelKey,
        label: g.label,
        count: g.count,
        channels: g.channels,
        refs: g.refs,
        checkedCount: g.checkedCount
      });
    }
    byModel.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      var d = b.channels.length - a.channels.length;
      if (d !== 0) return d;
      return cmpStr(a.modelKey, b.modelKey);
    });

    return { channels: channels, byModel: byModel };
  }

  function hasOwn(obj, k) {
    return Object.prototype.hasOwnProperty.call(obj, k);
  }

  groupModelsForUi.vendorOf = vendorOfFn;
  groupModelsForUi.normalizeModelKey = normalizeFn;
  return groupModelsForUi;

})();


  // ---------------------------------------------------------------------------
  // 工厂
  // ---------------------------------------------------------------------------

  /**
   * 构建浏览器插件。只 require `react`。
   * @param {(id: string) => any} require 浏览器模块表的 require。
   * @returns {{inject: string[], apply: (ctx: any, config: any) => void}} 插件对象。
   */
  function factory(require) {
    const react = require('react')
    const h = react.createElement

    // -----------------------------------------------------------------------
    // 渲染期兜底：任何子组件在真实浏览器里抛错，都不能冒泡到框架的 SlotErrorBoundary。
    // settings.section 是 list 槽位，框架对渲染崩溃会用 abdicate: true 把本条注册退让，
    // 结果就是导航项还在、右侧却一片空白（实时 inspect 看到 free-models 的 active=false）。
    // 这个 ErrorBoundary 是 React 官方认可的 class 形式：componentDidCatch 捕获子组件
    // 异常后渲染降级卡片，框架boundary 看不到异常，注册项也就不会被退让。
    // -----------------------------------------------------------------------
    function RenderErrorFallback(error, props) {
      const theme = themeOf(readStyle())
      const message = error && error.message ? String(error.message) : String(error)
      return h(
        'div',
        Object.assign(sectionProps(theme, 'free-models-render-error'), {
          role: 'alert',
          'data-render-error': 'free-models',
        }),
        h('div', Object.assign({}, theme.header), h('span', Object.assign({}, theme.title), '免费模型总览 · 渲染异常')),
        h('div', Object.assign({}, theme.note, { color: 'var(--dsw-alias-label-primary, inherit)' }), message),
        h('div', Object.assign({}, theme.note), '上面是本次渲染的原始错误信息，其他设置页不受影响。'),
      )
    }

    // 真实 React（含 React 18）一定有 Component。离线迷你 React 替身没有，此时退化为
    // 直通包装（PageBody 依旧会被逐行跑到），避免测试替身因缺类而 whole-plugin 失败。
    const SettingsPageErrorBoundary = typeof react.Component === 'function'
      ? class extends react.Component {
        constructor(props) {
          super(props)
          this.state = { error: null }
        }
        static getDerivedStateFromError(error) {
          return { error: error }
        }
        componentDidCatch(error, info) {
          console.error('[dsh-free-models] settings page render failed; showing fallback card:', error, info)
        }
        render() {
          if (this.state.error !== null) return RenderErrorFallback(this.state.error, this.props)
          return h(PageBody, this.props)
        }
      }
      : function PageBodyPassthrough(props) {
        return h(PageBody, props)
      }

    /** 一行键值对。 */
    function Field(props) {
      return h(
        'div',
        { style: { display: 'flex', gap: '10px', alignItems: 'baseline', margin: '3px 0' } },
        h('span', {
          style: {
            flex: '0 0 64px',
            fontSize: '12px',
            color: 'var(--dsw-alias-label-tertiary, inherit)',
          },
        }, props.label),
        h('span', {
          style: {
            flex: '1 1 auto',
            minWidth: '0',
            fontSize: '12px',
            lineHeight: '18px',
            color: props.tone === undefined ? 'var(--dsw-alias-label-secondary, inherit)' : props.tone,
            wordBreak: 'break-word',
          },
        }, props.children),
      )
    }

    /** 带色点的状态短语。 */
    function Status(props) {
      return h(
        'span',
        { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
        h('span', {
          'aria-hidden': true,
          style: {
            width: '6px',
            height: '6px',
            borderRadius: '50%',
            background: props.color,
            flex: '0 0 auto',
          },
        }),
        h('span', null, props.children),
      )
    }

    const ok = 'var(--dsw-alias-state-success-primary, #2f8f4e)'
    const warn = 'var(--dsw-alias-state-warn-primary, #b8860b)'
    const bad = 'var(--dsw-alias-state-error-primary, #c62828)'
    const muted = 'var(--dsw-alias-label-tertiary, #888)'

    /**
     * 风格 token。MIUIX 参考开源 compose-miuix-ui 的设计语言（分组卡片、强调竖条、
     * 分段切换、填充按钮），用本页原有的 `--dsw-alias-*` 变量重新实现；通用风格
     * 就是 0.4.x 的细边框外观。两者共用**同一套结构与位置**，只有视觉不同。
     * @param {string} mode `miuix` 或 `generic`。
     * @returns {object} 样式 token。
     */
    function themeOf(mode) {
      const miuix = mode !== STYLE_GENERIC
      // 真 MIUI / HyperOS「设置」页语言：浅灰底板 + 白色无描边圆角卡片（极淡投影），
      // 卡片内 list-item 行配 inset 分隔线，分组标题为卡片外的灰色小字，图标是柔和圆角色块。
      // generic 分支保持原样，不受影响。所有颜色走 `--dsw-alias-*` 变量，深/浅色自动切换。
      return {
        mode: miuix ? STYLE_MIUIX : STYLE_GENERIC,
        section: miuix ? {
          border: 'none',
          borderRadius: '16px',
          padding: '12px 16px',
          marginBottom: '14px',
          // 最终兜底必须是 transparent：本页由宿主 settings 容器挂载，某些挂载路径下
          // body 上的 --dsw-alias-* 不在作用域内，若兜底写死 #fff，深色主题会得到一块
          // 纯白卡片（白底 + 继承来的浅色文字 = 看不见）。透明兜底则露出宿主底板。
          background: 'var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base, transparent))',
          boxShadow: '0 1px 2px rgba(0,0,0,.05), 0 4px 16px rgba(0,0,0,.035)',
          position: 'relative',
          overflow: 'hidden',
        } : {
          border: '1px solid var(--dsw-alias-border-l3, #8883)',
          borderRadius: '10px',
          padding: '12px 14px',
          marginBottom: '10px',
          background: 'var(--dsw-alias-bg-layer-2, transparent)',
          boxShadow: 'none',
          position: 'relative',
        },
        accent: miuix ? 'var(--dsw-alias-brand-primary, #3d7eff)' : 'transparent',
        header: {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          flexWrap: 'wrap',
          marginBottom: miuix ? '6px' : '6px',
          paddingLeft: 0,
          borderBottom: 'none',
          paddingBottom: 0,
        },
        title: {
          fontSize: miuix ? '15px' : '13px',
          fontWeight: miuix ? 600 : 400,
          color: 'var(--dsw-alias-label-primary, inherit)',
        },
        actions: {
          display: 'flex',
          gap: miuix ? '8px' : '6px',
          flexWrap: 'wrap',
          marginTop: miuix ? '10px' : '8px',
        },
        note: {
          margin: miuix ? '4px 0 2px 0' : '6px 0 0 0',
          fontSize: '11px',
          lineHeight: '17px',
          color: muted,
        },
        button: {
          font: 'inherit',
          fontSize: '11px',
          lineHeight: miuix ? '26px' : '16px',
          cursor: 'default',
          opacity: 1,
          border: miuix ? '1px solid transparent' : '1px solid var(--dsw-alias-border-l3, #8883)',
          borderRadius: miuix ? '13px' : '6px',
          padding: miuix ? '0 14px' : '1px 8px',
          background: miuix ? 'var(--dsw-alias-bg-layer-3, #8882)' : 'transparent',
          color: 'var(--dsw-alias-label-primary, inherit)',
        },
        page: {
          padding: miuix ? '2px 12px 24px' : '2px',
          // 底板交给宿主画：浅色时宿主是浅灰、深色时是深灰，自己上色在某个主题下必然反色。
          background: 'transparent',
        },
        pageTitle: {
          fontSize: miuix ? '22px' : '15px',
          fontWeight: miuix ? 600 : 400,
          lineHeight: '30px',
          margin: miuix ? '8px 2px 2px' : 0,
          color: 'var(--dsw-alias-label-primary, inherit)',
          letterSpacing: miuix ? '0.2px' : 'normal',
        },
        badge: {
          fontSize: '10px',
          lineHeight: '16px',
          padding: miuix ? '0 8px' : 0,
          borderRadius: '8px',
          background: miuix ? 'var(--dsw-alias-bg-layer-3, #8882)' : 'transparent',
          color: 'var(--dsw-alias-label-secondary, inherit)',
        },
        groupTitle: {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          margin: miuix ? '18px 4px 8px' : '12px 0 6px',
          fontSize: miuix ? '12px' : '12px',
          fontWeight: miuix ? 500 : 400,
          color: 'var(--dsw-alias-label-secondary, inherit)',
        },
        listItem: {
          display: 'flex',
          alignItems: 'center',
          gap: miuix ? '12px' : '10px',
          minHeight: miuix ? '52px' : 'auto',
          padding: miuix ? '8px 16px' : '3px 0',
          // MIUI 用自绘 inset 分隔线（见 ListItem），这里去掉整行 border。
          borderBottom: 'none',
          position: miuix ? 'relative' : 'static',
          background: 'transparent',
        },
        itemIcon: {
          flex: '0 0 24px',
          width: '24px',
          height: '24px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: miuix ? '8px' : '4px',
          background: miuix ? 'var(--dsw-alias-brand-primary, #3d7eff)' : 'transparent',
          color: miuix ? 'var(--dsw-alias-label-primary-inverted, #fff)' : 'var(--dsw-alias-label-secondary, inherit)',
          fontSize: '12px',
          fontWeight: 600,
        },
        itemBody: {
          flex: '1 1 auto',
          minWidth: 0,
        },
        itemTitle: {
          fontSize: miuix ? '14px' : '12px',
          lineHeight: '20px',
          color: 'var(--dsw-alias-label-primary, inherit)',
        },
        itemSubtitle: {
          marginTop: '1px',
          fontSize: '11px',
          lineHeight: '16px',
          color: 'var(--dsw-alias-label-tertiary, inherit)',
        },
        itemValue: {
          flex: '0 0 auto',
          maxWidth: '46%',
          fontSize: miuix ? '12px' : '11px',
          color: 'var(--dsw-alias-brand-primary, #3d7eff)',
          textAlign: 'right',
        },
      }
    }

    /** 小号按钮样式（面板里的动作按钮共用；两风格统一位置，只换外观）。 */
    function actionButtonStyle(busy, theme) {
      const base = theme !== undefined && theme !== null ? theme.button : themeOf(STYLE_GENERIC).button
      return Object.assign({}, base, {
        cursor: busy === true ? 'default' : 'pointer',
        opacity: busy === true ? 0.5 : 1,
      })
    }

    /** 面板外框 props：所有厂商/功能块都用它，保证"一家一个样"不再出现。 */
    function sectionProps(theme, id, extra) {
      const base = {
        id: id,
        'data-section': 'dsh-free-models',
        'data-style': theme.mode,
        style: Object.assign({}, theme.section),
      }
      return extra === null || extra === undefined ? base : Object.assign(base, extra)
    }

    /**
     * 分区标题行：左侧强调竖条 + 标题 + key/状态，右侧放状态摘要。
     * 所有分区都用这一个组件，位置与层级完全一致。
     */
    function SectionHeader(props) {
      const theme = props.theme
      return h(
        'div',
        { key: props.slotKey === undefined ? 'head' : props.slotKey, style: theme.header },
        h('strong', { key: 'title', style: theme.title }, props.title),
        props.tag === undefined || props.tag === null
          ? null
          : h('span', {
            key: 'tag',
            style: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary, inherit)' },
          }, ' · ' + props.tag),
        props.children === undefined ? null : props.children,
      )
    }

    /** 分区动作行：所有按钮都在标题下方同一位置。 */
    function SectionActions(props) {
      return h('div', {
        key: props.slotKey === undefined ? 'actions' : props.slotKey,
        style: props.theme.actions,
      }, props.children)
    }

    /** 分区说明行：所有帮助文字都在最下方同一位置。 */
    function SectionNote(props) {
      return h('p', {
        key: props.slotKey === undefined ? 'note' : props.slotKey,
        style: Object.assign({}, props.theme.note, props.color === undefined ? {} : { color: props.color }),
      }, props.children)
    }

    /** 分组标题：蓝色竖条 + 标题 + 可选右侧说明（MIUIX 的分组语言）。 */
    function GroupTitle(props) {
      const theme = props.theme
      return h(
        'div',
        { key: props.slotKey === undefined ? 'group-title' : props.slotKey, style: theme.groupTitle },
        h('span', { key: 'label' }, props.title),
        props.children === undefined ? null : h('span', { key: 'tail', style: { marginLeft: 'auto', fontWeight: 400 } }, props.children),
      )
    }

    /** MIUIX list-item：图标徽标 + 标题/副标题 + 右侧值或控件。 */
    function ListItem(props) {
      const theme = props.theme
      // 真 MIUI 分隔线：从标题文字左边起（inset），而不是贯穿整行；最后一行不画。
      return h(
        'div',
        {
          key: props.slotKey,
          'data-list-item': props.slotKey,
          style: Object.assign({}, theme.listItem),
        },
        theme.mode === STYLE_MIUIX && props.last !== true
          ? h('span', {
            key: 'divider',
            'aria-hidden': true,
            style: {
              position: 'absolute',
              left: '52px', right: '0', bottom: '0',
              height: '1px',
              background: 'var(--dsw-alias-border-l3, #8882)',
              opacity: 0.45,
              pointerEvents: 'none',
            },
          })
          : null,
        props.icon === undefined ? null : h('span', {
          key: 'icon',
          'aria-hidden': true,
          style: theme.itemIcon,
        }, props.icon),
        h(
          'div',
          { key: 'body', style: theme.itemBody },
          h('div', { key: 'title', style: theme.itemTitle }, props.title),
          props.subtitle === undefined ? null : h('div', { key: 'sub', style: theme.itemSubtitle }, props.subtitle),
        ),
        props.value === undefined ? null : h('div', { key: 'value', style: theme.itemValue }, props.value),
        props.control === undefined ? null : h('div', { key: 'control' }, props.control),
      )
    }

    /** MIUIX 开关：受控 checkbox，颜色走主题变量，深浅色自适应。 */
    function MiuixSwitch(props) {
      return h('input', {
        key: props.slotKey,
        id: props.id,
        type: 'checkbox',
        checked: props.checked === true,
        onChange: props.onChange,
        'aria-label': props.label,
        style: {
          appearance: 'none',
          width: '34px',
          height: '20px',
          margin: 0,
          borderRadius: '10px',
          background: props.checked === true
            ? 'var(--dsw-alias-brand-primary, #3d7eff)'
            : 'var(--dsw-alias-bg-layer-3, #8884)',
          border: 'none',
          cursor: 'pointer',
          position: 'relative',
          flex: '0 0 auto',
        },
      })
    }

    /**
     * 一个命名空间的**内联配置编辑器**。
     *
     * 数据来自 `remote.settings.describe()` 的 namespace view：`schema`（volatile 字段）、
     * `value`（生效值）、`user`（用户覆盖层）、`revision`（写栅栏）。只渲染 schema 声明的
     * 可热改字段；写入交给 Page 层的通用 `saveNamespaceOps()`（带 settings/conflict 重读重试）。
     * 字段值在保存前只存在本地草稿里，失败时草稿清掉、显示宿主真实值，绝不假装成功。
     * @param {object} props `{ t, theme, view, fields, ns, onSave, busy }`。
     * @returns {any} React 元素。
     */
    function ConfigForm(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const view = props.view
      const fields = Array.isArray(props.fields) ? props.fields : []
      const ns = typeof props.ns === 'string' ? props.ns : ''
      const locked = props.busy === true
      const onSave = typeof props.onSave === 'function' ? props.onSave : undefined
      const pair = react.useState({ drafts: {}, saving: false, error: undefined, notice: undefined })
      const state = pair[0]
      const setState = pair[1]
      const revisionKey = view !== null && view !== undefined ? String(view.revision) : 'none'
      // 宿主值变了（含别处写入）就把草稿清掉，让用户永远看到真实状态。
      react.useEffect(function () {
        setState({ drafts: {}, saving: false, error: undefined, notice: undefined })
      }, [ns, revisionKey])

      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }
      const finish = function (result, message) {
        apply({
          drafts: {},
          saving: false,
          error: result !== undefined && result !== null && result.ok === false
            ? (typeof result.error === 'string' && result.error !== ''
              ? result.error
              : (result.error !== undefined && result.error !== null ? String(result.error) : t('cfgSaveFailed')))
            : undefined,
          notice: result !== undefined && result !== null && result.ok === true ? message : undefined,
        })
      }
      const commit = function (ops, message) {
        if (onSave === undefined || state.saving === true || locked === true) return
        apply({ saving: true, error: undefined, notice: undefined })
        void Promise.resolve(onSave(ns, ops)).then(function (result) {
          finish(result, message)
        }, function (error) {
          finish({ ok: false, error: messageOf(error) }, undefined)
        })
      }
      const save = function () {
        const ops = []
        for (let index = 0; index < fields.length; index += 1) {
          const field = fields[index]
          const key = JSON.stringify(field.path)
          if (!Object.prototype.hasOwnProperty.call(state.drafts, key)) continue
          const current = valueAtPath(view !== null && view !== undefined ? view.value : undefined, field.path)
          let next
          try {
            next = parseFieldValue(field, state.drafts[key], t)
          } catch (error) {
            apply({ error: messageOf(error), notice: undefined })
            return
          }
          if (sameValue(current, next)) continue
          if (next === undefined) ops.push({ op: 'unset', path: field.path })
          else ops.push({ op: 'set', path: field.path, value: next })
        }
        if (ops.length === 0) {
          apply({ notice: t('cfgNoChanges'), error: undefined })
          return
        }
        // 把当前所有草稿作为一次原子写：部分字段成功、部分失败是最糟的状态。
        commit(ops, t('cfgSaved'))
      }
      const resetField = function (field) {
        commit([{ op: 'unset', path: field.path }], t('cfgSaved'))
      }

      if (fields.length === 0) {
        return h(SectionNote, { theme: theme, slotKey: 'cfgEmpty' }, t('cfgEmpty'))
      }

      const inputStyle = {
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '18px',
        minWidth: '0',
        boxSizing: 'border-box',
        padding: '0 8px',
        height: '28px',
        border: '0.5px solid var(--dsw-alias-border-l4, #8884)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'var(--dsw-alias-label-primary, inherit)',
      }
      const rows = fields.map(function (field, index) {
        const key = JSON.stringify(field.path)
        const pathText = field.path.join('.')
        const description = descriptionOf(field.meta)
        const label = description !== '' ? description : pathText
        const current = valueAtPath(view !== null && view !== undefined ? view.value : undefined, field.path)
        const overridden = hasAtPath(view !== null && view !== undefined ? view.user : undefined, field.path)
        const draftValue = Object.prototype.hasOwnProperty.call(state.drafts, key)
          ? state.drafts[key]
          : displayFieldValue(field, current)
        const inputId = 'cfg:' + ns.replace(/[^A-Za-z0-9._-]+/g, '-') + ':' + field.path.join('.')
        const change = function (raw) {
          const drafts = Object.assign({}, state.drafts)
          drafts[key] = raw
          apply({ drafts: drafts, error: undefined, notice: undefined })
        }
        let control
        if (field.kind === 'boolean') {
          control = h('input', {
            key: 'input',
            type: 'checkbox',
            role: 'switch',
            id: inputId,
            'aria-checked': draftValue === true,
            checked: draftValue === true,
            disabled: state.saving === true || locked === true,
            onChange: function () { change(draftValue !== true) },
            style: { margin: 0, cursor: 'pointer' },
          })
        } else if ((field.kind === 'enum' || field.kind === 'const') && Array.isArray(field.options)) {
          control = h(
            'select',
            {
              key: 'input',
              id: inputId,
              value: draftValue === undefined ? '' : String(draftValue),
              disabled: state.saving === true || locked === true,
              onChange: function (event) { change(event.target.value) },
              style: Object.assign({}, inputStyle, { paddingRight: '24px' }),
            },
            field.options.map(function (option, optionIndex) {
              const text = typeof option === 'object' ? JSON.stringify(option) : String(option)
              return h('option', { key: optionIndex, value: text }, text)
            }),
          )
        } else {
          control = h('input', {
            key: 'input',
            type: 'text',
            id: inputId,
            value: draftValue === undefined || draftValue === null ? '' : String(draftValue),
            disabled: state.saving === true || locked === true,
            spellCheck: false,
            onChange: function (event) { change(event.target.value) },
            style: inputStyle,
          })
        }
        return h(
          'div',
          {
            key: key,
            style: {
              display: 'grid',
              gridTemplateColumns: 'minmax(110px, 0.9fr) minmax(0, 1.4fr) auto',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 0',
              borderTop: index === 0 ? 'none' : '1px solid var(--dsw-alias-border-l3, #8882)',
            },
          },
          h('label', {
            key: 'label',
            htmlFor: inputId,
            title: pathText,
            style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, inherit)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, label),
          control,
          overridden === true
            ? h('button', {
              key: 'reset',
              type: 'button',
              id: 'cfg-reset:' + ns.replace(/[^A-Za-z0-9._-]+/g, '-') + ':' + field.path.join('.'),
              disabled: state.saving === true || locked === true || onSave === undefined,
              style: Object.assign(actionButtonStyle(state.saving === true || locked === true, theme), { fontSize: '10px', padding: '0 7px' }),
              onClick: function () { resetField(field) },
            }, t('cfgReset'))
            : h('span', { key: 'spacer' }),
        )
      })

      return h(
        'div',
        { key: 'cfg', style: { margin: '8px 0 0 0' } },
        h('div', {
          key: 'caption',
          style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary, inherit)' },
        }, t('cfgTitle')),
        h('div', { key: 'rows' }, rows),
        h(SectionActions, { theme: theme, slotKey: 'cfgActions' },
          h('button', {
            key: 'save',
            id: 'cfg-save:' + ns.replace(/[^A-Za-z0-9._-]+/g, '-'),
            type: 'button',
            disabled: state.saving === true || locked === true || onSave === undefined,
            style: actionButtonStyle(state.saving === true || locked === true, theme),
            onClick: save,
          }, state.saving === true ? t('saving') : t('cfgSave'))),
        typeof state.error === 'string' && state.error !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'cfgError', color: bad }, t('cfgSaveFailed') + '：' + state.error)
          : null,
        typeof state.notice === 'string' && state.notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'cfgNotice', color: ok }, state.notice)
          : null,
        h(SectionNote, { theme: theme, slotKey: 'cfgHint' }, t('cfgHint')),
      )
    }

    /**
     * 凭据编辑器：密钥只写不读，页面只显示「已设置 / 未设置」。
     *
     * 走独立的 `remote.credentials`（不是 settings.mutate）：
     * `describe(refs)` / `set(ref, value)` / `unset(ref)`，见
     * dsh-api-settings-controller/src/credentials.ts:68-119。
     * @param {object} props `{ t, theme, refs, remote }`。
     * @returns {any} React 元素。
     */
    /**
     * 读取 remote 的命名空间子服务。cordis 的 `remote.credentials` 这类属性是
     * 受注入守卫的 getter：当宿主版本尚未提供该子服务、或本插件注入声明与宿主
     * 不一致时，读取本身就会抛 `cannot get property "remote.credentials" without
     * inject`。凭据区属于可选能力，不能让这种异常冒泡到页面级 ErrorBoundary，
     * 否则整张设置页只剩一张降级卡片。这里把它收敛成 undefined，由调用方显示
     * 一小段说明；服务正常时行为完全不变。
     * @param {any} remote Remote 服务。
     * @param {string} key 命名空间子服务名。
     * @returns {any} 子服务或 undefined。
     */
    function remoteNamespace(remote, key) {
      if (remote === null || remote === undefined) return undefined
      try {
        return remote[key]
      } catch (error) {
        console.error('[dsh-free-models] remote namespace unavailable:', key, error)
        return undefined
      }
    }

    function CredentialEditor(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const refs = Array.isArray(props.refs) ? props.refs.filter(function (row) {
        return row !== null && row !== undefined && typeof row.ref === 'string' && row.ref !== ''
      }) : []
      const remote = props.remote
      const pair = react.useState({ info: {}, drafts: {}, busy: false, error: undefined, notice: undefined })
      const state = pair[0]
      const setState = pair[1]
      const refsKey = refs.map(function (row) { return row.ref }).join(',')
      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }
      const load = function () {
        if (refs.length === 0) return
        const service = remoteNamespace(remote, 'credentials')
        if (service === undefined || service === null || typeof service.describe !== 'function') {
          apply({ info: {}, error: t('credNoService') })
          return
        }
        void Promise.resolve(service.describe(refs.map(function (row) { return row.ref }))).then(function (response) {
          let value
          try {
            value = unwrapRemote(response)
          } catch (error) {
            apply({ error: messageOf(error) })
            return
          }
          const info = value !== null && value !== undefined && typeof value === 'object' ? value : {}
          apply({ info: info, error: undefined })
        }, function (error) {
          apply({ error: messageOf(error) })
        })
      }
      // remote 走局部注入，首次渲染时可能还没就绪（undefined）。它到位后 props.remote
      // 变化，必须重新 describe，否则凭据状态永远停在「未设置」。
      react.useEffect(function () { load() }, [refsKey, remote])

      const write = function (ref, value) {
        const service = remoteNamespace(remote, 'credentials')
        if (service === undefined || service === null) return
        apply({ busy: true, error: undefined, notice: undefined })
        const action = typeof value === 'string' && value !== '' ? service.set(ref, value) : service.unset(ref)
        void Promise.resolve(action).then(function (response) {
          // 凭据服务返回 `{ ok:false, error }` 时 unwrapRemote 会抛错；只有真正的成功才算写入。
          unwrapRemote(response)
          apply({ busy: false, drafts: {}, notice: t('credSaved') })
          load()
        }).catch(function (error) {
          apply({ busy: false, error: messageOf(error) })
        })
      }

      if (refs.length === 0) return null
      const inputStyle = {
        font: 'inherit',
        fontSize: '12px',
        height: '28px',
        minWidth: '0',
        boxSizing: 'border-box',
        padding: '0 8px',
        border: '0.5px solid var(--dsw-alias-border-l4, #8884)',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1, transparent)',
        color: 'var(--dsw-alias-label-primary, inherit)',
      }
      const rows = refs.map(function (row, index) {
        const info = state.info[row.ref] !== null && state.info[row.ref] !== undefined && typeof state.info[row.ref] === 'object'
          ? state.info[row.ref]
          : {}
        const configured = info.configured === true
        const readonly = row.readonly === true
        const inputId = 'cred:' + row.ref.replace(/[^A-Za-z0-9._-]+/g, '-')
        const stateNode = h('span', {
          key: 'state',
          style: { gridColumn: '1 / -1', fontSize: '11px', color: configured ? ok : muted },
        }, (configured ? t('credSet') : t('credUnset')) + ' · ' + row.ref
          + (readonly === true && typeof row.note === 'string' && row.note !== '' ? ' · ' + row.note : ''))
        if (readonly === true) {
          // 结构化凭据（Cursor OAuth JSON）不能用文本框写：只显示状态。
          return h(
            'div',
            {
              key: row.ref,
              style: {
                display: 'grid',
                gridTemplateColumns: 'minmax(110px, 0.9fr) minmax(0, 1.4fr)',
                alignItems: 'center',
                gap: '8px',
                padding: '4px 0',
                borderTop: index === 0 ? 'none' : '1px solid var(--dsw-alias-border-l3, #8882)',
              },
            },
            h('span', {
              key: 'label',
              title: row.ref,
              style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, inherit)' },
            }, typeof row.label === 'string' && row.label !== '' ? row.label : row.ref),
            stateNode,
          )
        }
        return h(
          'div',
          {
            key: row.ref,
            style: {
              display: 'grid',
              gridTemplateColumns: 'minmax(110px, 0.9fr) minmax(0, 1.4fr) auto',
              alignItems: 'center',
              gap: '8px',
              padding: '4px 0',
              borderTop: index === 0 ? 'none' : '1px solid var(--dsw-alias-border-l3, #8882)',
            },
          },
          h('label', {
            key: 'label',
            htmlFor: inputId,
            title: row.ref,
            style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, inherit)' },
          }, typeof row.label === 'string' && row.label !== '' ? row.label : row.ref),
          h('input', {
            key: 'input',
            type: 'password',
            id: inputId,
            autoComplete: 'off',
            placeholder: t('credPlaceholder'),
            value: Object.prototype.hasOwnProperty.call(state.drafts, row.ref) ? state.drafts[row.ref] : '',
            disabled: state.busy === true,
            onChange: function (event) {
              const drafts = Object.assign({}, state.drafts)
              drafts[row.ref] = event.target.value
              apply({ drafts: drafts })
            },
            style: inputStyle,
          }),
          h(SectionActions, { theme: theme, slotKey: 'credActions:' + row.ref },
            h('button', {
              key: 'save',
              id: 'cred-save:' + row.ref.replace(/[^A-Za-z0-9._-]+/g, '-'),
              type: 'button',
              disabled: state.busy === true,
              style: Object.assign(actionButtonStyle(state.busy, theme), { fontSize: '10px', padding: '0 7px' }),
              onClick: function () { write(row.ref, state.drafts[row.ref]) },
            }, t('credSave')),
            configured === true
              ? h('button', {
                key: 'clear',
                id: 'cred-clear:' + row.ref.replace(/[^A-Za-z0-9._-]+/g, '-'),
                type: 'button',
                disabled: state.busy === true,
                style: Object.assign(actionButtonStyle(state.busy, theme), { fontSize: '10px', padding: '0 7px' }),
                onClick: function () { write(row.ref, '') },
              }, t('credClear'))
              : null),
          stateNode,
        )
      })

      return h(
        'div',
        { key: 'cred', style: { margin: '10px 0 0 0' } },
        h('div', {
          key: 'caption',
          style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary, inherit)' },
        }, t('credTitle')),
        h('div', { key: 'rows' }, rows),
        typeof state.error === 'string' && state.error !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'credError', color: bad }, state.error)
          : null,
        typeof state.notice === 'string' && state.notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'credNotice', color: ok }, state.notice)
          : null,
        h(SectionNote, { theme: theme, slotKey: 'credHint' }, t('credHint')),
      )
    }

    /**
     * Qoder 面板：直接调用 Qoder 插件挂在宿主 `webServer` 上的路由。
     *
     * 这是"从来没见过 Qoder 界面"的正面回答：Qoder 自带的卡片渲染在
     * `settings.plugin.item` 槽位，而那套 slot 由本机**不存在**的
     * `@deepseek-ai/dsh-client-ui-settings-plugins` 提供，所以它自己的界面不会出现。
     * 但它的宿主路由无条件挂载（`ctx.inject(['webServer'], …)`），因此这里可以直接
     * 读状态、发起浏览器登录、签到、看模型清单——用户真正能操作的东西。
     * @param {object} props `{ t }`。
     * @returns {any} React 元素。
     */
    function QoderPanel(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const pair = react.useState({
        loading: true,
        busy: false,
        status: undefined,
        models: undefined,
        error: undefined,
        // 正在登录的区域与授权链接（`{ region, authUrl }` 摊平存）。
        loginFor: undefined,
        loginUrl: undefined,
        // 一次动作的结果/失败原文（签到、轮询）。
        notice: undefined,
        noticeBad: false,
        // 递增即重取状态（登录成功后立刻刷新区域凭据）。
        reload: 0,
      })
      const state = pair[0]
      const setState = pair[1]

      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }

      const regionIds = []
      if (state.status !== null && state.status !== undefined && Array.isArray(state.status.regions)) {
        for (let index = 0; index < state.status.regions.length; index += 1) {
          const region = state.status.regions[index]
          if (region !== null && typeof region === 'object' && typeof region.id === 'string' && region.id !== '') {
            regionIds.push({ id: region.id, credentialKind: typeof region.credentialKind === 'string' ? region.credentialKind : undefined })
          }
        }
      }

      react.useEffect(function () {
        let alive = true
        const run = async function () {
          const status = await fetchJson(QODER_BASE + '/status')
          const models = await fetchJson(QODER_BASE + '/models')
          if (!alive) return
          apply({
            loading: false,
            status: status.ok === true ? status.body : undefined,
            models: models.ok === true ? models.body : undefined,
            error: status.ok === true ? (models.ok === true ? undefined : models.error) : status.error,
          })
        }
        void run()
        return function () { alive = false }
      }, [state.reload])

      const startLogin = function (regionId) {
        apply({ busy: true, notice: undefined })
        void (async function () {
          const answer = await fetchJson(QODER_BASE + '/device-login/start', { method: 'POST', body: { region: regionId } })
          if (answer.ok === true && answer.body !== null && typeof answer.body === 'object') {
            const body = answer.body
            apply({
              busy: false,
              loginFor: typeof body.region === 'string' ? body.region : regionId,
              loginUrl: typeof body.authUrl === 'string' ? body.authUrl : '',
              notice: undefined,
              noticeBad: false,
            })
            return
          }
          apply({ busy: false, notice: answer.error, noticeBad: true })
        })()
      }

      const pollLogin = function (regionId) {
        apply({ busy: true, notice: undefined })
        void (async function () {
          const answer = await fetchJson(QODER_BASE + '/device-login/poll?region=' + encodeURIComponent(regionId))
          if (answer.ok !== true) {
            apply({ busy: false, notice: answer.error, noticeBad: true })
            return
          }
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          const stateName = typeof body.state === 'string' ? body.state : 'unknown'
          if (stateName === 'ok' || stateName === 'signed-in' || stateName === 'success') {
            apply({ busy: false, loginFor: undefined, loginUrl: undefined, notice: t('qoderCheckinDone'), noticeBad: false })
            // 登录成功要立刻重取状态：区域那组模型与凭据来源都会变。
            apply({ reload: (typeof state.reload === 'number' ? state.reload : 0) + 1 })
            return
          }
          apply({ busy: false, notice: stateName + (typeof body.reason === 'string' ? '：' + body.reason : ''), noticeBad: stateName !== 'pending' && stateName !== 'waiting' })
        })()
      }

      const checkin = function (regionId) {
        apply({ busy: true, notice: undefined })
        void (async function () {
          // 区域必须放 query：Qoder 的 /checkin 用 `queriedRegion()` 从 URL 取，
          // 放 body 里一律 404 `unknown-region`（0.4.1～0.4.15 一直是这么错的，
          // 症状是每次签到都显示「unknown-region」而不是真的签到失败）。
          const answer = await fetchJson(QODER_BASE + '/checkin?region=' + encodeURIComponent(regionId), { method: 'POST', body: {} })
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          // 三种「没签到但也不是故障」的情形要按提示渲染，不能一律标红：
          // 1) 今天没有签到活动 —— 插件用 HTTP 502 回 `{error:"Qoder is not running
          //    a check-in for this account today"}`，只看状态码会被误判成链路故障；
          // 2) 今天已经签过 —— `alreadyClaimed:true`，幂等；
          // 3) 区域没登录 —— `signed-out`，要让用户先去点登录，而不是反复点签到。
          const text = typeof answer.error === 'string' ? answer.error : ''
          if (answer.ok === true && body.claimed === true) {
            const amount = typeof body.amount === 'number' ? ' +' + String(body.amount) : ''
            apply({ busy: false, notice: t('qoderCheckin') + amount + ' ✓', noticeBad: false })
            return
          }
          if (answer.ok === true && body.alreadyClaimed === true) {
            apply({ busy: false, notice: t('qoderCheckinDone'), noticeBad: false })
            return
          }
          if (text.indexOf('not running a check-in') >= 0) {
            apply({ busy: false, notice: t('qoderCheckinNoActivity'), noticeBad: false })
            return
          }
          if (text.indexOf('signed-out') >= 0 || text.indexOf('not signed in') >= 0) {
            apply({ busy: false, notice: t('qoderCheckinSignIn'), noticeBad: true })
            return
          }
          apply({ busy: false, notice: answer.error === undefined ? t('accLoadFailed') : answer.error, noticeBad: true })
        })()
      }

      const header = h(
        SectionHeader,
        {
          theme: theme,
          title: t('qoderPanelTitle'),
          tag: 'qoder',
        },
        state.loading === true ? h('span', { key: 'loading', style: { fontSize: '11px', color: muted } }, t('loading')) : null,
        state.busy === true ? h('span', { key: 'busy', style: { fontSize: '11px', color: muted } }, t('resetting')) : null,
      )

      if (state.loading !== true && state.status === undefined) {
        return h('section', sectionProps(theme, 'panel-qoder'), header,
          h(SectionNote, { theme: theme },
            t('qoderNoRoute') + (typeof state.error === 'string' ? '（' + state.error + '）' : '')))
      }

      const status = state.status !== null && typeof state.status === 'object' ? state.status : {}
      const activated = status.activated === true
      const startedCount = typeof status.startedRegions === 'number' ? status.startedRegions : 0
      const registration = status.providerRegistration !== null && typeof status.providerRegistration === 'object' ? status.providerRegistration : {}
      const registrationOk = registration.ok !== false
      // 每个区域**各自**一行，各带自己的「浏览器登录」「今日签到」。
      //
      // 为什么必须分开：Qoder 的两个区域是两个独立 provider、各自独立登录与计费
      // （`qoder-cn` 走 qoder.com.cn，`qoder` 走 qoder.com，见插件 lib/index.js 的
      // `DEVICE_PRODUCTS`）。之前只给"第一个区域"一个按钮，于是用户永远只会看到
      // 国内站、并且以为"没有国际站"——那不是上游没有，是界面只露了一个。
      const regionLabelOf = function (id) {
        if (id === 'qoder-cn') return t('qoderRegionCn')
        if (id === 'qoder') return t('qoderRegionGlobal')
        return id
      }
      const regionBlocks = regionIds.map(function (region) {
        const signedIn = region.credentialKind !== undefined
        const waiting = state.loginFor === region.id
        const controls = [
          h('button', {
            key: 'login',
            id: 'qoder-login:' + region.id,
            type: 'button',
            style: actionButtonStyle(state.busy === true, theme),
            onClick: function () { startLogin(region.id) },
          }, t('qoderLogin')),
          h('button', {
            key: 'checkin',
            id: 'qoder-checkin:' + region.id,
            type: 'button',
            style: actionButtonStyle(state.busy === true, theme),
            onClick: function () { checkin(region.id) },
          }, t('qoderCheckin')),
        ]
        const waitingBlock = waiting === true
          ? h('div', { key: 'wait', style: { margin: '4px 0 0 0', fontSize: '11px', lineHeight: '17px' } },
            h('a', {
              key: 'url',
              href: typeof state.loginUrl === 'string' && state.loginUrl !== '' ? state.loginUrl : '#',
              target: '_blank',
              rel: 'noreferrer',
              style: { color: 'var(--dsw-alias-link, #2b6cb0)' },
            }, t('qoderOpen')),
            h('span', { key: 'hint', style: { color: muted } }, ' · ' + t('qoderLoggingIn')),
            h('button', {
              key: 'poll',
              id: 'qoder-poll:' + region.id,
              type: 'button',
              style: Object.assign(actionButtonStyle(state.busy === true, theme), { marginLeft: '6px' }),
              onClick: function () { pollLogin(region.id) },
            }, t('qoderPoll')),
          )
          : null
        return h('div', { key: 'region:' + region.id, style: { margin: '4px 0', paddingBottom: '4px' } },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' } },
            h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary, inherit)', flex: '1 1 auto' } },
              regionLabelOf(region.id) + '（' + region.id + '）'),
            h(Status, { color: signedIn ? ok : muted }, signedIn ? t('regionOn') : t('regionOff')),
            h('span', { style: { fontSize: '11px', color: muted } },
              signedIn ? t('qoderCredential') + '：' + String(region.credentialKind) : ''),
            h('span', { style: { display: 'inline-flex', gap: '6px' } }, controls)),
          waitingBlock)
      })

      const rows = [
        h(Field, { key: 'activated', label: t('qoderActivated'), tone: activated ? ok : bad },
          h(Status, { color: activated ? ok : bad }, activated ? t('qoderActivated') : t('qoderNotActivated'))),
        h(Field, { key: 'started', label: t('qoderStarted') }, String(startedCount)),
      ]
      if (registrationOk !== true && typeof registration.errorName === 'string') {
        rows.push(h(Field, { key: 'regerr', label: 'provider', tone: bad }, registration.errorName))
      }

      const actions = regionBlocks.length > 0
        ? h(SectionActions, { theme: theme }, regionBlocks)
        : h(SectionNote, { theme: theme, slotKey: 'actions' }, t('qoderNoRegions'))

      const loginBlock = null

      const notice = typeof state.notice === 'string' && state.notice !== ''
        ? h(SectionNote, { theme: theme, slotKey: 'notice', color: state.noticeBad === true ? bad : muted }, state.notice)
        : null

      // 模型清单的载荷形态由 Qoder 插件决定（`buildModelRowsPayload`），本页不猜字段名：
      // 认得出 `rows[].id` 就列表，认不出就把原始 JSON 折叠起来给用户看。
      let roster = null
      const models = state.models !== null && typeof state.models === 'object' ? state.models : undefined
      const rowsOfModels = models !== undefined && Array.isArray(models.rows) ? models.rows : undefined
      if (rowsOfModels !== undefined && rowsOfModels.length > 0) {
        const ids = rowsOfModels.slice(0, 12).map(function (row) {
          if (row === null || typeof row !== 'object') return ''
          return typeof row.label === 'string' ? row.label : (typeof row.id === 'string' ? row.id : '')
        }).filter(function (id) { return id !== '' })
        roster = h(Field, { key: 'roster', label: t('qoderModels'), tone: ids.length > 0 ? ok : muted },
          String(rowsOfModels.length) + (ids.length > 0 ? '（' + ids.join(', ') + (rowsOfModels.length > 12 ? ' …' : '') + '）' : ''))
      } else if (models !== undefined) {
        roster = h('details', { key: 'raw', style: { margin: '6px 0 0 0', fontSize: '11px' } },
          h('summary', { style: { cursor: 'pointer', color: muted } }, t('qoderModels')),
          h('pre', {
            style: {
              margin: '4px 0 0 0',
              padding: '6px',
              borderRadius: '6px',
              background: 'var(--dsw-alias-bg-layer-2, #0002)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: '10px',
            },
          }, JSON.stringify(models).slice(0, 1600)))
      }

      return h('section', sectionProps(theme, 'panel-qoder'), header,
        h('div', { key: 'rows' }, rows),
        actions,
        loginBlock,
        notice,
        roster,
        h(SectionNote, { theme: theme }, t('qoderPanelHint')),
      )
    }

    /**
     * 本地额度记账面板：读/清 `$DSH_HOME/.dsh-free-models-quota.json`。
     *
     * 走本包**自己的**宿主路由（`/plugins/dsh-free-models/quota*`），因为 Remote 里没有
     * 这个能力，而 CLI 的 `reset` 只能在终端里用。清的是本地 429/403 记账，不是
     * "让上游多给额度"——上游额度到点自己恢复，这里只是不再白撞已知失败的模型。
     * @param {object} props `{ t, onChanged }`；`onChanged` 用于让页面重取候选池。
     * @returns {any} React 元素。
     */
    function QuotaPanel(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const pair = react.useState({ loading: true, busy: false, entries: [], error: undefined, notice: undefined })
      const state = pair[0]
      const setState = pair[1]

      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }

      const load = function () {
        void (async function () {
          const answer = await fetchJson(SELF_BASE + '/quota')
          if (answer.ok !== true) {
            apply({ loading: false, error: answer.error })
            return
          }
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          apply({ loading: false, entries: Array.isArray(body.models) ? body.models : [], error: undefined })
        })()
      }

      react.useEffect(function () {
        load()
      }, [])

      const reset = function (model) {
        apply({ busy: true, notice: undefined })
        void (async function () {
          const answer = await fetchJson(SELF_BASE + '/quota/reset', {
            method: 'POST',
            body: model === undefined ? {} : { model: model },
          })
          if (answer.ok !== true) {
            apply({ busy: false, notice: t('resetFailed') + '：' + answer.error })
            return
          }
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          const cleared = typeof body.cleared === 'number' ? body.cleared : 0
          apply({ busy: false, notice: t('resetOk').replace('{0}', String(cleared)), entries: [] })
          load()
          if (typeof props.onChanged === 'function') props.onChanged()
        })()
      }

      const header = h(SectionHeader, { theme: theme, title: t('quotaPanelTitle'), tag: 'quota' })
      const actions = h(SectionActions, { theme: theme },
        h('button', {
          key: 'all',
          id: 'quota-reset-all',
          type: 'button',
          style: actionButtonStyle(state.busy === true, theme),
          onClick: function () { reset(undefined) },
        }, t('quotaResetAll')))

      if (state.loading === true) {
        return h('section', sectionProps(theme, 'panel-quota'), header, actions,
          h('span', { key: 'l', style: { fontSize: '11px', color: muted } }, t('loading')))
      }
      if (typeof state.error === 'string' && state.error !== '') {
        return h('section', sectionProps(theme, 'panel-quota'), header, actions,
          h(SectionNote, { theme: theme, slotKey: 'err', color: bad }, state.error),
          h(SectionNote, { theme: theme, slotKey: 'hint' }, t('quotaPanelHint')))
      }

      const list = state.entries.length === 0
        ? h('p', { key: 'empty', style: { margin: 0, fontSize: '11px', color: muted } }, t('quotaEmpty'))
        : h('div', { key: 'list' }, state.entries.map(function (entry) {
          const id = entry !== null && typeof entry === 'object' && typeof entry.id === 'string' ? entry.id : ''
          const until = entry !== null && typeof entry === 'object' && typeof entry.until === 'number' ? entry.until : 0
          const text = t('quotaRow').replace('{0}', id).replace('{1}', formatUntil(until))
          return h('div', { key: 'row:' + id, style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '2px 0' } },
            h('span', { style: { fontSize: '11px', color: warn, flex: '1 1 auto', minWidth: '0', wordBreak: 'break-word' } }, text),
            h('button', {
              id: 'quota-reset:' + id,
              type: 'button',
              style: actionButtonStyle(state.busy === true, theme),
              onClick: function () { reset(id) },
            }, t('quotaResetOne')))
        }))

      return h('section', sectionProps(theme, 'panel-quota'), header, actions, list,
        typeof state.notice === 'string' && state.notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'notice' }, state.notice)
          : null,
        h(SectionNote, { theme: theme, slotKey: 'hint' }, t('quotaPanelHint')))
    }

    /**
     * OpenCode 免费通道「设备限额重置」面板。
     *
     * 诚实口径（非常重要）：OpenCode 桥**没有**任何设备标识文件（凭据是常量
     * `Bearer public`，会话 `ses_…` 每次现铸、不落盘，项目 id 由工作目录派生），
     * 所以"重置设备"在本地没有可重置的对象。真正能被本地清掉的只有两样：
     *
     *   1. 出口池冷却与退避计数（内存，`ProxyPool.clearCooldowns`）；
     *   2. 遗留的 `request-waits-<scope>.json`（`RequestWaitStore.clear`）。
     *
     * 两者都由桥自己的 RPC 端点 `opencode-bridge-proxies/clear-cooldowns` 一次清掉。
     * 上游按「出口 IP × 模型 × 每日桶」计的额度**清不掉**，只能等上游给的
     * `retry-after`（实测≈距下一个 UTC 零点）到点自行恢复。这个面板只做本地清除，
     * 并在界面上把这条边界说清楚——绝不声称"给了新额度"。
     *
     * 走 Connection RPC（`/api`），不是同源 HTTP：桥没有挂 webServer 路由。
     * @param {object} props `{ t, ctx }`。
     * @returns {any} React 元素。
     */
    function OpenCodeResetPanel(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const pair = react.useState({ busy: false, notice: undefined, noticeBad: false })
      const state = pair[0]
      const setState = pair[1]
      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }

      const reset = function () {
        const connection = props.ctx === null || props.ctx === undefined ? undefined : connectionBound
        const rpc = connection !== null && connection !== undefined && connection.rpc !== undefined ? connection.rpc : undefined
        if (rpc === undefined || typeof rpc.call !== 'function') {
          apply({ notice: t('ocNoBridge'), noticeBad: true })
          return
        }
        apply({ busy: true, notice: undefined })
        void (async function () {
          try {
            const answer = await rpc.call('/api', 'opencode-bridge-proxies/clear-cooldowns', {})
            // Connection 的应答是 {ok:true,value}|{ok:false,error}；也可能直接是裸值。
            let value = answer
            if (answer !== null && typeof answer === 'object' && typeof answer.ok === 'boolean') {
              if (answer.ok !== true) {
                const detail = answer.error !== null && answer.error !== undefined && typeof answer.error === 'object'
                  ? (answer.error.message || answer.error.code || t('resetFailed'))
                  : t('resetFailed')
                apply({ busy: false, notice: t('resetFailed') + '：' + String(detail), noticeBad: true })
                return
              }
              value = answer.value
            }
            const cleared = value !== null && typeof value === 'object' && typeof value.cleared === 'number'
              ? value.cleared
              : 0
            apply({
              busy: false,
              notice: t('ocResetOk').replace('{0}', String(cleared)),
              noticeBad: false,
            })
          } catch (error) {
            apply({ busy: false, notice: t('resetFailed') + '：' + messageOf(error), noticeBad: true })
          }
        })()
      }

      return h('section', sectionProps(theme, 'panel-opencode-reset'),
        h(SectionHeader, { theme: theme, title: t('ocPanelTitle'), tag: 'opencode' }),
        h(SectionActions, { theme: theme },
          h('button', {
            key: 'reset',
            id: 'opencode-reset-device',
            type: 'button',
            style: actionButtonStyle(state.busy === true, theme),
            disabled: state.busy === true,
            onClick: reset,
          }, t('ocResetButton'))),
        h(SectionNote, { theme: theme, slotKey: 'hint' }, t('ocPanelHint')),
        typeof state.notice === 'string' && state.notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'notice', color: state.noticeBad === true ? bad : ok }, state.notice)
          : null)
    }

    /**
     * 统一的「本地限额状态重置」面板（一键覆盖 OpenCode + Kilo）。
     *
     * 为什么是这两个动作：调研确认 Kilo 与 OpenCode 都没有「设备标识」文件，
     * 上游额度按出口 IP / 账号 / 模型 / 每日桶计，本地没有可重置的额度对象。
     * 本地真正能清的只有两样，正好一家一样：
     *
     *   1. OpenCode 桥的出口池冷却 / 退避 + 遗留等待表
     *      —— 走 Connection RPC `opencode-bridge-proxies/clear-cooldowns`；
     *   2. 本机的 429/403 额度记账（含 Kilo 与 OpenCode 的所有条目）
     *      —— 走同源 `POST /plugins/dsh-free-models/quota/reset`。
     *
     * 两者并行清、各自回显结果，任何一路失败都不挡另一路。清完让页面重取候选池。
     * 文案如实说明：这不会让上游多给额度，只是不再白撞已知失败的通道；
     * 想「一直有得用」正道是模型选择器里的「All Auto」自动换渠道。
     *
     * @param {object} props `{ t, ctx, theme, onChanged }`。
     * @returns {any} React 元素。
     */
    function LimitResetPanel(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const pair = react.useState({ busy: false, oc: undefined, ledger: undefined })
      const state = pair[0]
      const setState = pair[1]
      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }

      const clearOpenCode = function () {
        const connection = props.ctx === null || props.ctx === undefined ? undefined : connectionBound
        const rpc = connection !== null && connection !== undefined && connection.rpc !== undefined ? connection.rpc : undefined
        if (rpc === undefined || typeof rpc.call !== 'function') {
          return Promise.resolve({ ok: false, unavailable: true })
        }
        return rpc.call('/api', 'opencode-bridge-proxies/clear-cooldowns', {}).then(function (answer) {
          let value = answer
          if (answer !== null && typeof answer === 'object' && typeof answer.ok === 'boolean') {
            if (answer.ok !== true) return { ok: false }
            value = answer.value
          }
          const cleared = value !== null && typeof value === 'object' && typeof value.cleared === 'number'
            ? value.cleared
            : 0
          return { ok: true, cleared: cleared }
        }, function () {
          return { ok: false }
        })
      }

      const clearLedger = function () {
        return fetchJson(SELF_BASE + '/quota/reset', { method: 'POST', body: {} }).then(function (answer) {
          if (answer.ok !== true) return { ok: false }
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          return { ok: true, cleared: typeof body.cleared === 'number' ? body.cleared : 0 }
        }, function () {
          return { ok: false }
        })
      }

      const resetAll = function () {
        apply({ busy: true, oc: undefined, ledger: undefined })
        void Promise.all([clearOpenCode(), clearLedger()]).then(function (results) {
          apply({ busy: false, oc: results[0], ledger: results[1] })
          if (typeof props.onChanged === 'function') props.onChanged()
        })
      }

      const parts = []
      let anyBad = false
      if (state.oc !== undefined) {
        if (state.oc.ok === true) {
          parts.push(t('lrOcCleared').replace('{0}', String(state.oc.cleared)))
        } else {
          anyBad = true
          parts.push(state.oc.unavailable === true ? t('ocNoBridge') : t('lrOcFailed'))
        }
      }
      if (state.ledger !== undefined) {
        if (state.ledger.ok === true) {
          parts.push(t('lrLedgerCleared').replace('{0}', String(state.ledger.cleared)))
        } else {
          anyBad = true
          parts.push(t('lrLedgerFailed'))
        }
      }
      const notice = parts.join(' · ')

      return h('section', sectionProps(theme, 'panel-limit-reset'),
        h(SectionHeader, { theme: theme, title: t('lrPanelTitle'), tag: 'reset' }),
        h(SectionActions, { theme: theme },
          h('button', {
            key: 'reset-all',
            id: 'limit-reset-all',
            type: 'button',
            style: actionButtonStyle(state.busy === true, theme),
            disabled: state.busy === true,
            onClick: resetAll,
          }, state.busy === true ? t('lrResetting') : t('lrButton'))),
        notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'notice', color: anyBad === true ? bad : ok }, notice)
          : null,
        h(SectionNote, { theme: theme, slotKey: 'hint' }, t('lrHint')))
    }

    /**
     * 通用「账号与签到」面板：同一套组件/状态词汇覆盖 WorkBuddy 与 Cursor。
     *
     * 两家都没有可直连的同源 HTTP 路由，但都挂在 Connection 上：
     * - WorkBuddy：`connection.fetch` 的 `/api/dsh-workbuddy/...`（插件实际通道名），
     *   这里用 RPC 的 `call` 发它的端点；
     * - Cursor：`connection.rpc.call('/cursor-subscription', endpoint, body)`。
     *
     * 统一状态词汇：加载中 / 读取失败 / 已登录 / 未登录。所有动作完成都重取状态，
     * 让界面永远反映宿主真实值，不留在"看起来成功了"的本地假状态。
     * @param {object} props `{ t, ctx, vendor }`；vendor = 'workbuddy' | 'cursor'。
     * @returns {any} React 元素。
     */
    function AccountPanel(props) {
      const t = props.t
      const vendor = props.vendor
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const pair = react.useState({ loading: true, busy: false, signedIn: undefined, signedInRegion: undefined, detail: undefined, error: undefined, notice: undefined, noticeTone: 'ok', authUrl: undefined, flowId: undefined })
      const state = pair[0]
      const setState = pair[1]
      const apply = function (patch) {
        setState(function (previous) { return Object.assign({}, previous, patch) })
      }
      const WB_BASE = '/plugins/dsh-connect-workbuddy'
      const CURSOR_CHANNEL = '/cursor-subscription'
      const rpcCall = async function (endpoint, body) {
        const connection = props.ctx === null || props.ctx === undefined ? undefined : connectionBound
        const service = connection !== null && connection !== undefined && connection.rpc !== undefined && typeof connection.rpc.call === 'function'
          ? connection.rpc
          : undefined
        if (service === undefined) throw new Error(t('accNoConnection'))
        const answer = await service.call(CURSOR_CHANNEL, endpoint, body === undefined ? {} : body)
        return unwrapRemote(answer)
      }

      /**
       * 统一调用入口：两家传输不同，但对上暴露同一组动作名。
       * - Cursor 走 Connection RPC（插件只有 `/cursor-subscription` 通道，无 webServer 路由）；
       * - WorkBuddy 走同源 HTTP（`/plugins/dsh-connect-workbuddy/*`，需 same-origin 凭据）。
       */
      const call = async function (action, body) {
        const payload = body !== undefined && body !== null ? body : {}
        if (vendor === 'cursor') {
          const map = {
            status: 'status',
            'login/start': 'login/start',
            'login/status': 'login/status',
            logout: 'logout',
          }
          return rpcCall(map[action] === undefined ? action : map[action], payload)
        }
        // WorkBuddy：默认 cn 区域；签到是 cn 专属能力。
        const region = typeof payload.region === 'string' ? payload.region : 'cn'
        if (action === 'status') {
          const answer = await fetchJson(WB_BASE + '/usage?region=' + encodeURIComponent(region))
          if (answer.ok !== true) throw new Error(answer.error === undefined ? t('accLoadFailed') : answer.error)
          return answer.body
        }
        if (action === 'login/start') {
          const answer = await fetchJson(WB_BASE + '/oauth?region=' + encodeURIComponent(region) + '&action=start', { method: 'POST', body: {} })
          if (answer.ok !== true) throw new Error(answer.error === undefined ? t('accLoadFailed') : answer.error)
          return answer.body
        }
        if (action === 'login/status') {
          const answer = await fetchJson(WB_BASE + '/oauth?region=' + encodeURIComponent(region) + '&action=poll', {
            method: 'POST',
            body: { loginId: payload.loginId },
          })
          if (answer.ok !== true) throw new Error(answer.error === undefined ? t('accLoadFailed') : answer.error)
          return answer.body
        }
        if (action === 'checkin') {
          const answer = await fetchJson(WB_BASE + '/checkin?region=' + encodeURIComponent(region), { method: 'POST', body: {} })
          const body = answer.body !== null && typeof answer.body === 'object' ? answer.body : {}
          // 「今天已经领过」和「今天没有签到活动」都不是故障：前者是幂等成功，
          // 后者要显示成"无活动"而不是抛错（409 会被当成链路故障标红）。
          if (answer.ok === true || body.alreadyCheckedIn === true) {
            const claim = body.claim !== null && typeof body.claim === 'object' ? body.claim : undefined
            const credit = claim !== undefined && typeof claim.credit === 'number'
              ? claim.credit
              : (typeof body.todayCredit === 'number' ? body.todayCredit : undefined)
            const streak = typeof body.streakDays === 'number' ? body.streakDays : undefined
            return { alreadyCheckedIn: body.alreadyCheckedIn === true, credit: credit, streakDays: streak, noActivity: false }
          }
          const text = typeof answer.error === 'string' ? answer.error : ''
          if (text.indexOf('not active') >= 0 || text.indexOf('not running') >= 0) {
            return { alreadyCheckedIn: false, credit: undefined, streakDays: undefined, noActivity: true }
          }
          throw new Error(answer.error === undefined ? t('accLoadFailed') : answer.error)
        }
        throw new Error(t('accLoadFailed') + '：' + action)
      }
      const detailOf = function (accounts) {
        return accounts.length > 0
          ? accounts.map(function (a) { return a !== null && a !== undefined && typeof a.accountName === 'string' ? a.accountName : (typeof a.id === 'string' ? a.id : '') }).filter(Boolean).join('、')
          : undefined
      }
      const stateOf = function (body) {
        if (body === null || typeof body !== 'object') return { signedIn: false, detail: undefined }
        if (vendor === 'cursor') {
          return {
            signedIn: body.authenticated === true,
            detail: typeof body.expiresAt === 'number' ? String(body.expiresAt) : undefined,
          }
        }
        // WorkBuddy 不能只看 status 字符串：区域路由常常 status=signed-out 但 accounts 有值，
        // 或 credentialRejected 表示上游拒了凭据（那是另一件事，不代表本机没有账号）。
        const accounts = Array.isArray(body.accounts) ? body.accounts : []
        const signedIn = body.status === 'signed-in' || body.authenticated === true || accounts.length > 0
        return {
          signedIn: signedIn,
          detail: detailOf(accounts),
        }
      }
      /**
       * WorkBuddy 状态查询：先 cn，cn 无效再问 global，然后把两边合并。
       * 宿主 `/usage?region=global` 在没有 global 账号时会固定回报 signed-out，
       * 那不是"整机未登录"；任一区域 signedIn 即视为已登录。
       */
      const wbStatus = async function () {
        const collect = async function (region) {
          const body = await call('status', { region: region })
          return { region: region, body: body, state: stateOf(body) }
        }
        let cn
        let cnError
        try {
          cn = await collect('cn')
        } catch (error) {
          cnError = error
        }
        if (cn !== undefined && cn.state.signedIn === true) {
          return {
            signedIn: true,
            accounts: Array.isArray(cn.body.accounts) ? cn.body.accounts : [],
            signedInRegion: cn.region,
            detail: cn.state.detail,
          }
        }
        let global
        let globalError
        try {
          global = await collect('global')
        } catch (error) {
          globalError = error
        }
        if (cn === undefined && global === undefined) throw cnError !== undefined ? cnError : globalError
        const parts = [cn, global].filter(function (p) { return p !== undefined })
        const accounts = []
        const seen = Object.create(null)
        parts.forEach(function (part) {
          const list = Array.isArray(part.body.accounts) ? part.body.accounts : []
          list.forEach(function (account) {
            const key = account !== null && account !== undefined
              ? (typeof account.id === 'string' ? account.id : (typeof account.accountId === 'string' ? account.accountId : undefined))
              : undefined
            if (key !== undefined) {
              if (seen[key] === true) return
              seen[key] = true
            }
            accounts.push(account)
          })
        })
        const signedInParts = parts.filter(function (part) { return part.state.signedIn === true })
        return {
          signedIn: signedInParts.length > 0,
          accounts: accounts,
          signedInRegion: signedInParts.length > 0 ? signedInParts[0].region : undefined,
          detail: detailOf(accounts),
        }
      }
      const load = function () {
        void (async function () {
          try {
            if (vendor === 'workbuddy') {
              const next = await wbStatus()
              apply({ loading: false, signedIn: next.signedIn, detail: next.detail, signedInRegion: next.signedInRegion, error: undefined })
              return
            }
            const body = await call('status')
            const next = stateOf(body)
            apply({ loading: false, signedIn: next.signedIn, detail: next.detail, error: undefined })
          } catch (error) {
            apply({ loading: false, signedIn: undefined, error: messageOf(error) })
          }
        })()
      }
      react.useEffect(function () { load() }, [])

      const login = function () {
        apply({ busy: true, notice: undefined, error: undefined })
        void (async function () {
          try {
            const body = await call('login/start', { openExternal: true })
            const authUrl = body !== null && body !== undefined && typeof body === 'object'
              ? (typeof body.authUrl === 'string' ? body.authUrl : (typeof body.verificationUri === 'string' ? body.verificationUri : undefined))
              : undefined
            const flowId = body !== null && body !== undefined && typeof body === 'object'
              ? (typeof body.id === 'string' ? body.id : (typeof body.loginId === 'string' ? body.loginId : undefined))
              : undefined
            apply({ busy: false, authUrl: authUrl, flowId: flowId })
          } catch (error) {
            apply({ busy: false, error: messageOf(error) })
          }
        })()
      }
      const poll = function () {
        if (state.flowId === undefined) { load(); return }
        apply({ busy: true, notice: undefined })
        void (async function () {
          try {
            const body = await call(vendor === 'cursor' ? 'login/status' : 'oauth', vendor === 'cursor'
              ? { id: state.flowId }
              : { region: 'cn', action: 'poll', loginId: state.flowId })
            const done = body !== null && body !== undefined && typeof body === 'object'
              && (body.done === true || body.phase === 'authenticated' || body.authenticated === true
                || (vendor !== 'cursor' && body.status === 'signed-in'))
            if (done === true) {
              apply({ busy: false, authUrl: undefined, flowId: undefined, notice: t('accActionOk'), noticeTone: 'ok' })
              load()
              return
            }
            apply({ busy: false, notice: t('accRefresh') + '…', noticeTone: 'muted' })
          } catch (error) {
            apply({ busy: false, error: messageOf(error) })
          }
        })()
      }
      const checkin = function () {
        apply({ busy: true, notice: undefined })
        void (async function () {
          try {
            const result = await call('checkin', { region: 'cn' })
            const body = result !== null && typeof result === 'object' ? result : {}
            if (body.noActivity === true) {
              apply({ busy: false, notice: t('qoderCheckinNoActivity'), noticeTone: 'muted' })
              return
            }
            if (body.alreadyCheckedIn === true) {
              apply({ busy: false, notice: t('qoderCheckinDone'), noticeTone: 'ok' })
              load()
              return
            }
            const amount = typeof body.credit === 'number' ? ' +' + String(body.credit) : ''
            const streak = typeof body.streakDays === 'number' ? '（连续 ' + String(body.streakDays) + ' 天）' : ''
            apply({ busy: false, notice: (t('accCheckin') + amount + ' ✓' + streak).trim(), noticeTone: 'ok' })
            load()
          } catch (error) {
            apply({ busy: false, error: messageOf(error) })
          }
        })()
      }
      const signout = function () {
        apply({ busy: true, notice: undefined })
        void (async function () {
          try {
            await call('logout')
            apply({ busy: false, notice: t('accActionOk'), noticeTone: 'ok' })
            load()
          } catch (error) {
            apply({ busy: false, error: messageOf(error) })
          }
        })()
      }

      const id = 'panel-account-' + vendor
      const header = h(
        SectionHeader,
        {
          theme: theme,
          title: t('accPanelTitle') + ' · ' + (vendor === 'cursor' ? 'Cursor' : 'WorkBuddy'),
        },
        state.loading === true ? h('span', { key: 'load', style: { fontSize: '11px', color: muted } }, t('loading')) : null,
      )
      const errorText = typeof state.error === 'string' ? state.error : undefined
      const statusRow = state.loading === true
        ? h('span', { style: { fontSize: '11px', color: muted } }, t('loading'))
        : errorText !== undefined && state.signedIn !== true
          ? h(Status, { color: warn }, t('accLoadFailed') + '：' + errorText)
          : h(Status, { color: state.signedIn === true ? ok : muted },
            state.signedIn === true ? t('accSignedIn') : t('accNotSignedIn'))
      // 已登录时读取失败只说明"这次刷新没读到"，不该用红色把状态行变成错误。
      const errorNote = errorText !== undefined && state.signedIn === true
        ? h(SectionNote, { theme: theme, slotKey: 'load-error', color: muted }, t('accLoadFailed') + '：' + errorText)
        : null

      const buttons = [
        h('button', { key: 'login', id: 'acc-login:' + vendor, type: 'button', style: actionButtonStyle(state.busy === true, theme), disabled: state.busy === true, onClick: login }, t('accLogin')),
        h('button', { key: 'refresh', id: 'acc-refresh:' + vendor, type: 'button', style: actionButtonStyle(state.busy === true, theme), disabled: state.busy === true, onClick: load }, t('accRefresh')),
      ]
      if (state.signedIn === true) {
        // 只有 WorkBuddy 国内版有每日签到；Cursor 订阅没有签到机制，
        // 给 Cursor 摆一个签到按钮只会返回 "no such method"。
        if (vendor !== 'cursor') {
          buttons.push(h('button', { key: 'checkin', id: 'acc-checkin:' + vendor, type: 'button', style: actionButtonStyle(state.busy === true, theme), disabled: state.busy === true, onClick: checkin }, t('accCheckin')))
        }
        buttons.push(h('button', { key: 'signout', id: 'acc-signout:' + vendor, type: 'button', style: actionButtonStyle(state.busy === true, theme), disabled: state.busy === true, onClick: signout }, t('accSignout')))
      }
      const authBlock = typeof state.authUrl === 'string' && state.authUrl !== ''
        ? h('div', { key: 'auth', style: { margin: '4px 0 0 0', fontSize: '11px', lineHeight: '17px' } },
          h('a', { href: state.authUrl, target: '_blank', rel: 'noreferrer', style: { color: 'var(--dsw-alias-link, #2b6cb0)' } }, t('accOpen')),
          h('button', { key: 'poll', id: 'acc-poll:' + vendor, type: 'button', style: Object.assign(actionButtonStyle(state.busy === true, theme), { marginLeft: '6px' }), disabled: state.busy === true, onClick: poll }, t('accRefresh')))
        : null

      return h('section', sectionProps(theme, id), header,
        h('div', { key: 'status', style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          statusRow,
          typeof state.detail === 'string' && state.detail !== '' ? h('span', { style: { fontSize: '11px', color: muted } }, state.detail) : null),
        h(SectionActions, { theme: theme, slotKey: 'actions' }, buttons),
        authBlock,
        errorNote,
        typeof state.notice === 'string' && state.notice !== ''
          ? h(SectionNote, { theme: theme, slotKey: 'notice', color: state.noticeTone === 'muted' ? muted : ok }, state.notice)
          : null,
        h(SectionNote, { theme: theme }, vendor === 'cursor' ? t('accCursorHint') : t('accWorkBuddyHint')))
    }

    /**
     * 单个厂商卡片。
     * @param {object} props 卡片数据。
     * @returns {any} React 元素。
     */
    function VendorCard(props) {
      const vendor = props.vendor
      const t = props.t
      const view = props.view
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const state = configStateOf(view)
      const secrets = view !== null && typeof view === 'object' && Array.isArray(view.secrets) ? view.secrets : []
      // 把 describe() 暴露的 schema 摊平成可热改字段，内联在本卡片里编辑。
      const schema = view !== null && view !== undefined && typeof view === 'object'
        ? rehydrateSchema(view.schema)
        : undefined
      const fields = editableFieldsOf(schema)
      const ns = view !== null && view !== undefined && typeof view === 'object' && typeof view.ns === 'string'
        ? view.ns
        : ''
      const credentials = Array.isArray(vendor.credentials) ? vendor.credentials : []

      const configColor = state === 'configured' ? ok : state === 'partial' ? warn : state === 'empty' ? muted : muted
      const configText = state === 'configured' ? t('configured') : state === 'partial' ? t('partial') : state === 'empty' ? t('empty') : t('unknown')

      const routeColor = props.registered === true ? ok : props.registered === false ? bad : muted
      const routeText = props.registered === true ? t('registered') : props.registered === false ? t('unregistered') : t('unknown')

      const secretsText = secrets.length === 0
        ? t('unknown')
        : secrets.map(function (secret) {
          const path = Array.isArray(secret.path) ? secret.path.join('.') : String(secret.path)
          return path + ' ' + (secret.set === true ? t('set') : t('unset'))
        }).join('、')

      let modelsTone
      let modelsText
      if (props.discovery === undefined) {
        modelsTone = muted
        modelsText = t('loading')
      } else if (props.discovery.reason !== undefined) {
        modelsTone = muted
        modelsText = props.discovery.reason
      } else {
        const models = Array.isArray(props.discovery.models) ? props.discovery.models : []
        modelsTone = models.length > 0 ? ok : muted
        modelsText = String(models.length) + ' ' + t('modelsUnit')
        const preview = models.slice(0, 6).map(function (model) {
          return typeof model.id === 'string' ? model.id : ''
        }).filter(function (id) { return id !== '' }).join(', ')
        if (preview !== '') modelsText += '（' + preview + (models.length > 6 ? ' …' : '') + '）'
      }

      // 用带 key 的数组承载行，避免任何「数组子元素缺 key」的告警。
      const rows = [
        h(Field, { key: 'route', label: t('route'), tone: routeColor },
          h(Status, { color: routeColor }, routeText)),
        h(Field, { key: 'config', label: t('config'), tone: configColor },
          h(Status, { color: configColor }, configText)),
        h(Field, { key: 'ns', label: 'ns' },
          view !== null && typeof view === 'object' && typeof view.ns === 'string' ? view.ns : '—'),
        h(Field, { key: 'credential', label: t('credential') }, secretsText),
        h(Field, { key: 'models', label: t('models'), tone: modelsTone }, modelsText),
      ]

      // 多区域厂商（Qoder）把每个区域单独列出来：名称 + provider id + 在线状态。
      // 「在线」就是该区域的 provider 路由已注册 —— Qoder 的 `enabledRegions`
      // 关掉某区域后，它的 provider 会整个消失（lib/index.js:403-405），所以
      // 这个判据与插件里的区域开关是同一件事。
      const regions = Array.isArray(props.regions) ? props.regions : []
      const regionBlock = regions.length < 2
        ? null
        : h(
          'div',
          {
            key: 'regions',
            style: {
              marginTop: '9px',
              paddingTop: '7px',
              borderTop: '1px dashed var(--dsw-alias-border-l3, #8883)',
            },
          },
          h('div', {
            key: 'caption',
            style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary, inherit)', marginBottom: '2px' },
          }, t('regions')),
          regions.map(function (region) {
            const color = region.present === true ? ok : muted
            const text = region.present === true ? t('regionOn') : region.present === false ? t('regionOff') : t('regionUnknown')
            const suffix = typeof region.name === 'string' && region.name !== '' && region.name !== region.id
              ? ' · ' + region.name
              : ''
            return h(Field, { key: 'region:' + region.id, label: region.label, tone: color },
              h(Status, { color: color }, text + ' · ' + region.id + suffix))
          }),
          // 两个区域都关掉时补一句指引，免得用户以为页面坏了。
          regions.every(function (region) { return region.present === false })
            ? h('p', {
              key: 'missing',
              style: { margin: '4px 0 0 0', fontSize: '11px', lineHeight: '17px', color: muted },
            }, t('regionsMissing'))
            : null,
        )

      return h(
        'section',
        sectionProps(theme, 'panel-vendor-' + vendor.key),
        h(SectionHeader, { theme: theme, title: vendor.title, tag: vendor.key }),
        h('div', { key: 'rows' }, rows),
        regionBlock,
        // 单一入口的核心：账号、配置、模型、凭据、区域都在这一个卡片里完成，
        // 不再跳到厂商自己的设置页。配置字段来自 describe() 的 volatile schema；
        // 凭据走独立的只写服务；没有可写字段时给出诚实说明。
        h(ConfigForm, {
          key: 'cfg',
          t: t,
          theme: theme,
          view: view,
          fields: fields,
          ns: ns,
          onSave: props.onSave,
          busy: props.busy,
        }),
        credentials.length > 0
          ? h(CredentialEditor, {
            key: 'cred',
            t: t,
            theme: theme,
            refs: credentials,
            remote: props.remote,
          })
          : null,
      )
    }

    /**
     * All Auto 卡片里「全选 / 全不选」小按钮的样式（跟随主题）。
     * @param {boolean} busy 是否正在保存（禁用态）。
     * @param {object} theme 主题 token。
     * @returns {object} 样式对象。
     */
    function bulkButtonStyle(busy, theme) {
      return actionButtonStyle(busy, theme)
    }

    /**
     * 把候选快照与发现结果合并成统一的行。
     *
     * 两个来源，优先级不同：
     * - `candidates`：宿主建池时发布的快照。它覆盖**全部真实通道**，并且带倍率
     *   （`cost`）——这是页面上唯一能按费率排序的依据，所以它是行的主来源。
     * - `discovery`：页面自己调 `discoverModels()` 的结果。只有少数厂商注册了发现
     *   接口，所以它只用来**补漏**（例如被 `freeOnly` 挡掉、不在池里的付费模型）。
     *   补进来的行没有倍率，倍率列显示「—」，客户端不猜自己没有依据的数字。
     *
     * 行按 `provider/model` 去重，候选在前，因此同一个模型永远取到带倍率的那一条。
     * @param {object} props 数据。
     * @returns {any[]} 行数组。
     */
    function modelRowsOf(props) {
      const candidates = Array.isArray(props.candidates) ? props.candidates : []
      const vendors = Array.isArray(props.vendors) ? props.vendors : []
      const excluded = Array.isArray(props.excluded) ? props.excluded : []
      const blocked = {}
      for (let index = 0; index < excluded.length; index += 1) blocked[excluded[index]] = true

      const rows = []
      const seen = {}
      const push = function (provider, id, label, cost, until, status, declaredRef) {
        if (provider === '' || id === '') return
        // ref 以宿主声明的为准：kilo 的 model id 自己就带 `/`（`recursive/flint-v1.1:free`），
        // 自己拼虽然也能拼对，但宿主的 ref 才是 excludeModels 认的那个字符串。
        const ref = typeof declaredRef === 'string' && declaredRef !== '' ? declaredRef : provider + '/' + id
        if (seen[ref] === true) return
        seen[ref] = true
        rows.push({
          ref: ref,
          provider: provider,
          id: id,
          label: label === '' ? id : label,
          cost: typeof cost === 'number' && isFinite(cost) ? cost : null,
          checked: blocked[ref] !== true,
          until: typeof until === 'number' && until > 0 ? until : 0,
          status: typeof status === 'string' ? status : '',
        })
      }

      for (let index = 0; index < candidates.length; index += 1) {
        const entry = candidates[index]
        if (entry === null || typeof entry !== 'object') continue
        const provider = typeof entry.provider === 'string' ? entry.provider : ''
        let id = typeof entry.model === 'string' ? entry.model : ''
        if (id === '' && typeof entry.ref === 'string' && entry.ref.indexOf('/') > 0) {
          id = entry.ref.slice(entry.ref.indexOf('/') + 1)
        }
        const label = typeof entry.name === 'string' && entry.name !== '' ? entry.name : id
        push(provider, id, label, entry.cost, entry.until, entry.status, entry.ref)
      }

      for (let v = 0; v < vendors.length; v += 1) {
        const vendor = vendors[v]
        const resolved = typeof props.resolveVendor === 'function'
          ? props.resolveVendor(vendor, props.configurable, props.namespaces)
          : undefined
        const provider = resolved !== null && resolved !== undefined
          && typeof resolved.providerId === 'string' && resolved.providerId !== ''
          ? resolved.providerId
          : providerIdOf(vendor)
        const found = props.discovery === null || typeof props.discovery !== 'object'
          ? undefined
          : props.discovery[vendor.key]
        const models = found !== null && found !== undefined && Array.isArray(found.models) ? found.models : []
        for (let m = 0; m < models.length; m += 1) {
          const model = models[m]
          if (model === null || typeof model !== 'object') continue
          const id = typeof model.id === 'string' && model.id !== ''
            ? model.id
            : (typeof model.name === 'string' ? model.name : '')
          const label = typeof model.name === 'string' && model.name !== '' ? model.name : id
          push(provider, id, label, model.cost, 0, '', '')
        }
      }

      return rows
    }

    /** 「全部收起」的总开关键；具体分组 id 由页面数据决定，这里只需要一个哨兵。 */
    const FOLD_ALL = '__all__'

    /** 把恢复时间格式化成 `MM-DD HH:mm`。 */
    function formatUntil(epochMs) {
      const date = new Date(epochMs)
      const pad = function (value) { return String(value).padStart(2, '0') }
      return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    /**
     * 通道 / 厂商的展示名：`provider`（真实 id）→ 人话。
     * @param {any[]} vendors `VENDORS`。
     * @returns {object} 映射表。
     */
    function providerTitlesOf(vendors) {
      const titles = {}
      const list = Array.isArray(vendors) ? vendors : []
      for (let index = 0; index < list.length; index += 1) {
        const vendor = list[index]
        if (vendor === null || typeof vendor !== 'object') continue
        if (typeof vendor.title !== 'string' || vendor.title === '') continue
        if (typeof vendor.key === 'string' && vendor.key !== '') titles[vendor.key] = vendor.title
        if (typeof vendor.providerId === 'string' && vendor.providerId !== '') titles[vendor.providerId] = vendor.title
        const regions = Array.isArray(vendor.regions) ? vendor.regions : []
        for (let r = 0; r < regions.length; r += 1) {
          const region = regions[r]
          if (region === null || typeof region !== 'object') continue
          if (typeof region.id !== 'string' || region.id === '') continue
          titles[region.id] = vendor.title + (typeof region.label === 'string' ? ' · ' + region.label : '')
        }
      }
      return titles
    }

    /**
     * 把行摊成三套视图需要的结构。
     *
     * `groupModelsForUi` 只给「按通道」与「跨渠道同款」。这里再补一套「按厂商」：
     * 同一个厂商在不同通道下的模型并到一组，组内仍按费率升序。
     * @param {any[]} rows 行。
     * @param {object} titles 通道展示名。
     * @returns {{channels: any[], byModel: any[], byVendor: any[]}} 分组结果。
     */
    function modelViewsOf(rows, titles, unlabeled) {
      const list = Array.isArray(rows) ? rows : []
      const unlabeledTitle = typeof unlabeled === 'string' && unlabeled !== '' ? unlabeled : 'Unlabeled vendor'
      // groupModelsForUi 认 `name` 作展示名，本页内部叫 `label`，这里翻一次。
      const shaped = []
      for (let index = 0; index < list.length; index += 1) {
        const row = list[index]
        shaped.push({
          ref: row.ref,
          provider: row.provider,
          id: row.id,
          name: row.label,
          cost: row.cost,
          checked: row.checked,
          until: row.until,
          status: row.status,
        })
      }
      const grouped = groupModelsForUi(shaped, { providerTitles: titles, crossChannelMin: 2 })

      const byRef = {}
      for (let index = 0; index < list.length; index += 1) byRef[list[index].ref] = list[index]

      // 占位/套餐型分组的展示名。它们归一后是 `default@cursor` / `auto@qoder`
      // 这种生 id，直接印出来没人看得懂；单个模型的组直接用模型的展示名，
      // 并把 `default` 这种内部占位词换成用户能识别的档位名。
      const placeholderTitleOf = function (models, fallback) {
        if (!Array.isArray(models) || models.length !== 1) return fallback
        const label = String((models[0] && models[0].label) || '')
        const bare = label.toLowerCase()
        if (bare === 'default' || bare === 'auto') return 'Auto'
        if (bare === 'efficient') return 'Efficient'
        if (bare === 'ultimate') return 'Ultimate'
        return label === '' ? fallback : label
      }

      const decorate = function (model) {
        const row = byRef[model.ref]
        return {
          ref: model.ref,
          provider: model.provider,
          id: model.id,
          label: model.label,
          cost: model.cost,
          checked: model.checked,
          until: row === undefined ? 0 : row.until,
          status: row === undefined ? '' : row.status,
          channel: titles[model.provider] === undefined ? model.provider : titles[model.provider],
          modelKey: model.modelKey,
        }
      }

      const channels = []
      const vendorMap = {}
      const vendorOrder = []
      for (let c = 0; c < grouped.channels.length; c += 1) {
        const channel = grouped.channels[c]
        const vendors = []
        for (let v = 0; v < channel.vendors.length; v += 1) {
          const group = channel.vendors[v]
          const models = []
          for (let m = 0; m < group.models.length; m += 1) models.push(decorate(group.models[m]))
          vendors.push({
            key: group.key,
            // 通道视图的二级分组直接渲染这里的 title，占位 key（`default@cursor`
            // 这类）如果不在这里换名，就会把归一后的生 id 印到页面上。占位组本来
            // 就是一个模型，直接用它的展示名（Auto / Efficient）比统一叫
            // 「未标注厂商」更能区分同通道里的多个占位档。
            title: group.key.indexOf('@') > 0
              ? placeholderTitleOf(models, unlabeledTitle)
              : group.title,
            totalChecked: group.totalChecked,
            totalCount: group.totalCount,
            costMin: group.costMin,
            costMax: group.costMax,
            models: models,
          })
          // 占位/套餐型 key（`default@cursor`、`auto@qoder` 这类带 `@通道` 后缀的）
          // 归一后每个通道各有一个 key，但它们并不是模型厂商。全部并到同一个
          // `__unlabeled__` 桶里，否则「按厂商」视图会出现 5-6 个同名分组。
          const bucketKey = group.key.indexOf('@') > 0 ? '__unlabeled__' : group.key
          if (vendorMap[bucketKey] === undefined) {
            vendorMap[bucketKey] = { key: bucketKey, title: group.title, models: [], channels: [] }
            vendorOrder.push(bucketKey)
          }
          const bucket = vendorMap[bucketKey]
          if (bucket.channels.indexOf(channel.title) < 0) bucket.channels.push(channel.title)
          for (let m = 0; m < models.length; m += 1) bucket.models.push(models[m])
        }
        channels.push({
          key: channel.key,
          title: channel.title,
          totalChecked: channel.totalChecked,
          totalCount: channel.totalCount,
          costMin: channel.costMin,
          costMax: channel.costMax,
          vendors: vendors,
        })
      }

      const byVendor = []
      for (let index = 0; index < vendorOrder.length; index += 1) {
        const bucket = vendorMap[vendorOrder[index]]
        // `default` / `auto` / `efficient` 这类占位与套餐型 key 归一后会带上
        // `@通道` 后缀（见 normalizeModelKey 的 R6）。它们不是模型厂商，
        // 直接印出来是生 id，这里统一收到「未标注厂商」一组里。
        if (bucket.key === '__unlabeled__') bucket.title = unlabeledTitle
        bucket.models.sort(function (left, right) {
          const lc = left.cost === null ? Number.POSITIVE_INFINITY : left.cost
          const rc = right.cost === null ? Number.POSITIVE_INFINITY : right.cost
          if (lc !== rc) return lc - rc
          return String(left.label).localeCompare(String(right.label))
        })
        let checked = 0
        let lo = null
        let hi = null
        for (let m = 0; m < bucket.models.length; m += 1) {
          const model = bucket.models[m]
          if (model.checked) checked += 1
          if (model.cost !== null) {
            if (lo === null || model.cost < lo) lo = model.cost
            if (hi === null || model.cost > hi) hi = model.cost
          }
        }
        byVendor.push({
          key: bucket.key,
          title: bucket.title,
          channels: bucket.channels,
          models: bucket.models,
          totalChecked: checked,
          totalCount: bucket.models.length,
          costMin: lo,
          costMax: hi,
        })
      }
      byVendor.sort(function (left, right) {
        const lc = left.costMin === null ? Number.POSITIVE_INFINITY : left.costMin
        const rc = right.costMin === null ? Number.POSITIVE_INFINITY : right.costMin
        if (lc !== rc) return lc - rc
        return left.title.localeCompare(right.title)
      })

      return { channels: channels, byModel: grouped.byModel, byVendor: byVendor }
    }

    /**
     * 模型总览：三套视图（按通道 / 按厂商 / 按费率）+ 分组一键开关 + 跨渠道同款开关。
     *
     * 三条设计约束，都是被用户明确要求过的：
     * 1. **费率从低到高严格排序**，倍率未知的排最后（不猜、不插队）。
     * 2. **分组可折叠**，默认全部收起——100 多条行摊平了根本翻不动。
     * 3. 每一次勾选都写成 `excludeModels` 的增量，**不写回厂商配置**：倍率推断在宿主，
     *    客户端只表达「参不参与轮换」。
     * @param {object} props 视图数据。
     * @returns {any} React 元素。
     */
    function ModelOverview(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const rows = Array.isArray(props.rows) ? props.rows : []
      const busy = props.busy === true
      const view = props.view === 'vendor' || props.view === 'cost' ? props.view : 'channel'
      const onView = typeof props.onView === 'function' ? props.onView : undefined
      const onRefs = typeof props.onRefs === 'function' ? props.onRefs : undefined
      const collapsed = props.collapsed !== null && typeof props.collapsed === 'object' ? props.collapsed : {}
      const onCollapse = typeof props.onCollapse === 'function' ? props.onCollapse : undefined

      const titles = providerTitlesOf(VENDORS)
      const views = modelViewsOf(rows, titles, t('overviewUnlabeledVendor'))
      const shown = rows.length
      const active = rows.filter(function (row) { return row.checked }).length

      const isCollapsed = function (id) {
        if (collapsed[id] === true) return true
        if (collapsed[id] === false) return false
        return collapsed[FOLD_ALL] === true
      }
      const toggleCollapse = function (id) {
        if (onCollapse === undefined) return
        onCollapse(id, isCollapsed(id) !== true)
      }

      const rateText = function (lo, hi) {
        if (lo === null && hi === null) return '—'
        if (lo !== null && hi !== null && lo === hi) return costLabelOf({ cost: lo }, t('allAutoFree'))
        const left = lo === null ? '?' : costLabelOf({ cost: lo }, t('allAutoFree'))
        const right = hi === null ? '?' : costLabelOf({ cost: hi }, t('allAutoFree'))
        return left + ' – ' + right
      }

      const rowStyle = {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) 92px 104px 44px',
        gap: '6px',
        alignItems: 'center',
        padding: '3px 0 3px 8px',
        borderTop: '1px solid var(--dsw-alias-border-l3, #8881)',
        fontSize: '12px',
      }

      const modelRow = function (model, extra) {
        const quota = model.until > 0
          ? (model.status === '403' ? t('quotaRegion') : t('quotaUntil')).replace('{0}', formatUntil(model.until))
          : t('quotaNone')
        const inputId = 'model-overview-' + model.ref.replace(/[^A-Za-z0-9._-]+/g, '-')
        return h('div', { key: model.ref + ':' + extra, style: rowStyle },
          h('span', {
            key: 'label',
            title: model.ref,
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, [
            h('span', { key: 'name' }, model.label),
            extra === '' ? null : h('span', {
              key: 'ch',
              style: { marginLeft: '6px', fontSize: '11px', color: muted },
            }, extra),
          ]),
          h('span', {
            key: 'rate',
            style: { color: model.cost === 0 ? ok : muted },
          }, model.cost === null ? '—' : costLabelOf({ cost: model.cost }, t('allAutoFree'))),
          h('span', {
            key: 'quota',
            style: { color: model.until > 0 ? warn : muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, quota),
          h('span', { key: 'toggle', style: { display: 'inline-flex', justifyContent: 'flex-end' } },
            h('input', {
              key: 'cb',
              type: 'checkbox',
              id: inputId,
              checked: model.checked,
              disabled: busy || onRefs === undefined,
              onChange: function () { onRefs([model.ref], model.checked !== true) },
              style: { margin: 0, cursor: busy ? 'default' : 'pointer' },
            })))
      }

      // 分组头：标题 + 计数 + 费率区间 + 折叠箭头 + 一键开关。
      const groupHead = function (id, title, group, subtitle) {
        const allOn = group.totalCount > 0 && group.totalChecked === group.totalCount
        const refs = []
        for (let index = 0; index < group.models.length; index += 1) refs.push(group.models[index].ref)
        // 没有可作用对象的分组（例如「跨渠道同款」的聚合头）不给批量按钮：
        // 摆一个点了没反应的按钮比没有更糟。
        const canBulk = refs.length > 0 && onRefs !== undefined
        const foldId = 'fold-' + id.replace(/[^A-Za-z0-9._-]+/g, '-')
        return h('div', {
          key: 'head:' + id,
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 0 4px 2px',
            borderTop: '1px solid var(--dsw-alias-border-l3, #8883)',
            marginTop: '4px',
          },
        }, [
          h('button', {
            key: 'fold',
            type: 'button',
            id: foldId,
            'aria-expanded': isCollapsed(id) !== true,
            onClick: function () { toggleCollapse(id) },
            style: {
              font: 'inherit',
              fontSize: '11px',
              lineHeight: '18px',
              width: '18px',
              padding: 0,
              border: 0,
              background: 'transparent',
              color: muted,
              cursor: 'pointer',
            },
          }, isCollapsed(id) === true ? '▸' : '▾'),
          h('strong', {
            key: 'title',
            style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary, inherit)' },
          }, title),
          h('span', {
            key: 'count',
            style: { fontSize: '11px', color: muted },
          }, String(group.totalChecked) + '/' + String(group.totalCount)),
          h('span', {
            key: 'rate',
            style: { fontSize: '11px', color: muted },
          }, rateText(group.costMin, group.costMax)),
          subtitle === undefined ? null : h('span', {
            key: 'sub',
            style: { fontSize: '11px', color: muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, subtitle),
          canBulk !== true ? null : h('span', { key: 'bulk', style: { marginLeft: 'auto', display: 'flex', gap: '6px' } }, [
            h('button', {
              key: 'on',
              type: 'button',
              disabled: busy || allOn,
              style: bulkButtonStyle(busy || allOn, theme),
              onClick: function () { onRefs(refs, true) },
            }, t('overviewAllOn')),
            h('button', {
              key: 'off',
              type: 'button',
              disabled: busy,
              style: bulkButtonStyle(busy, theme),
              onClick: function () { onRefs(refs, false) },
            }, t('overviewAllOff')),
          ]),
        ])
      }

      const segment = function (id, label, on, value) {
        return h('button', {
          key: id,
          type: 'button',
          id: id,
          'aria-pressed': on,
          onClick: function () { if (onView !== undefined) onView(value) },
          style: {
            font: 'inherit',
            fontSize: '11px',
            lineHeight: '22px',
            padding: '0 12px',
            border: 0,
            cursor: on ? 'default' : 'pointer',
            background: on ? 'var(--dsw-alias-brand-primary, #3d7eff)' : 'transparent',
            color: on ? 'var(--dsw-alias-label-primary-inverted, #fff)' : 'var(--dsw-alias-label-secondary, inherit)',
          },
        }, label)
      }

      const switchBar = h('div', {
        key: 'switch',
        style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', margin: '2px 0 8px' },
      }, [
        h('div', {
          key: 'segments',
          style: {
            display: 'inline-flex',
            border: '1px solid var(--dsw-alias-border-l3, #8883)',
            borderRadius: '11px',
            overflow: 'hidden',
          },
        }, [
          segment('overview-view:channel', t('overviewByChannel'), view === 'channel', 'channel'),
          segment('overview-view:vendor', t('overviewByVendor'), view === 'vendor', 'vendor'),
          segment('overview-view:cost', t('overviewByCost'), view === 'cost', 'cost'),
        ]),
        h('span', {
          key: 'stat',
          style: { fontSize: '11px', color: muted },
        }, t('overviewStat').replace('{0}', String(active)).replace('{1}', String(shown))),
        h('span', { key: 'foldAll', style: { marginLeft: 'auto', display: 'flex', gap: '6px' } }, [
          h('button', {
            key: 'expand',
            type: 'button',
            disabled: onCollapse === undefined,
            style: bulkButtonStyle(onCollapse === undefined, theme),
            onClick: function () { if (onCollapse !== undefined) onCollapse('', false, true) },
          }, t('overviewExpandAll')),
          h('button', {
            key: 'collapse',
            type: 'button',
            disabled: onCollapse === undefined,
            style: bulkButtonStyle(onCollapse === undefined, theme),
            onClick: function () { if (onCollapse !== undefined) onCollapse('', true, true) },
          }, t('overviewCollapseAll')),
        ]),
      ])

      if (rows.length === 0) {
        return h('div', { key: 'overview' },
          switchBar,
          h('p', { style: { margin: '8px 0 0 0', fontSize: '11px', lineHeight: '17px', color: muted } }, t('modelTableEmpty')))
      }

      // ---- 跨渠道同款模型：同一模型在多个通道同时存在时，在这里一次性开关 ----
      const crossItems = []
      for (let index = 0; index < views.byModel.length; index += 1) {
        const group = views.byModel[index]
        if (group.refs.length < 2) continue
        const allOn = group.checkedCount === group.refs.length
        const inputId = 'cross-' + group.modelKey.replace(/[^A-Za-z0-9._-]+/g, '-')
        const channelNames = []
        for (let c = 0; c < group.channels.length; c += 1) {
          const key = group.channels[c]
          channelNames.push(titles[key] === undefined ? key : titles[key])
        }
        crossItems.push(h('div', {
          key: 'cross:' + group.modelKey,
          style: {
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 118px 120px 44px',
            gap: '6px',
            alignItems: 'center',
            padding: '3px 0',
            fontSize: '12px',
            borderTop: '1px solid var(--dsw-alias-border-l3, #8881)',
          },
        }, [
          h('span', {
            key: 'label',
            title: group.refs.join('\n'),
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, group.label),
          h('span', { key: 'ch', style: { fontSize: '11px', color: muted } }, String(group.channels.length) + ' ' + t('overviewChannelsUnit')),
          h('span', {
            key: 'names',
            style: { fontSize: '11px', color: muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, channelNames.join(' / ')),
          h('span', { key: 'toggle', style: { display: 'inline-flex', justifyContent: 'flex-end' } },
            h('input', {
              key: 'cb',
              type: 'checkbox',
              id: inputId,
              checked: allOn,
              disabled: busy || onRefs === undefined,
              onChange: function () { onRefs(group.refs, allOn !== true) },
              style: { margin: 0, cursor: busy ? 'default' : 'pointer' },
            })),
        ]))
      }
      const crossBlock = crossItems.length === 0 ? null : h('div', {
        key: 'cross',
        style: { margin: '0 0 10px 0' },
      }, [
        groupHead('cross-channel', t('overviewCrossTitle'), {
          totalCount: 0,
          totalChecked: 0,
          costMin: null,
          costMax: null,
          models: [],
        }, t('overviewCrossCount').replace('{0}', String(crossItems.length))),
        isCollapsed('cross-channel') === true ? null : h('div', { key: 'crossBody' }, crossItems),
        isCollapsed('cross-channel') === true ? null : h('p', {
          key: 'crossHint',
          style: { margin: '4px 0 0 0', fontSize: '11px', lineHeight: '16px', color: muted },
        }, t('overviewCrossHint')),
      ])

      // ---- 按通道 ----
      const channelBody = []
      if (view === 'channel') {
        for (let c = 0; c < views.channels.length; c += 1) {
          const channel = views.channels[c]
          const allModels = []
          for (let v = 0; v < channel.vendors.length; v += 1) {
            for (let m = 0; m < channel.vendors[v].models.length; m += 1) allModels.push(channel.vendors[v].models[m])
          }
          const id = 'ch:' + channel.key
          channelBody.push(groupHead(id, channel.title, {
            totalCount: channel.totalCount,
            totalChecked: channel.totalChecked,
            costMin: channel.costMin,
            costMax: channel.costMax,
            models: allModels,
          }))
          if (isCollapsed(id) !== true) {
            for (let v = 0; v < channel.vendors.length; v += 1) {
              const group = channel.vendors[v]
              const vid = 'chvendor:' + channel.key + ':' + group.key
              // 单厂商通道不重复画一层厂商头，省一层缩进。
              if (channel.vendors.length > 1) {
                channelBody.push(groupHead(vid, group.title, group))
                if (isCollapsed(vid) === true) continue
              }
              for (let m = 0; m < group.models.length; m += 1) {
                channelBody.push(modelRow(group.models[m], ''))
              }
            }
          }
        }
      }

      // ---- 按厂商 ----
      const vendorBody = []
      if (view === 'vendor') {
        for (let v = 0; v < views.byVendor.length; v += 1) {
          const group = views.byVendor[v]
          const id = 'vd:' + group.key
          vendorBody.push(groupHead(id, group.title, group, group.channels.join(' / ')))
          if (isCollapsed(id) === true) continue
          for (let m = 0; m < group.models.length; m += 1) {
            vendorBody.push(modelRow(group.models[m], group.models[m].channel))
          }
        }
      }

      // ---- 按费率：一条可滑动的区间，把区间外的模型一次性排除 ----
      //
      // 滑条必须按「不同倍率的档位」走，不能按 0..8 整数走：真实倍率是
      // 0.03 / 0.79 / 1.62 这种两位小数，整数步长会直接把它们抹掉。所以这里
      // 先取出真实存在的倍率档位，滑条索引的是档位下标，按钮落盘的仍是 ref。
      const costBody = []
      if (view === 'cost') {
        const sorted = rows.slice().sort(function (left, right) {
          const lc = left.cost === null ? Number.POSITIVE_INFINITY : left.cost
          const rc = right.cost === null ? Number.POSITIVE_INFINITY : right.cost
          if (lc !== rc) return lc - rc
          return String(left.label).localeCompare(String(right.label))
        })
        const ladder = []
        const seenCost = {}
        for (let index = 0; index < sorted.length; index += 1) {
          const cost = sorted[index].cost
          if (cost === null || seenCost[cost] === true) continue
          seenCost[cost] = true
          ladder.push(cost)
        }
        ladder.sort(function (left, right) { return left - right })
        const last = ladder.length - 1
        const clampIndex = function (value) {
          if (typeof value !== 'number' || !isFinite(value)) return undefined
          const at = Math.round(value)
          if (at < 0) return 0
          if (at > last) return last
          return at
        }
        const floorAt = clampIndex(props.costFloor)
        const ceilAt = clampIndex(props.costCeil)
        const loAt = floorAt === undefined ? 0 : floorAt
        const hiAt = ceilAt === undefined ? (last < 0 ? 0 : last) : ceilAt
        const lowIndex = Math.min(loAt, hiAt)
        const highIndex = Math.max(loAt, hiAt)
        const floor = last < 0 ? 0 : ladder[lowIndex]
        const ceil = last < 0 ? 0 : ladder[highIndex]
        const setFloor = typeof props.onCostFloor === 'function' ? props.onCostFloor : undefined
        const setCeil = typeof props.onCostCeil === 'function' ? props.onCostCeil : undefined
        const inRange = function (row) {
          if (row.cost === null) return false
          return row.cost >= floor - 1e-9 && row.cost <= ceil + 1e-9
        }
        const outside = []
        const inside = []
        for (let index = 0; index < sorted.length; index += 1) {
          if (inRange(sorted[index])) inside.push(sorted[index].ref)
          else outside.push(sorted[index].ref)
        }
        const slider = function (id, at, onSet, label) {
          return h('input', {
            key: id,
            type: 'range',
            min: 0,
            max: last < 0 ? 0 : last,
            step: 1,
            value: at,
            'aria-label': label,
            disabled: busy || onSet === undefined || last < 0,
            onChange: function (event) { if (onSet !== undefined) onSet(Number(event.target.value)) },
            style: { flex: '1 1 60px', minWidth: 0, accentColor: 'var(--dsw-alias-brand-primary, #3d7eff)' },
          })
        }
        costBody.push(h('div', {
          key: 'slider',
          style: { padding: '4px 0 8px' },
        }, [
          h('div', {
            key: 'line',
            style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: muted },
          }, [
            h('span', { key: 'lo', style: { minWidth: '52px' } }, costLabelOf({ cost: floor }, t('allAutoFree'))),
            slider('r1', lowIndex, setFloor, t('overviewByCost')),
            slider('r2', highIndex, setCeil, t('overviewByCost')),
            h('span', { key: 'hi', style: { minWidth: '52px', textAlign: 'right' } }, costLabelOf({ cost: ceil }, t('allAutoFree'))),
          ]),
          h('div', {
            key: 'actions',
            style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px', flexWrap: 'wrap' },
          }, [
            h('button', {
              key: 'apply',
              type: 'button',
              disabled: busy || onRefs === undefined || outside.length === 0,
              style: bulkButtonStyle(busy || outside.length === 0, theme),
              onClick: function () { onRefs(outside, false) },
            }, t('overviewRangeApply').replace('{0}', String(outside.length))),
            h('button', {
              key: 'keep',
              type: 'button',
              disabled: busy || onRefs === undefined || inside.length === 0,
              style: bulkButtonStyle(busy, theme),
              onClick: function () { onRefs(inside, true) },
            }, t('overviewRangeKeep').replace('{0}', String(inside.length))),
            h('span', {
              key: 'now',
              style: { fontSize: '11px', color: muted },
            }, t('overviewRangeNow').replace('{0}', String(active)).replace('{1}', String(shown))),
          ]),
          h('p', {
            key: 'hint',
            style: { margin: '4px 0 0 0', fontSize: '11px', lineHeight: '16px', color: muted },
          }, t('overviewRangeHint').replace('{0}', String(ladder.length))),
        ]))
        for (let index = 0; index < sorted.length; index += 1) {
          const row = sorted[index]
          costBody.push(modelRow(row, titles[row.provider] === undefined ? row.provider : titles[row.provider]))
        }
      }

      return h('div', { key: 'overview' }, [
        switchBar,
        crossBlock,
        view === 'channel' ? h('div', { key: 'channels' }, channelBody) : null,
        view === 'vendor' ? h('div', { key: 'vendors' }, vendorBody) : null,
        view === 'cost' ? h('div', { key: 'costs' }, costBody) : null,
      ])
    }

    /**
     * All Auto 卡片：上面是事实，下面是**可勾选的模型清单**。
     *
     * 与厂商卡片的两点不同，都是有意为之：
     *
     * 1. **没有凭据行 / 发现接口行**。All Auto 是虚拟 provider，自己不持有凭据；
     *    它的"模型清单"不是 `discoverModels()` 探测来的，而是宿主建池时发布到
     *    `candidates`（volatile）的快照——那才是**真正会参与轮换**的名单。
     * 2. **报「候选池规模」而不是模型条数**。通道在线数是会随登录状态变化的事实；
     *    写死一个数字反而会说谎。
     *
     * 清单的语义：默认全选，`x0.00 免费` 的在前（宿主的排序原样呈现）；取消勾选就是
     * 把 `provider/model` 加进 `excludeModels`，宿主下一次建池即生效。
     *
     * @param {object} props 卡片数据。
     * @returns {any} React 元素。
     */
    function AllAutoCard(props) {
      const t = props.t
      const theme = props.theme === undefined || props.theme === null ? themeOf(STYLE_MIUIX) : props.theme
      const registered = props.registered
      const online = props.online
      const total = props.total
      const candidates = Array.isArray(props.candidates) ? props.candidates : []
      const excluded = Array.isArray(props.excluded) ? props.excluded : []
      const onBulk = typeof props.onBulk === 'function' ? props.onBulk : undefined
      const proxiedOnly = props.proxiedOnly !== false
      const onProxiedOnly = typeof props.onProxiedOnly === 'function' ? props.onProxiedOnly : undefined
      const busy = props.busy === true
      const saveError = typeof props.saveError === 'string' && props.saveError !== '' ? props.saveError : undefined

      const routeColor = registered === true ? ok : registered === false ? bad : muted
      const routeText = registered === true ? t('registered') : registered === false ? t('unregistered') : t('unknown')

      const poolColor = online === null ? muted : online > 0 ? ok : muted
      const poolText = online === null
        ? t('unknown')
        : String(online) + ' / ' + String(total) + ' ' + t('allAutoChannels')

      const rows = [
        h(Field, { key: 'route', label: t('route'), tone: routeColor },
          h(Status, { color: routeColor }, routeText)),
        h(Field, { key: 'pool', label: t('allAutoPool'), tone: poolColor }, poolText),
        h(Field, { key: 'ns', label: 'ns' }, 'all-auto'),
      ]

      // 勾选清单：分组渲染，组顺序沿用宿主给出的候选顺序（比率升序 → 通道次序）。
      const blocked = {}
      for (let index = 0; index < excluded.length; index += 1) blocked[excluded[index]] = true
      const groups = []
      const indexOfGroup = {}
      for (let cursor = 0; cursor < candidates.length; cursor += 1) {
        const entry = candidates[cursor]
        if (entry === null || typeof entry !== 'object') continue
        const provider = typeof entry.provider === 'string' && entry.provider !== '' ? entry.provider : 'unknown'
        if (indexOfGroup[provider] === undefined) {
          indexOfGroup[provider] = groups.length
          groups.push({ provider: provider, label: vendorLabelOf(provider), items: [] })
        }
        const ref = typeof entry.ref === 'string' && entry.ref !== ''
          ? entry.ref
          : provider + '/' + String(entry.model === undefined ? '' : entry.model)
        groups[indexOfGroup[provider]].items.push({
          ref: ref,
          model: typeof entry.model === 'string' && entry.model !== '' ? entry.model : ref,
          cost: costLabelOf(entry, t('allAutoFree')),
          checked: blocked[ref] !== true,
        })
      }

      // 「只轮换反代」开关：这是准入规则本身，不是模型勾选，所以单独一块放在清单上方。
      const PROXIED_INPUT_ID = 'all-auto-proxied-only'
      const proxiedToggle = onProxiedOnly === undefined
        ? null
        : h('div', { key: 'proxied', style: { margin: '10px 0 0 0' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('input', {
              key: 'cb',
              type: 'checkbox',
              id: PROXIED_INPUT_ID,
              checked: proxiedOnly,
              disabled: busy,
              onChange: function () { onProxiedOnly(proxiedOnly !== true) },
              style: { margin: 0, cursor: 'pointer' },
            }),
            h('label', {
              key: 'lb',
              htmlFor: PROXIED_INPUT_ID,
              style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, inherit)', cursor: 'pointer' },
            }, t('allAutoProxiedOnly'))),
          h('p', {
            key: 'hint',
            style: { margin: '2px 0 0 0', fontSize: '11px', lineHeight: '17px', color: muted },
          }, t('allAutoProxiedOnlyHint')))

      const listBlock = candidates.length === 0
        ? h('p', {
          key: 'empty',
          style: { margin: '8px 0 0 0', fontSize: '11px', lineHeight: '17px', color: muted },
        }, t('allAutoNoCandidates'))
        : h(
          'div',
          { key: 'models', style: { margin: '10px 0 0 0' } },
          h(
            'div',
            { key: 'modelsHead', style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
            h('strong', {
              key: 'modelsTitle',
              style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary, inherit)' },
            }, t('allAutoModels')),
            h('span', {
              key: 'excludedCount',
              style: { fontSize: '11px', color: muted },
            }, excluded.length > 0 ? t('allAutoExcludedCount').replace('{0}', String(excluded.length)) : ''),
            onBulk === undefined ? null : h(
              'span',
              { key: 'bulk', style: { marginLeft: 'auto', display: 'flex', gap: '6px' } },
              h(
                'button',
                {
                  key: 'all',
                  type: 'button',
                  disabled: busy,
                  style: bulkButtonStyle(busy, theme),
                  onClick: function () { onBulk(true) },
                },
                t('allAutoSelectAll'),
              ),
              h(
                'button',
                {
                  key: 'none',
                  type: 'button',
                  disabled: busy,
                  style: bulkButtonStyle(busy, theme),
                  onClick: function () { onBulk(false) },
                },
                t('allAutoSelectNone'),
              ),
            ),
          ),
          h('p', {
            key: 'modelsHint',
            style: { margin: '0 0 6px 0', fontSize: '11px', lineHeight: '17px', color: muted },
          }, t('allAutoModelsHint')),
          // 逐条清单已经搬到「模型总览」里（那里有分组、折叠、费率排序与一键开关）。
          // 这里只留一份按通道的计数摘要：同一份数据在页面上出现两次，
          // 既拉长页面，也容易让人以为两处勾选互不相干。
          h(
            'div',
            { key: 'groups', style: { display: 'grid', gap: '2px' } },
            groups.map(function (group) {
              let on = 0
              for (let index = 0; index < group.items.length; index += 1) {
                if (group.items[index].checked) on += 1
              }
              return h('div', {
                key: group.provider,
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '12px',
                  padding: '2px 0',
                },
              }, [
                h('span', { key: 'label', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, group.label),
                h('span', {
                  key: 'count',
                  style: { marginLeft: 'auto', fontSize: '11px', color: muted },
                }, String(on) + '/' + String(group.items.length)),
              ])
            }),
          ),
          h('p', {
            key: 'pointer',
            style: { margin: '6px 0 0 0', fontSize: '11px', lineHeight: '17px', color: muted },
          }, t('allAutoGoOverview')),
        )

      return h(
        'section',
        sectionProps(theme, 'panel-all-auto'),
        h(SectionHeader, { theme: theme, title: t('allAutoTitle'), tag: 'all-auto' }),
        h('div', { key: 'rows' }, rows),
        online === 0
          ? h(SectionNote, { theme: theme, slotKey: 'empty', color: warn }, t('allAutoEmpty'))
          : null,
        proxiedToggle,
        listBlock,
        saveError === undefined ? null
          : h(SectionNote, { theme: theme, slotKey: 'saveError', color: bad }, t('allAutoSaveFailed').replace('{0}', saveError)),
        h(SectionNote, { theme: theme, slotKey: 'hint' }, t('allAutoHint')),
        h(SectionNote, { theme: theme, slotKey: 'cfg' }, t('allAutoConfig')),
      )
    }

    // 本页开关的持久化键。配置里的 `centralPage` 只是默认值；页面内的开关写在浏览器上，
    // 这样用户不必改 YAML 就能关掉/恢复集中显示。
    const CENTRAL_STORAGE_KEY = 'dsh-free-models.centralPage'
    // 复选框与标签的关联 id；本页只渲染一个开关，用常量即可。
    const CENTRAL_INPUT_ID = 'dsh-free-models-central-switch'

    /**
     * 读页面开关的本地覆盖值。
     * @returns {boolean|null} 已存的开/关；没有存过（或环境不支持）返回 null。
     */
    function readCentralOverride() {
      try {
        const storage = typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
        if (storage === undefined || storage === null || typeof storage.getItem !== 'function') return null
        const raw = storage.getItem(CENTRAL_STORAGE_KEY)
        if (raw === 'true') return true
        if (raw === 'false') return false
        return null
      } catch (error) {
        console.error('[dsh-free-models] localStorage read failed:', error)
        return null
      }
    }

    /**
     * 写页面开关的本地覆盖值。
     * @param {boolean|null} value 要保存的开/关；null 表示清掉覆盖、回到配置默认值。
     * @returns {void}
     */
    function writeCentralOverride(value) {
      try {
        const storage = typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
        if (storage === undefined || storage === null) return
        if (value === null) {
          if (typeof storage.removeItem === 'function') storage.removeItem(CENTRAL_STORAGE_KEY)
          return
        }
        if (typeof storage.setItem === 'function') storage.setItem(CENTRAL_STORAGE_KEY, value === true ? 'true' : 'false')
      } catch (error) {
        console.error('[dsh-free-models] localStorage write failed:', error)
      }
    }

    /** 读界面风格：没存过就按用户偏好用 MIUIX；坏值也回落 MIUIX。 */
    function readStyle() {
      try {
        const storage = typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
        if (storage === undefined || storage === null || typeof storage.getItem !== 'function') return STYLE_MIUIX
        return storage.getItem(STYLE_STORAGE_KEY) === STYLE_GENERIC ? STYLE_GENERIC : STYLE_MIUIX
      } catch (error) {
        console.error('[dsh-free-models] style read failed:', error)
        return STYLE_MIUIX
      }
    }

    /** 写界面风格（无效值按 MIUIX 落盘，避免以后读到坏值）。 */
    function writeStyle(value) {
      try {
        const storage = typeof globalThis.localStorage === 'undefined' ? undefined : globalThis.localStorage
        if (storage === undefined || storage === null || typeof storage.setItem !== 'function') return
        storage.setItem(STYLE_STORAGE_KEY, value === STYLE_GENERIC ? STYLE_GENERIC : STYLE_MIUIX)
      } catch (error) {
        console.error('[dsh-free-models] style write failed:', error)
      }
    }

    /**
     * 集中总览页。
     * @param {object} props 由注册项 `inject` 提供。
     * @returns {any} React 元素。
     */
    function PageBody(props) {
      const ctx = props.ctx
      const t = props.t
      const isEnabled = props.isEnabled
      const centralRef = props.centralRef

      // 厂商切换：主界面按厂商收窄，默认「总览」（全部）。只影响本页渲染，不写入宿主配置。
      const vendorTabPair = react.useState('all')
      const vendorTab = vendorTabPair[0]
      const setVendorTab = vendorTabPair[1]
      // 累赘设置折叠：默认收起，点「更多设置」再展开（条件渲染，收起时不留 DOM）。
      const morePair = react.useState(false)
      const moreOpen = morePair[0]
      const setMoreOpen = morePair[1]

      // 界面风格：MIUIX（默认，用户偏好）或通用。只影响本页，存 localStorage。
      const stylePair = react.useState(readStyle())
      const style = stylePair[0] === STYLE_GENERIC ? STYLE_GENERIC : STYLE_MIUIX
      const setStyle = stylePair[1]
      const theme = themeOf(style)

      // 页面开关：本地覆盖优先于配置默认值（`centralPage`）。配置只读、开关可点，
      // 所以清掉覆盖（存储为 null）时回落到配置。
      const overridePair = react.useState(readCentralOverride())
      const override = overridePair[0]
      const setOverride = overridePair[1]
      const configured = isEnabled() === true
      const centralOn = override === null ? configured : override === true
      const toggleCentral = function () {
        const next = !centralOn
        const stored = next === configured ? null : next
        writeCentralOverride(stored)
        setOverride(stored)
      }

      const initial = {
        loading: true,
        providers: [],
        // `listProviders()` 是否真的成功过。`providers: []` 有两种含义——「一个路由都没注册」
        // 与「这次读取失败」——而区域行的「已启用 / 未启用」判据依赖它，不能混。
        providersKnown: false,
        configurable: [],
        namespaces: [],
        errors: [],
        discovery: {},
        // `remote` 服务本身。mini-React 没有 `useRef`（生产 React 有，但测试用的替身
        // 只实现了 useState/useReducer/useEffect），所以放进 state 里带着走；
        // 勾选保存时需要它，而它只在取数 effect 里才拿得到。
        remote: null,
      }
      const pair = react.useState(initial)
      const state = pair[0]
      const setState = pair[1]
      const bumpPair = react.useReducer(function (count) { return count + 1 }, 0)
      const bump = bumpPair[1]
      // 刷新令牌：变化即重跑取数 effect（`deps` 里带上它）。
      const tokenPair = react.useState(0)
      const token = tokenPair[0]
      const setToken = tokenPair[1]

      // All Auto 勾选：本地覆盖（`null` = 以宿主视图为准），加上保存中的状态与错误。
      // 保存成功就保留本地值（宿主那边也已经落盘，两者一致）；失败则回落到视图值并显示原因。
      const excludePair = react.useState(null)
      const excludeLocal = excludePair[0]
      const setExcludeLocal = excludePair[1]
      // 自定义优先级不再有界面写入口：改版后组内严格按费率升序，手动 ↑↓ 会与
      // 「严格从低到高」直接冲突。宿主侧的 `priority` 仍照旧生效（用户可在别处
      // 配置），本页只读不写，因此这里不再持有本地覆盖状态。
      // 「只轮换反代」开关同理。
      const proxiedOnlyPair = react.useState(null)
      const proxiedOnlyLocal = proxiedOnlyPair[0]
      const setProxiedOnlyLocal = proxiedOnlyPair[1]
      const busyPair = react.useState(false)
      const busy = busyPair[0]
      const setBusy = busyPair[1]

      // 模型总览的视图状态：视图模式、分组折叠、费率区间。
      // 全部只活在本页内存里：它们不改变宿主配置，刷新后回到默认值是可以接受的。
      const overviewViewPair = react.useState('channel')
      const overviewView = overviewViewPair[0]
      const setOverviewView = overviewViewPair[1]
      // 默认全部收起：100 多行摊平了根本翻不动，这是用户明确要求的第一优先级。
      const overviewFoldedPair = react.useState({ [FOLD_ALL]: true })
      const overviewFolded = overviewFoldedPair[0]
      const setOverviewFolded = overviewFoldedPair[1]
      // `null` = 还没拖过，按数据的真实上下界显示（不写死 0 / 8）。
      const costFloorPair = react.useState(null)
      const costFloor = costFloorPair[0]
      const setCostFloor = costFloorPair[1]
      const costCeilPair = react.useState(null)
      const costCeil = costCeilPair[0]
      const setCostCeil = costCeilPair[1]
      const saveErrorPair = react.useState(null)
      const saveError = saveErrorPair[0]
      const setSaveError = saveErrorPair[1]

      const allAutoView = allAutoViewOf(state.namespaces)
      const excludedNow = excludeLocal === null ? excludedOf(allAutoView) : excludeLocal
      const proxiedOnlyNow = proxiedOnlyLocal === null ? proxiedOnlyOf(allAutoView) : proxiedOnlyLocal

      // 写路径需要"跨 await 还能更新"的命名空间快照：`state` 是渲染时的定值，
      // 而冲突重试必须用重读后的新 revision。这个盒子随渲染重建，但一次异步写
      // 自始至终持有同一份引用，describe / mutate 的应答都往里写。
      const fresh = { namespaces: state.namespaces }

      /**
       * 写一个 volatile 字段到 `free-all-auto` 行（整体 `set`）。
       *
       * 为什么整体 `set` 而不是 add/remove 单条：设置服务只认 `{op:'set'|'unset'}` +
       * 路径（`dsh-api-settings-controller`），没有"往数组里加一项"的操作；整体写
       * 正好等价于"这就是我想要的名单"，语义更直白，也天然幂等。
       *
       * 两条真实约束：
       * - `settings.mutate` **不抛错**，失败也是 resolved 的 `{ok:false}`；0.4.1 及以前
       *   这里只要 Promise 解决就当成功，于是"被拒绝/冲突"在界面上显示为保存成功。
       * - 宿主自己也会写这一行（`host/all-auto.js` 把候选池发布进 `candidates`，走的
       *   同一条 `configEditor.edit`），每次发布都让设置文档的 revision 前进，客户端手里
       *   的 revision 因此可能已经过期。冲突码是 `settings/conflict`：重读一次拿新
       *   revision，再重试**一次**；仍冲突才算失败。
       *
       * 失败时 `onOk(null)` 让调用方丢掉本地覆盖、回到宿主视图的值——用户看到的
       * 永远是真实状态，而不是"看起来保存成功了"。
       * @param {string} field 字段名（当前只有 `excludeModels`；`priority` 的界面入口已移除）。
       * @param {any} value 新值。
       * @param {(value: any) => void} onOk 写成功（或失败回落）后的本地状态更新。
       * @returns {void}
       */
      const mutateAllAuto = function (field, value, onOk) {
        const remote = state.remote
        const opening = allAutoViewOf(fresh.namespaces)
        if (remote === undefined || remote === null || opening === undefined || opening === null) {
          // 没有设置视图（行没激活 / 没有 volatile 字段）时无处可写：不假装成功。
          setBusy(false)
          setSaveError(t('noSection'))
          onOk(null)
          return
        }
        setBusy(true)
        setSaveError(null)
        const ops = [{ op: 'set', path: [field], value: value }]
        const done = function (ok, error) {
          setBusy(false)
          if (ok) {
            setSaveError(null)
            onOk(value)
            return
          }
          setSaveError(messageOf(error))
          onOk(null)
        }
        // 写成功的应答里带的是整行新视图，直接采用：下一次写就不再拿旧 revision。
        const adopt = function (view) {
          if (view === null || typeof view !== 'object' || typeof view.ns !== 'string') return
          const kept = fresh.namespaces.filter(function (row) {
            return row === null || typeof row !== 'object' || row.ns !== view.ns
          })
          fresh.namespaces = kept.concat([view])
          setState(function (previous) {
            return Object.assign({}, previous, { namespaces: fresh.namespaces })
          })
        }
        const send = function (view) {
          const revision = view !== null && typeof view === 'object' && typeof view.revision === 'number'
            ? view.revision
            : undefined
          return revision === undefined
            ? remote.settings.mutate(ALL_AUTO_NS, ops)
            : remote.settings.mutate(ALL_AUTO_NS, ops, revision)
        }
        const refresh = async function () {
          const described = unwrapRemote(await remote.settings.describe())
          const namespaces = described !== null && typeof described === 'object' && Array.isArray(described.namespaces)
            ? described.namespaces
            : []
          fresh.namespaces = namespaces
          setState(function (previous) {
            return Object.assign({}, previous, { namespaces: namespaces })
          })
          return allAutoViewOf(namespaces)
        }
        const run = async function () {
          let response = await send(opening)
          if (remoteCodeOf(response) === CONFLICT_CODE) {
            const retryView = await refresh()
            if (retryView === undefined || retryView === null) throw remoteFailure(response)
            response = await send(retryView)
          }
          if (response !== null && typeof response === 'object' && response.ok === false) {
            throw remoteFailure(response)
          }
          adopt(response !== null && typeof response === 'object' && response.ok === true ? response.value : response)
          done(true)
        }
        run().catch(function (error) {
          done(false, error)
        })
      }

      /**
       * 通用的命名空间写入：带 settings/conflict 重读重试一次，成功采纳宿主返回的新视图。
       * 与 mutateAllAuto 同一套栅栏，只是不碰 All Auto 的本地覆盖状态。
       * @param {string} ns 命名空间。
       * @param {Array<{op: string, path: string[], value?: any}>} ops 路径操作。
       * @returns {Promise<{ok: boolean, error?: string, value?: any}>} 写结果（给 ConfigForm 显示）。
       */
      const saveNamespaceOps = async function (ns, ops) {
        const remote = state.remote
        if (remote === undefined || remote === null) return { ok: false, error: t('remoteDown') }
        const viewOf = function (views, target) {
          for (let index = 0; index < views.length; index += 1) {
            const row = views[index]
            if (row !== null && row !== undefined && typeof row === 'object' && row.ns === target) return row
          }
          return undefined
        }
        const adopt = function (view) {
          if (view === null || view === undefined || typeof view !== 'object' || typeof view.ns !== 'string') return
          fresh.namespaces = fresh.namespaces.filter(function (row) {
            return row === null || row === undefined || typeof row !== 'object' || row.ns !== view.ns
          }).concat([view])
          setState(function (previous) {
            return Object.assign({}, previous, { namespaces: fresh.namespaces })
          })
        }
        const send = function (view) {
          const revision = view !== null && view !== undefined && typeof view.revision === 'number' ? view.revision : undefined
          return revision === undefined
            ? remote.settings.mutate(ns, ops)
            : remote.settings.mutate(ns, ops, revision)
        }
        const refresh = async function () {
          const described = unwrapRemote(await remote.settings.describe())
          const namespaces = described !== null && described !== undefined && typeof described === 'object' && Array.isArray(described.namespaces)
            ? described.namespaces
            : []
          fresh.namespaces = namespaces
          setState(function (previous) {
            return Object.assign({}, previous, { namespaces: namespaces })
          })
          return namespaces
        }
        try {
          let response = await send(viewOf(fresh.namespaces, ns))
          if (remoteCodeOf(response) === CONFLICT_CODE) {
            const views = await refresh()
            if (viewOf(views, ns) === undefined) return { ok: false, error: t('cfgSaveFailed') }
            response = await send(viewOf(views, ns))
          }
          if (response !== null && response !== undefined && typeof response === 'object' && response.ok === false) {
            throw remoteFailure(response)
          }
          adopt(response !== null && response !== undefined && typeof response === 'object' && response.ok === true ? response.value : response)
          return { ok: true, value: response }
        } catch (error) {
          return { ok: false, error: messageOf(error) }
        }
      }

      /** 保存「参与 All Auto 轮换」的名单。 */
      const saveExcluded = function (next) {
        mutateAllAuto('excludeModels', next.slice(), function (value) {
          setExcludeLocal(value === null || value === undefined ? null : value.slice())
        })
      }

      /**
       * 一次性把一批 ref 设为选中 / 不选中。
       *
       * 分组开关、跨渠道同款、费率区间都走这一个入口：只有**真正需要变**的 ref
       * 才进 `excludeModels`，所以重复点击、部分已选中的情况都不会把名单写脏。
       * @param {string[]} refs `provider/model` 列表。
       * @param {boolean} selected true = 参与轮换。
       * @returns {void}
       */
      const setRefsSelected = function (refs, selected) {
        if (busy) return
        const list = Array.isArray(refs) ? refs : []
        if (list.length === 0) return
        const previous = excludedNow.slice()
        const index = {}
        for (let at = 0; at < previous.length; at += 1) index[previous[at]] = at
        let changed = false
        let current
        if (selected === true) {
          // 用「先收集要删的集合、再整体过滤」而不是边遍历边 splice：
          // 边删边改下标会让后续 indexOf 的位置全部偏移，重复 ref 还会多删。
          const drop = {}
          for (let at = 0; at < list.length; at += 1) {
            const ref = list[at]
            if (index[ref] === undefined || drop[ref] === true) continue
            drop[ref] = true
            changed = true
          }
          current = []
          for (let at = 0; at < previous.length; at += 1) {
            if (drop[previous[at]] !== true) current.push(previous[at])
          }
        } else {
          const add = {}
          current = previous.slice()
          for (let at = 0; at < list.length; at += 1) {
            const ref = list[at]
            if (ref === '' || index[ref] !== undefined || add[ref] === true) continue
            add[ref] = true
            current.push(ref)
            changed = true
          }
        }
        if (!changed) return
        // 没有实际变化就不落盘：名单写脏会让用户看到「点了但有东西自己变回来」。
        if (current.length === previous.length) {
          let same = true
          for (let at = 0; at < current.length; at += 1) {
            if (current[at] !== previous[at]) { same = false; break }
          }
          if (same) return
        }
        saveExcluded(current)
      }

      /**
       * 折叠 / 展开一个分组；`all` 为 true 时 id 被忽略，整批收起或展开。
       * @param {string} id 分组标识。
       * @param {boolean} folded 目标状态。
       * @param {boolean=} all 是否作用于全部分组。
       * @returns {void}
       */
      const toggleFolded = function (id, folded, all) {
        if (all === true) {
          // 「全部收起」只记一个总开关（`FOLD_ALL`），具体有哪些分组由页面数据决定，
          // 这样新增通道/厂商时不需要在写路径里维护一份 id 清单。
          setOverviewFolded(folded === true ? { [FOLD_ALL]: true } : {})
          return
        }
        const next = Object.assign({}, overviewFolded)
        // 单个分组的状态必须显式落下来，否则「全部收起」之后单独展开一个会失效。
        next[id] = folded === true
        setOverviewFolded(next)
      }

      /**
       * 全选 / 全不选。
       * @param {boolean} select true = 全选（清空名单）。
       * @returns {void}
       */
      const bulkAll = function (select) {
        if (busy) return
        if (select) {
          saveExcluded([])
          return
        }
        const refs = []
        const candidates = candidatesOf(allAutoView)
        for (let index = 0; index < candidates.length; index += 1) {
          const entry = candidates[index]
          if (entry === null || typeof entry !== 'object') continue
          if (typeof entry.ref === 'string' && entry.ref !== '') refs.push(entry.ref)
          else if (typeof entry.provider === 'string' && typeof entry.model === 'string') {
            refs.push(entry.provider + '/' + entry.model)
          }
        }
        saveExcluded(refs)
      }

      react.useEffect(function () {
        if (centralRef === null || centralRef === undefined || typeof centralRef.subscribe !== 'function') return undefined
        try {
          const off = centralRef.subscribe(function () { bump() })
          return typeof off === 'function' ? off : undefined
        } catch (error) {
          console.error('[dsh-free-models] config subscription failed:', error)
          return undefined
        }
      }, [])

      // Remote 注入就绪计数：注入是异步的（cordis 作用域建立/重建），页面可能先
      // 挂载、后拿到 Remote。计数一变就重跑取数 effect，把「读取中…」换成真数据。
      const genPair = react.useState(0)
      const gen = genPair[0]
      const setGen = genPair[1]

      react.useEffect(function () {
        const waiter = function () { setGen(function (count) { return count + 1 }) }
        remoteWaiters.push(waiter)
        // 页面挂载晚于注入回调时补一次：那时 remoteBound 已在，取数 effect 首次
        // 运行就能直接拿到服务，不需要额外触发。
        return function () {
          const at = remoteWaiters.indexOf(waiter)
          if (at >= 0) remoteWaiters.splice(at, 1)
        }
      }, [])

      react.useEffect(function () {
        let alive = true
        const remote = remoteOf(ctx)

        if (remote === undefined) {
          const reason = lastRemoteError === '' ? '' : '（' + lastRemoteError + '）'
          setState(function (previous) {
            return Object.assign({}, previous, { loading: false, errors: [['remote', t('remoteDown') + reason]] })
          })
          return function () { alive = false }
        }

        const run = async function () {
          const errors = []
          let providers = []
          let providersKnown = false
          let configurable = []
          let namespaces = []

          try {
            providers = unwrapRemote(await remote.llm.listProviders())
            providersKnown = Array.isArray(providers)
          } catch (error) {
            errors.push(['listProviders()', messageOf(error)])
          }
          try {
            configurable = unwrapRemote(await remote.llm.listConfigurableProviders())
          } catch (error) {
            errors.push(['listConfigurableProviders()', messageOf(error)])
          }
          try {
            const described = unwrapRemote(await remote.settings.describe())
            namespaces = described !== null && typeof described === 'object' && Array.isArray(described.namespaces) ? described.namespaces : []
          } catch (error) {
            errors.push(['settings.describe()', messageOf(error)])
          }

          if (!alive) return
          setState(function (previous) {
            return Object.assign({}, previous, {
              loading: false,
              providers: Array.isArray(providers) ? providers : [],
              providersKnown: providersKnown,
              configurable: Array.isArray(configurable) ? configurable : [],
              namespaces: namespaces,
              errors: errors,
              remote: remote,
            })
          })

          // 逐个厂商探测模型清单：串行、独立失败，任何一个失败只影响自己的卡片。
          for (let index = 0; index < VENDORS.length; index += 1) {
            const vendor = VENDORS[index]
            const resolved = resolveVendor(vendor, configurable, namespaces)
            const note = function (payload) {
              if (!alive) return
              setState(function (previous) {
                const next = Object.assign({}, previous.discovery)
                next[vendor.key] = payload
                return Object.assign({}, previous, { discovery: next })
              })
            }
            if (typeof resolved.ns !== 'string' || resolved.ns === '') {
              note({ reason: t('notServed') })
              continue
            }
            try {
              const models = unwrapRemote(await remote.llm.discoverModels(resolved.ns, { provider: resolved.providerId }))
              note({ models: Array.isArray(models) ? models : [] })
            } catch (error) {
              const message = messageOf(error)
              const noDiscovery = message.indexOf('NO_DISCOVERY') >= 0
                || message.toLowerCase().indexOf('no model discovery') >= 0
                || message.includes('未注册')
              note({ reason: noDiscovery ? t('noDiscovery') : t('loadFailed') + '：' + message })
            }
          }
        }

        run().catch(function (error) {
          console.error('[dsh-free-models] overview load failed:', error)
          if (!alive) return
          setState(function (previous) {
            return Object.assign({}, previous, { loading: false, errors: [['overview', messageOf(error)]] })
          })
        })

        return function () { alive = false }
      }, [token, gen])

      // 统一入口开关 + 风格切换：MIUIX 下收进「入口设置」分组，两行 list-item。
      const toggleEl = h('div', {
        key: 'central',
        style: { borderTop: theme.mode === STYLE_MIUIX ? '1px solid var(--dsw-alias-border-l3, #8882)' : 'none' },
      },
      h(ListItem, {
        theme: theme,
        slotKey: 'central-toggle',
        icon: 'S',
        title: t('centralToggle'),
        subtitle: t('centralToggleHint'),
        value: centralOn === true ? t('valueOn') : t('valueOff'),
        control: h(MiuixSwitch, {
          slotKey: 'central-switch',
          id: CENTRAL_INPUT_ID,
          label: t('centralToggle'),
          checked: centralOn === true,
          onChange: toggleCentral,
        }),
      }),
      // 只有本机覆盖真的存在时才提示，并说清配置里的默认值是哪一个。
      override === null ? null : h('p', {
        key: 'override',
        style: { margin: '2px 14px 8px', fontSize: '11px', lineHeight: '17px', color: muted },
      }, t('localOverride').replace('{0}', configured === true ? t('valueOn') : t('valueOff'))))

      // 风格切换：分段按钮（MIUIX 的分段控件语言），与集中开关一样是本页级设置，
      // 两种状态都可见。用 button 而非 checkbox，避免和「集中显示」开关的语义混在一起。
      const segmentButton = function (id, label, active, onClick) {
        return h('button', {
          key: id,
          id: id,
          type: 'button',
          'aria-pressed': active,
          onClick: onClick,
          style: {
            font: 'inherit',
            fontSize: '11px',
            lineHeight: '20px',
            cursor: active ? 'default' : 'pointer',
            border: 0,
            padding: '0 12px',
            background: active ? 'var(--dsw-alias-brand-primary, #3d7eff)' : 'transparent',
            color: active ? 'var(--dsw-alias-label-primary-inverted, #fff)' : 'var(--dsw-alias-label-secondary, inherit)',
          },
        }, label)
      }
      const styleSegment = function (mode, label) {
        return segmentButton('style-switch:' + mode, label, style === mode, function () {
          writeStyle(mode)
          setStyle(mode)
        })
      }
      const styleBlock = h('div', { key: 'style', 'data-style-switch': 'dsh-free-models' },
        h(ListItem, {
          theme: theme,
          slotKey: 'style',
          icon: 'M',
          title: t('styleLabel'),
          subtitle: t('styleHint'),
          last: true,
          value: style === STYLE_MIUIX ? t('styleMiuix') : t('styleGeneric'),
          control: h('span', {
            style: {
              display: 'inline-flex',
              border: '1px solid var(--dsw-alias-border-l3, #8883)',
              borderRadius: '11px',
              overflow: 'hidden',
            },
          }, styleSegment(STYLE_MIUIX, t('styleMiuix')), styleSegment(STYLE_GENERIC, t('styleGeneric'))),
        }))

      // 「入口设置」分组：统一入口开关 + 风格切换，MIUIX 下是一个圆角卡片。
      const entryGroup = h(
        'section',
        sectionProps(theme, 'panel-entry-settings'),
        h(GroupTitle, { theme: theme, title: t('singleEntryTitle') }),
        toggleEl,
        styleBlock,
      )

      const moreToggle = h('button', {
        key: 'more-toggle',
        id: 'more-settings-toggle',
        type: 'button',
        'aria-pressed': moreOpen === true,
        onClick: function () { setMoreOpen(!moreOpen) },
        style: Object.assign({}, theme.button, {
          width: '100%',
          cursor: 'pointer',
          textAlign: 'left',
          marginTop: '8px',
        }),
      }, (moreOpen === true ? t('moreSettingsClose') : t('moreSettingsOpen')) + (moreOpen === true ? ' ▾' : ' ▸'))

      if (centralOn !== true) {
        // 集中显示关掉时仍保留入口开关（P8/P11）：它本来就在「入口设置」里，
        // 关集中显示时把它直接呈现（不折叠），否则用户没法把页面开回来。
        return h('div', { key: 'off', style: theme.page },
            entryGroup,
          h('p', { key: 'offText', style: { fontSize: '12px', color: muted, margin: '8px 2px' } }, t('disabled')))
      }

      // 读取失败时传 null，让「区域在线」显示为「无法判断」而不是误报「未启用」。
      const knownProviders = state.providersKnown === true ? state.providers : null
      const cards = VENDORS.map(function (vendor) {
        const resolved = resolveVendor(vendor, state.configurable, state.namespaces)
        let view
        for (let index = 0; index < state.namespaces.length; index += 1) {
          const candidate = state.namespaces[index]
          if (candidate !== null && typeof candidate === 'object' && candidate.ns === resolved.ns) {
            view = candidate
            break
          }
        }
        return h(VendorCard, {
          key: vendor.key,
          vendor: vendor,
          t: t,
          theme: theme,
          registered: isRegistered(vendor, resolved.providerId, knownProviders),
          view: view,
          discovery: state.discovery[vendor.key],
          regions: regionRowsOf(vendor, knownProviders),
          remote: state.remote,
          onSave: saveNamespaceOps,
          busy: busy,
        })
      })

      // All Auto 卡片：上面是「路由是否注册 / 几个通道在线」两个事实，下面是宿主发布
      // 的候选池清单（可逐个勾选）。清单为空时显示「还没有候选数据」，而不是假装
      // 「所有模型都参与了」——池子要等第一次真实请求才会建起来。
      const allAutoCard = h(AllAutoCard, {
        key: 'all-auto',
        t: t,
        theme: theme,
        registered: isRegistered({ key: 'all-auto', title: 'All Auto' }, 'all-auto', knownProviders),
        online: onlineChannelCount(knownProviders),
        total: declaredChannelCount(),
        candidates: candidatesOf(allAutoView),
        excluded: excludedNow,
        onBulk: bulkAll,
        proxiedOnly: proxiedOnlyNow,
        onProxiedOnly: function (next) {
          mutateAllAuto('proxiedOnly', next === true, function (value) {
            setProxiedOnlyLocal(value === null || value === undefined ? null : value === true)
          })
        },
        busy: busy,
        saveError: saveError === undefined || saveError === null ? undefined : saveError,
      })

      // 模型总览：以宿主发布的候选快照为主来源（它覆盖全部真实通道、并且带倍率），
      // 发现结果只用来补漏。三套视图、分组开关、费率区间都在 ModelOverview 里。
      const overviewRows = modelRowsOf({
        vendors: VENDORS,
        resolveVendor: resolveVendor,
        configurable: state.configurable,
        namespaces: state.namespaces,
        discovery: state.discovery,
        candidates: candidatesOf(allAutoView),
        excluded: excludedNow,
      })
      const modelOverview = h(
        'section',
        sectionProps(theme, 'panel-model-overview'),
        h(SectionHeader, { theme: theme, title: t('modelTableTitle'), tag: 'models' }),
        h(ModelOverview, {
          key: 'overview',
          t: t,
          theme: theme,
          rows: overviewRows,
          busy: busy,
          view: overviewView,
          onView: setOverviewView,
          onRefs: setRefsSelected,
          collapsed: overviewFolded,
          onCollapse: toggleFolded,
          costFloor: costFloor === null ? undefined : costFloor,
          costCeil: costCeil === null ? undefined : costCeil,
          onCostFloor: setCostFloor,
          onCostCeil: setCostCeil,
        }),
        h(SectionNote, { theme: theme }, t('modelTableHint')),
      )

      // Qoder 面板：Qoder 自带的设置卡片装在 `settings.plugin.item` 槽位，而本机这版
      // DSH 没有渲染那个槽位的包，所以它自己的界面**永远不出现**。这里直接调它挂在
      // 宿主 webServer 上的路由，把「激活状态 / 区域凭据 / 浏览器登录 / 签到 / 模型清单」
      // 搬进本页——这是用户第一次真正能用 Qoder 的设置。
      const qoderPanel = h(QoderPanel, { key: 'qoder', t: t, theme: theme })

      // 本地额度记账面板：清掉本机 429/403 记账，下一次请求重新问上游。
      // 清完要让页面重取一次候选池（配额状态会改变宿主的候选排序）。
      const quotaPanel = h(QuotaPanel, {
        key: 'quota',
        t: t,
        theme: theme,
        onChanged: function () {
          setToken(function (previous) { return previous + 1 })
        },
      })

      const errors = Array.isArray(state.errors) ? state.errors : []
      // 厂商切换分段按钮：一个「总览」+ 五个厂商，选中项用品牌色（复用 styleSegment 的分段语言）。
      const vendorTabs = [{ key: 'all', title: t('vendorTabAll') }].concat(VENDORS)
      const vendorSwitch = h(
        'div',
        { key: 'vendor-switch', style: { margin: '2px 0 10px' } },
        h(GroupTitle, { theme: theme, title: t('vendorSwitchTitle') }),
        h('div', {
          key: 'subtitle',
          style: { margin: '-4px 2px 8px', fontSize: '11px', lineHeight: '16px', color: muted },
        }, t('vendorSwitchHint')),
        h('div', {
          key: 'segments',
          'data-vendor-switch': 'dsh-free-models',
          style: {
            display: 'inline-flex',
            flexWrap: 'wrap',
            border: '1px solid var(--dsw-alias-border-l3, #8883)',
            borderRadius: '11px',
            overflow: 'hidden',
          },
        }, vendorTabs.map(function (option) {
          return segmentButton('vendor-tab:' + option.key, option.title, vendorTab === option.key, function () {
            setVendorTab(option.key)
          })
        })),
      )

      const errorBox = errors.length === 0 ? null : h('ul', {
        style: {
          margin: '10px 0 0 0',
          padding: '8px 10px 8px 26px',
          listStyle: 'disc',
          fontSize: '11px',
          lineHeight: '17px',
          color: 'var(--dsw-alias-state-error-primary, #c62828)',
          background: 'var(--dsw-alias-bg-layer-2, transparent)',
          borderRadius: '8px',
        },
      }, errors.map(function (entry) {
        return h('li', { key: String(entry[0]) }, String(entry[0]) + ' — ' + String(entry[1]))
      }))

      // 页面头：MIUIX 大标题 + 版本徽标 + 刷新，风格跟随 theme.pageTitle/badge。
      const head = h(
        'div',
        { key: 'head', style: { display: 'flex', alignItems: 'center', gap: '10px', margin: '2px 0 6px' } },
        h('h2', { key: 'title', style: theme.pageTitle }, t('title')),
        h('span', {
          key: 'version',
          title: 'dsh-free-models version',
          style: theme.badge,
        }, 'v' + VERSION),
        state.loading === true
          ? h('span', { key: 'loading', style: { fontSize: '11px', color: muted } }, t('loading'))
          : h('button', {
            key: 'refresh',
            type: 'button',
            style: actionButtonStyle(false, theme),
            onClick: function () {
              setState(function (previous) {
                return Object.assign({}, previous, { loading: true, errors: [], discovery: {} })
              })
              setToken(function (previous) { return previous + 1 })
            },
          }, t('refresh')),
      )

      // 「关于」分组：页面最下方，列出本插件依赖/参考的开源项目与许可。
      // 链接用普通 <a>：宿主 WebView 里可点开；target=_blank 不拦截。
      // 链接与许可证只采用 THIRD_PARTY_NOTICES.md 里有据可查的地址；查不到仓库的
      // 用 npm 主页，并在副标题注明来源类型，绝不编造 GitHub 地址。
      const aboutLinks = [
        { name: 'DeepSeek Harness (DSH)', license: 'MIT', url: 'https://github.com/deepseek-ai/deepseek-harness' },
        { name: 'MIUIX (compose-miuix-ui)', license: 'Apache-2.0', url: 'https://github.com/compose-miuix-ui/miuix' },
        { name: 'dsh-opencode-bridge', license: 'MIT · 源码随本包分发', url: 'https://github.com/Vikrant-Aleph/dsh-opencode-bridge' },
        { name: 'dsh-connect-workbuddy', license: 'MIT · 源码随本包分发', url: 'https://github.com/dingminhua/dsh-connect-workbuddy' },
        { name: '@yeeeck/dsh-connect-qoder', license: 'MIT · 源码随本包分发', url: 'https://github.com/YeEeck/dsh-connect-qoder' },
        { name: 'dsh-cursor-subscription', license: 'MIT · 源码随本包分发', url: 'https://github.com/orrinzeng/dsh-cursor-subscription' },
        { name: 'dsh-llm-kilo-gateway', license: 'MIT · 源码随本包分发', url: 'https://github.com/aqiu817/dsh-llm-kilo-gateway' },
      ]
      const aboutGroup = h(
        'section',
        sectionProps(theme, 'panel-about'),
        h(GroupTitle, { theme: theme, title: t('aboutTitle') }),
        h(SectionNote, { theme: theme }, t('aboutHint')),
        aboutLinks.map(function (item, index) {
          return h(ListItem, {
            key: 'about-' + String(index),
            slotKey: 'about-' + String(index),
            theme: theme,
            icon: '↗',
            title: item.name,
            subtitle: item.license,
            last: index === aboutLinks.length - 1,
            value: h('a', {
              href: item.url,
              target: '_blank',
              rel: 'noopener noreferrer',
              style: {
                color: 'var(--dsw-alias-brand-primary, #3d7eff)',
                textDecoration: 'none',
                fontSize: '11px',
              },
            }, 'GitHub'),
          })
        }),
      )

      // 「其它设置入口」分组：DSH 侧栏由各插件自行注册，本插件无法隐藏/移动别的入口；
      // 这里用一条 MIUIX list-item 如实说明，并给出其它插件入口的落点。
      const singleEntryGroup = h(
        'section',
        sectionProps(theme, 'panel-single-entry'),
        h(ListItem, {
          theme: theme,
          slotKey: 'single-entry-hint',
          icon: 'i',
          title: t('singleEntryTitle'),
          subtitle: t('singleEntryHint'),
          last: true,
        }),
      )

      // 「更多设置」分组：入口开关、风格切换、限额重置等累赘项。默认收起，
      // 让主界面只留常用功能；展开后仍在本页，不跳页、不新增 section 入口。
      const moreGroup = moreOpen === true
        ? h(
          'section',
          sectionProps(theme, 'panel-more-settings'),
          h(GroupTitle, { theme: theme, title: t('moreSettingsTitle') }),
          h(SectionNote, { theme: theme }, t('moreSettingsHint')),
          entryGroup,
          h(LimitResetPanel, {
            key: 'limit-reset',
            t: t,
            ctx: props.ctx,
            theme: theme,
            onChanged: function () {
              setToken(function (previous) { return previous + 1 })
            },
          }),
          // 下面是细分面板，给只想单独清某一项的用户保留。
          h(OpenCodeResetPanel, { key: 'opencode-reset', t: t, ctx: props.ctx, theme: theme }),
          quotaPanel,
          singleEntryGroup,
        )
        : null

      // 主界面：模型总览 + All Auto 常驻（模型切换始终可用）；账号/Qoder 面板按厂商切换。
      // 「总览」显示全部，单个厂商只显示匹配的账号面板，累赘项收进「更多设置」。
      const accountPanels = vendorTab === 'all'
        ? [
          h(AccountPanel, { key: 'account-workbuddy', t: t, ctx: props.ctx, vendor: 'workbuddy', theme: theme }),
          h(AccountPanel, { key: 'account-cursor', t: t, ctx: props.ctx, vendor: 'cursor', theme: theme }),
          qoderPanel,
        ]
        : vendorTab === 'workbuddy'
          ? [h(AccountPanel, { key: 'account-workbuddy', t: t, ctx: props.ctx, vendor: 'workbuddy', theme: theme })]
          : vendorTab === 'cursor'
            ? [h(AccountPanel, { key: 'account-cursor', t: t, ctx: props.ctx, vendor: 'cursor', theme: theme })]
            : vendorTab === 'qoder'
              ? [qoderPanel]
              : []
      const vendorCard = vendorTab === 'all' ? null : cards.find(function (card) {
        return card !== null && card !== undefined && card.props !== undefined
          && card.props.vendor !== undefined && card.props.vendor.key === vendorTab
      }) ?? null

      return h(
        'div',
        { style: theme.page, 'data-single-entry': 'dsh-free-models' },
        head,
        vendorSwitch,
        // 统一的厂商/功能分区：每一块都是同一套「标题 → 状态 → 动作 → 说明」卡片。
        modelOverview,
        accountPanels,
        allAutoCard,
        vendorCard === null ? null : h('div', { key: 'cards' }, vendorCard),
        moreToggle,
        moreGroup,
        aboutGroup,
        errorBox === null ? null : h('div', { key: 'errors' }, errorBox),
      )
    }

    /**
     * 注册到 settings.section 的组件：把整个 PageBody 放进 ErrorBoundary。
     * 这样 PageBody（及其子树）任何渲染期异常都被本地兜底卡片吞掉，不再让框架的
     * list 槽位以 abdicate: true 退让本条注册（那会导致导航项在、右侧空白）。
     */
    function Page(props) {
      return h(SettingsPageErrorBoundary, props)
    }

    return {
      // `slots` 与用到的 Remote 服务是硬依赖：DSH 宿主已提供这些服务，声明后
      // cordis 才允许跨隔离作用域读取 remote.<ns> 命名空间服务的属性。
      inject: ['slots', 'remote', 'remote.credentials', 'remote.settings', 'remote.llm'],
      /**
       * 安装集中设置页。
       * @param {any} ctx 客户端上下文。
       * @param {any} config 本包行的同步配置（volatile 字段是引用单元）。
       */
      apply: function (ctx, config) {
        try {
          const centralRef = config !== null && typeof config === 'object' ? config.centralPage : undefined
          const isEnabled = function () {
            try {
              if (centralRef !== null && centralRef !== undefined && typeof centralRef.get === 'function') {
                return centralRef.get() !== false
              }
            } catch (error) {
              console.error('[dsh-free-models] config read failed:', error)
            }
            return true
          }

          let t = function (key) { return zh[key] !== undefined ? zh[key] : key }
          try {
            if (ctx.locale !== null && ctx.locale !== undefined && typeof ctx.locale.register === 'function') {
              let dispose
              try {
                dispose = ctx.locale.register(NS, { zh: zh, en: en })
              } catch (primaryError) {
                try {
                  const offZh = ctx.locale.register(NS, 'zh', zh)
                  const offEn = ctx.locale.register(NS, 'en', en)
                  dispose = function () {
                    if (typeof offZh === 'function') offZh()
                    if (typeof offEn === 'function') offEn()
                  }
                } catch (secondaryError) {
                  console.error('[dsh-free-models] locale registration failed:', secondaryError)
                }
              }
              if (typeof dispose === 'function' && typeof ctx.effect === 'function') {
                ctx.effect(function () { return dispose })
              }
            }
            if (ctx.locale !== null && ctx.locale !== undefined && typeof ctx.locale.bind === 'function') {
              const bound = ctx.locale.bind(NS)
              if (typeof bound === 'function') t = bound
            }
          } catch (error) {
            console.error('[dsh-free-models] locale setup failed:', error)
          }

          // Remote 服务走**局部注入**（不是模块级 inject）：拿到就正常取数，
          // 拿不到页面仍能渲染"为什么不可用"。
          bindRemote(ctx)
          bindConnection(ctx)

          ctx.slots.inject('settings.section', function () {
            return ctx.slots.register(
              {
                name: 'settings.section',
                id: SECTION_ID,
                order: SECTION_ORDER,
                label: function () { return t('title') },
                locale: NS,
                // 不要声明 children：子槽位只能由声明它的注册项渲染。
                inject: function () {
                  return { ctx: ctx, t: t, isEnabled: isEnabled, centralRef: centralRef }
                },
              },
              Page,
            )
          })

          // 「只留一个页面」：本插件已把免费模型各厂商（Kilo / OpenCode /
          // WorkBuddy / Qoder / Cursor）的登录、签到、配置与模型清单全部内联到本页，
          // 因此把那些插件各自注册的设置页入口从侧栏收敛掉，避免同一个东西出现一堆页。
          //
          // DSH 没有官方的 unregister/hide API（SlotCore 只有 register/entries），
          // 但 `entries(key)` 直接返回内部可变数组，splice 可生效。这属于未文档化的
          // 内部状态操作：宿主升级若改为返回冻结副本，这里会静默失效（try/catch 吞掉），
          // 本插件自身功能不受影响。
          //
          // 只隐藏「被本页聚合的那 5 个免费模型厂商」各自注册的设置页条目，
          // 其余页面（含 DSH 核心页 account/general/models/plugins/agent-presets，
          // 以及 wechat / market / qianfan-usage 等无关插件）一律不动。
          // 用黑名单而非白名单：即使宿主新增别的页面也不会被误伤。
          const HIDDEN_SECTIONS = new Set([
            'opencode-bridge', 'dsh-connect-workbuddy', 'cursor-subscription',
            'llm-qoder', 'qoder', 'kilo-gateway', 'dsh-llm-kilo-gateway',
          ])
          const pruneSections = function () {
            try {
              const entries = ctx.slots.entries('settings.section')
              if (!Array.isArray(entries) || Object.isFrozen(entries)) return
              for (let i = entries.length - 1; i >= 0; i -= 1) {
                const id = entries[i] !== null && entries[i] !== undefined && entries[i].options !== undefined
                  ? entries[i].options.id
                  : undefined
                if (typeof id === 'string' && HIDDEN_SECTIONS.has(id)) entries.splice(i, 1)
              }
              // 不显式 bump version：任何厂商页 register 都会 markDirty，并在
              // 同一批 microtask flush 里先跑本回调、再让侧栏按新 version 重算，
              // 渲染时读到的已是 splice 后的数组。这里 register 自己的 SECTION_ID
              // 也带了一次 bump，覆盖"插件加载时侧栏已渲染"的边缘情况。
              // 用 ctx.slots.register 做 kick 反而依赖活跃 fiber，在 subscribe
              // 回调里不可靠，故不做。
            } catch (error) {
              console.error('[dsh-free-models] settings section prune failed:', error)
            }
          }
          try {
            if (typeof ctx.slots.subscribe === 'function') {
              // 其他插件后注册时重新裁剪。flush 是 queueMicrotask 批量调度的。
              const offPrune = ctx.slots.subscribe('settings.section', pruneSections)
              if (typeof ctx.effect === 'function') ctx.effect(function () { return offPrune })
            }
            pruneSections()
          } catch (error) {
            console.error('[dsh-free-models] settings section prune setup failed:', error)
          }
        } catch (error) {
          console.error('[dsh-free-models] settings section registration failed:', error)
        }
      },
    }
  }

  // ---------------------------------------------------------------------------
  // 注册
  //
  // 两道保险，都是被线上真实故障逼出来的（`loaded without registering
  // "dsh-free-models" via __ModuleLoader__.load`）：
  //
  // 1. `__ModuleLoader__` 不一定在模块执行的那一刻就挂好。以前这里直接 `return`，
  //    于是模块「加载了但没注册」，宿主只能报上面那句——而真正的原因（加载器还没
  //    就位）被吞掉了。现在改成短暂重试（50ms × 20 ≈ 1 秒），并依次看
  //    window / globalThis / self。
  // 2. `factory(require)` 内部任何异常都不该让注册失败：包一层 `safeFactory`，
  //    出错时返回一个「把错误原文显示在设置页」的兜底插件。用户至少看得到原因，
  //    而不是页面静默消失。
  // ---------------------------------------------------------------------------

  const LOADER_RETRY_MS = 50
  const LOADER_MAX_ATTEMPTS = 20

  /** 加载器可能挂在 window / globalThis / self 上（不同宿主版本不一致）。 */
  function loaderScope() {
    if (typeof window !== 'undefined' && window !== null) return window
    if (typeof globalThis !== 'undefined' && globalThis !== null) return globalThis
    if (typeof self !== 'undefined' && self !== null) return self
    return undefined
  }

  /** 拿可用的加载器；没有就返回 undefined（由调用方决定重试还是放弃）。 */
  function obtainLoader() {
    const scope = loaderScope()
    const candidate = scope === undefined ? undefined : scope.__ModuleLoader__
    if (candidate !== null && candidate !== undefined && typeof candidate.load === 'function') return candidate
    return undefined
  }

  /**
   * 兜底插件：初始化失败时把错误原文渲染到设置页。
   *
   * 文案优先走 locale（`ctx.locale.bind`），拿不到就用中文字面量——因为 locale
   * 本身可能就是抛错的那一环，不能反过来依赖它。
   * @param {(id: string) => any} require 浏览器模块表的 require。
   * @param {any} error 初始化时抛出的原始错误。
   * @returns {{inject: string[], apply: (ctx: any, config: any) => void}} 插件对象。
   */
  function fallbackPlugin(require, error) {
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
    let react = undefined
    try {
      react = require('react')
    } catch (reactError) {
      console.error('[dsh-free-models] fallback renderer unavailable:', reactError)
    }
    return {
      inject: ['slots'],
      apply: function (ctx) {
        try {
          let t = function (key) { return zh[key] !== undefined ? zh[key] : key }
          try {
            if (ctx.locale !== null && ctx.locale !== undefined && typeof ctx.locale.bind === 'function') {
              const bound = ctx.locale.bind(NS)
              if (typeof bound === 'function') t = bound
            }
          } catch (localeError) {
            console.error('[dsh-free-models] fallback locale bind failed:', localeError)
          }
          const title = t('initFailedTitle')
          ctx.slots.inject('settings.section', function () {
            return ctx.slots.register(
              {
                name: 'settings.section',
                id: SECTION_ID,
                order: SECTION_ORDER,
                label: function () { return title },
                locale: NS,
              },
              function CrashCard() {
                if (react === undefined) return null
                const h = react.createElement
                return h(
                  'div',
                  { style: { margin: '8px 0 0 0', fontSize: '12px', lineHeight: '18px' } },
                  h('strong', { style: { color: 'var(--dsw-alias-state-error-primary, #c0392b)' } }, title),
                  h(
                    'p',
                    { style: { margin: '4px 0 0 0', color: 'var(--dsw-alias-label-secondary, inherit)' } },
                    t('initFailedHint'),
                  ),
                  h(
                    'pre',
                    {
                      style: {
                        margin: '6px 0 0 0',
                        padding: '8px',
                        borderRadius: '6px',
                        background: 'var(--dsw-alias-bg-layer-2, #0002)',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        fontSize: '11px',
                      },
                    },
                    detail,
                  ),
                )
              },
            )
          })
        } catch (secondary) {
          console.error('[dsh-free-models] fallback section registration failed:', secondary)
        }
      },
    }
  }

  /** `factory` 的失败安全包装：出错也返回一个合法插件，注册照样完成。 */
  function safeFactory(require) {
    try {
      return factory(require)
    } catch (error) {
      console.error('[dsh-free-models] init failed:', error)
      return fallbackPlugin(require, error)
    }
  }

  /** 等加载器就位再注册；等不到就明确报错（不再静默 return）。 */
  function registerWhenReady(attempt) {
    const loader = obtainLoader()
    if (loader === undefined) {
      if (attempt < LOADER_MAX_ATTEMPTS && typeof setTimeout === 'function') {
        setTimeout(function () { registerWhenReady(attempt + 1) }, LOADER_RETRY_MS)
        return
      }
      console.error('[dsh-free-models] window.__ModuleLoader__ is unavailable; the settings page was not registered')
      return
    }
    try {
      loader.load({ id: MODULE_ID, factory: safeFactory })
    } catch (error) {
      const text = String(error !== null && error !== undefined && error.message !== undefined
        ? error.message
        : error)
      // 重复注册**不是失败**：说明同一页面里这份模块被第二次求值（换 rev 重载、
      // 「重试本页同步」、bundle 预热）。此时注册已经完成过，宿主不会再抱怨
      // `loaded without registering`；把它当成功，别让第二次载入看起来像崩了。
      if (/duplicate|already|注册|registered/i.test(text)) {
        console.info('[dsh-free-models] client bundle already registered; ignoring duplicate load')
        return
      }
      console.error('[dsh-free-models] client bundle registration failed:', error)
    }
  }

  registerWhenReady(0)
})()