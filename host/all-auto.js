/**
 * **All Auto**：一个虚拟 provider（`all-auto`），把各免费通道的模型汇成一个可选项。
 *
 * 用户在「设置 → 模型」或对话框的模型选择器里选 **All Auto** 之后：
 *
 * - 每次请求按**费用比率从低到高**挑一个候选去撞（便宜的先用）；
 * - 该候选额度用尽 / 被 429 限流 / 通道故障时，**同一次请求内**立刻换下一个候选，
 *   最多把所有候选撞一遍（`maxAttempts` 可收窄）；
 * - 新请求默认从上次的**下一个**候选开始，于是多个免费模型被轮流使用，
 *   而不是每次都撞同一个直到它挂掉（`rotate: false` 可关掉，变成"永远先撞最便宜的"）。
 *
 * ## 为什么是一个适配器，而不是一条 `llm/stream` 瀑布
 *
 * 已有的 `host/free-fallback.js` 是**瀑布监听器**：它只在「原通道报额度/限流且还没
 * 吐内容」时改投下一条通道，且它的目标表是**静态配置**（`targets`）。它能救急，
 * 但有两个它做不到、而本功能必须做到的事：
 *
 * 1. **候选是动态的**。五家通道的模型清单随时在变（Kilo 每天拉一次目录、Cursor 按
 *    账号下发、WorkBuddy 按积分倍率），静态列表写不出来，必须在调用时问一遍宿主。
 * 2. **候选要能表达"一个模型"以外的含义**。用户在模型选择器里只能选
 *    `provider + model`，所以"在所有免费模型之间轮换"必须是一个**具体的模型项**——
 *    这只能由适配器的 `listModels()` 提供（`buildModelCatalog()` 会把它列进目录，
 *    见 `@deepseek-ai/dsh-api-session-controller/src/catalog.ts:24-29`）。
 *
 * 兜底路由继续保留：它工作在"某个具体通道"这一层，和 All Auto 不冲突
 * （All Auto 撞上额度时自己就换人了；瀑布那一层若也命中，只是提前一步换到
 * 同为免费的通道，结果一致）。
 *
 * ## 边界（刻意不做的事）
 *
 * - **不碰请求内容**：转发的就是原样的 `GenerateOptions`，只改 `provider`/`model`。
 * - **不动登录态、不换 IP、不轮换身份**：候选池里全部是本机已登录/已配置的通道。
 * - **不跨账号**：候选来自各通道自己注册的 provider，账号池由各通道自己管。
 * - **已经吐出内容就绝不换模型**：半截答案换人会重复调用工具、重复计费；
 *   所以只有"还没吐出任何内容"的失败才轮换（见 `attempt()`）。
 *
 * @module dsh-free-models/host/all-auto
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'

import {
  DISPLAY_NAME,
  MODEL,
  PROVIDER,
  VENDOR_ORDER,
  buildCandidates,
  filterCandidates,
  refOf,
  startIndex,
} from './all-auto-catalog.js'
import { registerQuotaRoutes } from './quota-reset.js'

/** 图行名：与 `cordis.patch.yml` 里这一行的 `name` 保持一致。 */
export const name = 'dsh-free-models-all-auto'

/** 候选池缓存时长：五家通道的模型清单变化很慢，没必要每次请求都问一遍。 */
const DEFAULT_REFRESH_MS = 600000

/**
 * All Auto 对外声明的上下文容量（token）。
 *
 * 为什么必须有：`dsh-compaction-basic` 在切换模型时会调用
 * `llm.resolveModelInfo()`，只要返回的信息里没有 `context`，就直接抛
 * `no context capacity for all-auto/all-auto` 并阻止切换
 * （`dsh-compaction-basic/src/index.ts:348-353`）。候选池为空或元数据拿不到时
 * 这里提供兜底，和 qoder 的默认上下文窗口保持一致（200000）。
 */
const DEFAULT_CONTEXT_WINDOW = 200000

/**
 * 本行在 profile patch 里的 id。
 *
 * 发布候选池要按 id 找到 loader 条目（`configEditor.entries()` 只按
 * `row.options.id` 索引），所以这里必须与 `cordis.patch.yml` 里那行的 `id` 一致。
 */
const ALL_AUTO_ROW_ID = 'free-all-auto'

/** 单个通道 `listModels()` 的超时：某家卡住时不能拖死整次请求。 */
const VENDOR_TIMEOUT_MS = 4000

/**
 * **All Auto 的「无响应」看门狗阈值（毫秒）**：当前候选从 attempt 开始起，
 * 超过这个时间内没有产出任何内容块（text-delta / reasoning-delta / tool-call-delta /
 * block-end / finish），就判定为「无响应」并切换到下一个候选。
 *
 * 对应用户需求："当前模型两分钟没输出就换下一个模型"。默认 2 分钟（120000）。
 * 注意：一旦产出过内容（`sawContent`），后续的 stall 一律按真实错误处理，
 * 不切换（避免把已经开始写的半个回答换走，重复调用工具 / 重复计费）。
 */
const DEFAULT_STALL_TIMEOUT_MS = 40000

/**
 * **同一条候选连续「无响应」多少次**：达到这个次数后，给它挂一个冷却（默认 3 小时），
 * 期间不参与轮换。
 *
 * 对应用户需求："同一个模型连续多次（可设置）无响应就临时三小时不换了"。
 * 次数可通过配置覆盖（`maxConsecutiveStalls`）。
 */
const DEFAULT_MAX_CONSECUTIVE_STALLS = 3

/**
 * **stall 冷却时长（毫秒）**：达到 `maxConsecutiveStalls` 之后，这条候选在冷却期内
 * 不参与轮换，到期自动恢复（不进候选池，也不清理记忆，过期自然失效）。
 *
 * 对应用户需求："临时三小时不换"。默认 3 小时（10800000）。
 */
const DEFAULT_STALL_COOLDOWN_MS = 10800000

/**
 * **All Auto 对外统一声明的推理档位**。
 *
 * 为什么是固定一套、而不是照抄某个候选的档位：模型选择器只读 `all-auto/all-auto`
 * 这一项声明的 `reasoning.efforts`（`dsh-client-ui-model-selection` 用它渲染档位菜单）。
 * 若照抄"当前最便宜那个候选"的档位，用户选完档位、下一轮又轮到别的候选，档位列表
 * 就会变来变去。这里对外只暴露四档，内部再按每个候选自己真正的档位名映射
 * （见 `mapEffort()`）：`none` → 候选的 `none/off/instant`，`low` → `low/minimal/thinking`，
 * 以此类推。
 */
const EFFORT_LADDER = [
  { id: 'none', name: '关闭思考', description: '不产生思考内容，最快、最省 token。' },
  { id: 'low', name: '低', description: '少量思考，速度优先（默认）。' },
  { id: 'medium', name: '中', description: '常规思考深度，速度与质量折中。' },
  { id: 'high', name: '高', description: '深度思考，最慢、最耗 token；仅在难题上使用。' },
]

/** 对外声明的默认档位。默认低档：`high` 在多数日常请求上只是白烧 token 与时间。 */
const DEFAULT_EFFORT = 'low'

/**
 * 失败后的短期冷却（毫秒），按错误码区分。
 *
 * 目的只有一个：**别让一次请求把已知是死的候选再撞一遍**。这是"变快"的主要来源——
 * 免费通道最常见的失败是 429/额度耗尽，下一秒换回来它还是 429。
 * 冷却只影响排序（排到队尾），不会真的删除候选；全部都在冷却时仍按原顺序尝试。
 */
const FAILURE_COOLDOWN_MS = {
  RATE_LIMIT: 300000,
  QUOTA: 300000,
  AUTH: 1800000,
  INVALID_CREDENTIAL: 1800000,
  INVALID_MODEL: 1800000,
  NO_ADAPTER: 1800000,
  SERVER: 60000,
  NETWORK: 60000,
  TIMEOUT: 60000,
}

/**
 * 本行的配置。
 *
 * 全部字段都有默认值，整段 `config` 可以省略——省略即「所有免费模型、最便宜的先用、
 * 每次请求轮换」。这些字段是**行为开关**，不是凭据：本插件不读也不写任何账号信息。
 */
export const Config = z.object({
  /** 是否注册 All Auto。关掉后模型选择器里就没有这一项（用于临时对照）。 */
  enabled: z.boolean().default(true),

  /**
   * 是否**只轮换反代通道**（默认 true）。
   *
   * 这是 0.4.5 起的准入规则，取代了原来的 `freeOnly`：
   *
   * - 老规则是"倍率必须为 0 才进来"，于是 WorkBuddy（`x0.79`，要积分但**不要钱**）
   *   被挡在外面——可它同样是反代通道，用户明确要求"只要是反代的就算"。
   * - 新规则是"通道是不是反代"。倍率仍然保留，但它只决定**先撞谁**，
   *   不再决定**谁能进来**。这样积分制通道也会参与轮换，只是排在免费通道后面。
   *
   * 关掉这个开关 = 把所有已注册通道都算进来（包括你自己加的官方 API 通道）。
   * 那时才真的可能产生账单，所以默认值必须是 true。
   *
   * **必须是 volatile**：设置页的开关走 `settings.mutate`，而非 volatile 的字段一律
   * 被 `settings/rejected: Config field "proxiedOnly" is not volatile` 挡回。0.4.5～
   * 0.4.15 期间它不是 volatile，于是那个开关**从上线起就没生效过**（勾了也白勾，
   * 页面还会显示保存成功）。代价是运行时读到的是 `{get,set}` 引用而不是布尔值，
   * 所以所有读取点都必须过 `volatileValue()`（见 `effectiveConfig()`）。
   */
  proxiedOnly: z.boolean().default(true).volatile(),

  /**
   * **兼容保留**：老配置里写的 `freeOnly: true` 仍然按老语义生效
   * （额外要求倍率为 0）。新配置不要写它，写 `proxiedOnly`。
   */
  freeOnly: z.boolean().default(false),

  /** 每次新请求是否从上次的下一个候选开始（true = 轮换；false = 永远先撞最便宜的）。 */
  rotate: z.boolean().default(true),

  /**
   * 限定参与轮换的通道 id；空数组 = 自动使用所有已注册且已知的免费通道。
   * 想加人（比如自建 OpenAI 兼容通道）就在这里写 provider id。
   */
  providers: z.array(z.string()).default([]),

  /**
   * 排除项，两种写法都认：
   * - `kilo`：整条通道不参与；
   * - `workbuddy/GLM-5.3`：只排除这一个模型（`provider/model`）。
   */
  exclude: z.array(z.string()).default([]),

  /**
   * 手写的费用比率覆盖：`"provider/model": 0.5`。
   *
   * 优先级**最高**，压过名字里的倍率与一切启发式——这是给"我知道这个模型现在免费"
   * 这类上游临时活动留的后门，也是唯一需要用户动手调排序的地方。
   */
  cost: z.dict(z.number()).default({}),

  /** 候选池缓存时长（毫秒）。 */
  refreshMs: z.number().default(DEFAULT_REFRESH_MS),

  /**
   * **当前候选的「无响应」阈值（毫秒）**：从本次 attempt 开始算起，若在这个时间内
   * 下游没有产出任何内容块（text/reasoning/tool-call delta，或 block-end / finish），
   * 就判定为 stall，立即放弃该候选换下一个。
   *
   * 对应用户需求："当前模型两分钟没输出就换下一个模型"。默认 120000（2 分钟）。
   * 可设置；设 0 或负数关掉 stall 检测（回退为老行为：只看有无产出）。
   */
  stallTimeoutMs: z.number().default(DEFAULT_STALL_TIMEOUT_MS),

  /**
   * **同一候选连续 stall 的最大容忍次数**：达到这个次数后，该候选进入 `stallCooldownMs`
   * 的冷却期，期间不参与轮换。
   *
   * 对应用户需求："同一个模型连续多次（可设置）无响应就临时三小时不换了"。
   * 次数可由用户在设置页调整。默认 3。
   */
  maxConsecutiveStalls: z.number().default(DEFAULT_MAX_CONSECUTIVE_STALLS),

  /**
   * **stall 冷却时长（毫秒）**：触发 `maxConsecutiveStalls` 后，候选被暂停这么久。
   *
   * 对应用户需求："临时三小时不换"。默认 10800000（3 小时）。
   */
  stallCooldownMs: z.number().default(DEFAULT_STALL_COOLDOWN_MS),

  /**
   * 单次请求最多撞几个候选；0 = 撞遍所有候选（默认）。
   * 调小可以限制"一次请求最坏会消耗几家免费额度"。
   */
  maxAttempts: z.number().default(0),

  /**
   * 对外声明的上下文窗口（token）。用于 DSH 的上下文压缩/模型切换：
   * 没有它 `dsh-compaction-basic` 会拒绝切到 All Auto。
   * 有候选时能拿到候选的真实窗口就优先用候选的，这个值是兜底。
   */
  contextWindow: z.number().default(DEFAULT_CONTEXT_WINDOW),

  /**
   * **候选池快照：宿主写、设置页只读。**
   *
   * 为什么需要它：候选池是宿主侧的动态结果（此刻哪些通道登录了、各通道下发哪些
   * 模型），而浏览器半侧拿不到——`llm/listModels` 不是远程方法（远程只暴露
   * `listProviders` / `listConfigurableProviders` / `discoverModels`），设置页也不
   * 可能自己去问五家通道。于是由适配器在每次建池后把**参与轮换的候选**写进这个
   * volatile 字段，`dsh-settings` 的 `describe()` 会把它当 live 值交给页面。
   *
   * 刻意是 **volatile**：它不是用户配置，页面也只读不写——所以它是纯粹的"运行时
   * 展示数据"，不是凭据、也不该被手改。
   *
   * 但它**确实会落盘**（写进 profile patch 的这一行）：`@deepseek-ai/cosmokit` 的
   * `createVolatile()` 只给 `{ get, [write] }`，没有 `.set`，所以宿主没有任何"只改
   * 内存"的写入口。0.4.1 里那句 `.set()` 因此在真实宿主上是死代码（见
   * `publish()` 的说明）。真正可行的写法是 `configEditor.edit()`，它会把这份快照
   * 持久化——这正是页面能看见它、并在重启后立刻有内容的原因。
   *
   * 页面**从不**改这个字段（只改 `excludeModels` / `priority`），所以不存在"页面把
   * 快照写回配置"这条路。
   */
  candidates: z.array(z.object({
    ref: z.string().default(''),
    provider: z.string().default(''),
    model: z.string().default(''),
    cost: z.number().default(1),
    free: z.boolean().default(false),
    /**
     * 本地额度台账里记的「到什么时候恢复」，毫秒时间戳；**0 = 台账里没有这条**。
     * 用 0 而不是 null：字段是 `z.number()`，null 会让 schema 校验失败，而 0 在
     * 任何语言里都能一眼看出"没有"。页面据此显示「额度耗尽，MM-DD HH:mm 恢复」。
     */
    until: z.number().default(0),
    /** 台账里记的状态码（`429` / `403` …）；空串 = 无记录。403 要显示成「区域受限」。 */
    status: z.string().default(''),
  })).default([]).volatile(),

  /**
   * **用户在设置页里取消勾选的模型**，写法与 `exclude` 一致：
   * - `workbuddy/GLM-5.3`：只排除这一个模型；
   * - `kilo`：整条通道都不参与（页面按模型勾选，但手改配置时可以只写通道）。
   *
   * 与 `exclude` 的区别只在**谁来写**：`exclude` 是手改配置文件，`excludeModels`
   * 是设置页里的勾选结果（volatile，会随 profile patch 持久化）。两者取并集。
   *
   * 它压过一切：被取消勾选的模型即使倍率最低也绝不参与轮换。
   */
  excludeModels: z.array(z.string()).default([]).volatile(),

  /**
   * **用户自定义的优先级**：按「谁先上」排列的 `provider/model` 列表。
   *
   * 语义：列表里的按给定顺序排在最前，没列到的仍按「费用比率升序 → 通道次序」
   * 排在后面。这是"人说了算"的覆盖层——自动推断的倍率在拿不到名字倍率时会猜
   * （比如厂商默认表里没登记的通道一律按 1 算），手工排一次就准了。
   *
   * 与 `excludeModels` 一样是 volatile：用户在设置页里点 ↑↓ 改它，随 profile
   * patch 持久化；宿主只读不写。
   */
  priority: z.array(z.string()).default([]).volatile(),
})

/**
 * 构造写回 profile patch 的下一份 raw config：只动 `candidates`，其余原样保留。
 *
 * 为什么不能直接写 `{ candidates: snapshot }`：`configEditor.edit()` 会用
 * `document.setIn([index, 'config'], next)` **整体替换**这一行的 config，于是用户
 * 在设置页排的 `priority`（以及取消勾选的 `excludeModels`）会被清掉。所以必须先把
 * `current` 里已有的字段抄过来。
 *
 * 为什么与继承层完全相同的普通字段要丢掉：`current` 是 bundle 层与 profile 层合成
 * 后的值，全抄一遍等于把整份 bundle 默认值固化进用户的 profile patch（每次发布都
 * 落一次盘）。丢掉它们后 compose 的结果仍然相同——值本来就从 bundle 层来。
 * `dsh-settings` 写自己字段时 `strip()` 做的是同一件事。
 * @param {any} current 合成后的 raw config。
 * @param {any} inherited 继承层（bundle patch）的 config。
 * @param {any[]} snapshot 候选池快照。
 * @returns {Record<string, any>} 下一份 raw config。
 */
function mergeCandidates(current, inherited, snapshot) {
  const base = current !== null && typeof current === 'object' && !Array.isArray(current) ? current : {}
  const layer = inherited !== null && typeof inherited === 'object' && !Array.isArray(inherited) ? inherited : {}
  const next = {}
  for (const key of Object.keys(base)) {
    if (key === 'candidates') continue
    // 配置值都是 JSON 形状（字符串/数字/布尔/数组/纯对象），用 JSON 比较足够，
    // 也避免为一次比较把 node:util 拉进来。
    if (Object.hasOwn(layer, key) && JSON.stringify(base[key]) === JSON.stringify(layer[key])) continue
    next[key] = base[key]
  }
  next.candidates = snapshot
  return next
}

/**
 * 给 promise 加超时。
 * @param {Promise<any>} promise 待等待的 promise。
 * @param {number} ms 超时毫秒数。
 * @param {string} label 超时后的错误信息里显示的标签。
 * @returns {Promise<any>} 结果；超时则 reject。
 */
function withTimeout(promise, ms, label) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      reject(new Error(label + ' timed out after ' + ms + 'ms'))
    }, ms)
    promise.then(
      function (value) { clearTimeout(timer); resolve(value) },
      function (error) { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * 以 stall 看门狗方式拉下一个异步迭代器的结果：
 * 若在 `ms` 毫秒内没有拿到任何 chunk，就 reject（code 为 `STALL`），由调用方判定「无响应」。
 * 每次调用都会重新 arm 计时器，因此等价于「从上次收到 chunk 起等待 ms 毫秒」。
 * @param {AsyncIterator<any>} iterator 已准备好的 async iterator。
 * @param {number} ms 超时毫秒。
 * @returns {Promise<{value: any, done: boolean}>} 下一个 chunk 结果；超时 reject。
 */
function nextWithStall(iterator, ms) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      reject(Object.assign(new Error('stall: no output within ' + String(ms) + 'ms'), { code: 'STALL' }))
    }, ms)
    Promise.resolve(iterator.next()).then(
      function (result) { clearTimeout(timer); resolve(result) },
      function (error) { clearTimeout(timer); reject(error) },
    )
  })
}

/**
 * 把任意抛出物整理成 `LlmFailure` 形状（`{message, code}` 起）。
 * @param {unknown} error 抛出物。
 * @returns {{message: string, code: string}} 失败事实。
 */
function failureOf(error) {
  if (error !== null && typeof error === 'object') {
    const failure = /** @type {any} */ (error).failure
    if (failure !== null && typeof failure === 'object'
      && typeof failure.code === 'string' && typeof failure.message === 'string') {
      return { message: failure.message, code: failure.code, ...failure }
    }
    const code = /** @type {any} */ (error).code
    const message = /** @type {any} */ (error).message
    if (typeof code === 'string' && typeof message === 'string') return { message: message, code: code }
  }
  const message = error instanceof Error ? error.message : String(error)
  return { message: message === '' ? 'unknown error' : message, code: 'SERVER' }
}

/**
 * 读一个 volatile 字段的当前值，普通值原样返回。
 *
 * 为什么要兼容两种形态：真实运行时 `z.array(...).volatile()` 会把字段解析成
 * `{get,set}` 引用（读必须 `.get()`），而单元测试与「直接构造 config 对象」的调用方
 * 传的是普通数组。写成兼容形式，两种都能工作，且**读失败绝不抛出**——设置页的
 * 一次勾选不该让模型调用挂掉。
 * @param {any} ref 字段值或 volatile 引用。
 * @param {any} fallback 读不出来时的回退值。
 * @returns {any} 当前值。
 */
function volatileValue(ref, fallback) {
  if (ref !== null && typeof ref === 'object' && typeof ref.get === 'function') {
    try {
      const value = ref.get()
      return value === undefined || value === null ? fallback : value
    } catch {
      return fallback
    }
  }
  return ref === undefined || ref === null ? fallback : ref
}

/** 额度台账文件名：与 `host/free-api.js` 的 `QUOTA_FILE_NAME` 保持一致。 */
const LEDGER_NAME = '.dsh-free-models-quota.json'

/**
 * 读本地额度台账（`free-api.js` 写的那份），键是模型 id。
 *
 * 为什么读它：上游的免费额度是**按模型按天**给的，被拒时 `free-api.js` 会把
 * `retry-after`（或下一个 UTC 零点）记进台账。All Auto 不看它就会在每次新会话里
 * 拿一个「今天已用完」的模型去白打一次——白花一个往返、多一次 429、多一次
 * 轮换延迟。
 *
 * 只读不写，且**任何异常都当空台账**：设置页少显示一行恢复时间可以接受，
 * 模型调用挂掉不行。
 *
 * `DSH_HOME` 的语义与 `free-api.js` 的 `dshHome()` 完全一致：空串按未设置处理
 * （`??` 会把 `''` 当有效值，于是台账会写进当前工作目录）。
 * @returns {Record<string, any>} 台账的 `models` 对象；读不到返回空对象。
 */
function readLedger() {
  try {
    const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
    const dir = configured.length > 0 ? configured : join(homedir(), '.dsh')
    const raw = readFileSync(join(dir, LEDGER_NAME), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return {}
    const models = parsed.models
    if (models === null || typeof models !== 'object') return {}
    return models
  } catch {
    return {}
  }
}

/**
 * 打一行日志。
 *
 * 用 `console.info` 而不是 `ctx.logger`：这个模块是**适配器**，构造函数里拿不到 ctx，
 * 而 `console.info` 在宿主里会进同一个日志流（Dsh-free-models 的其它行也这么打）。
 * 日志失败绝不影响主链路，所以整段包 try/catch。
 * @param {string} text 正文（不含前缀）。
 */
function logInfo(text) {
  try {
    console.info('[dsh-free-models] ' + text)
  } catch {
    // 日志失败绝不影响主链路
  }
}

/**
 * 把毫秒时间戳格式化成 `HH:mm`（本地时区）。
 * @param {number} epochMs 时间戳。
 * @returns {string} `HH:mm`；非法输入返回空串。
 */
function hmTime(epochMs) {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs)) return ''
  const date = new Date(epochMs)
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}

/**
 * 把失败整理成一行短描述：`RATE_LIMIT 429`。
 * @param {any} failure 失败事实。
 * @returns {string} 短描述。
 */
function describeFailure(failure) {
  if (failure === null || typeof failure !== 'object') return 'ERROR'
  const code = typeof failure.code === 'string' && failure.code !== '' ? failure.code : 'ERROR'
  const status = typeof failure.status === 'number' ? ' ' + String(failure.status) : ''
  return code + status
}

/**
 * 把用户在 All Auto 上选的档位，按**精确 id**映射到某个具体候选。
 *
 * 铁律（`dsh-llm` 的 `resolveCallWithInfo()` 只做精确匹配、不做别名或 clamp）：
 * - 候选声明的档位里有这个 id → 原样转发；
 * - 否则 → 返回 undefined，由 `attempt()` 删掉字段走候选默认档。
 *
 * 早期版本用"数轴近似"把 low 映射成 thinking/high，等于偷偷升档——正是
 * "选了低档还是慢"的根因。这里彻底改为精确匹配，永不升档。
 * @param {any} requested 用户选的档位（`options.reasoningEffort`）。
 * @param {any} reasoning 候选的 `reasoning` 元数据（来自 resolveModelInfo）。
 * @returns {any} 可安全转发的档位 id；候选不支持时返回 undefined。
 */
function mapEffort(requested, reasoning) {
  if (typeof requested !== 'string' || requested === '') return undefined
  const efforts = Array.isArray(reasoning?.efforts) ? reasoning.efforts : []
  // 精确命中才转发；候选没声明档位（efforts 为空）时一律走它的默认。
  return efforts.some((entry) => typeof entry?.id === 'string' && entry.id === requested)
    ? requested
    : undefined
}

/**
 * 给 UI 显示的短模型名：`provider/model` 去掉 `:free` 之类后缀，避免 badge 太长。
 * @param {string} ref `provider/model`。
 * @returns {string} 短名。
 */
function shortName(ref) {
  const slash = ref.indexOf('/')
  if (slash < 0) return ref
  const provider = ref.slice(0, slash)
  const model = ref.slice(slash + 1)
  return provider + '/' + model.replace(/:free$/i, '')
}

/**
 * 该候选的失败冷却是否还没到期。
 * @param {string} ref 候选引用。
 * @returns {boolean} true = 仍在冷却，本轮应跳过。
 */
function cooldownActive(map, ref) {
  const until = map.get(ref)
  return typeof until === 'number' && until > Date.now()
}

/**
 * All Auto 的适配器。
 *
 * 只需要实现宿主抽象类里那四个方法（`stream` 是唯一抽象方法，
 * `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 给其余方法都有默认实现）；
 * `providerRetryPolicy()` 是唯一一个**必须覆盖**的可选方法——不覆盖会继承宿主默认的
 * 5 次重试，于是一次 All Auto 调用最坏会撞 6 × N 个模型，白烧免费额度。
 */
class AllAutoAdapter extends LlmAdapter {
  /**
   * @param {any} llm `ctx.llm` 服务（用于转发到真实通道）。
   * @param {Record<string, any>} config 本行配置。
   * @param {any} ctx 宿主上下文（只用来软取 `configEditor`，可以缺省）。
   */
  constructor(llm, config, ctx) {
    super()
    this.llm = llm
    this.config = config !== null && typeof config === 'object' ? config : {}
    this.ctx = ctx
    /** @type {any[]|undefined} 候选池缓存。 */
    this.candidates = undefined
    /** @type {number} 候选池时间戳。 */
    this.candidatesAt = 0
    /** @type {Promise<any[]>|undefined} 进行中的刷新（合并并发请求）。 */
    this.refreshing = undefined
    /** @type {number} 轮换游标：只增不减，取模得到起点。 */
    this.cursor = 0
    /** @type {boolean} 是否已经打过一次候选池日志。 */
    this.logged = false
    /** @type {string|undefined} 上一次发布给设置页的快照（JSON），用于避免重复写。 */
    this.published = undefined
    /** @type {any[]|undefined} 等着写进 `candidates` 的快照（写入是异步的）。 */
    this.pendingPool = undefined
    /** @type {boolean} 是否已经有一次写入在路上。 */
    this.writingPool = false

    /** @type {Map<string, number>} 每个候选的 stall 结束时间（毫秒时间戳）。冷却期间该候选不参与轮换。 */
    this.stallUntil = new Map()
    /** @type {Map<string, number>} 每个候选连续 stall 的计数。达到阈值后触发冷却。 */
    this.stallCount = new Map()
    /** @type {number} 上一次全局检查时点。 */
    this.globalLastCheck = 0
    /** @type {Map<string, number>} 按错误码短期冷却的候选（ref → 到期时间戳）。避免每次都白撞已知 429 的模型。 */
    this.failureUntil = new Map()
    /** @type {string|undefined} 上一次真正吐出内容的候选 ref，用于向用户显示"实际用的是谁"。 */
    this.lastUsedRef = undefined
    /** @type {string|undefined} 已经通过 models-updated 发布给 UI 的模型名，避免重复刷新。 */
    this.announcedName = undefined
    /** @type {number} 上一次发 models-updated 的时点（节流用）。 */
    this.lastModelPublish = 0
  }

  /**
   * 提供方显示名。`id` 必须与注册的 route 相同，否则宿主在注册期就拒绝
   * （`INVALID_ADAPTER`，`dsh-llm/src/index.ts:419-441`）。
   * @param {string} provider 注册时传入的 route。
   * @returns {{id: string, name: string}} 提供方信息。
   */
  providerInfo(provider) {
    return { id: provider, name: DISPLAY_NAME }
  }

  /**
   * 关掉外层重试：重试由本适配器自己的候选轮换承担。
   * @returns {{mode: 'normal', maxRetries: number, retryableCodes: never[], initialDelayMs: number, maxDelayMs: number, jitterRatio: number}} 重试策略。
   */
  providerRetryPolicy() {
    return {
      mode: 'normal',
      maxRetries: 0,
      retryableCodes: [],
      initialDelayMs: 500,
      maxDelayMs: 0,
      jitterRatio: 0,
    }
  }

  /**
   * 目录里只有一项：All Auto。
   *
   * `listModels()` 返回空数组会让宿主在激活后直接丢弃这个 provider
   * （`dsh-llm/src/index.ts:242-244`），所以这里必须返回一项。
   * @param {string} provider 注册时传入的 route。
   * @returns {Promise<readonly any[]>} 模型清单。
   */
  async listModels(provider) {
    if (provider !== PROVIDER) return []
    // 模型名带上"上次实际用的候选"：用户在模型选择器里选中 All Auto 后，能直接
    // 看到最后一次真正回答他的是哪个模型（见 stream() 成功时 updateDisplayName()）。
    // id 始终是 all-auto/all-auto，不会变；变的只是给人看的 name。
    const name = this.lastUsedRef === undefined
      ? DISPLAY_NAME
      : DISPLAY_NAME + ' · ' + shortName(this.lastUsedRef)
    return [
      {
        provider: PROVIDER,
        id: MODEL,
        name: name,
        description: '跨通道自动轮换：按费用比率从低到高依次尝试所有可用免费模型，额度用尽或被限流时立即换下一个。支持思考档位（默认低档）；模型名后的 · 是上次实际作答的模型。',
        inputModalities: ['text', 'image'],
        // 暴露统一四档：原生档位菜单（dsh-client-ui-model-selection）只读
        // reasoning.efforts 来渲染。真正的候选档位在 attempt() 里逐个映射。
        reasoning: { efforts: EFFORT_LADDER, defaultEffort: DEFAULT_EFFORT },
        badge: { text: { en: 'Auto rotation', zh: '自动轮换' }, tone: 'info' },
      },
    ]
  }

  /**
   * 解析 All Auto 的元数据。
   *
   * 刻意**只用候选池缓存、绝不触发刷新**：`buildModelCatalog()` 会对每个 provider
   * 的每个模型调用本方法（`dsh-api-session-controller/src/catalog.ts:24-29`），
   * 这里若去拉五家通道的模型清单，光是打开模型选择器就会卡住宿主。
   * 缓存为空时仍声明一个合法的 `context`（默认 200000），否则
   * `dsh-compaction-basic` 切换模型时会因「no context capacity」拒绝切换。
   * @param {string} provider 注册时传入的 route。
   * @param {string} model 模型 id。
   * @param {AbortSignal} [signal] 取消信号。
   * @returns {Promise<any>} 解析后的模型信息。
   */
  async resolveModel(provider, model, signal) {
    if (provider !== PROVIDER || model !== MODEL) {
      throw new LlmError('unknown model "' + provider + '/' + model + '"', 'INVALID_MODEL')
    }
    const configured = Number(this.config.contextWindow)
    const window = Number.isInteger(configured) && configured > 0
      ? configured
      : DEFAULT_CONTEXT_WINDOW
    /** @type {any} */
    const base = {
      provider: provider,
      id: model,
      name: this.lastUsedRef === undefined
        ? DISPLAY_NAME
        : DISPLAY_NAME + ' · ' + shortName(this.lastUsedRef),
      context: { contextWindow: window },
      reasoning: { efforts: EFFORT_LADDER, defaultEffort: DEFAULT_EFFORT },
    }
    const top = Array.isArray(this.candidates) ? this.candidates[0] : undefined
    if (top === undefined) return base
    try {
      // 借最便宜那个候选的元数据：上下文长度、默认 maxTokens、推理档位。
      // 轮换到别的模型时这些值只是略微失准，比"完全不声明"好——
      // 声明 context 缺失会让上下文计量失去上限，也会让模型切换被拒绝。
      const info = await this.llm.resolveModelInfo(top.provider, top.model, signal)
      return {
        ...base,
        ...info.context === undefined ? {} : { context: info.context },
        ...info.defaultMaxTokens === undefined ? {} : { defaultMaxTokens: info.defaultMaxTokens },
        // 注意：**不要**用候选的 reasoning 覆盖 base。UI 的档位菜单始终显示我们
        // 对外统一的四档；候选自己的档位只在 attempt() 里做映射。
        inputModalities: Array.isArray(info.inputModalities) && info.inputModalities.length > 0
          ? info.inputModalities
          : ['text', 'image'],
      }
    } catch {
      // 元数据拿不到不是错误：退回带兜底 context 的合法值，真正的错误会在 stream() 里如实报出。
      return base
    }
  }

  /**
   * 候选池（带缓存）。
   * @param {boolean} allowRefresh 是否允许真的去问各通道。
   * @returns {Promise<any[]>} 有序候选池。
   */
  async snapshot(allowRefresh) {
    const ttl = Number.isFinite(this.config.refreshMs) && /** @type {number} */ (this.config.refreshMs) > 0
      ? /** @type {number} */ (this.config.refreshMs)
      : DEFAULT_REFRESH_MS
    const now = Date.now()
    if (this.candidates !== undefined && now - this.candidatesAt < ttl) return this.candidates
    if (allowRefresh !== true) return this.candidates ?? []
    if (this.refreshing !== undefined) return this.refreshing
    this.refreshing = this.collect().then(
      (list) => {
        this.candidates = list
        this.candidatesAt = Date.now()
        if (this.logged !== true && list.length > 0) {
          this.logged = true
          const counts = new Map()
          for (const entry of list) counts.set(entry.provider, (counts.get(entry.provider) ?? 0) + 1)
          const summary = [...counts].map(([key, value]) => key + ' ' + value).join(' / ')
          logInfo('All Auto 候选 ' + String(list.length) + ' 个：' + summary)
        }
        return list
      },
    ).finally(() => { this.refreshing = undefined })
    return this.refreshing
  }

  /**
   * 去各通道问一遍模型清单，然后排序成候选池。
   *
   * 两件事在这里一起做：
   * 1. 把**全部**候选（已按费用比率升序）发布到 `config.candidates`，供设置页列出；
   * 2. 去掉用户在设置页取消勾选的那些，返回真正参与轮换的池。
   *
   * 顺序很重要：快照发的是**过滤前**的池，页面才画得出"被取消勾选"的条目
   * （否则取消勾选后条目直接消失，用户没法再勾回来）。
   * @returns {Promise<any[]>} 有序候选池（已应用 `excludeModels`）。
   */
  async collect() {
    const registered = await this.registeredProviders()
    const wanted = this.wantedProviders(registered)
    const views = await Promise.all(wanted.map(async (provider) => {
      try {
        const models = await withTimeout(this.llm.listModels(provider), VENDOR_TIMEOUT_MS, provider)
        if (!Array.isArray(models)) return { provider: provider, models: [] }
        // `LlmRuntime.listModels()` 会剥掉 reasoning（只保留 provider/id/name/
        // description/inputModalities/badge），所以必须用与模型目录同源的
        // `resolveModelInfo()` 把真实档位补回来，否则档位功能全程空转。
        // 逐个补、失败即留空（退化成"不转发档位"，走候选默认），不让单个候选拖垮整池。
        const resolve = typeof this.llm.resolveModelInfo === 'function'
          ? this.llm.resolveModelInfo.bind(this.llm)
          : undefined
        const enriched = resolve === undefined
          ? models
          : await Promise.all(models.map(async (model) => {
              try {
                const info = await withTimeout(
                  resolve(provider, model.id),
                  VENDOR_TIMEOUT_MS,
                  provider + '/' + model.id,
                )
                return info?.reasoning === undefined ? model : { ...model, reasoning: info.reasoning }
              } catch {
                return model
              }
            }))
        return { provider: provider, models: enriched }
      } catch {
        // 单个通道问不出来（未登录、插件没装、超时）只影响它自己。
        return { provider: provider, models: [] }
      }
    }))
    const all = buildCandidates(views, this.effectiveConfig())
    this.publish(all)
    const usable = this.applyExclusions(all)
    return this.deprioritizeExhausted(usable)
  }

  /**
   * 把「本地台账记着额度已耗尽」的候选排到后面，但**不删除**。
   *
   * 为什么不直接删：台账是本地缓存，可能已经过期（上游其实早恢复了），也可能
   * 对应的是别的进程/别的机器记的账。全删会让"其实还能用"的模型永远不出现在池子里。
   * 排到后面的效果是——只要有任何一个还有额度的候选，就绝不再白撞一次 429；
   * 万一全部都被记成耗尽，仍然按原顺序尝试（台账可能是错的，实际撞一下才知道）。
   * @param {any[]} all 已过滤的候选池。
   * @returns {any[]} 重排后的候选池。
   */
  deprioritizeExhausted(all) {
    if (!Array.isArray(all) || all.length < 2) return all
    const ledger = readLedger()
    const now = Date.now()
    /** @type {any[]} */
    const fresh = []
    /** @type {{entry: any, until: number}[]} */
    const tired = []
    for (const entry of all) {
      const record = ledger !== null && typeof entry?.model === 'string' ? ledger[entry.model] : undefined
      const until = record !== null && typeof record === 'object' && typeof record.until === 'number' && record.until > now
        ? record.until
        : 0
      if (until > 0) tired.push({ entry: entry, until: until })
      else fresh.push(entry)
    }
    if (tired.length === 0) return all
    if (fresh.length === 0) {
      // 全都被记成耗尽：仍然尝试，只是把恢复时间打出来，方便判断是等还是换通道。
      let soonest = tired[0].until
      for (const row of tired) if (row.until < soonest) soonest = row.until
      logInfo('All Auto 候选额度全部记为耗尽（' + String(tired.length) + ' 个），仍按顺序尝试；最近 '
        + hmTime(soonest) + ' 恢复')
      return all
    }
    tired.sort(function (left, right) { return left.until - right.until })
    logInfo('All Auto 有 ' + String(tired.length) + ' 个候选额度耗尽，已排到后面；最近 ' + hmTime(tired[0].until) + ' 恢复')
    return fresh.concat(tired.map(function (row) { return row.entry }))
  }

  /**
   * 记录"实际用的是谁"，并通知 UI 刷新模型名。
   *
   * DSH 的对话事件把消息来源固定写成 `all-auto/all-auto`（虚拟路由），无法逐条
   * 标出真实模型；唯一不需要改宿主核心、又能在界面上直接看到的办法，是把真实候选
   * 写进 All Auto 这条模型自己的显示名里，再发 `llm/models-updated` 让模型选择器
   * 重新拉一次目录（`dsh-api-remotes` 已把这个事件转发给浏览器）。节流到最多每
   * 30 秒一次，避免频繁刷 UI。
   * @param {{provider: string, model: string}} candidate 真正吐出内容的候选。
   */
  markUsed(candidate) {
    const ref = refOf(candidate.provider, candidate.model)
    this.lastUsedRef = ref
    const now = Date.now()
    if (this.announcedName === ref && now - this.lastModelPublish < 30000) return
    this.announcedName = ref
    this.lastModelPublish = now
    logInfo('All Auto 本次实际使用：' + ref)
    const ctx = this.ctx
    try {
      if (ctx !== null && typeof ctx === 'object' && typeof ctx.emit === 'function') {
        ctx.emit('llm/models-updated', PROVIDER)
      }
    } catch {
      // 事件发不出去只影响"模型名是否立刻刷新"，不影响回答本身。
    }
  }

  /**
   * 候选池缓存失效。
   *
   * 设置页勾掉一个模型后，最坏情况是 `refreshMs`（默认 10 分钟）内不生效——那对
   * "刚取消勾选却还在被撞"来说太久了。`apply()` 监听本行的 `loader/volatile-update`
   * 来调它，于是下一次请求就按新名单来。
   *
   * 刻意**不清** `published`：那是"已经告诉过页面什么"的记忆，清掉会导致下一轮
   * 重新写一次相同内容，从而再触发一次 volatile-update，变成自激循环。
   */
  invalidate() {
    this.candidates = undefined
    this.candidatesAt = 0
  }

  /**
   * 把候选池快照发布到设置页（`config.candidates`）。
   *
   * **0.4.2 修正**：0.4.x 这里写的是 `this.config.candidates.set(snapshot)`，可
   * `@deepseek-ai/cosmokit` 的 `createVolatile()` 只返回 `{ get, [write] }`（frozen，
   * **没有** `.set`），官方插件也从不写自己的 volatile 字段。于是那行在真实宿主上
   * 一次都没执行过——设置页的候选池恒为空，而桩测试因为桩里有 `.set` 全绿。
   *
   * 真实存在的通道只有一条：`configEditor.edit(entry, change)` 写 raw config →
   * loader 的 `_commitVolatile()` 把值塞回 refs → `describe()` 读得到。代价是这份
   * 快照会落到 profile patch 里；`dsh-settings` 写 `excludeModels` 走的是同一条路。
   *
   * 只有内容真的变了才写：写入会触发 `loader/volatile-update`，而 `apply()` 监听它
   * 来清缓存——每次都写就会变成「写 → 清缓存 → 重新建池 → 再写」的自激循环。
   * @param {any[]} all 完整候选池（过滤前）。
   */
  publish(all) {
    // 台账一次建池只读一遍；25 个候选共享同一份快照。
    const ledger = readLedger()
    const now = Date.now()
    /** @type {any[]} */
    const snapshot = all.map((entry) => {
      const record = ledger !== null && typeof entry.model === 'string' ? ledger[entry.model] : undefined
      const until = record !== null && typeof record === 'object' && typeof record.until === 'number' && record.until > now
        ? record.until
        : 0
      // 台账里 `status` 是数字状态码（`free-api.js` 的 `recordExhausted` 存的就是
      // 429/403），但手改过的台账可能是字符串，两种都认，统一成字符串给页面。
      const rawStatus = record !== null && typeof record === 'object' ? record.status : undefined
      const status = typeof rawStatus === 'string'
        ? rawStatus
        : (typeof rawStatus === 'number' ? String(rawStatus) : '')
      return {
        ref: refOf(entry.provider, entry.model),
        provider: entry.provider,
        model: entry.model,
        cost: entry.cost,
        free: entry.cost === 0,
        until: until,
        status: status,
      }
    })
    const json = JSON.stringify(snapshot)
    if (json === this.published) return
    this.published = json
    this.pendingPool = snapshot
    // 不 await：发布失败只影响设置页的清单，轮换本身不该被一次配置写拖慢。
    void this.flushPool()
  }

  /**
   * 把 `pendingPool` 真的写进本行的 `candidates` 字段。
   *
   * 拿不到 `configEditor`（例如 CLI 里没有 profile 上下文）就什么都不做——这时页面
   * 看不到候选是对的，因为根本没有页面。
   * @returns {Promise<void>}
   */
  async flushPool() {
    if (this.writingPool === true) return
    const snapshot = this.pendingPool
    this.pendingPool = undefined
    if (!Array.isArray(snapshot) || snapshot.length === 0) return
    const editor = this.configEditor()
    if (editor === undefined) {
      // 清掉「已发布」记忆，让下一次建池重试；否则就永远不再尝试了。
      this.published = undefined
      return
    }
    let entry
    try {
      entry = editor.entries().find((row) => row?.options?.id === ALL_AUTO_ROW_ID)
    } catch {
      entry = undefined
    }
    if (entry === undefined) {
      this.published = undefined
      return
    }
    this.writingPool = true
    try {
      await editor.edit(entry, (current, inherited) => mergeCandidates(current, inherited, snapshot))
    } catch (error) {
      // 写失败（条目换了、被 home patch 覆盖、文件锁超时……）：页面暂时没有清单，
      // 但轮换照旧。清掉记忆，下一次建池再试一次。
      this.published = undefined
      console.warn('[dsh-free-models] All Auto 候选池发布失败：', error)
    } finally {
      this.writingPool = false
    }
  }

  /**
   * 软取 `configEditor` 服务。
   *
   * 刻意不写进 `inject`：`bin.js` 的 `models`/`serve` 子命令也会加载这份配置，那里
   * 没有 profile 上下文，硬依赖会让整行在 CLI 里不激活。
   * @returns {any} `configEditor` 服务；不可用返回 `undefined`。
   */
  configEditor() {
    const ctx = this.ctx
    if (ctx === null || typeof ctx !== 'object') return undefined
    let editor
    try {
      editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : ctx.configEditor
    } catch {
      editor = undefined
    }
    if (editor === undefined || editor === null) {
      try {
        editor = ctx.configEditor
      } catch {
        editor = undefined
      }
    }
    if (editor === undefined || editor === null) return undefined
    if (typeof editor.edit !== 'function' || typeof editor.entries !== 'function') return undefined
    return editor
  }

  /**
   * 去掉用户在设置页取消勾选的候选。
   *
   * 与配置里的 `exclude` 同一套写法（`provider` 或 `provider/model`），两者取并集；
   * 手改配置时只写一个通道 id 也能整通道关掉。
   * @param {any[]} all 完整候选池。
   * @returns {any[]} 过滤后的候选池。
   */
  applyExclusions(all) {
    const removed = volatileValue(this.config.excludeModels, [])
    if (!Array.isArray(removed) || removed.length === 0) return all
    const blocked = new Set(removed.filter((entry) => typeof entry === 'string' && entry !== ''))
    if (blocked.size === 0) return all
    return all.filter((entry) => !blocked.has(entry.provider) && !blocked.has(refOf(entry.provider, entry.model)))
  }

  /**
   * 读取 `maxConsecutiveStalls` 配置（负数/非数回退默认）。
   * @returns {number} 阈值。
   */
  maxConsecutiveStalls() {
    const raw = Number(this.config.maxConsecutiveStalls)
    const n = Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_MAX_CONSECUTIVE_STALLS
    return n > 0 ? n : DEFAULT_MAX_CONSECUTIVE_STALLS
  }

  /**
   * 读取 `stallTimeoutMs` 配置（负数/非数回退默认；0 或负数关掉 stall 检测）。
   * @returns {number} 毫秒；0 表示关掉。
   */
  stallTimeoutMs() {
    const raw = Number(this.config.stallTimeoutMs)
    if (!Number.isFinite(raw)) return DEFAULT_STALL_TIMEOUT_MS
    if (raw <= 0) return 0
    return raw
  }

  /**
   * 读取 `stallCooldownMs` 配置。
   * @returns {number} 毫秒。
   */
  stallCooldownMs() {
    const raw = Number(this.config.stallCooldownMs)
    if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_STALL_COOLDOWN_MS
    return raw
  }

  /**
   * 某候选是否处于 stall 冷却期（冷却中返回 true）。
   * @param {{provider: string, model: string}} candidate 候选。
   * @returns {boolean} 是否跳过。
   */
  isStalled(candidate) {
    const ref = refOf(candidate.provider, candidate.model)
    const until = this.stallUntil.get(ref)
    if (until === undefined) return false
    if (until <= Date.now()) {
      this.stallUntil.delete(ref)
      return false
    }
    return true
  }

  /**
   * 把配置里**被 volatile 化**的布尔字段解引用成普通值。
   *
   * 为什么需要：`z.boolean().volatile()` 在真实宿主上会把 `this.config.proxiedOnly`
   * 变成 `{get, set}` 引用，`!== false` 永远为真——开关就会被静默忽略，而且症状是
   * "关掉当没关"，比报错更难查。这里统一过 `volatileValue()`，普通值与引用值两种
   * 形态都能正确读出（单测直接构造 config 对象时就是普通值）。
   * @returns {Record<string, any>} 供 `buildCandidates()` 使用的配置副本。
   */
  effectiveConfig() {
    return Object.assign({}, this.config, {
      proxiedOnly: volatileValue(this.config === null || this.config === undefined ? undefined : this.config.proxiedOnly, true),
      freeOnly: volatileValue(this.config === null || this.config === undefined ? undefined : this.config.freeOnly, false),
    })
  }

  /**
   * 已注册的 provider（拿到的是"哪些通道真的在跑"）。
   * @returns {Promise<any[]|null>} provider 列表；读不到返回 null。
   */
  async registeredProviders() {
    try {
      const list = await this.llm.listProviders()
      return Array.isArray(list) ? list : null
    } catch {
      return null
    }
  }

  /**
   * 本次要问哪些通道。
   * @param {any[]|null} registered `listProviders()` 的结果。
   * @returns {string[]} 通道 id 列表。
   */
  wantedProviders(registered) {
    const configured = Array.isArray(this.config.providers)
      ? this.config.providers.filter((entry) => typeof entry === 'string' && entry !== '')
      : []
    if (configured.length > 0) return configured
    if (!Array.isArray(registered)) return VENDOR_ORDER.slice()
    const known = new Set(VENDOR_ORDER)
    return registered
      .map((entry) => (typeof entry === 'string' ? entry : entry?.id))
      .filter((id) => typeof id === 'string' && id !== PROVIDER && known.has(id))
  }

  /**
   * 流式跑一次模型调用：撞一个候选，失败且没有产出时换下一个。
   *
   * 成功与失败的分界（关键不变量）：**只要已经向下游吐出了任何内容，就绝不换模型**。
   * 换人会重复调用工具、重复计费，还会让答案前后矛盾。
   * @param {any} options 请求。
   * @returns {AsyncGenerator<any>} 块流。
   */
  async *stream(options) {
    const all = await this.snapshot(true)
    const usable = filterCandidates(all, options.messages)
    if (usable.length === 0) {
      throw new LlmError(
        'All Auto: no candidate model is available (' + all.length + ' in pool, proxiedOnly='
          + (this.effectiveConfig().proxiedOnly !== false) + ', freeOnly=' + (this.effectiveConfig().freeOnly === true)
          + '). Check that a proxied channel is signed in, or adjust proxiedOnly/freeOnly/exclude/cost.',
        'INVALID_MODEL',
      )
    }

    // 处于 stall 冷却期的候选不参与本次轮换（"已经无响应多次，就不要再撞它"）；
    // 若全部冷却则退回原池，避免请求无模型可撞（冷却是临时的，过期自动恢复）。
    const now = Date.now()
    const active = usable.filter(function (entry) {
      return !this.isStalled(entry)
    }.bind(this))
    const basePool = active.length > 0 ? active : usable
    // 失败冷却排序：刚刚 429/AUTH 失败过的候选排到队尾。
    // 只排序、不删除——全部都在冷却时仍按原顺序撞（冷却可能已过时）。
    // 这是"变快"的主要来源：免费通道最常见的失败是额度/限流，几秒内再撞还是失败。
    const fresh = []
    const cooling = []
    for (const entry of basePool) {
      if (cooldownActive(this.failureUntil, refOf(entry.provider, entry.model))) cooling.push(entry)
      else fresh.push(entry)
    }
    const pool = cooling.length > 0 ? fresh.concat(cooling) : basePool

    const rotate = this.config.rotate !== false
    const configured = Number.isFinite(this.config.maxAttempts) && /** @type {number} */ (this.config.maxAttempts) > 0
      ? Math.floor(/** @type {number} */ (this.config.maxAttempts))
      : pool.length
    const limit = Math.min(configured, pool.length)
    const start = startIndex(pool.length, this.cursor, rotate)
    if (rotate) this.cursor = start + 1

    /** @type {{candidate: any, failure: any}[]} */
    const failures = []
    for (let step = 0; step < limit; step += 1) {
      // 注意：这里**不再**逐次重查 `isStalled()`。`pool` 已经做过滤；若在循环里
      // 再跳过冷却中的候选，会让 failures 为空并抛出误导性的
      // "no candidate was attempted"——而"要么全被冷却就退回原池照撞"正是上面的约定。
      // 上层已取消（abort）：这是「输出后仍继续轮换」的真正根因——agent loop 在
      // 主回答之后会立即发起一次新调用，其 signal 此刻已被中止；若照常轮换，75 个
      // 候选会在 73ms 内被盲撞一遍，全是 ABORTED/UNKNOWN/NO_ADAPTER（实测 74 条
      // 轮换日志）。signal 一断就立即终止，绝不再撞任何候选。
      if (options.signal !== null && options.signal !== undefined && options.signal.aborted === true) {
        throw new LlmError('All Auto: request aborted before dispatch', 'ABORTED')
      }
      const candidate = pool[(start + step) % pool.length]
      const outcome = yield* this.attempt(options, candidate)
      if (outcome.ok === true) {
        // 告诉用户这次真正用的是谁（写进模型名 + 发 models-updated）。
        this.markUsed(candidate)
        return
      }
      // ABORTED 是取消语义（dsh-llm 的 adapterFailureChunk 由 signal.aborted 产生），
      // 换下一个候选不会让它成功，只会继续空转。立即以该错误终止。
      // 注意：NO_ADAPTER 不在这里终止——正常请求下某个通道没激活时，跳过它换别人
      // 正是 All Auto 的价值；只有 signal 中止的整体取消才走上面的提前终止。
      const failureCode = String(outcome.failure?.code ?? '').toUpperCase()
      if (failureCode === 'ABORTED') {
        const f = outcome.failure ?? { message: 'aborted', code: 'ABORTED' }
        throw new LlmError(
          typeof f.message === 'string' && f.message !== '' ? f.message : 'All Auto: aborted',
          'ABORTED',
          typeof f.status === 'number' ? { status: f.status } : undefined,
        )
      }
      failures.push({ candidate: candidate, failure: outcome.failure })
      const failureRef = refOf(candidate.provider, candidate.model)
      // 无响应（stall）：记连续计数，达到阈值则冷却；非 stall 失败则清零。
      if (outcome.stalled === true) {
        const prev = this.stallCount.get(failureRef) ?? 0
        const hits = prev + 1
        this.stallCount.set(failureRef, hits)
        if (hits >= this.maxConsecutiveStalls()) {
          const cooldown = this.stallCooldownMs()
          this.stallUntil.set(failureRef, Date.now() + cooldown)
          this.stallCount.set(failureRef, 0)
          logInfo('All Auto 候选 ' + failureRef + ' 连续 ' + String(hits) + ' 次无响应，冷却 '
            + String(Math.round(cooldown / 60000)) + ' 分钟（不换该模型）')
        } else {
          logInfo('All Auto 候选 ' + failureRef + ' 无响应（' + String(hits) + '/' + String(this.maxConsecutiveStalls()) + '）')
        }
      } else {
        this.stallCount.set(failureRef, 0)
        // 按错误码给一个短期冷却，避免同一请求/紧接着的请求反复撞已知失败的候选。
        const code = String(outcome.failure?.code ?? 'SERVER').toUpperCase()
        let ms = FAILURE_COOLDOWN_MS[code]
        if (ms === undefined) {
          // 未知的 4xx/5xx：按是否为配额相关做保守处理。
          if (code.indexOf('QUOTA') >= 0 || code.indexOf('RATE') >= 0) ms = FAILURE_COOLDOWN_MS.RATE_LIMIT
          else ms = FAILURE_COOLDOWN_MS.SERVER
        }
        this.failureUntil.set(failureRef, Date.now() + ms)
      }
      // 每次换人都留一行：界面只显示 "All Auto"，事后排查「刚才那句话是谁答的」
      // 只能看日志。首撞成功时不打，避免每个请求都刷一行。
      if (step + 1 < limit) {
        const nextCand = pool[(start + step + 1) % pool.length]
        logInfo('All Auto 轮换：' + refOf(candidate.provider, candidate.model) + ' 失败（'
          + describeFailure(outcome.failure) + '）→ ' + refOf(nextCand.provider, nextCand.model))
      }
    }
    logInfo('All Auto 全部候选失败（' + String(limit) + ' 个）：最后一个是 '
      + describeFailure(finalFailure(failures)))
    const failed = finalFailure(failures)
    throw new LlmError(
      typeof failed.message === 'string' && failed.message !== '' ? failed.message : 'All Auto: all candidates failed',
      typeof failed.code === 'string' && failed.code !== '' ? failed.code : 'SERVER',
      typeof failed.status === 'number' ? { status: failed.status } : undefined,
    )
  }

  /**
   * 撞一个候选。
   *
   * 这里有两处刻意的处理，都是为了让"失败可以换人"成立：
   *
   * 1. **`block-start` 先扣住不发**。很多适配器会先发一个块开始、再在真正失败时抛出；
   *    若把它原样转发，下游就拿到一个永远收不上的块。扣到第一个 delta（或块结束）才发，
   *    于是"只开了块还没吐字"的失败也能干净地换人。
   * 2. **`usage` 先扣住不发**。失败的那次尝试不该计入用量，否则一次请求会重复计账。
   * @param {any} options 原始请求。
   * @param {{provider: string, model: string}} candidate 候选。
   * @returns {AsyncGenerator<any, {ok: boolean, failure?: any}, void>} 块流 + 结果。
   */
  async *attempt(options, candidate) {
    // 改 provider/model 和（必要时）思考档位；请求内容、工具表、系统提示、取消信号一律原样转发。
    const requested = options.reasoningEffort
    const mapped = mapEffort(requested, candidate.reasoning)
    const delegated = {
      ...options,
      provider: candidate.provider,
      model: candidate.model,
    }
    // 候选不支持用户所选档位时**删掉字段**走它的默认，绝不转发一个它会拒绝的档位。
    if (requested !== undefined && mapped === undefined) delete delegated.reasoningEffort
    else if (mapped !== undefined) delegated.reasoningEffort = mapped
    /** @type {Map<number, any>} 扣住的 block-start，键是块下标。 */
    const pending = new Map()
    let sawContent = false
    /** @type {any} */
    let usage

    /**
     * 把扣住的块开始补发出去（同步 generator，便于在异步 generator 里 `yield*`）。
     * @param {number} [index] 只补发下标不超过它的块开始。
     * @returns {Generator<any, void, void>} 块开始块。
     */
    function* flush(index) {
      for (const [key, chunk] of [...pending]) {
        if (index !== undefined && key > index) continue
        pending.delete(key)
        yield chunk
      }
    }

    // stall 看门狗：自本次 attempt 开始、或自上次收到任意 chunk 起，超过
    // stallTimeoutMs 还没收到下一个 chunk，就判定为"无响应"并切换候选。
    // sawContent === true 时不再换模型（已吐内容就不该切），直接关掉看门狗。
    const stallMs = this.stallTimeoutMs()
    const ref = refOf(candidate.provider, candidate.model)

    try {
      const iterator = this.llm.stream(delegated)[Symbol.asyncIterator]()
      while (true) {
        let next
        if (stallMs > 0 && sawContent !== true) {
          try {
            next = await nextWithStall(iterator, stallMs)
          } catch (error) {
            if (error && error.code === 'STALL') {
              // 只**判定**并上报，不做计数/冷却：那两件事统一在 `stream()` 里做，
              // 否则同一次 stall 会在两处各加 1（曾经因此让阈值 3 实际变成 1.5 次）。
              //
              // 清理必须**非阻塞**：底层 async generator 卡在 fetch 时，它的
              // `return()` 本身也会永久 pending（真实 attempt() 实测：200ms 看门狗
              // 触发后 stream() 1200ms 仍不返回）。用 250ms 上限包住，超时就放弃清理
              // 立即换人——泄漏一个挂起的 generator 远好过整个请求卡死。
              try {
                if (typeof iterator.return === 'function') {
                  const closing = Promise.resolve(iterator.return()).catch(function () {})
                  await Promise.race([
                    closing,
                    new Promise(function (resolve) { setTimeout(resolve, 250) }),
                  ])
                }
              } catch {}
              return { ok: false, stalled: true, failure: { message: 'stall: no output within ' + String(stallMs) + 'ms', code: 'STALL' } }
            }
            if (sawContent) throw error
            pending.clear()
            return { ok: false, failure: failureOf(error) }
          }
        } else {
          try {
            next = await iterator.next()
          } catch (error) {
            if (sawContent) throw error
            pending.clear()
            return { ok: false, failure: failureOf(error) }
          }
        }

        if (next.done === true) {
          // 流在没有 finish 的情况下结束：没有失败可报，算成功。
          yield* flush()
          if (usage !== undefined) yield usage
          // 成功（正常结束）：清零 stall 计数
          this.stallCount.set(ref, 0)
          return { ok: true }
        }

        const chunk = next.value
        const type = chunk?.type
        if (type === 'finish') {
          const reason = chunk.reason
          const kind = reason?.kind
          if (kind === 'error' || kind === 'aborted') {
            // 已经吐过内容：如实转交这个失败（块已经闭合，下游看到的就是真实结果）。
            if (sawContent) {
              yield* flush()
              if (usage !== undefined) yield usage
              yield chunk
              this.stallCount.set(ref, 0)
              return { ok: true }
            }
            // 什么都没吐：这次尝试作废，换下一个候选。
            return { ok: false, failure: reason.failure ?? { message: 'no content before failure', code: 'SERVER' } }
          }
          yield* flush()
          if (usage !== undefined) yield usage
          yield chunk
          this.stallCount.set(ref, 0)
          return { ok: true }
        }
        if (type === 'usage') {
          usage = chunk
          continue
        }
        if (type === 'block-start') {
          pending.set(typeof chunk.index === 'number' ? chunk.index : 0, chunk)
          continue
        }
        if (type === 'block-end' || type === 'text-delta' || type === 'reasoning-delta' || type === 'tool-call-delta') {
          sawContent = true
          this.stallCount.set(ref, 0)
          yield* flush(typeof chunk.index === 'number' ? chunk.index : undefined)
          yield chunk
          continue
        }
        yield chunk
      }
    } catch (error) {
      if (sawContent) throw error
      pending.clear()
      return { ok: false, failure: failureOf(error) }
    }
  }
}

/**
 * 全部候选都失败时对外抛的那一个失败。
 *
 * 取"票数"而不是"最后一个"：五家通道的错误码五花八门，直接抛最后一个会让用户
 * 完全看不出发生了什么（比如某个通道 401，掩盖了"免费额度全用完"这个真因）。
 * 错误码相同时保留原样——那是真实且有用的信息（`QUOTA` / `RATE_LIMIT` 等
 * 上层兜底逻辑正是按它判断的）。
 * @param {{candidate: any, failure: any}[]} failures 失败列表。
 * @returns {any} 失败事实。
 */
function finalFailure(failures) {
  if (failures.length === 0) return { message: 'All Auto: no candidate was attempted', code: 'SERVER' }
  const codes = [...new Set(failures.map((entry) => String(entry.failure?.code ?? 'SERVER')))]
  if (codes.length === 1) return failures[0].failure
  const detail = failures
    .map((entry) => entry.candidate.provider + '/' + entry.candidate.model + '=' + String(entry.failure?.code ?? 'SERVER'))
    .join(', ')
  return {
    message: 'All Auto: all ' + failures.length + ' candidates failed (' + detail + ')',
    code: String(failures[failures.length - 1].failure?.code ?? 'SERVER'),
  }
}

/**
 * 注册 All Auto 适配器。
 * @param {import('@deepseek-ai/cordis').Context} ctx 宿主上下文。
 * @param {Record<string, any>} config 本行配置。
 */
export function apply(ctx, config) {
  // 额度记账的查询/重置路由**与 All Auto 是否启用以无关**：台账是 CLI 与本页共用的
  // 本机文件，用户即使关掉 All Auto 也该能在设置页清掉它。路由自己用
  // `ctx.inject(['webServer'])` 可选注入（宿主管家没这个服务时静默不挂）。
  registerQuotaRoutes(ctx, { logger: ctx.logger })
  if (config !== null && typeof config === 'object' && config.enabled === false) return
  const adapter = new AllAutoAdapter(ctx.llm, config, ctx)
  const handle = ctx.llm.registerAdapter([PROVIDER], adapter)
  /**
   * 本行任一 volatile 字段变化都清候选池缓存。
   *
   * 设置页只改 `excludeModels`（勾选），适配器只改 `candidates`（快照）。两者都算
   * 「配置变了，池子要重算」：前者要立刻生效，后者会在下一次 `publish()` 里因为
   * 内容相同而被跳过，所以不会自激。
   */
  const onVolatileUpdate = function () {
    adapter.invalidate()
  }
  ctx.effect(function () {
    const off = typeof ctx.on === 'function' ? ctx.on('loader/volatile-update', onVolatileUpdate) : undefined
    return function () {
      try {
        if (typeof off === 'function') off()
      } catch {
        // 注销失败不影响别的
      }
      try {
        if (typeof handle === 'function') handle()
      } catch (error) {
        console.error('[dsh-free-models] All Auto adapter disposal failed:', error)
      }
    }
  })
}

/** `llm` 是硬依赖：没有它这一行没有意义，直接不激活。 */
export const inject = ['llm']