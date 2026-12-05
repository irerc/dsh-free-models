/**
 * All Auto 的**纯逻辑**：费用比率、候选排序、轮换游标。
 *
 * 刻意**不导入任何 DSH 包**（连 `@deepseek-ai/dsh-llm` 也不导入）：
 *
 * 1. 这些函数是「All Auto 到底会按什么顺序去撞哪些模型」的全部依据，
 *    必须能被 `.verify/all-auto-unit.mjs` 在裸 node 下直接单测——
 *    一旦 import 了宿主包，测试就只能在装好的 profile 里跑，等于没测。
 * 2. 排序规则是这个功能最容易出错、也最需要反复调整的部分
 *    （费用比率怎么读、免费怎么判定、并列时谁在前），
 *    把它和「怎么和宿主说话」分开，两边都能独立改。
 *
 * 设计前提（为什么费用比率只能这样估）：
 * DSH 的 `LlmModelInfo` **没有任何价格字段**（`@deepseek-ai/dsh-llm` 的
 * `LlmModelInfo` = provider/id/name/description/inputModalities/badge），
 * `resolveModelInfo()` 也只补 context/defaultMaxTokens/reasoning。
 * 所以「费用比率」只能从**各厂商自己暴露的文本**里读：
 *
 * - **WorkBuddy**：把上游积分倍率直接写进模型名（`GLM-5.3 · x0.79`、
 *   免费档是 `Hy3 · x0.00`），见 dsh-connect-workbuddy 的 `toPiModel()`。
 *   这是唯一一个**每个模型都带**真实比率的通道，所以 `x<数字>` 的优先级最高。
 * - **Kilo / OpenCode**：模型 id 里带 `free`（`kilo-auto/free`、`hy4-flash-free`），
 *   且这两个通道整体就是免费池，厂商默认比率记 0。
 * - **Qoder**：免费产品，价格只是内部额度倍率（`price_factor` 不进
 *   `LlmModelInfo`），厂商默认记 0。
 * - **Cursor**：订阅制，边际成本 0，记 0。
 * - 其余/未知：记 `DEFAULT_COST`（1），排在最后。
 *
 * 这套估算**不是账单**：它的用途只有一个——决定「先撞谁」。
 * 任何一处估算失准，最坏后果是先用了一个额度更贵的模型，不会多花钱
 * （本 bundle 接的全部是免费/订阅通道，没有按量计费的 API）。
 */

/** 虚拟 provider 的 route id。挑模型时看到的「提供方」就是它。 */
export const PROVIDER = 'all-auto'

/** 唯一的模型 id。一个 provider 只挂一个「模型」，因为它代表整个候选池。 */
export const MODEL = 'all-auto'

/** 模型在设置/选择器里显示的名字。用户要求就叫 All Auto。 */
export const DISPLAY_NAME = 'All Auto'

/**
 * 默认纳入轮换的通道，按「先撞谁」排列。
 *
 * 排序本身就是**费用优先**的第一次近似：免费额度最宽松、最不需要凭据的
 * 通道放前面；同一渠道的国内/国际两条 provider 相邻，便于对照。
 * 真正的排序由 `cost` 决定，这张表只在**比率并列**时当次序用。
 */
export const VENDOR_ORDER = [
  'kilo',
  'opencode-bridge',
  'qoder-cn',
  'qoder',
  'workbuddy',
  'workbuddy-global',
  'cursor-subscription',
  'cursor',
]

/**
 * 各通道的**默认**费用比率：没有更精确信息时的兜底。
 *
 * 只表达「用这条通道要不要花钱/花额度」，不承诺任何具体价格：
 * 0 = 免费池或订阅制（用不用都不额外产生费用），1 = 按量计的付费池。
 */
export const VENDOR_DEFAULT_COST = {
  kilo: 0,
  'opencode-bridge': 0,
  qoder: 0,
  'qoder-cn': 0,
  'cursor-subscription': 0,
  cursor: 0,
  workbuddy: 1,
  'workbuddy-global': 1,
}

/** 完全未知的通道的兜底比率（排在所有已知免费通道之后）。 */
export const DEFAULT_COST = 1

/**
 * **「反代」通道白名单**：这些通道全部是把第三方厂商的免费额度代理进来的，
 * 用不用都不额外付钱——区别只在于有的要消耗厂商自己的积分/额度。
 *
 * All Auto 的准入规则从 0.4.5 起改成「是不是反代」，而不是「倍率是不是 0」：
 * 用户要的是"只要是反代的就进来"，WorkBuddy 那种要积分（`x0.79`）的也要，
 * 因为它们同样不产生账单。倍率仍然保留——它决定**先撞谁**，不再决定**谁能进来**。
 *
 * 名单是显式的而不是"默认全收"：将来若有人往 profile 里加了一条真正按量计费的
 * 官方 API 通道，它不会因为"不认识"就被悄悄拉进免费轮换。
 */
export const PROXIED_VENDORS = Object.freeze([
  'kilo',
  'opencode-bridge',
  'qoder-cn',
  'qoder',
  'workbuddy',
  'workbuddy-global',
  'cursor-subscription',
  'cursor',
])

/**
 * 通道是否属于「反代」。
 * @param {unknown} provider 通道 id。
 * @returns {boolean} 是则 true。
 */
export function isProxied(provider) {
  return typeof provider === 'string' && PROXIED_VENDORS.indexOf(provider) >= 0
}

/**
 * 模型名里的倍率：`GLM-5.3 · x0.79` / `Hy3 · x0.00`。
 *
 * 倍率前面**必须有分隔符**（空白、`·`、`(` 之类）。两个取舍：
 * - 少了这个要求，`x86`、`x1080` 这类型号名会被读成"86 倍""1080 倍"，
 *   把模型排到候选池最末（`freeOnly` 下等于被静默排除）——**误判的代价远大于漏判**；
 * - 代价是 `x0.79` 这种"整个名字就是倍率"的写法读不出来，退回通道默认值。
 *   实测各通道都不会这么写（WorkBuddy 固定是 `名称 · x0.79`），可以接受。
 */
const RATE_RE = /[\s(·]x(\d+(?:\.\d+)?)(?![0-9A-Za-z])/i

/** 免费标记：`free` 作为独立单词出现（`kilo-auto/free`、`free-tier`）。 */
const FREE_RE = /(?:^|[^A-Za-z])free(?:[^A-Za-z]|$)/i

/**
 * 从文本里读倍率。
 * @param {unknown} text 模型名或 id。
 * @returns {number|undefined} 倍率；没读到返回 undefined（**不是** 0，
 *   调用方必须把「没读到」与「读到 0」区分开：后者才是真免费）。
 */
export function rateOf(text) {
  if (typeof text !== 'string' || text === '') return undefined
  const matched = RATE_RE.exec(text)
  if (matched === null) return undefined
  const value = Number(matched[1])
  return Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * 文本里是否带免费标记。
 * @param {unknown} text 模型名或 id。
 * @returns {boolean} 命中返回 true。
 */
export function isFreeMarked(text) {
  return typeof text === 'string' && FREE_RE.test(text)
}

/**
 * 通道在并列时的次序。
 * @param {string} provider 通道 id。
 * @returns {number} 越小越先撞。
 */
export function vendorRank(provider) {
  const index = VENDOR_ORDER.indexOf(provider)
  return index < 0 ? VENDOR_ORDER.length : index
}

/**
 * 单个模型的费用比率。
 *
 * 优先级从高到低（ explicit 覆盖 > 名字里的倍率 > 免费标记 > 通道默认）：
 * 用户手写的 `cost` 是**明确意图**，必须压过任何启发式；名字里的倍率是
 * 厂商自己报的价（最可信的自动信号）；`free` 标记次之；通道默认最后。
 * @param {{provider: string, id: string, name?: string}} entry 模型条目。
 * @param {Record<string, number>} [overrides] 用户配置的 `provider/model` → 比率。
 * @returns {number} 比率（≥0）。
 */
export function costOf(entry, overrides) {
  const provider = typeof entry?.provider === 'string' ? entry.provider : ''
  const id = typeof entry?.id === 'string' ? entry.id : ''
  const name = typeof entry?.name === 'string' ? entry.name : ''
  const table = overrides !== null && typeof overrides === 'object' ? overrides : {}
  const key = provider + '/' + id
  const explicit = table[key]
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit >= 0) return explicit
  const rate = rateOf(name)
  if (rate !== undefined) return rate
  if (isFreeMarked(id) || isFreeMarked(name)) return 0
  const fallback = VENDOR_DEFAULT_COST[provider]
  return typeof fallback === 'number' ? fallback : DEFAULT_COST
}

/**
 * 候选条目的引用写法，同时用于 `exclude` 与 `cost` 的键。
 * @param {string} provider 通道 id。
 * @param {string} model 模型 id。
 * @returns {string} `provider/model`。
 */
export function refOf(provider, model) {
  return String(provider) + '/' + String(model)
}

/**
 * 把 `inputModalities` 规整成数组。
 * @param {unknown} modalities 原值。
 * @returns {readonly string[]} 规整后的模态列表；无法判断时返回空数组。
 */
export function normalizeModalities(modalities) {
  if (!Array.isArray(modalities)) return []
  const out = []
  for (const entry of modalities) if (typeof entry === 'string' && entry !== '') out.push(entry)
  return out
}

/**
 * 读一个「可能是 volatile 引用」的数组字段。
 *
 * 真实运行时 `z.array(...).volatile()` 会把字段解析成 `{get,set}`；单元测试与
 * 直接构造 config 的调用方传的是普通数组。两种都认，读失败当空数组。
 * @param {any} value 字段值或 volatile 引用。
 * @returns {any[]} 数组值。
 */
function listValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      const inner = value.get()
      return Array.isArray(inner) ? inner : []
    } catch {
      return []
    }
  }
  return Array.isArray(value) ? value : []
}

/**
 * 由「通道 + 模型清单」构造**有序候选池**。
 *
 * 排序键：**用户自定义优先级** → 费用比率 → 通道次序 → **通道自己给出的顺序**。
 * 前两项是「便宜的先用」；最后一项是**每个通道自己声明的优先顺序**
 * （`LlmRuntime.listModels()` 的契约就是 "adapter-preferred order"），
 * 比按名字字母序更贴近"这个通道自己推荐先撞哪个"，而且完全确定：
 * 同样的清单每次得到同样的候选池。
 *
 * `config.priority` 是 `provider/model` 列表（设置页里点 ↑↓ 的结果）：列到的按
 * 给定顺序排最前，没列到的仍按费用/通道次序排在后面。它是"人说了算"的覆盖层，
 * 用来纠正自动倍率推断的错（比如某通道不在厂商默认表里，被按 1 算了）。
 * @param {readonly {provider: string, models: readonly any[]}[]} views 每个通道的模型清单。
 * @param {object} [config] 本插件配置（`providers`/`exclude`/`cost`/`freeOnly`/`priority`）。
 * @returns {{provider: string, model: string, cost: number, modalities: readonly string[]}[]} 候选池。
 */
export function buildCandidates(views, config) {
  const options = config !== null && typeof config === 'object' ? config : {}
  const overrides = options.cost !== null && typeof options.cost === 'object' ? options.cost : {}
  const excludeList = Array.isArray(options.exclude) ? options.exclude : []
  const excluded = new Set(excludeList.filter((entry) => typeof entry === 'string'))
  const includeList = Array.isArray(options.providers) ? options.providers.filter((entry) => typeof entry === 'string') : []
  const only = includeList.length > 0 ? new Set(includeList) : null
  // 自 0.4.5 起的准入规则：**只收反代通道**（默认），倍率不再决定准入。
  const proxiedOnly = options.proxiedOnly !== false
  // 兼容保留：显式 `freeOnly: true` 才额外要求倍率为 0（老配置仍按老语义跑）。
  const freeOnly = options.freeOnly === true

  // 优先级：先出现的在前；重复项以第一次为准（页面去重前不该乱序）。
  const priorityRank = new Map()
  const priorityList = listValue(options.priority)
  for (const entry of priorityList) {
    if (typeof entry === 'string' && entry !== '' && !priorityRank.has(entry)) priorityRank.set(entry, priorityRank.size)
  }
  const MAX_RANK = Number.MAX_SAFE_INTEGER
  const rankOf = function (entry) {
    const at = priorityRank.get(refOf(entry.provider, entry.model))
    return at === undefined ? MAX_RANK : at
  }

  const out = []
  let order = 0
  for (const view of Array.isArray(views) ? views : []) {
    const provider = typeof view?.provider === 'string' ? view.provider : undefined
    if (provider === undefined || provider === '') continue
    // 自己的 route 永远不进候选池：否则一次失败会递归调用自己，直接死循环。
    if (provider === PROVIDER) continue
    if (only !== null && !only.has(provider)) continue
    if (excluded.has(provider)) continue
    // 「只轮换反代」开关：关掉即把所有注册通道都算进来（含自建的官方通道）。
    if (proxiedOnly && isProxied(provider) !== true) continue
    for (const model of Array.isArray(view?.models) ? view.models : []) {
      const id = typeof model?.id === 'string' ? model.id : undefined
      if (id === undefined || id === '') continue
      const ref = refOf(provider, id)
      if (excluded.has(ref)) continue
      const cost = costOf({ provider: provider, id: id, name: model?.name }, overrides)
      if (freeOnly && cost > 0) continue
      // `order` 记录"通道自己给出的顺序"，只在费用与通道都并列时起作用。
      out.push({
        provider: provider,
        model: id,
        cost: cost,
        modalities: normalizeModalities(model?.inputModalities),
        // 通道自己声明的推理档位（`{efforts:[{id,name}], defaultEffort}`）。
        // 只用于 All Auto 把用户选的总档位映射到该候选真正支持的那一档；
        // 缺失时就退化成"不转发档位"，绝不猜。
        reasoning: model?.reasoning,
        order: order,
      })
      order += 1
    }
  }

  out.sort(function (left, right) {
    // 优先级最高：列到的按给定顺序，没列到的（MAX_RANK）一律排后面。
    const leftRank = rankOf(left)
    const rightRank = rankOf(right)
    if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1
    if (left.cost !== right.cost) return left.cost - right.cost
    const rank = vendorRank(left.provider) - vendorRank(right.provider)
    if (rank !== 0) return rank
    return left.order - right.order
  })
  return out
}

/**
 * 本次调用从第几个候选开始。
 *
 * `rotate` 打开时每个新请求从上次的**下一个**开始，这就是「轮换」：
 * 多个免费模型/通道被轮流使用，而不是每次都撞同一个直到它挂掉。
 * @param {number} length 候选数量。
 * @param {number} cursor 上次的游标（只增不减）。
 * @param {boolean} rotate 是否轮换。
 * @returns {number} 起始下标；候选为空时返回 0。
 */
export function startIndex(length, cursor, rotate) {
  if (!Number.isInteger(length) || length <= 0) return 0
  if (rotate !== true) return 0
  const normalized = Number.isFinite(cursor) && cursor > 0 ? Math.floor(cursor) : 0
  return normalized % length
}

/**
 * 消息里是否含图片。
 *
 * 只用于「把不支持图片的候选排掉」：DSH 的图片请求会在目标适配器里失败，
 * 与其撞一次再轮换，不如一开始就不选它。
 * @param {readonly any[]} messages 请求消息。
 * @returns {boolean} 含图片块返回 true。
 */
export function hasImageContent(messages) {
  for (const message of Array.isArray(messages) ? messages : []) {
    const content = message?.content
    if (!Array.isArray(content)) continue
    for (const block of content) if (block !== null && typeof block === 'object' && block.type === 'image') return true
  }
  return false
}

/**
 * 按请求需求过滤候选池。
 *
 * 模态信息来自各通道的 `listModels()`，是**通道自己声明**的能力：
 * - 声明了能力且不含 `image` 的候选，在图片请求里被排到后面（见下）；
 * - 声明缺失（`undefined`/空）时**保留**候选——宁可撞一次拿到真实错误，
 *   也不要把一个其实能用的模型悄悄排除掉。
 *
 * 「排到后面」而不是「直接排除」是有依据的：宿主自己在派发时就会把图片投影成
 * 文字占位（`dsh-llm/src/index.ts:1087-1091` 的 `projectImagesForTextModel`），
 * 所以让不支持图片的通道硬失败既不准也无益；但把它排在后面能保证
 * 「同一份请求，能看图的那个先用」。
 * @param {readonly any[]} candidates 候选池。
 * @param {readonly any[]} messages 请求消息。
 * @returns {readonly any[]} 过滤并重新排序后的候选池。
 */
export function filterCandidates(candidates, messages) {
  const list = Array.isArray(candidates) ? candidates : []
  if (!hasImageContent(messages)) return list
  const capable = list.filter(function (entry) {
    return entry.modalities.length === 0 || entry.modalities.indexOf('image') >= 0
  })
  const blind = list.filter(function (entry) {
    return entry.modalities.length > 0 && entry.modalities.indexOf('image') < 0
  })
  // 稳定排序：能力相同的候选保持 `buildCandidates()` 给出的费用顺序。
  return capable.concat(blind)
}