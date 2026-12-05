/**
 * free-fallback —— 免费额度耗尽时的跨通道回退（`llm/stream` 瀑布上的窄路由器）。
 *
 * 为什么需要它：DSH 的重试策略（`ResolvedRetryPolicy`）只在**同一个 provider** 内退避，
 * 核心没有"这条通道额度用尽就换下一条"的概念；而 OpenCode 免费层的 `FREE_USAGE_LIMIT`
 * 是被刻意设计成**终态**的错误（不可重试、不轮换出口、不写冷却），所以一轮对话会直接失败。
 *
 * 本插件唯一做的事：在**还没有向用户输出任何内容**之前，如果原通道报"额度/免费层"类失败，
 * 就按配置顺序把同一个请求送给下一条**你已开通的免费通道**，并把结果原样转发。
 * 它不碰请求内容（`options` 对 Agent Loop 请求是深冻结的，只读不改），不碰出口 IP/身份，
 * 不做任何绕过配额的事——只是把"换个免费通道接着答"这件人工操作自动化。
 *
 * 边界（有意收窄，任何一条都不要放宽）：
 *   - 只在 `outputStarted === false` 时切换：已经吐过内容就绝不重放（那会重复计费/重复 tool 调用）；
 *   - 只对额度类失败切换（默认 `FREE_USAGE_LIMIT` / `FREE_TIER_GATE` / `QUOTA_EXCEEDED`），
 *     认证失败、上下文超限、本地错误一律不切换；
 *   - 只按 `config.targets` 里**显式声明**的目标切换，默认列表为空＝不配置就不生效；
 *   - 尝试次数有上限（默认 2），每次切换打一条可见日志，说明"从哪换到哪、原因为何"；
 *   - 不转发 `replayState`（那是原模型的回放凭据，喂给别的模型会串味），只透传 `usage`；
 *   - 不改变 `options.provider/model` 之外任何字段：温度、maxTokens、工具集沿用原请求。
 *
 * 实现要点（两处曾想当然、已被源码纠正，改动前务必先读）：
 *
 * 1) `llm/stream` 是 waterfall，`next()` 不带参数（回到同一份 options），所以换通道
 *    **不能**再调 `ctx.llm.stream()`，而是 `ctx.llm.prepareCall({provider,model,...}).stream(options)`。
 * 2) 但 `PreparedLlmCall.stream()` **并不会**绕过本瀑布：`dsh-llm` 的 `prepareCall()` 返回的
 *    `stream()` 内部走的是 `streamWithRegistration()`，它**无条件** `ctx.waterfall('llm/stream', …)`
 *    （`dsh-llm/src/index.ts:985-1000` 与 `:1156-1166`）。也就是说，我们转发给目标通道的那一次
 *    调用会**再进一次本监听器**。若没有重入保护，目标通道也失败时会一层层再试一遍同样的
 *    目标列表（最坏 3^depth 次请求），对"按 IP 每小时 200 次"的 Kilo 是致命的。
 *    → 见 `guards`：转发期间把目标 `provider\0model` 记下来，内层监听器直接放行。
 */

/** 插件名（cordis 行名）；行 id 由 cordis.patch.yml 决定。 */
export const name = 'free-fallback'

/** 需要 `llm` 服务：`prepareCall` 用来绕过瀑布直连目标适配器。 */
export const inject = ['llm']

/**
 * 额度耗尽类错误码。
 *
 * 这里只列宿主 `@deepseek-ai/dsh-llm` **真实会发**的码：`QUOTA` / `ACCOUNT_QUOTA`
 * 是内建 `LlmError` 的码（`QUOTA_EXCEEDED` / `QUOTA_EXHAUSTED` 在宿主里根本不存在，
 * 早期版本写进配置只是文档笔误）；`FREE_USAGE_LIMIT`（OpenCode 免费层）、
 * `FREE_TIER_GATE`（Kilo 免费层门控）是第三方包原样透传的码。
 *
 * 末尾两个历史别名仅为兼容旧配置与旧测试保留：它们永远不会从宿主出现，保留不会误伤。
 */
export const QUOTA_CODES = Object.freeze([
  'FREE_USAGE_LIMIT',
  'FREE_TIER_GATE',
  'QUOTA',
  'ACCOUNT_QUOTA',
  'QUOTA_EXCEEDED',
  'QUOTA_EXHAUSTED',
])

/** 短时限流类错误码（429 / 冷却）——语义是"稍后再来"，同样可以换一条免费通道。 */
export const RATE_CODES = Object.freeze(['RATE_LIMIT', 'EGRESS_COOLING', 'TOO_MANY_REQUESTS'])

/**
 * 明确**不可**切换的错误码。 veto 优先级高于任何文本兜底：
 * 认证失败换通道没意义，上下文超限换模型只会浪费目标额度，本地错误更不该重放。
 */
export const NEVER_SWITCH_CODES = Object.freeze([
  'ABORTED',
  'AUTH',
  'AUTHENTICATION',
  'UNAUTHORIZED',
  'INVALID_REQUEST',
  'INVALID_REQUEST_ERROR',
  'CONTEXT_WINDOW_EXCEEDED',
  'UNSUPPORTED_MODEL',
  'UNSUPPORTED_MODALITY',
  'UNSUPPORTED_REASONING_EFFORT',
  'INVALID_REPLAY_STATE',
  'INVALID_PREPARED_CALL',
  'NO_ADAPTER',
  'MODEL_NOT_FOUND',
])

/** 所有可切换的码（额度 + 限流）。 */
export const SWITCH_CODES = Object.freeze([...QUOTA_CODES, ...RATE_CODES])

/** 默认不参与回退的调用目的（内部调用，回退只增加噪声与费用）。按子串匹配。 */
export const DEFAULT_EXCLUDED_PURPOSES = Object.freeze(['compaction', 'summarize', 'title', 'memory'])

/** 视为"已向用户输出内容"的块类型。一旦出现就不再切换。 */
function isContentChunk(chunk) {
  switch (chunk?.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return typeof chunk.text !== 'string' || chunk.text.length > 0
    // 内容块的开头：虽然本身没有文字，但工具/文本已经开始下发，
    // 此时再切通道会在用户眼前凭空冒出第二份回答。
    case 'block-start':
    case 'tool-call-delta':
      return true
    default:
      return false
  }
}

/**
 * 判定一条失败是否值得切换，并归一化成 `{message, code, kind, status, retryAfterMs}`。
 *
 * 判定顺序（顺序本身就是防线）：
 *   1. veto 码 → 永不切换（即使消息里含 "429"）；
 *   2. 已知额度码 / 限流码 → 按码切换；
 *   3. `status === 429` → 限流（第三方错误码千奇百怪，HTTP 状态更可靠）；
 *   4. 仅当**没有** status 且 code 未分类时，才用 narrowly 的文本匹配兜底
 *      （`UNKNOWN` / `PROVIDER_ERROR` / `HTTP_<n>` 这些码）。
 *
 * 刻意不做文本兜底的情况：带 status 的失败（码优先）、中文错误文案、"throttled"
 * 这类宽泛词——它们误判成限流会让认证/参数错误也被拿去换目标通道。
 */
export function switchFailureOf(failure) {
  if (!failure || typeof failure !== 'object') return undefined
  const code = typeof failure.code === 'string' ? failure.code : undefined
  if (code && NEVER_SWITCH_CODES.includes(code)) return undefined

  const message = String(failure.message ?? '')
  const status = typeof failure.status === 'number' ? failure.status : undefined
  const retryAfterMs = typeof failure.providerRetryAfterMs === 'number'
    ? failure.providerRetryAfterMs
    : undefined
  const base = { ...failure, message, code, status, retryAfterMs }

  if (code && QUOTA_CODES.includes(code)) return { ...base, kind: 'quota' }
  if (code && RATE_CODES.includes(code)) return { ...base, kind: 'rate' }

  if (status === 429) return { ...base, code: code ?? 'RATE_LIMIT', kind: 'rate' }

  if (status === undefined && (!code || ['UNKNOWN', 'PROVIDER_ERROR', 'PROVIDER_HTTP_ERROR', 'HTTP_429'].includes(code) || /^HTTP_\d+$/.test(code))) {
    if (/\b429\b|too many requests|rate.?limit/i.test(message)) {
      return { ...base, code: code ?? 'RATE_LIMIT', kind: 'rate' }
    }
  }
  return undefined
}

/**
 * 从一个 `finish` 块里取出"可切换失败"；不是就返回 undefined。
 * 适配器把上游错误作为 `{type:'finish', reason:{kind:'error'|'aborted', failure}}` 下发，
 * 而不是抛异常——所以必须同时处理"块"和"异常"两种形态。
 */
export function quotaFailureOf(chunk) {
  if (chunk?.type !== 'finish') return undefined
  const reason = chunk.reason
  if (!reason || (reason.kind !== 'error' && reason.kind !== 'aborted')) return undefined
  return switchFailureOf(reason.failure)
}

/**
 * 异常形态同理：先看 `error`，再看 `error.failure`（适配器两种都会用）。
 * 归一化成普通对象，避免把 `Error` 实例直接塞进 `finish` 块。
 */
export function switchFailureOfError(error) {
  if (!error) return undefined
  const normalize = (candidate) => {
    const normalized = switchFailureOf(candidate)
    if (!normalized) return undefined
    const out = { message: String(candidate.message ?? normalized.code), code: normalized.code }
    if (normalized.kind !== undefined) out.kind = normalized.kind
    if (normalized.status !== undefined) out.status = normalized.status
    if (normalized.retryAfterMs !== undefined) out.providerRetryAfterMs = normalized.retryAfterMs
    return out
  }
  return normalize(error) ?? normalize(error.failure)
}

/** 兼容旧名称。 */
export const quotaFailureOfError = switchFailureOfError

/** 这条调用是否允许回退（目的、provider、开关）。 */
export function eligibleRequest(options, config) {
  if (config.enabled === false) return false
  const purpose = typeof options?.purpose === 'string' ? options.purpose.toLowerCase() : ''
  const excluded = config.excludedPurposes ?? DEFAULT_EXCLUDED_PURPOSES
  if (purpose && excluded.some((needle) => purpose.includes(String(needle).toLowerCase()))) return false
  const from = config.from
  if (Array.isArray(from) && from.length > 0 && !from.includes(options?.provider)) return false
  return true
}

/** 把它彻底关掉：失败路径上被丢弃的上游流必须显式关闭，否则响应体不排空、socket 不释放。 */
export async function closeIterator(iterator) {
  if (!iterator || typeof iterator.return !== 'function') return
  try {
    await iterator.return()
  } catch {
    // `.return()` 自己也可能抛（已结束/已中止的流），绝不让它污染主链路
  }
}

/**
 * 读流直到"出现内容 / 正常结束 / 额度失败"三者之一。
 * 期间**不向调用方 yield 任何块**，所以返回前用户什么都没看到——这正是"可以安全换通道"的判据。
 *
 * @param signal 调用方的 AbortSignal。适配器不一定把 abort 传到 reader 上，所以这里自己看一眼：
 *               已中止就不再往后泵，把手里的块原样交回（不换通道、不丢弃）。
 * @returns `{ outcome: 'content'|'end', head, iterator }` 或 `{ outcome: 'quota', finish }`
 */
export async function pullHead(iterator, signal) {
  const head = []
  for (;;) {
    if (signal?.aborted) return { outcome: 'end', head, iterator }
    const step = await iterator.next()
    if (step.done) return { outcome: 'end', head, iterator }
    const chunk = step.value
    if (chunk?.type === 'finish') {
      if (quotaFailureOf(chunk)) return { outcome: 'quota', head, finish: chunk, iterator }
      head.push(chunk)
      return { outcome: 'end', head, iterator }
    }
    if (isContentChunk(chunk)) {
      head.push(chunk)
      return { outcome: 'content', head, iterator }
    }
    head.push(chunk)
  }
}

/** 重入保护的键：同一次转发内部再进瀑布时，用最终的 provider/model 命中。 */
function streamKey(options) {
  return `${options?.provider ?? ''}\0${options?.model ?? ''}`
}

/** 用目标通道开一条流：绕过瀑布，直接拿目标适配器的 stream。 */
async function openTarget(target, options, deps) {
  const prepared = await deps.prepareCall(
    {
      provider: target.provider,
      model: target.model,
      reasoningEffort: options.reasoningEffort,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      stop: options.stop,
    },
    options.signal,
  )
  // 复制一份可写的 options：原对象对 Agent Loop 请求是深冻结的，改不得。
  const resolved = prepared.config ?? {}
  // 控制字段必须取 `prepared.config` 的**生效值**，不能沿用原 options：
  // `PreparedLlmCall.stream()` 会用 `callConfigEquals()` 校验"这次下发的 options 是否还是
  // 当初 prepareCall 的那份配置"（只比 provider/model/reasoningEffort/temperature/maxTokens/stop），
  // 而 `resolveCallWithInfo` 会把目标模型的默认值填进配置。若原请求没写 maxTokens、
  // 而目标模型有默认值，沿用 undefined 就会撞 `INVALID_PREPARED_CALL` → 静默不回退。
  const forwarded = {
    ...options,
    provider: resolved.provider ?? target.provider,
    model: resolved.model ?? target.model,
    reasoningEffort: resolved.reasoningEffort,
    temperature: resolved.temperature,
    maxTokens: resolved.maxTokens,
    stop: resolved.stop,
  }
  // 关键：`prepared.stream()` 内部**同步**进入 llm/stream 瀑布（streamWithRegistration →
  // ctx.waterfall），所以守卫必须在调用它之前就位；等它返回再加已经晚了。
  // 键用生效后的 provider/model：内层瀑布拿到的正是这份 forwarded options。
  const key = streamKey(forwarded)
  if (deps.guards) deps.guards.add(key)
  try {
    return { stream: prepared.stream(forwarded), key }
  } catch (error) {
    if (deps.guards) deps.guards.delete(key)
    throw error
  }
}

/** 去掉 `finish.replayState`：那是原模型的回放凭据，属于另一个通道的语义。 */
function stripReplay(chunk) {
  if (chunk?.type !== 'finish' || !chunk.reason || !('replayState' in chunk.reason)) return chunk
  const { replayState: _dropped, ...reason } = chunk.reason
  return { ...chunk, reason }
}

/**
 * 核心：选出一条能用的流，返回 `{ iterator, head, via }`。
 * 若最终没有可用的替代通道，则原样抛出/返回原失败，由 apply 决定怎么交回给 DSH。
 *
 * 注意 `next()` 的契约（已核对内核 `@deepseek-ai/dsh-llm/lib/index.js` +
 * `@deepseek-ai/cordis/lib/index.js` 的 `waterfall`）：它是**同步**返回
 * `AsyncIterable<StreamChunk>` 的普通函数（最内层是 `async * adapterStream(...)`），
 * 且 cordis 对每个监听器的 `next` 加了 `called` 标志——**重复调用会抛
 * `next() called multiple times`**，所以这里只允许调用一次。
 *
 * @param options 深冻结的 GenerateOptions（只读）
 * @param next    waterfall 的 next：调用它才到达"原 provider"的适配器
 * @param deps    `{ prepareCall, log, config }`
 */
export async function acquireStream(options, next, deps) {
  const config = deps.config ?? {}
  const log = deps.log ?? (() => {})
  // 上限从 3 放宽到 8：默认长链是 kilo → workbuddy → cursor-subscription → qoder-cn
  // 共 4 条目标，旧上限 3 会把最后一条静默截断（配了 4 条却永远撞不到 qoder）。
  // 仍然设硬上限，避免一份误写的配置把同一次请求放大成几十次上游调用。
  const maxAttempts = Math.max(0, Math.min(8, Number(config.maxAttempts ?? 2)))

  // next() 本身也可能同步抛（或返回非 iterable）。放进 try 里，额度类错误同样能触发切换，
  // 而不是直接穿透本插件、把一次本可救回的调用变成硬失败。
  let iterator
  let head
  try {
    const primary = next()
    iterator = primary[Symbol.asyncIterator]()
    head = await pullHead(iterator, options.signal)
  } catch (error) {
    await closeIterator(iterator)
    const failure = quotaFailureOfError(error)
    if (!failure || !eligibleRequest(options, config)) throw error
    log({ level: 'warn', message: `原通道 ${options.provider} 报告 ${failure.code}，尝试切到下一条免费通道`, failure })
    return await fallback(options, failure, deps, maxAttempts, log, config)
  }

  if (head.outcome !== 'quota') return { iterator, head: head.head, via: null }

  const failure = quotaFailureOf(head.finish)
  await closeIterator(iterator)
  if (!eligibleRequest(options, config)) return { iterator: null, head: [], via: null, finish: head.finish }
  log({ level: 'warn', message: `原通道 ${options.provider} 报告 ${failure.code}，尝试切到下一条免费通道`, failure })
  return await fallback(options, failure, deps, maxAttempts, log, config)
}

/** 依次尝试目标通道，直到有一条真的吐出了内容（或正常结束）。 */
async function fallback(options, failure, deps, maxAttempts, log, config) {
  const targets = Array.isArray(config.targets) ? config.targets : []
  const usable = targets
    .filter((t) => t && typeof t.provider === 'string' && t.provider.length > 0)
    .filter((t) => t.provider !== options.provider || t.model !== options.model)
    .slice(0, maxAttempts)

  for (const target of usable) {
    if (options.signal?.aborted) break
    let targetIterator
    let guardKey
    let keepGuard = false
    try {
      // openTarget 在调用 prepared.stream() **之前**就已登记 guardKey：
      // 内层 waterfall 重入时监听器能看到它并直接放行，不会递归轮换。
      const opened = await openTarget(target, options, deps)
      guardKey = opened.key
      targetIterator = opened.stream[Symbol.asyncIterator]()
      // prepareCall 可能耗时，期间用户可能已经点了取消——此时别再花钱开新流。
      if (options.signal?.aborted) {
        await closeIterator(targetIterator)
        break
      }
      const probe = await pullHead(targetIterator, options.signal)
      if (probe.outcome === 'quota') {
        await closeIterator(targetIterator)
        const targetFailure = quotaFailureOf(probe.finish)
        log({ level: 'warn', message: `目标通道 ${target.provider} 同样${targetFailure?.kind === 'rate' ? '限流' : '额度不足'}，继续下一个` })
        continue
      }
      log({
        level: 'info',
        message: `已从 ${options.provider} 切到 ${target.provider}${target.model ? `/${target.model}` : ''}（${failure.kind === 'rate' ? '限流' : '额度'} ${failure.code}）`,
      })
      // 注意：guardKey 保留到整条流结束（routedChunks 的 finally），
      // 而不是在 probe 成功后就清除——后续 `iterator.next()` 仍可能重入瀑布。
      keepGuard = true
      return { iterator: probe.iterator, head: probe.head, via: target, finish: null, guardKey }
    } catch (error) {
      await closeIterator(targetIterator)
      log({ level: 'warn', message: `目标通道 ${target.provider} 不可用：${String(error?.message ?? error)}` })
    } finally {
      // 只有失败路径才立即清除；成功路径的 guardKey 交给 routedChunks 收尾。
      if (!keepGuard && guardKey && deps.guards) deps.guards.delete(guardKey)
    }
  }

  return { iterator: null, head: [], via: null, finish: { type: 'finish', reason: { kind: 'error', failure } } }
}

/**
 * `apply` 里真正挂到瀑布上的实现：读流、按需切换、原样转发。
 * 导出成函数便于用假的 llm 服务做离线测试（见 `.verify/fallback/`）。
 */
export async function* routedChunks(options, next, deps) {
  const picked = await acquireStream(options, next, deps)
  if (!picked.iterator) {
    if (picked.finish) yield picked.finish
    return
  }
  try {
    for (const chunk of picked.head) yield picked.via ? stripReplay(chunk) : chunk
    for (;;) {
      const step = await picked.iterator.next()
      if (step.done) return
      yield picked.via ? stripReplay(step.value) : step.value
    }
  } finally {
    // 消费者提前停止时（用户取消、WebView 关闭、安卓切后台触发的 abort），`for await` 会 break
    // 让本生成器关闭，但**内层迭代器不会跟着关闭**：上游响应体不排空、socket 不释放，
    // 移动网络下还会让 radio 一直醒着。安卓 FD 更少，这类泄漏最先在那里咬人。
    await closeIterator(picked.iterator)
    if (picked.guardKey && deps.guards) deps.guards.delete(picked.guardKey)
  }
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return

  // 所有并发请求共用一套 guards；用键（而非全局布尔）以免两个同时进行的请求互相放行。
  const guards = new Set()
  const log = (entry) => {
    try {
      const text = `[free-fallback] ${entry.message}`
      if (entry.level === 'info') ctx.logger?.info?.('plugin', text)
      else ctx.logger?.warn?.('plugin', text)
    } catch {
      // 日志失败绝不影响主链路
    }
  }

  ctx.on('llm/stream', (options, next) => {
    // 转发目标自己重进瀑布时直接放行：它已经是我们选好的通道，
    // 再切换一次既是浪费额度，也可能把同一段内容重复输出给用户。
    if (guards.has(streamKey(options))) return next()
    const prepareCall = ctx.llm?.prepareCall
    if (typeof prepareCall !== 'function') return next()
    const targets = config.targets
    if (!Array.isArray(targets) || targets.length === 0) return next()
    if (!eligibleRequest(options, config)) return next()
    return routedChunks(options, next, {
      prepareCall: (callConfig, signal) => prepareCall.call(ctx.llm, callConfig, signal),
      log,
      config,
      guards,
    })
  })
}