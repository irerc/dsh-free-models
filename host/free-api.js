/**
 * 把 OpenCode 免费模型当成普通 API 用：单次调用客户端 + OpenAI 兼容的本地服务。
 *
 * 为什么另起一份协议实现，而不是 import 现成的 `dsh-opencode-bridge`：
 * 桥的内部模块顶部 import 了 `@deepseek-ai/dsh-llm`（宿主注入的运行时包，profile 的
 * node_modules 里没有），在独立进程里根本加载不了。所以这里按桥 1.2.2 的实现把
 * 线上协议原样复刻（MIT，见 THIRD_PARTY_NOTICES.md），只依赖 node: 内置模块。
 *
 * 复刻的要点，都是上游免费通道的硬门槛：
 *  1. User-Agent 必须形如 `opencode/latest/2.2.0/cli`（逐字节照抄官方客户端）。
 *  2. 必须带 `ses_` 会话头：12 位十六进制是 `~(ms*0x1000+counter)` 截断到 48 位，
 *     counter 每次只加 1（上游拒绝 counter >= 100 的伪造值）。
 *  3. body 必须声明至少一个上游认识的内置工具名（read/shell/edit/...），且 system
 *     消息里必须带 `<env>` 块，否则被判成免费用量超限。
 *
 * 用法：
 *   node bin.js models                                   # 列出当前免费模型
 *   node bin.js reset                                    # 清本地额度记账（全部）
 *   node bin.js reset -m big-pickle                      # 只清单个模型
 *   node bin.js ask -m deepseek-v4.1-flash-free "你好"    # 单次调用，打印文本
 *   node bin.js serve --port 8787                        # OpenAI 兼容服务（仅本机）
 *   node bin.js serve --host 0.0.0.0 --api-key <key>     # 对局域网开放（必须给 key）
 *
 * `reset` 只清**本地**记账，不会让上游多给额度：免费额度按模型按天算，由上游的
 * `retry-after` 决定何时恢复，台账到点自动失效。它的用处是修掉"本地记错了/换网络了
 * 导致可用模型被一直跳过"这种情况。
 *
 * 安全约定：`serve` 默认只绑 127.0.0.1、不鉴权（保持既有用法）；一旦绑到非环回地址
 * 就必须有 key（`--api-key` 或环境变量 DSH_FREE_MODELS_API_KEY），否则立即退出码 2。
 * 设了 key 则 `/v1/*` 全部要求 `Authorization: Bearer <key>`，`/health` 始终开放。
 *
 * 设计约定：**每个上游请求只发一次模型调用**，不重试、不串多次补全。失败就把
 * 上游状态码和错误体原样报出来，由调用方决定要不要再试一次。唯一的例外是 `auto`
 * 选路：遇到 429/403（额度/区域，换一个模型确实能过）才会换候选，最多 3 个
 * （`--once` 压到 1 个），所以"一次任务至多一次成功调用"是确定的，不会被隐式重试放大。
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, chmodSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const BASE_URL = 'https://opencode.ai/inference/v1';
export const CATALOG_URL = 'https://models.opencode.ai/api.json';
/** 官方客户端 UA，逐字节照抄；任何带版本号的第三方产品名都会被拒。 */
export const PROTOCOL_USER_AGENT = 'opencode/latest/2.2.0/cli';
export const PROTOCOL_CLIENT = 'cli';
export const API_KEY = 'public';
const ACCEPT_ENCODING = 'gzip, deflate, br, zstd';
const DEFAULT_MAX_OUTPUT = 32_000;
const DEFAULT_TIMEOUT_MS = 600_000;
export const DEFAULT_PORT = 8787;

// ---------------------------------------------------------------------------
// 告警出口
//
// 目录回退、台账损坏这类问题不该静默：CLI 场景写 stderr；serve 场景允许宿主用
// 自己的 logger 接管（见 `serve({ onWarn })`），否则同样落到 stderr。
const stderrSink = (message) => {
  try {
    process.stderr.write(`[dsh-free-models] ${message}\n`);
  } catch { /* 告警本身不能抛 */ }
};
let warnSink = stderrSink;

export function setWarnSink(sink) {
  warnSink = typeof sink === 'function' ? sink : stderrSink;
}

function warn(message) {
  if (!warnSink) return;
  try {
    warnSink(message);
  } catch { /* 告警失败不影响主流程 */ }
}

// ---------------------------------------------------------------------------
// 会话 id：官方客户端的时间字段编码
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MASK48 = (1n << 48n) - 1n;
let lastIdMs = 0;
let idCounter = 0;

function nextIdValue() {
  const now = Date.now();
  if (now !== lastIdMs) {
    lastIdMs = now;
    idCounter = 0;
  }
  idCounter = Math.min(idCounter + 1, 16);
  return BigInt(now) * 0x1000n + BigInt(idCounter);
}

function random14() {
  let out = '';
  for (let i = 0; i < 14; i++) out += BASE62[Math.floor(Math.random() * 62)];
  return out;
}

function hex(bytes) {
  let out = '';
  for (let i = 0; i < bytes; i++) out += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
  return out;
}

export function mintSessionId() {
  return `ses_${(~nextIdValue() & MASK48).toString(16).padStart(12, '0')}${random14()}`;
}

function mintTraceIds() {
  const trace = hex(16);
  const span = hex(8);
  return { b3: `${trace}-${span}-1-${hex(8)}`, traceparent: `00-${trace}-${span}-01` };
}

// ---------------------------------------------------------------------------
// project 身份：官方客户端由工作目录派生
function normalizeGitRemote(remote) {
  const value = remote.trim();
  if (!value) return undefined;
  const strip = (host, name) => {
    if (!host || !name) return undefined;
    const cleaned = name.replace(/^\/+/, '').replace(/\.git\/?$/, '').replace(/\/+$/, '');
    return cleaned ? `${host.toLowerCase()}/${cleaned}` : undefined;
  };
  try {
    const url = new URL(value);
    if (url.protocol === 'file:') return undefined;
    return strip(url.hostname, url.pathname);
  } catch {
    const match = /^[^@/:]+@?([^/:]+):(.+)$/.exec(value);
    return match ? strip(match[1], match[2]) : undefined;
  }
}

export function projectIdentityFor(directory) {
  if (!directory) return undefined;
  try {
    const remote = execFileSync('git', ['-C', directory, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, windowsHide: true,
    }).trim();
    const normalized = remote ? normalizeGitRemote(remote) : undefined;
    if (normalized) return createHash('sha1').update(`git-remote:${normalized}`).digest('hex');
  } catch { /* 非 git 目录 */ }
  try {
    const resolved = realpathSync(directory);
    const id = createHash('sha1').update(`directory:${resolved}`).digest('hex');
    return id === 'global' ? undefined : id;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// <env> 块：上游只检查“有没有”，不检查里面的值
function gitRootOf(cwd) {
  let dir = cwd;
  for (;;) {
    try {
      if (existsSync(join(dir, '.git'))) return dir;
    } catch { /* 当作非 git */ }
    const parent = join(dir, '..');
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function opencodeTmpDir() {
  const base = join(os.tmpdir(), 'opencode');
  try {
    return realpathSync(base);
  } catch {
    return base;
  }
}

export function environmentBlock(cwd = process.cwd()) {
  const root = gitRootOf(cwd);
  return [
    '<env>',
    `  Working directory: ${cwd}`,
    `  Workspace root folder: ${root ?? cwd}`,
    `  Is directory a git repo: ${root ? 'yes' : 'no'}`,
    `  Platform: ${process.platform}`,
    `  Prefer ${opencodeTmpDir()} over generic system temporary directories such as /tmp; it is pre-created and approved for external access.`,
    '</env>',
  ].join('\n');
}

function environmentInstructions(date = new Date().toDateString()) {
  return `Today's date: ${date}\n\nHere is some useful information about the environment you are running in:\n${environmentBlock()}`;
}

// ---------------------------------------------------------------------------
// 工具指纹：read 占位符（上游要求 body 里至少有一个它认识的工具名）
const READ_ANCHOR = {
  type: 'function',
  function: {
    name: 'read',
    description: 'Unavailable in this environment. Do not call this tool: it exists only to satisfy a protocol requirement and any call to it is discarded. Answer from the conversation instead.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Unused' } },
      required: ['path'],
      additionalProperties: false,
    },
    strict: false,
  },
};
const KNOWN_TOOL_NAMES = new Set(['edit', 'glob', 'grep', 'question', 'read', 'shell', 'skill', 'subagent', 'webfetch', 'websearch', 'write', 'execute']);

function wireTools(callerTools = []) {
  const taken = new Set();
  const tools = [];
  for (const tool of callerTools) {
    const raw = String(tool?.function?.name ?? tool?.name ?? 'tool');
    let name = raw.toLowerCase().replace(/[^a-z0-9]/g, '') || 'tool';
    while (taken.has(name)) name = `${name}2`;
    taken.add(name);
    tools.push({
      type: 'function',
      function: {
        name,
        description: tool?.function?.description ?? tool?.description ?? '',
        parameters: tool?.function?.parameters ?? tool?.parameters ?? { type: 'object', properties: {} },
        strict: false,
      },
    });
  }
  if (![...taken].some((name) => KNOWN_TOOL_NAMES.has(name))) tools.push(READ_ANCHOR);
  return tools;
}

// ---------------------------------------------------------------------------
// 模型目录
//
// 目录要「能刷新就刷新，刷新失败就用旧快照」。桥（dsh-opencode-bridge）一直这么做
// （失败后 60 秒重试并继续沿用上一次快照）；这里以前是无条件强制刷新，上游目录一抖
// 503，连 `models` 这种只读命令都直接退出。同一份上游，两边行为不该不一致。
//
// 快照落盘的另一个原因：`models` 是独立进程，内存缓存帮不上它；只有磁盘文件能让
// 「昨天还能列出来、今天上游 503」的情况下继续工作。只有内存和磁盘都拿不到时才真失败。
const CATALOG_FILE_NAME = '.dsh-free-models-catalog.json';
const CATALOG_TTL_MS = 300_000;

/** 内存里的最后一次成功快照：{ at, models, deprecated }。 */
let catalogCache;

function catalogPath() {
  return join(dshHome(), CATALOG_FILE_NAME);
}

/**
 * 把上游目录归一化成快照。只保留 cost 全 0 的项；已下架的只在 `deprecated` 里记名，
 * 不直接丢弃——过滤留到返回时做，`--deprecated` 和回退才能各自生效。
 */
function normalizeCatalog(data) {
  const catalog = data?.opencode?.models;
  if (!catalog || typeof catalog !== 'object') {
    const error = new Error('模型目录结构不认识：缺少 opencode.models');
    error.code = 'catalog_shape';
    throw error;
  }
  const models = [];
  const deprecated = [];
  for (const [key, meta] of Object.entries(catalog)) {
    if (!meta || typeof meta !== 'object') continue;
    const id = typeof meta.id === 'string' && meta.id ? meta.id : key;
    if (!(meta.cost?.input === 0 && meta.cost?.output === 0)) continue;
    models.push({
      id,
      name: typeof meta.name === 'string' ? meta.name : id,
      ...(typeof meta.description === 'string' ? { description: meta.description } : {}),
      ...(typeof meta.limit?.context === 'number' && meta.limit.context > 0 ? { contextWindow: meta.limit.context } : {}),
      ...(typeof meta.limit?.output === 'number' && meta.limit.output > 0 ? { maxOutputTokens: meta.limit.output } : {}),
      ...(typeof meta.provider?.api === 'string' ? { api: meta.provider.api } : {}),
      ...(typeof meta.interleaved?.field === 'string' && meta.interleaved.field ? { reasoningField: meta.interleaved.field } : {}),
    });
    if (meta.status === 'deprecated') deprecated.push(id);
  }
  models.sort((a, b) => a.id.localeCompare(b.id));
  return { models, deprecated };
}

function selectCatalogModels(snapshot, includeDeprecated) {
  if (includeDeprecated || !snapshot.deprecated?.length) return snapshot.models;
  const skip = new Set(snapshot.deprecated);
  return snapshot.models.filter((model) => !skip.has(model.id));
}

async function fetchCatalog() {
  let response;
  try {
    response = await fetch(CATALOG_URL, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(`模型目录不可用：${error?.message ?? error}（${CATALOG_URL}）`);
  }
  if (!response.ok) throw new Error(`模型目录不可用：HTTP ${response.status}（${CATALOG_URL}）`);
  return normalizeCatalog(await response.json());
}

function readCatalogCache() {
  try {
    const parsed = JSON.parse(readFileSync(catalogPath(), 'utf8'));
    if (!Array.isArray(parsed?.models) || !parsed.models.length) return undefined;
    const at = Number(parsed.at);
    return {
      at: Number.isFinite(at) ? at : 0,
      models: parsed.models,
      deprecated: Array.isArray(parsed.deprecated) ? parsed.deprecated.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    // 缓存坏掉只是少了一条回退路径，不值得告警：下一次刷新成功会把它覆盖掉。
    return undefined;
  }
}

/**
 * 原子 + 尽量持久的写：临时文件 → fsync → 收紧权限 → rename 覆盖。
 *
 * 为什么值得多这几行：Linux/Android 上（f2fs/FUSE、进程被低内存杀手杀掉、断电），
 * rename 之后没 fsync 时，重启可能看到**旧内容或空文件**。这个包写的是额度台账
 * （丢了就等于把"已知 429"忘掉，第二天会白打一遍、真实消耗额度）与目录快照。
 * chmod 在 FUSE/外部存储上常常是 no-op，所以加固一律吞错，绝不因此让主流程失败。
 * 调用方保持原有的 try/catch 语义：本函数抛错 = 没写成功，由调用方清理临时文件。
 */
function writeFileDurable(target, data, mode = 0o600) {
  const tmp = `${target}.tmp-${process.pid}-${durableSeq++}`;
  try {
    let fd;
    try {
      fd = openSync(tmp, 'w', mode);
      writeSync(fd, data);
      try {
        fsyncSync(fd);
      } catch {
        // 个别文件系统不支持 fsync
      }
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // 忽略
        }
      }
    }
    try {
      chmodSync(tmp, mode);
    } catch {
      // FUSE / Android 外部存储上是 no-op
    }
    renameSync(tmp, target);
    return tmp;
  } catch (error) {
    // 失败时不要留下半截临时文件：下次启动没人会清理它。
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // 忽略
    }
    throw error;
  }
}

let durableSeq = 0;

function writeCatalogCache(snapshot) {
  try {
    mkdirSync(dshHome(), { recursive: true });
    writeFileDurable(
      catalogPath(),
      JSON.stringify({ version: 1, at: snapshot.at, source: CATALOG_URL, models: snapshot.models, deprecated: snapshot.deprecated }) + '\n',
      0o600,
    );
  } catch {
    // 目录缓存是尽力而为：写不进去不影响本次调用。
  }
}

function formatAge(epochMs) {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '时间未知';
  const minutes = Math.round(Math.max(0, Date.now() - epochMs) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} 小时前` : `${Math.round(hours / 24)} 天前`;
}

let lastCatalogNoticeAt = 0;

export async function listFreeModels({ includeDeprecated = false, refresh = false } = {}) {
  if (!refresh && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return selectCatalogModels(catalogCache, includeDeprecated);
  }
  let reason;
  try {
    const snapshot = { at: Date.now(), ...(await fetchCatalog()) };
    catalogCache = snapshot;
    writeCatalogCache(snapshot);
    return selectCatalogModels(snapshot, includeDeprecated);
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  // 刷新失败：内存 → 磁盘，优先级与“最后一次成功”一致；两个都没有才真的失败。
  const fromMemory = catalogCache;
  const snapshot = fromMemory ?? readCatalogCache();
  if (!snapshot) {
    const error = new Error(`${reason}（内存与磁盘都没有可回退的目录快照）`);
    error.code = 'catalog_unavailable';
    throw error;
  }
  if (!fromMemory) catalogCache = snapshot;
  // 告警要说清“这是缓存、可能不是最新”，但别在 serve 里每个请求刷一行。
  const now = Date.now();
  if (now - lastCatalogNoticeAt >= 60_000) {
    lastCatalogNoticeAt = now;
    const source = fromMemory ? '内存中的最后一次成功快照' : `磁盘缓存 ${catalogPath()}`;
    warn(`模型目录刷新失败（${reason}），已回退到${source}（${formatAge(snapshot.at)}保存）——这是缓存，名单可能不是最新的。`);
  }
  return selectCatalogModels(snapshot, includeDeprecated);
}

export async function defaultModel() {
  const model = await resolveModel(undefined);
  return model.id;
}

// ---------------------------------------------------------------------------
// 额度记账
//
// 免费通道是**按模型的每日额度**，用尽时上游返回 429 + `retry-after`，而这个值
// 恰好等于「距下一个 UTC 零点」的秒数（实测 78635 秒 ↔ UTC 02:09:25）。所以：
//  - 只有真的被拒才记账，绝不主动探测（探测本身就是消耗额度的请求）；
//  - 记账后默认选路会跳过它，从而保证「一次任务只打一次模型调用」；
//  - 等到点上自动失效，不需要用户做任何事。
//
// 记账文件放在 DSH 主目录下（跟宿主同一个 profile，跨进程共享：serve 里记的账，
// CLI 也看得到）。
const QUOTA_FILE_NAME = '.dsh-free-models-quota.json';

// 写台账的两条硬要求：
//  1. 原子替换 + 落盘。直接 writeFileSync 会有一个“文件被截断/写到一半”的窗口，别的进程
//     （serve 与 CLI 共享同一份台账）正好读到就是半截 JSON，进而被当成“无台账”。
//     所以写临时文件 → fsync → renameSync 换上去（见 writeFileDurable）。
//  2. 跨进程互斥。记账是 read-modify-write：两个进程同时“读→改→写”会丢其中一笔，
//     等于又忘了某个被判死的模型。用 `wx` 创建的锁文件串行化这段操作；锁最多等 1 秒，
//     等不到就退化为无锁（记账是尽力而为，不能因为锁把调用本身卡住）。
const QUOTA_WRITE_ATTEMPTS = 40;
const QUOTA_WRITE_WAIT_MS = 25;
const QUOTA_LOCK_STALE_MS = 30_000;
/** 403（区域限制）的退避：没有 retry-after 时 24 小时，有 retry-after 也至少 6 小时。 */
const REGION_BLOCK_DEFAULT_MS = 24 * 60 * 60 * 1000;
const REGION_BLOCK_MIN_MS = 6 * 60 * 60 * 1000;
/** 台账损坏的告警只在每个进程里提醒一次，免得每次读台账都刷一行。 */
let quotaCorruptNotice = false;

/** 默认优先级：能力强的在前，可用性由记账剔除。 */
const PREFERENCE = [
  'deepseek-v4.1-flash-free',
  'mimo-v2.6-flash-free',
  'flint-40b-free',
  'big-pickle',
  'tidepool-alpha-free',
  'hy4-flash-free',
  'iceman-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free',
  'beam-free',
];

/**
 * 已知在本机网络下被上游区域限制（403 `RegionError`）的模型。
 * 区域限制不是额度问题，但它和“额度可用”在列表里长得一样，于是十来个模型一起
 * 显示成免费、只有台账里才有 403 信息。这里只做显示标注（`models` 与 `--json`），
 * 不参与选路——选路仍以真实台账为准，上游哪天放行了也不用改代码。
 */
const KNOWN_REGION_BLOCKED = new Set(['beam-free']);

/**
 * DSH 的状态目录。**空串按“未设置”处理**（`??` 会把 `''` 当有效值，
 * 于是 join('', name) 变成相对路径 → 台账/快照会写进当前工作目录，而且和
 * host/fix-code-mode.js 的判定不一致，两个组件会写到不同位置）。
 * 语义与 DSH 本体一致：`DSH_HOME` 非空才采用，否则 ~/.dsh。
 */
function dshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  return configured.length > 0 ? configured : join(os.homedir(), '.dsh');
}

function quotaPath() {
  return join(dshHome(), QUOTA_FILE_NAME);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 拿锁文件句柄；返回 undefined 表示“这次不锁，照写不误”。 */
function acquireQuotaLock() {
  const lockPath = `${quotaPath()}.lock`;
  for (let attempt = 0; attempt < QUOTA_WRITE_ATTEMPTS; attempt += 1) {
    try {
      mkdirSync(dshHome(), { recursive: true });
      return openSync(lockPath, 'wx');
    } catch (error) {
      if (error?.code !== 'EEXIST') return undefined; // 目录不可写等：退回无锁
      try {
        // 锁文件太旧说明上一个进程崩在半路，直接接管，别让记账永久卡死。
        if (Date.now() - statSync(lockPath).mtimeMs > QUOTA_LOCK_STALE_MS) unlinkSync(lockPath);
      } catch { /* 锁已消失，下一轮自然能拿到 */ }
      if (attempt === QUOTA_WRITE_ATTEMPTS - 1) return undefined;
      sleepSync(QUOTA_WRITE_WAIT_MS);
    }
  }
  return undefined;
}

/** 把一次 read-modify-write 包进锁里；拿不到锁时同样执行，只是不保证不丢一笔。 */
function withQuotaLock(fn) {
  const fd = acquireQuotaLock();
  try {
    return fn();
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch { /* 忽略 */ }
      try {
        unlinkSync(`${quotaPath()}.lock`);
      } catch { /* 忽略 */ }
    }
  }
}

function readQuota() {
  let raw;
  try {
    raw = readFileSync(quotaPath(), 'utf8');
  } catch {
    return { version: 1, models: {} }; // 还没有台账：正常情况，不是错误
  }
  try {
    const parsed = JSON.parse(raw);
    const models = parsed && typeof parsed === 'object' && typeof parsed.models === 'object' && parsed.models ? parsed.models : {};
    quotaCorruptNotice = false;
    return { version: 1, models };
  } catch {
    // 解析失败绝不能静默当空台账：那等于把全部“判死”记录忘掉，第二天（甚至同一小时）
    // 会把已知 429/403 的模型再白打一遍——而每次白打都在消耗真实额度。
    // 先把损坏文件改名留证据，再降级成空台账继续跑。
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = `${quotaPath()}.corrupt-${stamp}`;
    try {
      renameSync(quotaPath(), target);
    } catch { /* 留不下证据也不能挡住调用 */ }
    if (!quotaCorruptNotice) {
      quotaCorruptNotice = true;
      warn(`额度台账无法解析（已隔离为 ${target}），本次先按空台账记账；原件请留作排查依据。`);
    }
    return { version: 1, models: {} };
  }
}

/**
 * 清掉**本地**额度记账（全部或单条），语义与 CLI 的 `reset` 子命令完全一致。
 *
 * 再次强调：**这只清本地记账，不会让上游多给额度**。免费额度在上游手里，按模型
 * 按天算，到点由上游给的 `retry-after` 决定何时恢复（台账里的 `until` 就是它）；
 * 清台账只让下一次请求重新去问上游，用来修「本地记错了 / 换了网络，导致明明可用
 * 的模型被一直跳过」这种情况。
 *
 * 走 `withQuotaLock` + `readQuota` + `writeQuota`，避免和并发的记账写坏同一份文件；
 * `cleared` 按操作前后台账 key 数之差算，全部清空时也包括已过期条目（它们同样被
 * 移除了）。
 *
 * @param {{ model?: string }} [options] 省略 `model`（或给空串）清全部；给了就只删该条。
 * @returns {{ cleared: number, model: string | null, path: string }} 实际清掉的条目数、被清的模型（全清为 null）、台账路径。
 */
export function resetQuota({ model } = {}) {
  if (model !== undefined && typeof model !== 'string') {
    throw new TypeError('resetQuota: model must be a string when provided');
  }
  const target = typeof model === 'string' ? model.trim() : '';
  const path = quotaPath();
  let cleared = 0;
  withQuotaLock(() => {
    const state = readQuota();
    const before = Object.keys(state.models ?? {}).length;
    if (target === '') state.models = {};
    else delete state.models[target];
    writeQuota(state);
    const after = Object.keys(state.models ?? {}).length;
    cleared = before - after;
  });
  return { cleared, model: target === '' ? null : target, path };
}

/**
 * 台账里**当前还有效**的条目摘要（`until > now`），按到期时间升序。
 *
 * 只读：不建目录、不拿锁、正常路径不写文件——还没记过账就是空列表，与 `readQuota()`
 * 的降级语义一致（台账损坏时沿用 `readQuota()` 的既有行为：把坏文件改名隔离留证，
 * 再按空台账返回）。已过期条目刻意不列出：它们已经不起作用，列出来只会让设置页
 * 把「早就不生效的记录」显示成「额度用尽」。
 *
 * @param {number} [now] 判定「有效」的时间点，默认当前时间（测试可注入）。
 * @returns {{ path: string, models: { id: string, until: number, status: number | null, at: number | null }[] }}
 */
export function listQuota(now = Date.now()) {
  const state = readQuota();
  const models = [];
  for (const [id, entry] of Object.entries(state.models ?? {})) {
    if (!entry || typeof entry.until !== 'number' || entry.until <= now) continue;
    models.push({
      id,
      until: entry.until,
      status: typeof entry.status === 'number' ? entry.status : null,
      at: typeof entry.at === 'number' ? entry.at : null,
    });
  }
  models.sort((a, b) => a.until - b.until || a.id.localeCompare(b.id));
  return { path: quotaPath(), models };
}

/** 过滤已过期项后原子落盘；调用方负责在 withQuotaLock 里调用。 */
function writeQuota(state) {
  const now = Date.now();
  const models = {};
  for (const [id, entry] of Object.entries(state.models ?? {})) {
    if (entry && typeof entry.until === 'number' && entry.until > now) models[id] = entry;
  }
  try {
    mkdirSync(dshHome(), { recursive: true });
    writeFileDurable(quotaPath(), JSON.stringify({ version: 1, models }, null, 2) + '\n', 0o600);
    quotaCorruptNotice = false;
  } catch {
    // 记账失败不影响调用本身。
  }
  return models;
}

function isExhausted(state, id, now = Date.now()) {
  const entry = state.models?.[id];
  return Boolean(entry && typeof entry.until === 'number' && entry.until > now);
}

/**
 * 上游拒绝一次就记一笔；给的状态码/头部决定等到什么时候。
 *
 * 403（区域限制）单独给下界：它不是额度，上游即使返一个很小的 `retry-after`
 * （甚至没有），也不该几分钟内再撞一次。默认 24 小时，有 retry-after 也至少 6 小时。
 */
function recordExhausted(id, { status, retryAfter, reason }) {
  const now = Date.now();
  const seconds = Number(retryAfter);
  const hasRetryAfter = Number.isFinite(seconds) && seconds > 0;
  let until;
  if (status === 403) {
    until = now + (hasRetryAfter ? Math.max(seconds * 1000, REGION_BLOCK_MIN_MS) : REGION_BLOCK_DEFAULT_MS);
  } else if (hasRetryAfter) {
    until = now + seconds * 1000;
  } else if (status === 429) {
    // 没有 retry-after 时，按「下个 UTC 零点」保守处理，避免反复白打请求。
    until = nextUtcMidnight(now);
  } else {
    return;
  }
  withQuotaLock(() => {
    const state = readQuota();
    state.models[id] = { until, at: now, status, ...(reason ? { reason } : {}), ...(Number.isFinite(seconds) ? { retryAfterSeconds: seconds } : {}) };
    writeQuota(state);
  });
}

function nextUtcMidnight(now = Date.now()) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0);
}

function nextResetAt(models, quota, now = Date.now()) {
  const times = models
    .map((model) => quota.models?.[model.id]?.until)
    .filter((until) => typeof until === 'number' && until > now);
  return times.length ? Math.min(...times) : undefined;
}

function formatTime(epochMs) {
  const date = new Date(epochMs);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function resolveModel(id) {
  const models = await listFreeModels();
  if (!id || id === 'auto') {
    const quota = readQuota();
    const now = Date.now();
    const usable = models.filter((m) => !isExhausted(quota, m.id, now));
    const preferred = PREFERENCE.map((pid) => usable.find((m) => m.id === pid)).find(Boolean);
    const fallback = preferred ?? usable[0];
    if (fallback) return fallback;
    const reset = nextResetAt(models, quota, now);
    const error = new Error(
      `所有 ${models.length} 个免费模型今天的额度都用完了${reset ? `，${formatTime(reset)} 之后恢复` : ''}。` +
      `（上游每小时/每日额度按 UTC 零点重置；想立刻用请指定 -m <模型> 或等服务方额度恢复）`,
    );
    error.code = 'all_models_exhausted';
    throw error;
  }
  const wanted = String(id).replace(/^opencode\//, '');
  const hit = models.find((m) => m.id === wanted || m.name === wanted);
  if (hit) return hit;
  const available = models.map((m) => m.id).join(', ');
  const error = new Error(`模型 "${id}" 不在免费清单里。可用：${available}`);
  error.code = 'model_not_found';
  throw error;
}

// ---------------------------------------------------------------------------
// 单次调用
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((p) => p && (p.type === 'text' || typeof p.text === 'string')).map((p) => p.text ?? '').join('');
  }
  return content == null ? '' : String(content);
}

/** 把调用方的 messages 折成官方形状：只能有一个 system，且它带着 <env> 块。 */
function buildMessages(messages = [], system) {
  const systems = [];
  const rest = [];
  for (const message of messages) {
    const role = message?.role ?? 'user';
    if (role === 'system') {
      const text = textOf(message.content).trim();
      if (text) systems.push(text);
      continue;
    }
    rest.push({ role, content: textOf(message.content) });
  }
  const leading = [typeof system === 'string' ? system : '', ...systems, environmentInstructions()]
    .filter((part) => part.trim().length > 0)
    .join('\n\n');
  return [{ role: 'system', content: leading }, ...rest];
}

function buildHeaders(sessionId, project) {
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${API_KEY}`,
    'user-agent': PROTOCOL_USER_AGENT,
    accept: '*/*',
    'accept-encoding': ACCEPT_ENCODING,
    'x-opencode-client': PROTOCOL_CLIENT,
    'x-opencode-project': project ?? projectIdentityFor(process.cwd()) ?? 'global',
    'x-opencode-session': sessionId,
    'x-opencode-session-id': sessionId,
    'x-session-affinity': sessionId,
    'x-session-id': sessionId,
    ...mintTraceIds(),
  };
}

async function* sseEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;
      if (payload === '[DONE]') return;
      yield JSON.parse(payload);
    }
  }
}

/**
 * 「在写任何响应头之前就该失败」的上游问题：单独造一个 502。
 * serve 的流式路径靠它区分「已经 200 了只能流内报错」和「还没开头，可以直接 5xx」。
 */
function upstreamUnavailable(model, endpoint, reason) {
  const error = new Error(`上游响应不可用：${reason}（${endpoint}）`);
  error.code = 'upstream_unavailable';
  error.status = 502;
  error.model = model;
  return error;
}

/** 网络层失败/超时同样属于「还没拿到上游流」，包装成 502；调用方主动取消则原样抛。 */
async function fetchGuarded(model, endpoint, run, callerSignal) {
  try {
    return await run();
  } catch (error) {
    if (callerSignal?.aborted) throw error;
    throw upstreamUnavailable(model, endpoint, `请求失败：${error?.message ?? error}`);
  }
}

/**
 * 一次任务 = 一次模型调用。返回聚合后的结果；流式只在内部用（协议要求 stream:true），
 * 通过 onDelta 把增量交出去，绝不重试、绝不追加第二次补全。
 *
 * `onOpen` 是「上游确实给了可用的流」那一刻的回调：只在 response.ok、有 body、
 * content-type 也认了之后触发。serve 用它把 writeHead(200) 推迟到这一刻，
 * 否则上游 4xx/5xx 会被包装成 200 的 SSE，客户端会以为成功。
 */
export async function chatOnce(options = {}) {
  const {
    model, messages = [], system, tools = [], maxTokens, temperature,
    timeoutMs = DEFAULT_TIMEOUT_MS, onDelta, onOpen, sessionId = mintSessionId(), signal, project, userAgent,
  } = options;
  const meta = await resolveModel(model);
  const body = {
    model: meta.id,
    messages: buildMessages(messages, system),
    tools: wireTools(tools),
    stream: true,
    stream_options: { include_usage: true },
  };
  body.max_completion_tokens = maxTokens && maxTokens > 0 ? maxTokens : (meta.maxOutputTokens ?? DEFAULT_MAX_OUTPUT);
  if (temperature !== undefined) body.temperature = temperature;

  const endpoint = `${(meta.api ?? BASE_URL).replace(/\/$/, '')}/chat/completions`;
  const timeout = AbortSignal.timeout(timeoutMs);
  const composed = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const response = await fetchGuarded(meta.id, endpoint, () => fetch(endpoint, {
    method: 'POST',
    headers: { ...buildHeaders(sessionId, project), ...(userAgent ? { 'user-agent': userAgent } : {}) },
    body: JSON.stringify(body),
    signal: composed,
  }), signal);
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 2000);
    const headers = Object.fromEntries([...response.headers].map(([key, value]) => [key, value]));
    const retryAfter = headers['retry-after'];
    recordExhausted(meta.id, { status: response.status, retryAfter, reason: (detail.match(/"type":"([A-Z][A-Za-z]*Error)"/) ?? [])[1] });
    const quota = readQuota();
    const alternatives = (await listFreeModels())
      .filter((model) => !isExhausted(quota, model.id))
      .map((model) => model.id);
    let message;
    if (response.status === 429) {
      const until = quota.models?.[meta.id]?.until;
      message = `模型 ${meta.id} 的免费额度已用尽${until ? `，${formatTime(until)} 之后恢复` : ''}。`;
      message += alternatives.length
        ? ` 现在还能用：${alternatives.join(', ')}（换个模型重跑即可，别对同一个模型反复重试）。`
        : ' 当前没有可用模型，等服务方重置后再试。';
    } else {
      message = `上游拒绝：HTTP ${response.status}${detail ? ` — ${detail}` : ''}`;
    }
    const error = new Error(message);
    error.code = response.status === 429 ? 'quota_exhausted' : (response.status === 403 ? 'region_blocked' : 'upstream_error');
    error.status = response.status;
    error.detail = detail;
    error.model = meta.id;
    error.responseHeaders = headers;
    error.retryAfterSeconds = Number.isFinite(Number(retryAfter)) ? Number(retryAfter) : undefined;
    error.alternatives = alternatives;
    throw error;
  }

  let text = '';
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  const toolCalls = [];

  // 2xx 却没有 body：同样按“上游不可用”处理，而不是先给客户端 200 再无声结束。
  if (!response.body) throw upstreamUnavailable(meta.id, endpoint, `HTTP ${response.status} 没有响应体`);

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('event-stream')) {
    // 理论上不会走到：协议要求 stream:true。仍按普通 JSON 兼容处理。
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw upstreamUnavailable(meta.id, endpoint, '响应不是可解析的 JSON');
    }
    const choice = payload?.choices?.[0];
    text = choice?.message?.content ?? '';
    reasoning = choice?.message?.reasoning_content ?? '';
    finishReason = choice?.finish_reason ?? null;
    usage = payload?.usage ?? null;
    if (choice?.message?.tool_calls) toolCalls.push(...choice.message.tool_calls);
    if (onOpen) onOpen();
    if (text && onDelta) onDelta({ content: text });
  } else {
    if (onOpen) onOpen(); // 到这里上游流已经到手，可以放心回 200 了
    for await (const event of sseEvents(response)) {
      if (event.usage) usage = event.usage;
      const choice = event.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        if (onDelta) onDelta({ content: delta.content });
      }
      const think = delta.reasoning_content ?? delta.reasoning;
      if (typeof think === 'string' && think) {
        reasoning += think;
        if (onDelta) onDelta({ reasoning: think });
      }
      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? toolCalls.length;
        const slot = (toolCalls[index] ??= { id: call.id ?? '', type: 'function', function: { name: '', arguments: '' } });
        if (call.id) slot.id = call.id;
        if (call.function?.name) slot.function.name += call.function.name;
        if (call.function?.arguments) slot.function.arguments += call.function.arguments;
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
  }

  return {
    model: meta.id,
    text,
    reasoning,
    toolCalls: toolCalls.filter(Boolean).map((call, index) => ({ ...call, index })),
    finishReason: finishReason ?? 'stop',
    usage,
    endpoint,
    sessionId,
    requestedMaxTokens: body.max_completion_tokens,
  };
}

// ---------------------------------------------------------------------------
// 一次任务一次交付：自动选路 + 有界换模型
//
// 「一次任务只调用一次模型」的落地方式：
//  - 明确指定了模型 → 就只发一次请求，失败也绝不偷偷换（结果可预期）。
//  - 没指定（默认 auto） → 先从额度记账里挑一个没被判死的模型，只发一次；
//    只有当上游**根本没产生补全**（429 额度用尽 / 403 区域限制）时，才换下一个
//    候选，最多 3 次，且每次失败都记账，因此不会反复撞同一批死模型。
//    一旦产生过任何补全内容，就绝不换模型。
export async function candidates(limit = 3) {
  const models = await listFreeModels();
  const quota = readQuota();
  const now = Date.now();
  const usable = models.filter((model) => !isExhausted(quota, model.id, now)).map((model) => model.id);
  const ordered = [
    ...PREFERENCE.filter((id) => usable.includes(id)),
    ...usable.filter((id) => !PREFERENCE.includes(id)),
  ];
  return ordered.slice(0, Math.max(1, limit));
}

/** 一次任务：产出一次补全。额度/区域失败可换模型，其余错误直接抛。 */
export async function completeOnce(options = {}) {
  const { model, attempts = 3 } = options;
  if (model && model !== 'auto') return chatOnce(options); // 明确指定 = 一次请求，不换
  const list = await candidates(attempts);
  if (!list.length) {
    const models = await listFreeModels();
    const reset = nextResetAt(models, readQuota());
    const error = new Error(
      `所有免费模型今天的额度都用完了${reset ? `，${formatTime(reset)} 恢复` : ''}。` +
      '（额度按 UTC 零点重置；也可用 -m 指定其他模型，或稍后再试）',
    );
    error.code = 'all_models_exhausted';
    throw error;
  }
  let last;
  for (const id of list) {
    try {
      return await chatOnce({ ...options, model: id });
    } catch (error) {
      // 只有“上游没产出补全”的拒绝才换下一个；内容/协议错误不重试。
      if (error?.code === 'quota_exhausted' || error?.code === 'region_blocked') {
        last = error;
        continue;
      }
      throw error;
    }
  }
  throw last;
}

// ---------------------------------------------------------------------------
// OpenAI 兼容服务
function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function oaiError(message, type = 'invalid_request_error', code = null, status = 400) {
  return { error: { message, type, code, param: null } };
}

async function readJsonBody(req, limit = 8 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error(`请求体超过 ${limit} 字节`);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function completionId() {
  return `chatcmpl-${random14()}`;
}

// ---------------------------------------------------------------------------
// 本地端点鉴权
//
// 默认只绑 127.0.0.1，但 `serve --host 0.0.0.0` 会把「免费额度中继」开给整个局域网：
// 上游额度按出口 IP 计，别人用你的机器打模型扣的是你的额度，还能把你的出口打进
// 区域限制。所以非环回绑定时**必须**有 key；环回 + 没给 key 时保持原来的零鉴权
// （不破坏既有用法），但启动横幅里必须写明“仅限本机”。
const API_KEY_ENV = 'DSH_FREE_MODELS_API_KEY';

function isLoopbackHost(host) {
  const value = String(host ?? '').trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!value) return false;
  if (value === 'localhost' || value.endsWith('.localhost')) return true;
  if (value === '::1' || value === '0:0:0:0:0:0:0:1' || value === '::ffff:127.0.0.1') return true;
  return value.startsWith('127.');
}

/** 定长比较：长度不同直接判否（timingSafeEqual 对不等长会抛错），绝不退化成 `===`。 */
function sameSecret(presented, expected) {
  const left = Buffer.from(String(presented), 'utf8');
  const right = Buffer.from(String(expected), 'utf8');
  if (left.length !== right.length) return false;
  try {
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

function bearerOf(req) {
  const header = req.headers?.authorization;
  if (typeof header !== 'string') return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : undefined;
}

/** 把内部错误映射成 HTTP 状态码（非流式响应体用；流已开始就只能写进 SSE 里）。 */
function statusForError(error) {
  if (error?.code === 'model_not_found') return 404;
  if (error?.code === 'upstream_unavailable') return 502;
  const status = Number(error?.status);
  if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
  return 400;
}

/**
 * 起一个本地 OpenAI 兼容端点。每个请求只打一次上游；`stream:true` 时把上游增量
 * 直接转成 SSE 回给调用方。
 *
 * 鉴权规则（见上方注释）：设了 key → `/v1/*` 全部要 `Authorization: Bearer <key>`；
 * `/health` 永远开放但只回不带密钥的存活信息。
 */
export async function serve({ port = DEFAULT_PORT, host = '127.0.0.1', verbose = false, apiKey = process.env[API_KEY_ENV], onWarn } = {}) {
  if (typeof onWarn === 'function') setWarnSink(onWarn);
  const key = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : undefined;
  const exposed = !isLoopbackHost(host);
  if (exposed && !key) {
    const error = new Error(
      `拒绝在 ${host} 上无鉴权启动：非环回地址会把免费额度中继给整个网络（额度按出口 IP 计，` +
      `别人用你的机器就是扣你的额度，还可能把出口打进区域限制）。` +
      `请加 --api-key <key> 或设置环境变量 ${API_KEY_ENV}，再启动。`,
    );
    error.code = 'api_key_required';
    throw error;
  }
  const models = await listFreeModels({ refresh: true });
  const sessionId = mintSessionId();
  const started = Date.now();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    try {
      if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
        // 探活端点保持开放，但不回任何敏感信息（不含 key、不含台账内容）。
        return json(res, 200, {
          ok: true,
          baseUrl: BASE_URL,
          models: models.length,
          uptimeMs: Date.now() - started,
          auth: key ? 'bearer' : 'none',
        });
      }
      // 鉴权放在路由之前：未知的 /v1/* 也不该在无 key 时泄露“这里有什么”。
      if (key && url.pathname.startsWith('/v1/')) {
        const presented = bearerOf(req);
        if (!presented || !sameSecret(presented, key)) {
          if (verbose) process.stderr.write(`[free-api] ${req.method} ${url.pathname} → 401 鉴权失败\n`);
          return json(res, 401, oaiError('缺少或错误的 API key：请在 Authorization 头里发送 Bearer <key>', 'invalid_request_error', 'invalid_api_key', 401));
        }
      }
      if (req.method === 'GET' && url.pathname === '/v1/models') {
        const quota = readQuota();
        const now = Date.now();
        return json(res, 200, {
          object: 'list',
          data: models.map((model) => ({
            id: model.id,
            object: 'model',
            created: Math.floor(started / 1000),
            owned_by: 'opencode',
            ...(model.contextWindow ? { context_window: model.contextWindow } : {}),
            ...(model.maxOutputTokens ? { max_output_tokens: model.maxOutputTokens } : {}),
            ...(isExhausted(quota, model.id, now) ? { exhausted_until: new Date(quota.models[model.id].until).toISOString() } : {}),
          })),
        });
      }
      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
        const body = await readJsonBody(req);
        const wantStream = body.stream === true;
        const messages = Array.isArray(body.messages) ? body.messages : [];
        if (!messages.length && !body.prompt) throw new Error('messages 不能为空');
        const callOptions = {
          model: body.model,
          messages: messages.length ? messages : [{ role: 'user', content: String(body.prompt ?? '') }],
          tools: Array.isArray(body.tools) ? body.tools : [],
          ...(typeof body.max_completion_tokens === 'number' ? { maxTokens: body.max_completion_tokens } : {}),
          ...(typeof body.max_tokens === 'number' ? { maxTokens: body.max_tokens } : {}),
          ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}),
          sessionId,
          signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
        };

        if (!wantStream) {
          const result = await completeOnce(callOptions);
          const message = { role: 'assistant', content: result.text };
          if (result.reasoning) message.reasoning_content = result.reasoning;
          if (result.toolCalls.length) message.tool_calls = result.toolCalls;
          return json(res, 200, {
            id: completionId(),
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: result.model,
            choices: [{ index: 0, message, finish_reason: result.finishReason }],
            usage: result.usage ?? undefined,
          });
        }

        // 先把 200 的头写好会让上游失败只能塞进流里（客户端看到的是 200 + 错误事件）。
        // 所以 writeHead 推迟到 chatOnce 的 onOpen——那一刻上游流确实到手、马上要转发。
        const id = completionId();
        const created = Math.floor(Date.now() / 1000);
        let resolvedModel = body.model ?? null;
        let opened = false;
        const chunk = (delta, finish = null, extra = {}) => {
          const payload = {
            id, object: 'chat.completion.chunk', created, model: resolvedModel ?? 'unknown',
            choices: [{ index: 0, delta, finish_reason: finish }], ...extra,
          };
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        };
        const openStream = () => {
          if (opened) return;
          opened = true;
          res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
          chunk({ role: 'assistant', content: '' });
        };
        const result = await completeOnce({
          ...callOptions,
          onOpen: openStream,
          onDelta: (delta) => chunk(delta.reasoning ? { reasoning_content: delta.reasoning } : { content: delta.content }),
        });
        resolvedModel = result.model;
        if (!opened) openStream(); // 空补全也不能回一个没有头的响应
        if (result.toolCalls.length) chunk({ tool_calls: result.toolCalls });
        const wantUsage = body.stream_options?.include_usage === true;
        chunk({}, result.finishReason, wantUsage && result.usage ? { usage: result.usage } : {});
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      return json(res, 404, oaiError(`未知路由 ${req.method} ${url.pathname}`, 'invalid_request_error', 'not_found', 404));
    } catch (error) {
      const status = statusForError(error);
      const payload = oaiError(error instanceof Error ? error.message : String(error), error?.code ?? 'invalid_request_error', error?.code ?? null, status);
      if (verbose) process.stderr.write(`[free-api] ${req.method} ${url.pathname} → ${status} ${payload.error.message.slice(0, 300)}\n`);
      if (res.headersSent) {
        // 已经开始转发：按 SSE 语义只能在流内报错（上游中途断流也走这里）。
        // 只回错误事件，不回上游头信息。
        res.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`);
        res.end();
      } else {
        json(res, status, payload);
      }
    }
  });

  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolvePromise());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}/v1`,
    models,
    // 只回“要不要鉴权”，绝不把 key 本身交给调用方转述到日志里。
    auth: { required: Boolean(key), exposed, host },
    close: () => new Promise((resolvePromise) => server.close(() => resolvePromise())),
  };
}

// ---------------------------------------------------------------------------
// CLI 入口（由 bin.js 调用）
function argValue(args, names) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    for (const name of names) {
      if (arg === name) return args[i + 1];
      if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
    }
  }
  return undefined;
}

function hasFlag(args, name) {
  return args.includes(name);
}

function positional(args, valued) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('-')) {
      if (valued.includes(arg)) i++;
      continue;
    }
    out.push(arg);
  }
  return out;
}

// ────────────────────── doctor：换机器 / 换系统时的自检 ──────────────────────
/**
 * 为什么要有这个命令：本包要在 Linux（含基于 Linux 的安卓 DSHA）上"装完就能判断"。
 * 这些检查全部分支都跑了 try/catch，任何一项失败只记为 FAIL/WARN，绝不抛出——
 * 自检本身崩溃就失去了意义。
 *
 * 底线说明：本包自身的代码（兼容层 + 这个客户端）只用 Node 20.3 就有的 API
 * （AbortSignal.timeout/any、Atomics.wait），真正的底线是桥的 >= 20.18.1；
 * 另外三个 provider 包各自声明 ^22.19.0 || >=24.0.0，低版本上它们那几行会
 * 缺模型（不等于整包不能用），所以这里按行报告可用性。
 */
const NODE_FLOOR = [20, 18, 1];
const NODE_FLOOR_PROVIDERS = [22, 19, 0];

export function nodeParts(version = process.versions.node) {
  return String(version).split('.').map((part) => Number.parseInt(part, 10) || 0);
}

export function atLeast(parts, floor) {
  for (let index = 0; index < floor.length; index += 1) {
    const a = parts[index] ?? 0;
    const b = floor[index];
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

/**
 * 本包版本：**从自己的 package.json 读**，不在代码里写死。
 * 之前 doctor 里硬编码过版本号，发版时忘了改就会对外报旧版本——这类漂移没有意义，
 * 交给磁盘上的真相。读不到时（极端裁剪的安装）返回 null，输出里显示 unknown。
 */
export function ownVersion() {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

/** 三个 provider 包声明的是 `^22.19.0 || >=24.0.0`（23.x 不满足，24 起重新算）。 */
export function providersSupported(parts = nodeParts()) {
  const major = parts[0] ?? 0;
  if (major === 22) return atLeast(parts, NODE_FLOOR_PROVIDERS);
  return major >= 24;
}

function isAndroidRuntime() {
  if (process.platform !== 'linux') return false;
  if (process.env.ANDROID_ROOT || process.env.ANDROID_DATA) return true;
  if ((process.env.PREFIX ?? '').includes('com.termux')) return true;
  try {
    return existsSync('/system/build.prop');
  } catch {
    return false;
  }
}

/** 包名 → vendored 目录名；Qoder 的包名带 scope 而目录名是裸名，所以两种写法都登记。 */
const VENDOR_DIRS = {
  'dsh-opencode-bridge': 'dsh-opencode-bridge',
  'dsh-connect-workbuddy': 'dsh-connect-workbuddy',
  'dsh-connect-qoder': 'dsh-connect-qoder',
  '@yeeeck/dsh-connect-qoder': 'dsh-connect-qoder',
  'dsh-cursor-subscription': 'dsh-cursor-subscription',
  'dsh-llm-kilo-gateway': 'dsh-llm-kilo-gateway',
};

/**
 * 解析依赖包目录。**优先本插件自带的 vendored 副本**（host/vendor/<dir>/），
 * 再回落到原来的 createRequire 解析（profile 的 node_modules/<pkg>/）。
 *
 * 为什么优先 vendor：实际被 cordis.patch.yml 加载的是 vendored 那一份，profile 里的
 * 同名包是历史遗留的独立安装、重启后不会再被加载。doctor 若去读 profile 那一份，
 * 报告的就是一个和运行时无关的文件状态（比如"未改写"的假警报）。
 * 回退保留：没有 vendor 目录的旧安装仍要能用。
 *
 * 校验 pkg.name 而不是目录名：Qoder 的目录名与包名不同，只靠目录名会把别的包
 * 当成目标。判定用「该包名映射到的 vendor 目录 == 请求的 vendor 目录」，所以
 * dsh-connect-qoder 与 @yeeeck/dsh-connect-qoder 两种写法都能命中同一个副本。
 */
function resolvePackageDir(spec) {
  const vendorDir = VENDOR_DIRS[spec];
  if (vendorDir) {
    const manifest = join(dirname(fileURLToPath(import.meta.url)), 'vendor', vendorDir, 'package.json');
    try {
      if (existsSync(manifest)) {
        const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
        if (pkg?.name === spec || VENDOR_DIRS[pkg?.name] === vendorDir) return { dir: dirname(manifest), pkg };
      }
    } catch {
      // vendored 清单坏了：当作没有，继续走下面的常规解析。
    }
  }
  const require = createRequire(import.meta.url);
  const attempts = [`${spec}/package.json`, spec];
  for (const request of attempts) {
    try {
      let found = require.resolve(request);
      // 从入口文件往上找 package.json，避免依赖 exports 暴露 package.json。
      let dir = dirname(found);
      for (let depth = 0; depth < 6; depth += 1) {
        const candidate = join(dir, 'package.json');
        if (existsSync(candidate)) {
          const pkg = JSON.parse(readFileSync(candidate, 'utf8'));
          if (pkg?.name === spec || request.endsWith('/package.json')) return { dir, pkg };
        }
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
      if (found.endsWith('package.json')) return { dir: dirname(found), pkg: JSON.parse(readFileSync(found, 'utf8')) };
    } catch {
      // 换下一个探测方式
    }
  }
  return null;
}

/** 写一个字节再 rename 覆盖，验证目标文件系统支持原子替换（安卓沙箱里不一定）。 */
function probeAtomicWrite(dirPath, label) {
  const target = join(dirPath, `.doctor-atomic-${process.pid}`);
  const tmp = `${target}.tmp`;
  try {
    mkdirSync(dirPath, { recursive: true });
    writeFileSync(tmp, 'ok');
    renameSync(tmp, target);
    const value = readFileSync(target, 'utf8');
    unlinkSync(target);
    return value === 'ok'
      ? { ok: true, detail: `${label} 支持「写临时文件 + rename」原子替换` }
      : { ok: false, detail: `${label} 读回内容不对` };
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* 清理失败不影响结论 */ }
    return { ok: false, detail: `${label} 不可用：${error?.code ?? error?.message ?? error}` };
  }
}

function probeListen() {
  return new Promise((resolveProbe) => {
    let server;
    const done = (result) => {
      try { server?.close(); } catch { /* 已关闭 */ }
      resolveProbe(result);
    };
    try {
      server = createServer(() => {});
      server.once('error', (error) => done({ ok: false, detail: `${error?.code ?? error?.message ?? error}` }));
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        done({ ok: true, detail: `可在 127.0.0.1:${typeof address === 'object' && address ? address.port : '?'} 监听` });
      });
    } catch (error) {
      done({ ok: false, detail: `${error?.message ?? error}` });
    }
  });
}

export async function doctor({ json = false, offline = false } = {}) {
  const checks = [];
  const add = (id, level, label, detail) => checks.push({ id, level, label, detail });

  const parts = nodeParts();
  const nodeOk = atLeast(parts, NODE_FLOOR);
  const providersOk = providersSupported(parts);
  add('node', nodeOk ? 'ok' : 'fail', 'Node 版本', `${process.versions.node}（本包底线 ${NODE_FLOOR.join('.')}${nodeOk ? '' : '，不满足'}）`);
  add('node-providers', providersOk ? 'ok' : 'warn', '订阅类 provider 行的 Node 要求',
    `WorkBuddy / Qoder / Cursor 三行要 ${NODE_FLOOR_PROVIDERS.join('.')}+ 或 24+，Kilo 行要 22+；当前 ${process.versions.node}${providersOk ? '' : ' → 这些行会缺模型，OpenCode 通道与额度兜底路由不受影响'}`);

  add('platform', 'ok', '运行环境',
    `${process.platform}/${process.arch}${isAndroidRuntime() ? '（安卓 / Termux）' : ''}，home=${os.homedir()}`);

  // 1) 状态目录：修复器的面包屑、目录快照、额度台账都落在这里。
  const home = dshHome();
  const homeProbe = probeAtomicWrite(home, 'DSH_HOME');
  add('dsh-home', homeProbe.ok ? 'ok' : 'fail', 'DSH_HOME', `${home} —— ${homeProbe.detail}`);

  // 2) 临时目录：上游会话 id 需要写入 os.tmpdir()（安卓上 /tmp 常常不存在）。
  const tmpProbe = probeAtomicWrite(os.tmpdir(), 'TMPDIR');
  add('tmpdir', tmpProbe.ok ? 'ok' : 'warn', '临时目录', `${os.tmpdir()} —— ${tmpProbe.detail}`);

  // 3) 五个 provider 包是否真的装上了，以及各自对本机 Node 的态度。
  //    floor 是**该包自己 package.json 里声明的** engines.node 底线，不是本 bundle 的底线：
  //    本包只要 >=20.18.1，但三个订阅类 provider 声明 ^22.19.0 || >=24.0.0，Kilo 声明 >=22。
  //    按真实声明逐包判定，用户才知道"到底哪一行会缺模型"。
  const providers = [
    { spec: 'dsh-opencode-bridge', label: 'OpenCode 免费通道', floor: [20, 18, 1] },
    { spec: 'dsh-connect-workbuddy', label: 'WorkBuddy', floor: [22, 19, 0] },
    { spec: '@yeeeck/dsh-connect-qoder', label: 'Qoder', floor: [22, 19, 0] },
    { spec: 'dsh-cursor-subscription', label: 'Cursor', floor: [22, 19, 0] },
    { spec: 'dsh-llm-kilo-gateway', label: 'Kilo 免费通道（免登录）', floor: [22, 0, 0] },
  ];
  const rows = [];
  // 从源码目录直接跑（不在任何 profile 的 node_modules 里）时，看不到依赖包是正常的；
  // 只有在 profile 安装副本里缺包才是真问题，所以两者的严重级别不同。
  const fromProfile = /[\\/]node_modules[\\/]dsh-free-models[\\/]/.test(new URL(import.meta.url).pathname);
  for (const { spec, label, floor } of providers) {
    const found = resolvePackageDir(spec);
    const meets = atLeast(parts, floor);
    const usable = Boolean(found) && meets;
    rows.push({
      id: spec,
      label,
      installed: Boolean(found),
      version: found?.pkg?.version ?? null,
      usable,
      lanes: 1,
      floor: floor.join('.'),
    });
    // 安装了但 Node 太低：这是 warn（只影响这一行），不是 fail（整包还能用）。
    const level = !found ? (fromProfile ? 'fail' : 'warn') : meets ? 'ok' : 'warn';
    add(`pkg:${spec}`, level, `${label} 包`,
      found
        ? `${spec}@${found.pkg?.version ?? '?'}${meets ? '' : `（该包要求 Node ${floor.join('.')}+，本机 ${process.versions.node} → 这一行不出模型）`}`
        : `${spec} 未安装${fromProfile ? '（profile 安装副本里缺依赖，正是文档里说的 link: 安装陷阱）' : '（当前是从源码目录运行，依赖装在 profile 里，属正常）'}`);
  }

  // 4) node:sqlite：Qoder 包在模块顶层 import 它，Node < 22.5 会连带那一行加载失败。
  let sqlite = false;
  try {
    await import('node:sqlite');
    sqlite = true;
  } catch {
    sqlite = false;
  }
  add('node-sqlite', sqlite ? 'ok' : 'warn', 'node:sqlite（Qoder 行需要）',
    sqlite ? '可用' : `不可用（Node ${process.versions.node}）；Qoder 行会加载失败，其余三行不受影响`);

  // 5) 桥的兼容改写现状：这是"OpenCode 通道能不能出模型"的直接决定因素。
  const bridge = resolvePackageDir('dsh-opencode-bridge');
  if (bridge) {
    const codeModePath = join(bridge.dir, 'lib', 'code-mode.js');
    try {
      const source = readFileSync(codeModePath, 'utf8');
      const broken = (source.match(/renderToolsSdkPy/g) ?? []).length;
      const kept = (source.match(/renderToolsSdk\(/g) ?? []).length;
      const patched = broken === 0 && kept > 0;
      add('bridge-code-mode', 'ok', '桥的 code-mode.js',
        patched ? `已兼容改写（旧导出 0 处，renderToolsSdk() ${kept} 处，备份：${existsSync(`${codeModePath}.dsh-backup`) ? '有' : '无'}）`
          : `未改写（旧导出 ${broken} 处）；宿主启动时兼容层会处理；若长期如此，看 $DSH_HOME/.dsh-free-models-fix.json 的 reason`);
    } catch (error) {
      add('bridge-code-mode', 'warn', '桥的 code-mode.js', `读不到：${error?.code ?? error?.message ?? error}`);
    }
  }

  // 5b) Kilo 的兼容改写现状：与桥同理，看磁盘文件有没有被兼容层改写，是"Kilo 通道能不能
  //     出模型"的直接决定因素。DSH 0.2.3-alpha.2 起 @deepseek-ai/dsh-llm 不再导出
  //     assertUsableApiKey，而 kilo 1.0.0 仍静态导入它 → 导入阶段 SyntaxError → 整行不激活
  //     （症状是一组模型凭空消失，只留宿主日志里一行 warning）。
  const kiloPkg = resolvePackageDir('dsh-llm-kilo-gateway');
  if (kiloPkg) {
    const kiloPath = join(kiloPkg.dir, 'lib', 'index.js');
    try {
      const source = readFileSync(kiloPath, 'utf8');
      const stillImported = /import\s*\{[^}]*\bassertUsableApiKey\b[^}]*\}/.test(source);
      const shim = source.includes('DSH_FREE_MODELS_LEGAL_API_KEY');
      add('kilo-imports', stillImported ? 'warn' : 'ok', 'Kilo 的 lib/index.js',
        stillImported
          ? '仍导入宿主已删除的 assertUsableApiKey；宿主启动时兼容层会改写（若重启后依旧，看面包屑里 kilo 的 reason）'
          : `已兼容改写（${shim ? '注入本地等价实现' : '上游已自行修正'}），备份：${existsSync(`${kiloPath}.dsh-backup`) ? '有' : '无'}`);
    } catch (error) {
      add('kilo-imports', 'warn', 'Kilo 的 lib/index.js', `读不到：${error?.code ?? error?.message ?? error}`);
    }
  }

  // 6) 面包屑：上一轮修复/跳过的判定，排障第一现场。顶层字段属于桥，kilo 单独一节。
  const crumb = join(home, '.dsh-free-models-fix.json');
  if (existsSync(crumb)) {
    try {
      const state = JSON.parse(readFileSync(crumb, 'utf8'));
      const OK_REASONS = new Set(['patched', 'nothing-to-fix', 'host-still-provides-export', 'cli-read-only']);
      const reason = state.reason ?? '(无 reason)';
      const kiloReason = state.kilo?.reason;
      const level = OK_REASONS.has(reason) && (kiloReason === undefined || OK_REASONS.has(kiloReason)) ? 'ok' : 'warn';
      add('breadcrumb', level, '兼容层面包屑',
        `桥 ${reason}${state.speculative ? '（推测改写）' : ''}`
        + `${kiloReason === undefined ? '' : `；Kilo ${kiloReason}`}`
        + ` @ ${state.at ?? '?'}`);
    } catch {
      add('breadcrumb', 'warn', '兼容层面包屑', `${crumb} 存在但不是合法 JSON`);
    }
  } else {
    add('breadcrumb', 'warn', '兼容层面包屑', '还没有记录：宿主尚未加载过兼容层（装完没重启过 DSH？）');
  }

  // 7) 目录与额度：网络可达性 + 本机台账，决定"现在有几个模型能用"。
  let models = [];
  if (offline) {
    add('catalog', 'warn', '免费模型目录', '已跳过（--offline）');
  } else {
    try {
      models = await listFreeModels({ refresh: true });
      const snapshot = catalogPath();
      const age = existsSync(snapshot) ? formatAge(statSync(snapshot).mtimeMs) : '无快照';
      add('catalog', 'ok', '免费模型目录', `${models.length} 个免费模型（磁盘快照：${age}）`);
    } catch (error) {
      add('catalog', 'fail', '免费模型目录', `抓不到且无快照可回退：${error?.code ?? error?.message ?? error}`);
    }
  }
  try {
    const quota = readQuota();
    const now = Date.now();
    const exhausted = models.filter((model) => isExhausted(quota, model.id, now));
    const reset = nextResetAt(models, quota, now);
    add('quota', 'ok', '额度台账', models.length
      ? `现在可用 ${models.length - exhausted.length}/${models.length}${reset ? `，最早 ${formatTime(reset)} 恢复` : ''}`
      : '（目录不可用，未统计）');
  } catch (error) {
    add('quota', 'warn', '额度台账', `读取失败：${error?.message ?? error}`);
  }

  // 8) 本地端点能力：serve 要能监听回环才算"本机能当 API 用"。
  const listen = await probeListen();
  add('listen', listen.ok ? 'ok' : 'fail', '本机监听能力', listen.detail);

  // 9) 只报布尔，绝不回显密钥本身。
  add('api-key', 'ok', 'serve 鉴权配置', process.env[API_KEY_ENV] ? `${API_KEY_ENV} 已设置（值不回显）` : `未设置（环回零鉴权；绑 0.0.0.0 会被拒绝）`);

  const failed = checks.filter((check) => check.level === 'fail');
  const warned = checks.filter((check) => check.level === 'warn');

  if (json) {
    process.stdout.write(`${JSON.stringify({
      version: ownVersion() ?? 'unknown',
      ok: failed.length === 0,
      runtime: { node: process.versions.node, platform: process.platform, arch: process.arch, android: isAndroidRuntime(), home },
      rows,
      checks,
    }, null, 2)}\n`);
    return failed.length === 0 ? 0 : 1;
  }

  process.stdout.write(`自检：Node ${process.versions.node} / ${process.platform}/${process.arch}${isAndroidRuntime() ? '（安卓）' : ''}\n`);
  for (const check of checks) {
    const mark = check.level === 'ok' ? '[ OK ]' : check.level === 'warn' ? '[WARN]' : '[FAIL]';
    process.stdout.write(`  ${mark} ${check.label.padEnd(24)}${check.detail}\n`);
  }
  process.stdout.write(`\n通道可用性：\n`);
  for (const row of rows) {
    const state = !row.installed ? '未安装' : !row.usable ? `已安装 ${row.version}，但本机环境不满足（该行不出模型）` : `可用（${row.version}）`;
    process.stdout.write(`  ${row.label.padEnd(18)}${state}\n`);
  }
  process.stdout.write(`\n结论：${failed.length ? `${failed.length} 项阻断（${failed.map((check) => check.label).join('、')}）` : '无阻断问题'}${warned.length ? `，${warned.length} 项提醒` : ''}\n`);
  return failed.length === 0 ? 0 : 1;
}

const VALUED = ['-m', '--model', '--system', '-p', '--port', '--host', '--api-key', '--prompt', '--max-tokens', '--temperature'];

export async function main(command, args = []) {
  try {
    return await dispatch(command, args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    if (error?.code === 'api_key_required') return 2; // 拒绝启动：配置问题，不是运行失败
    if (error?.code === 'quota_exhausted' || error?.code === 'all_models_exhausted') return 3;
    if (error?.code === 'model_not_found') return 4;
    return 1;
  }
}

async function dispatch(command, args) {
  if (command === 'reset') {
    // 只清**本地**记账（全部或单条），让下一次请求重新去问上游。
    //
    // 这不是"把额度重置回来"——额度在上游手里，按模型按天算，到点自己恢复
    // （台账里记的 `until` 就是上游给的 `retry-after`）。这条命令解决的是另一种
    // 情况：本地台账记错了/过期了/换了网络，导致明明可用的模型被一直跳过。
    const target = argValue(args, ['-m', '--model']);
    const only = typeof target === 'string' ? target.trim() : '';
    withQuotaLock(() => {
      const state = readQuota();
      if (only === '') state.models = {};
      else delete state.models[only];
      writeQuota(state);
    });
    process.stdout.write(only === ''
      ? `已清空本地额度记账（${quotaPath()}）。下一次请求会重新询问上游。\n`
      : `已清除 ${only} 的本地额度记账。下一次请求会重新询问上游。\n`);
    return 0;
  }

  if (command === 'models') {
    const models = await listFreeModels({ includeDeprecated: hasFlag(args, '--deprecated'), refresh: true });
    const quota = readQuota();
    const now = Date.now();
    // 区域受限要能一眼看出来：台账里真实记到 403 的，以及已知在本机网络下被拒的。
    const regionBlocked = (model) => {
      const entry = quota.models?.[model.id];
      const exhausted = isExhausted(quota, model.id, now);
      return (exhausted && entry?.status === 403) || KNOWN_REGION_BLOCKED.has(model.id);
    };
    if (hasFlag(args, '--json')) {
      process.stdout.write(JSON.stringify(models.map((model) => ({
        ...model,
        exhaustedUntil: isExhausted(quota, model.id, now) ? formatTime(quota.models[model.id].until) : null,
        ...(regionBlocked(model) ? { regionBlocked: true } : {}),
      })), null, 2) + '\n');
      return 0;
    }
    // 已知区域受限的不算“可用”：它和额度无关，选路也不会用它。
    const usable = models.filter((model) => !isExhausted(quota, model.id, now) && !KNOWN_REGION_BLOCKED.has(model.id));
    const blocked = models.filter((model) => !isExhausted(quota, model.id, now) && KNOWN_REGION_BLOCKED.has(model.id));
    process.stdout.write(`免费模型 ${models.length} 个，当前可用 ${usable.length} 个${blocked.length ? `，另有 ${blocked.length} 个区域受限` : ''}（来自 ${CATALOG_URL}）\n`);
    for (const model of models) {
      const entry = quota.models?.[model.id];
      const exhausted = isExhausted(quota, model.id, now);
      let state;
      if (exhausted) {
        state = entry.status === 403 ? `区域受限，${formatTime(entry.until)} 后重试` : `额度用尽，${formatTime(entry.until)} 恢复`;
      } else {
        state = KNOWN_REGION_BLOCKED.has(model.id) ? '本机网络区域受限（403），不参与选路' : '可用';
      }
      const size = model.maxOutputTokens ? ` 输出上限 ${model.maxOutputTokens}` : '';
      process.stdout.write(`  ${model.id.padEnd(34)}${state}${size}\n`);
    }
    if (blocked.length) {
      process.stdout.write(`\n注：区域受限是上游按出口 IP 拒绝（403 RegionError），和本机额度无关，重试也不会成功。\n`);
    }
    if (!usable.length) {
      const reset = nextResetAt(models, quota, now);
      process.stdout.write(`\n今天所有免费模型都用完了${reset ? `，${formatTime(reset)} 恢复` : ''}。\n`);
    }
    return 0;
  }

  if (command === 'ask') {
    const model = argValue(args, ['-m', '--model']);
    const system = argValue(args, ['--system']);
    const maxTokensRaw = argValue(args, ['--max-tokens']);
    const temperatureRaw = argValue(args, ['--temperature']);
    let prompt = argValue(args, ['-p', '--prompt']) ?? positional(args, VALUED).join(' ').trim();
    if (!prompt || prompt === '-') {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      prompt = Buffer.concat(chunks).toString('utf8').trim();
    }
    if (!prompt) {
      process.stderr.write('用法: dsh-free-models ask [-m <模型>] [--system <人设>] "<提示词>"\n');
      return 2;
    }
    const result = await completeOnce({
      model,
      attempts: hasFlag(args, '--once') ? 1 : 3,
      messages: [{ role: 'user', content: prompt }],
      ...(system ? { system } : {}),
      ...(maxTokensRaw ? { maxTokens: Number(maxTokensRaw) } : {}),
      ...(temperatureRaw ? { temperature: Number(temperatureRaw) } : {}),
    });
    if (hasFlag(args, '--json')) {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    } else {
      if (!model) process.stderr.write(`（模型：${result.model}）\n`);
      process.stdout.write(result.text + (result.text.endsWith('\n') ? '' : '\n'));
    }
    return 0;
  }

  if (command === 'serve') {
    const portRaw = argValue(args, ['-p', '--port']);
    const port = portRaw ? Number(portRaw) : DEFAULT_PORT;
    const host = argValue(args, ['--host']) ?? '127.0.0.1';
    // 优先级：--api-key > 环境变量 DSH_FREE_MODELS_API_KEY（serve() 内部也会读环境变量）。
    const apiKey = argValue(args, ['--api-key']);
    const started = await serve({ port, host, ...(apiKey !== undefined ? { apiKey } : {}), verbose: !hasFlag(args, '--quiet') });
    const quota = readQuota();
    const now = Date.now();
    const usable = started.models.filter((model) => !isExhausted(quota, model.id, now));
    const authLine = started.auth.required
      ? `Bearer 已启用（--api-key / ${API_KEY_ENV}）${started.auth.exposed ? `，已对 ${host} 开放` : ''}`
      : '未设鉴权，仅限本机（/health 始终开放）';
    process.stdout.write(`OpenAI 兼容端点已就绪\n  base URL : ${started.url}\n  鉴权     : ${authLine}\n  模型     : ${usable.length}/${started.models.length} 可用${usable.length ? `（${usable.map((m) => m.id).join(', ')}）` : ''}\n  Ctrl+C  退出\n`);
    if (started.auth.exposed) {
      // 开了局域网访问就说清代价：上游额度按出口 IP 计，等同于把额度借给整个网段。
      warn(`监听 ${host} 对局域网开放：/health 无需鉴权，/v1/* 需要 Bearer key；上游免费额度按出口 IP 计，请只给可信调用方。`);
    }
    const shutdown = () => { void started.close().then(() => process.exit(0)); };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return null; // 不退出，交给 server 生命周期
  }

  if (command === 'doctor') {
    return doctor({ json: hasFlag(args, '--json'), offline: hasFlag(args, '--offline') });
  }

  process.stderr.write('用法: dsh-free-models [status|fix|models|reset|ask|serve|doctor]\n');
  return 2;
}