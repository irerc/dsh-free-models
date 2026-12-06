// 第三方插件的导入兼容层：让旧版插件在新版 DSH 上仍能被加载。
//
// 修两处，都是「插件静态 import 了宿主已删除的导出」→ 导入阶段抛 SyntaxError →
// 整个 provider 行不激活（症状：那一组模型在 GUI 里完全不出现，且只在宿主日志里
// 留一行 warning，用户看不到原因）。
//
//  A) dsh-opencode-bridge 1.2.2 的 lib/code-mode.js
//     DSH 0.2.3 起，@deepseek-ai/dsh-tool-executor-ptc 移除了 renderToolsSdkPy 导出
//     （上游说明：The package no longer exports `jsonSchemaToPy` or `renderToolsSdkPy`.
//       Use the TypeScript `renderToolsSdk` API where SDK rendering is needed.）
//     而 bridge 仍静态导入该名字：
//       import { PtcExecutor, Config as PtcConfig, renderToolsSdk, renderToolsSdkPy } from '...ptc';
//     处理：先探测宿主真正导出什么；仍提供该导出就一个字都不动，缺了就把 Py 调用换成
//     TS 调用（renderToolsSdk(sdk, runtime.programFormat)）。
//
//  B) dsh-llm-kilo-gateway 1.0.0 的 lib/index.js
//     DSH 0.2.3-alpha.2 起，@deepseek-ai/dsh-llm 不再导出 assertUsableApiKey（连同
//     normalizeApiKey 一起消失），而 Kilo 包仍静态导入它：
//       import { LlmError, LlmAdapter, assertUsableApiKey, attributionHeaders } from '@deepseek-ai/dsh-llm';
//     处理：这个改写与宿主版本无关——把该名字从 import 列表摘掉，并在同处注入一份
//     逐字对齐 dsh-llm@0.2.0-rc.2 原实现的本地函数（trim 后非空、只允许 0x21–0x7E，
//     报错只给 credential 引用 ref、绝不回显密钥）。因此不需要探测。
//
//  C) dsh-llm-kilo-gateway 1.0.0 的 lib/client.js
//     浏览器半身用 `id: "dsh-llm-kilo-gateway/client"` 注册自己，而
//     `@deepseek-ai/dsh-client-modules` 的图行 id 是**包名**（`system.ts:221`
//     `loaded without registering "${id}"`，`id` 即 BootModuleRow.id）。于是这段脚本
//     执行成功、工厂却登记在另一个名字下，该行被判失败。症状是设置页顶上出现
//     「本页面的插件未能完成同步」+ `could not load "dsh-llm-kilo-gateway"`，Kilo 的
//     配置卡片也不会渲染。同宿主里 workbuddy/qoder/cursor/opencode-bridge 都用裸包名
//     （见各自 client 的首个 load 调用），所以这是 Kilo 单方面的写法偏差。
//     处理：把那一个字符串改成裸包名；上游改对后自动变空操作。
//
// 顺序：本模块在 cordis.patch.yml 的 insert 顺序中排在 bridge 与 kilo 之前，模块求值
// 时（顶层 await）就修正磁盘上的第三方文件。bridge 另有兼容入口
// （opencode-bridge-entry.js）在导入 bridge 之前再调用一次，双保险；kilo 那一行是
// 第三方包本身，只能靠这里的行序——所以本模块必须保持是最前面的一行。
//
// 上游修好后（文件不再引用那些名字）本模块自动变成空操作，不依赖任何文件路径猜测。
// 独立性：bridge 是否要修由「当前宿主实际导出什么」决定；探测不可用时，宿主进程内
// 保守改写、独立 CLI 进程保持只读（见 runFix 注释）。

import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BROKEN_EXPORT = 'renderToolsSdkPy';
const KEPT_EXPORT = 'renderToolsSdk';
const TARGET_REL = join('lib', 'code-mode.js');
const BRIDGE_PKG = 'dsh-opencode-bridge';

const KILO_PKG = 'dsh-llm-kilo-gateway';
const KILO_REL = join('lib', 'index.js');
const KILO_BROKEN_EXPORT = 'assertUsableApiKey';
// Kilo 里唯一的 @deepseek-ai/dsh-llm 导入语句（单引号/双引号都认）。
const KILO_LLM_IMPORT = /import\s*\{([^}]*)\}\s*from\s*(['"])@deepseek-ai\/dsh-llm\2\s*;?/;
// 「某个具名导入里仍含该名字」——只查 import 列表，调用点本来就要保留。
const KILO_IMPORT_STILL_BROKEN = /import\s*\{[^}]*\bassertUsableApiKey\b[^}]*\}/;
const KILO_SHIM_MARK = 'DSH_FREE_MODELS_LEGAL_API_KEY';

// C) Kilo 的浏览器半身注册名：`dsh-llm-kilo-gateway/client` 应为裸包名。
const KILO_CLIENT_REL = join('lib', 'client.js');
// 单/双引号、任意空白都认；只匹配**注册名**那一个位置。
const KILO_CLIENT_BAD_ID = new RegExp('id\\s*:\\s*(["\'])dsh-llm-kilo-gateway\\/client\\1');
const KILO_CLIENT_GOOD_ID = 'id: "dsh-llm-kilo-gateway"'

// 注入的补丁体。逐字对齐 dsh-llm@0.2.0-rc.2 的 normalizeApiKey + assertUsableApiKey：
// trim 静默（凭据缝、.env 行、shell export 都会带空白），其余缺陷报错；错误信息里不带
// 密钥本身，只带 credential 引用 ref —— 把密钥回显进日志或 UI 正是这里要避免的事故。
const KILO_SHIM = [
  '',
  '// —— dsh-free-models 兼容层自动注入，勿手改（重装本包会恢复原样）——',
  '// DSH 0.2.3-alpha.2 起 @deepseek-ai/dsh-llm 不再导出 assertUsableApiKey，',
  '// 而 dsh-llm-kilo-gateway 1.0.0 仍静态导入它，导入阶段抛 SyntaxError、整行不激活。',
  '// 以下为 dsh-llm@0.2.0-rc.2 原实现的等价补齐（行为、错误码、措辞一致）。',
  'const DSH_FREE_MODELS_LEGAL_API_KEY = /^[\\x21-\\x7E]+$/;',
  'function assertUsableApiKey(raw, pkg, ref) {',
  '  const value = String(raw ?? "").trim();',
  '  if (value.length === 0) {',
  '    throw new LlmError(`${pkg}: the API key resolved from ${ref} is blank; set ${ref} to the raw key (the web Models page writes it) or export it in the launching environment`, INVALID_CREDENTIAL_CODE);',
  '  }',
  '  if (!DSH_FREE_MODELS_LEGAL_API_KEY.test(value)) {',
  '    throw new LlmError(`${pkg}: the API key resolved from ${ref} contains characters no HTTP header can carry; set ${ref} to the raw key alone (the web Models page writes it)`, INVALID_CREDENTIAL_CODE);',
  '  }',
  '  return value;',
  '}',
  '',
].join('\n');

const STATE_FILE = '.dsh-free-models-fix.json';

const selfDir = dirname(fileURLToPath(import.meta.url));

/**
 * 包名 → vendored 目录名。两个名字并不总相等：Qoder 的包名带 scope
 * （@yeeeck/dsh-connect-qoder）而目录名是裸名，其余四个目前同名。
 * 这里把两种写法都映射过去，调用方不必关心自己拿到的是哪种。
 */
const VENDOR_DIRS = {
  'dsh-opencode-bridge': 'dsh-opencode-bridge',
  'dsh-connect-workbuddy': 'dsh-connect-workbuddy',
  'dsh-connect-qoder': 'dsh-connect-qoder',
  '@yeeeck/dsh-connect-qoder': 'dsh-connect-qoder',
  'dsh-cursor-subscription': 'dsh-cursor-subscription',
  'dsh-llm-kilo-gateway': 'dsh-llm-kilo-gateway',
};

/**
 * 找某个包内的文件。**先查本插件自带的 vendored 副本**（host/vendor/<dir>/），
 * 再回落到从本模块所在位置逐级向上找：
 *  - 优先 vendor 的原因：actual 被 cordis.patch.yml 加载的就是 vendored 那一份
 *    （name 写成 ./host/vendor/<pkg>/lib/index.js），profile 的
 *    node_modules/<pkg>/ 是历史遗留的独立安装、重启后不会再被加载。若这里去改它，
 *    等于改了一个和运行时无关的文件，日志里报"已修复"但实际加载的代码没变。
 *  - 回退保留：没有 vendor 目录的旧安装（以及从源码目录跑的场景）仍然要能用。
 * 逐级向上那段既覆盖 pnpm 的扁平布局（<root>/node_modules/<pkg>/...），也覆盖嵌套
 * 安装（<root>/<pkg>/...）与硬链接/隔离布局。找不到就返回 null，绝不猜路径。
 */
function locatePackageFile(pkg, rel) {
  const candidates = [];
  const vendorDir = VENDOR_DIRS[pkg];
  if (vendorDir) {
    // selfDir 就是 host/，vendored 副本在它下面的 vendor/ 里。
    for (const vendored of [
      join(selfDir, 'vendor', vendorDir, rel),
      // 稳健兜底：host/ 被软链或层级有偏移时，从上一级再按 ../host/vendor 找一次。
      join(selfDir, '..', 'host', 'vendor', vendorDir, rel),
    ]) {
      if (!candidates.includes(vendored)) candidates.push(vendored);
    }
  }
  let dir = selfDir;
  for (let depth = 0; depth < 10; depth += 1) {
    candidates.push(join(dir, pkg, rel));
    candidates.push(join(dir, 'node_modules', pkg, rel));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  return null;
}

/** 探测当前宿主真正导出的名字。注意 import 抛错 ≠ “不提供该导出”，那种情况交给调用方保守处理。 */
async function probeExports() {
  try {
    const ptc = await import('@deepseek-ai/dsh-tool-executor-ptc');
    return {
      import: 'ok',
      hasBroken: typeof ptc[BROKEN_EXPORT] === 'function',
      hasKept: typeof ptc[KEPT_EXPORT] === 'function',
    };
  } catch (error) {
    return { import: 'failed', hasBroken: false, hasKept: false, error: String(error?.message ?? error) };
  }
}

/**
 * 原子且尽量持久地写一个文件：写临时文件 → fsync → 收紧权限 → rename 覆盖。
 * Linux/Android 上（FUSE、f2fs、断电/进程被杀）没有 fsync 的 rename 可能回退到旧内容；
 * chmod 在 FUSE 上常是 no-op，所以两处都吞错，绝不因为加固失败而让主流程失败。
 */
function writeFileDurable(target, data, mode = 0o644) {
  const tmp = target + '.tmp-' + process.pid;
  let fd;
  try {
    fd = openSync(tmp, 'w', mode);
    writeSync(fd, data);
    try {
      fsyncSync(fd);
    } catch {
      // 某些文件系统不支持 fsync，忽略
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
}

/**
 * 备份（仅首次）+ 覆盖写入。两处修补共用，只影响本安装副本：
 * 覆盖写而非原地改，避免改写 pnpm 硬链接共享的 inode。
 *
 * 目标在第三方安装目录里：Android 上若 profile/node_modules 是只读挂载或 APK 内
 * assets，这里会拿到 EROFS/EACCES/EPERM。那不是「改写失败」，而是环境不允许，必须
 * 单独报 read-only-install，否则用户只会看到「那组模型是空的」而不知道该改什么。
 */
function commitPatch(file, next, base) {
  const backup = file + '.dsh-backup';
  try {
    if (!existsSync(backup)) copyFileSync(file, backup);
  } catch {
    // 备份失败不影响修复本身
  }

  try {
    writeFileDurable(file, next, 0o644);
  } catch (error) {
    try {
      const stale = file + '.tmp-' + process.pid;
      if (existsSync(stale)) unlinkSync(stale);
    } catch {
      // 忽略
    }
    return {
      ...base,
      changed: false,
      reason: 'read-only-install',
      file,
      error: String(error?.message ?? error),
      code: error?.code ?? null,
    };
  }

  return { ...base, changed: true, reason: 'patched', file, backup: existsSync(backup) ? backup : null };
}

/**
 * 写排查面包屑。字段与 0.2.6 及更早保持兼容：顶层仍是 bridge 那一次判定
 * （reason / file / probe / speculative / backup ...），kilo 单独放在 `kilo` 子对象里，
 * 这样 doctor 的 breadcrumb 检查与既有排障习惯都不用改。
 *
 * dirty：本次是否真的改动了任何第三方文件。独立 CLI 进程（status）探测不到宿主依赖时
 * 常常「没做事」，这类结论不要覆盖宿主写的面包屑，只有真的改写时才记录。
 */
function writeState(payload, dirty) {
  try {
    if (process.env.DSH_FREE_MODELS_CLI === '1' && dirty !== true) return;
    // 空串按“未设置”处理，且与 host/free-api.js 的 dshHome() 逐字一致：
    // 两边判定不同步时（一个 trim 一个不 trim），面包屑和台账会写到不同目录，排查时对不上。
    const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
    const home = configured.length > 0 ? configured : join(homedir(), '.dsh');
    const target = join(home, STATE_FILE);
    writeFileDurable(target, JSON.stringify({ version: 1, at: new Date().toISOString(), ...payload }, null, 2) + '\n', 0o600);
  } catch {
    // 面包屑写失败不影响修复
  }
}

/**
 * 幂等修复。返回 changed/reason 供日志与 `dsh-free-models fix` 使用。
 * 顶层字段属于 bridge（向后兼容），kilo 的判定在 `kilo` 子对象里。
 *
 * bridge 的 reason: bridge-not-found | unreadable | nothing-to-fix |
 *         host-still-provides-export | probe-unavailable | ptc-api-unknown |
 *         cli-read-only | rewrite-failed | read-only-install | patched | error
 * kilo 的 reason: kilo-not-found | unreadable | nothing-to-fix | rewrite-failed |
 *         ptc-api-unknown(不用) | cli-read-only | read-only-install | patched | error
 *
 * 同一个进程里本函数会被调用两次：修复行自身的顶层 await，以及兼容入口
 * （opencode-bridge-entry.js）在导入 bridge 之前的那一次。第二次如果照常执行，
 * 它会看到“文件已经不含旧名字”从而返回 nothing-to-fix，把面包屑里真正的
 * patched 记录覆盖掉——排查时就会看到“明明修好了却写着没事”。因此这里按进程
 * 记忆化：force（人工兜底 fix 命令）每次都重新判定，其余情况复用第一次的结论。
 *
 * force 的边界：只用来绕过「探测不可用就保守不改」这一条分支（独立 CLI 的只读
 * 守卫也随之解除），不会绕过 host-still-provides-export / ptc-api-unknown——
 * 那两种情况下改写没有意义（前者健康、后者改名无从下手），force 也照样拒绝动手。
 */
let memo = null;
export async function fixCodeMode(options = {}) {
  const force = options.force === true;
  if (!force && memo) return memo;
  const result = await runAll(options);
  if (!force) memo = result;
  return result;
}

async function runAll(options = {}) {
  // Kilo 改写必须排在**任何 await 之前**：它是纯同步读写（不探测宿主），调用后立即落盘。
  // 这不是风格问题——patch 里各行是并发 import 的（loader 用 Promise.all 创建条目），
  // 谁先把文件改好，谁才能保证那一行在“链接（link）阶段”看到的是改好的文件。
  // bridge 当初输掉这个竞态，正是因为它第一步就 await 探测 PTC；Kilo 这里一步都不 await。
  const kilo = await runKiloFix(options).catch((error) => ({
    changed: false,
    reason: 'error',
    error: String(error?.message ?? error),
  }));
  const kiloClient = await runKiloClientFix(options).catch((error) => ({
    changed: false,
    reason: 'error',
    error: String(error?.message ?? error),
  }));
  const bridge = await runBridgeFix(options).catch((error) => ({
    changed: false,
    reason: 'error',
    error: String(error?.message ?? error),
  }));
  const result = { ...bridge, kilo, kiloClient };
  writeState(result, bridge.changed === true || kilo.changed === true || kiloClient.changed === true);
  return result;
}

async function runBridgeFix(options = {}) {
  const force = options.force === true;
  const file = locatePackageFile(BRIDGE_PKG, TARGET_REL);
  if (!file) return { changed: false, reason: 'bridge-not-found' };

  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { changed: false, reason: 'unreadable', file, error: String(error?.message ?? error) };
  }

  if (!text.includes(BROKEN_EXPORT)) return { changed: false, reason: 'nothing-to-fix', file };

  const probe = await probeExports();
  // 探测不可用时是否还要改？改写本身与宿主版本无关：新版宿主仍有 renderToolsSdk，
  // 旧版宿主也都同时导出它，所以把 Py 调用换成 TS 调用在两端都成立。
  // 因此只有「独立 CLI 进程」保持保守（status 之类的只读命令不该顺手改客户文件），
  // 宿主进程内则尽力改写——pnpm 隔离布局、Linux/Android 打包差异都可能让 PTC 从
  // 本包路径解析不到，但 bridge 仍能通过宿主自己的解析器加载，此时不改就是白坏。
  const cli = process.env.DSH_FREE_MODELS_CLI === '1';
  let speculative = false;
  if (!force && probe.import !== 'ok') {
    if (cli) return { changed: false, reason: 'probe-unavailable', file, probe };
    speculative = true;
  }
  if (probe.import === 'ok' && probe.hasBroken) {
    // 宿主仍然提供该导出：第三方文件保持原样即可，不碰它。
    // 这条与下面的 ptc-api-unknown 不受 force 影响——force 只用来越过「探测不可用」的
    // 保守分支，不该把本来健康的文件改坏，也不该在改名无从下手时假装修好了。
    return { changed: false, reason: 'host-still-provides-export', file, probe };
  }
  if (probe.import === 'ok' && !probe.hasKept) {
    // 两个名字都没有：说明上游 API 又一次大改，改名改写没有意义，留原样并报出来。
    return { changed: false, reason: 'ptc-api-unknown', file, probe };
  }
  if (cli && !force) {
    // 独立 CLI 进程无条件只读：即便探测可用、确实需要改写，也只报告该改什么。
    // 兑现文档里「status 绝不改客户文件」的承诺——真正动手请显式跑 fix。
    return { changed: false, reason: 'cli-read-only', wouldChange: true, file, probe };
  }

  // 1) 从 import 列表里摘掉缺失的名字（前面紧跟的逗号一并摘除）。
  // 2) Python 分支原本调用 Py 版渲染器；它已不存在，改用仍在的 TypeScript 版，
  //    并显式传入 programFormat（与原有另一分支参数一致）。
  const next = text
    .replace(new RegExp(',\\s*' + BROKEN_EXPORT + '\\b', 'g'), '')
    .replace(
      new RegExp('\\b' + BROKEN_EXPORT + '\\s*\\(\\s*sdk\\s*\\)', 'g'),
      KEPT_EXPORT + '(sdk, runtime.programFormat)',
    )
    .replace(new RegExp('\\b' + BROKEN_EXPORT + '\\s*\\(', 'g'), KEPT_EXPORT + '(');

  if (next === text || next.includes(BROKEN_EXPORT)) return { changed: false, reason: 'rewrite-failed', file, probe };

  return commitPatch(file, next, { probe, speculative });
}

/**
 * Kilo 的修补：不探测宿主，直接改写。
 *
 * 为什么不需要探测：改写只是「把名字从 import 列表里摘掉 + 在文件内提供一份等价实现」，
 * 这在任何宿主版本上都成立（旧宿主本来也不缺这个函数，但文件里不再 import 它就没有
 * 缺失可言）。上游一旦自己修好（不再引用该名字），这里自然变成 nothing-to-fix。
 */
async function runKiloFix(options = {}) {
  const force = options.force === true;
  const file = locatePackageFile(KILO_PKG, KILO_REL);
  if (!file) return { changed: false, reason: 'kilo-not-found' };

  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { changed: false, reason: 'unreadable', file, error: String(error?.message ?? error) };
  }

  if (!KILO_IMPORT_STILL_BROKEN.test(text)) return { changed: false, reason: 'nothing-to-fix', file };

  const cli = process.env.DSH_FREE_MODELS_CLI === '1';
  if (cli && !force) {
    // 与 bridge 同样的只读约定：status 只报告，不动第三方文件。
    return { changed: false, reason: 'cli-read-only', wouldChange: true, file };
  }

  const next = rewriteKiloImports(text);
  if (
    next === null ||
    next === text ||
    KILO_IMPORT_STILL_BROKEN.test(next) ||
    !next.includes(KILO_SHIM_MARK)
  ) {
    return { changed: false, reason: 'rewrite-failed', file };
  }

  return commitPatch(file, next, {});
}

/**
 * Kilo 浏览器半身的注册名修正（见文件头 C）。
 *
 * 与 B 一样不需要探测宿主：加载器按**包名**认行，裸包名是唯一正确写法，
 * 与 DSH 版本无关（同版本的 workbuddy/qoder/cursor/opencode-bridge 都这样写）。
 *
 * 不放在 `runKiloFix` 里做的原因：两者是不同文件、不同失败模式（一个让整行不激活，
 * 一个让浏览器半身登记在错误名字下），分开报原因，排查时才能一眼看出是哪一处。
 */
async function runKiloClientFix(options = {}) {
  const force = options.force === true;
  const file = locatePackageFile(KILO_PKG, KILO_CLIENT_REL);
  if (!file) return { changed: false, reason: 'kilo-client-not-found' };

  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { changed: false, reason: 'unreadable', file, error: String(error?.message ?? error) };
  }

  if (!KILO_CLIENT_BAD_ID.test(text)) return { changed: false, reason: 'nothing-to-fix', file };

  const cli = process.env.DSH_FREE_MODELS_CLI === '1';
  if (cli && !force) {
    return { changed: false, reason: 'cli-read-only', wouldChange: true, file };
  }

  const next = text.replace(KILO_CLIENT_BAD_ID, KILO_CLIENT_GOOD_ID);
  if (next === text || KILO_CLIENT_BAD_ID.test(next) || !next.includes(KILO_CLIENT_GOOD_ID)) {
    return { changed: false, reason: 'rewrite-failed', file };
  }

  return commitPatch(file, next, {});
}

/**
 * 把 assertUsableApiKey 从 @deepseek-ai/dsh-llm 的具名导入里摘掉，改由注入的本地实现
 * 提供；同时补进 INVALID_CREDENTIAL_CODE（宿主仍导出它，0.2.3-alpha.2 核对过）。
 * 返回 null 表示结构不认识（不硬改）。
 */
function rewriteKiloImports(text) {
  const match = text.match(KILO_LLM_IMPORT);
  if (!match) return null;
  const names = match[1]
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (!names.includes(KILO_BROKEN_EXPORT)) return null;

  const kept = names.filter((name) => name !== KILO_BROKEN_EXPORT);
  // 注入体要 `new LlmError(...)`：如果哪天 Kilo 不再导入 LlmError，说明结构又变了，
  // 这时硬改只会把“导入失败”换成“运行时 ReferenceError”，宁可不碰。
  if (!kept.includes('LlmError')) return null;
  if (!kept.includes('INVALID_CREDENTIAL_CODE')) {
    // 紧跟在 LlmError 之后，保持“类在前、错误码常量在后”的读法
    const at = kept.indexOf('LlmError');
    kept.splice(at >= 0 ? at + 1 : 0, 0, 'INVALID_CREDENTIAL_CODE');
  }

  const quote = match[2];
  const rebuilt = `import { ${kept.join(', ')} } from ${quote}@deepseek-ai/dsh-llm${quote};`;
  const start = match.index ?? 0;
  // 注入体直接跟在导入语句后面：ESM 的 import 声明可以出现在其它语句之后，
  // 函数声明也有声明提升，所以位置安全且不需要搬运文件结构。
  return text.slice(0, start) + rebuilt + KILO_SHIM + text.slice(start + match[0].length);
}

// 模块求值即判定一次并记住结论（顶层 await）：这就是真实宿主里的行为，也是
// opencode-bridge-entry.js 稍后再调用时代码不必重跑的原因。这里刻意走 fixCodeMode()
// 而不是 runAll()——让 memo 在这一刻就填好，否则同一进程里的第二次调用会重新判定，
// 在 CLI 里表现为“status 明明只读却被改了一次”，在宿主里表现为面包屑被覆盖。
const outcome = await fixCodeMode().catch((error) => {
  const result = { changed: false, reason: 'error', error: String(error?.message ?? error) };
  writeState(result);
  return result;
});

export const name = 'dsh-free-models-fix-code-mode';

function log(ctx, level, message, data) {
  try {
    const logger = ctx?.logger;
    if (logger && typeof logger[level] === 'function') {
      logger[level](message, data);
      return;
    }
  } catch {
    // 忽略日志接口差异
  }
  if (level === 'warn' || level === 'error') {
    try {
      console[level]('[dsh-free-models] ' + message, data ?? '');
    } catch {
      // 忽略
    }
  }
}

/** 一条修补的日志：成功、只读安装、以及各种「没改成」的原因分别给不同级别。 */
function report(ctx, label, result, spec) {
  const detail = {
    reason: result.reason,
    file: result.file ?? null,
    changed: result.changed,
    probe: result.probe ?? null,
  };
  if (result.changed) {
    if (result.speculative) {
      log(ctx, 'warn', `探测不到宿主 ${spec} 导出，已按已知变化保守改写 ${label}（若不适用请反馈）`, detail);
    } else {
      log(ctx, 'info', `已修正 ${label} 与当前 DSH 的导入不兼容`, detail);
    }
    return;
  }
  if (result.reason === 'read-only-install') {
    // 安卓/只读镜像上最常见的失败：不是代码问题，是安装目录不允许写。
    // 这条必须是可见的「阻塞」级别提示，否则用户只会看到那一组没有模型而无从下手。
    log(
      ctx,
      'error',
      `无法修正 ${label}：安装目录只读（${result.code ?? 'EROFS/EACCES'}），该通道将没有模型。` +
        '把该 profile 的 node_modules 放到可写位置后重启即可（其余通道不受影响）',
      { ...detail, error: result.error, code: result.code ?? null },
    );
    return;
  }
  if (['rewrite-failed', 'error', 'unreadable', 'ptc-api-unknown'].includes(result.reason)) {
    log(ctx, 'warn', `未能修正 ${label}，该通道的模型可能不可用`, { ...detail, error: result.error });
    return;
  }
  log(ctx, 'info', `${label} 无需修正`, detail);
}

/**
 * 尽力清掉 Node ESM 缓存里与 Kilo 相关的模块记录。
 *
 * 为什么需要：一次失败的 import 会把这笔失败记在 loader 的 `loadCache` 里，之后对同一
 * specifier 的 `import()` 会直接重放同一个错误——文件改好了也读不到。cordis 与
 * cordis-plugin-loader 都没有碰过 `loadCache`（本机 0.2.3-alpha.2 副本已确认），
 * 所以这一步只能由我们做。Node 的 `loadCache` 是内部结构（v1/v2 形状不同），
 * 因此全程 try/catch：清不掉就当作没有，退化成“只是重试一次”，不会伤到任何东西。
 */
function clearKiloModuleCache(loader) {
  const cleared = [];
  try {
    const cache = loader?.internal?.loadCache;
    if (!cache || typeof cache.keys !== 'function') return cleared;
    for (const key of [...cache.keys()]) {
      if (typeof key === 'string' && key.includes(KILO_PKG)) {
        // v2 里 delete(url) 只把该 url 置为 undefined（等价于“没有这个 job”）。
        try {
          cache.delete(key);
          cleared.push(key);
        } catch {
          // 单个 key 删不掉就跳过，不影响其余
        }
      }
    }
  } catch {
    // 内部结构又变了：当作不可用
  }
  return cleared;
}

/**
 * 让「import 已经失败过」的 Kilo 行重新激活。
 *
 * 为什么需要它：patch 里的行是并发创建的（loader 用 Promise.all），所以 Kilo 那一行有
 * 可能在我们的改写落盘之前就完成链接并报 `does not provide an export named …`。改写早于
 * 一切 await 能极大提高“赶上”的概率，但那仍然是概率，不是保证。这里补一条确定性兜底：
 * 宿主里 import 失败**不会**移除条目（`Entry._init` 里 catch 后就 return，条目留在树上、
 * `fiber` 保持空），而 `Entry.refresh()` 在 `fiber` 为空时会重新 `init()` 一次——也就是
 * 用改好的文件重新 import。已激活则什么都不做（避免重复注册 provider）。
 */
async function healKiloEntry(ctx) {
  const loader = ctx?.loader;
  if (!loader || typeof loader.entries !== 'function') return { outcome: 'loader-unavailable' };

  let entry;
  for (const candidate of loader.entries()) {
    if (candidate?.options?.name === KILO_PKG) {
      entry = candidate;
      break;
    }
  }
  if (!entry) return { outcome: 'entry-not-found' };

  try {
    // 我们和它是同一批被创建的，它的 import 可能还在飞：先等这次落定，
    // 否则 refresh() 会与进行中的 init() 并发，变成同一 provider 注册两次。
    if (entry._initTask) await entry._initTask.catch(() => {});
    if (entry.fiber) return { outcome: 'already-active' };
    const cleared = clearKiloModuleCache(loader);
    await entry.refresh();
    return { outcome: entry.fiber ? 'retried-active' : 'retry-failed', cleared: cleared.length };
  } catch (error) {
    return { outcome: 'retry-error', error: String(error?.message ?? error) };
  }
}

export function apply(ctx) {
  const bridge = {
    reason: outcome.reason,
    file: outcome.file ?? null,
    changed: outcome.changed,
    probe: outcome.probe ?? null,
    speculative: outcome.speculative ?? false,
  };
  report(ctx, 'dsh-opencode-bridge（code-mode.js）', bridge, 'PTC');
  const kilo = outcome.kilo ?? { reason: 'not-run' };
  report(ctx, 'dsh-llm-kilo-gateway（lib/index.js）', { ...kilo }, 'dsh-llm');
  const kiloClient = outcome.kiloClient ?? { reason: 'not-run' };
  report(ctx, 'dsh-llm-kilo-gateway（lib/client.js 注册名）', { ...kiloClient }, 'dsh-client-modules');
  if (kiloClient.changed === true) {
    // 浏览器半身已经登记在错误的模块名下，改文件只是让**下一次**取到的脚本正确；
    // 当前这个页面里失败的驻留记录不会自愈，必须刷新。
    log(ctx, 'info', 'Kilo 浏览器半身的注册名已修正：刷新页面后 Kilo 的配置卡片才会出现', {
      file: kiloClient.file ?? null,
    });
  }
  // 两者都没找到时保持一条明确的 info，便于把「包没装上」与「装上了但坏了」区分开。
  if (outcome.reason === 'bridge-not-found' && kilo.reason === 'kilo-not-found') {
    log(ctx, 'warn', '没找到 dsh-opencode-bridge / dsh-llm-kilo-gateway 安装副本：依赖可能没装全', {
      bridge: bridge.file,
      kilo: kilo.file ?? null,
      kiloClient: kiloClient.file ?? null,
    });
  }
  // 只有“这一轮确实改写了 Kilo 文件”才去抢修那一行：没改写就说明要么本来就好的
  // （无需抢修），要么判定失败（抢修也没用，错误另有原因）。
  if (kilo.changed === true) {
    // 不 await：apply 要尽快返回，抢修稍后完成即可（宿主对条目状态是响应式的）。
    Promise.resolve()
      .then(() => healKiloEntry(ctx))
      .then((healed) => {
        if (healed.outcome === 'retried-active') {
          log(ctx, 'info', 'Kilo 行在自己的 import 失败后已被重新激活（兼容层抢修成功）', healed);
        } else if (healed.outcome === 'retry-failed' || healed.outcome === 'retry-error') {
          log(ctx, 'warn', 'Kilo 行的 import 仍然失败，请把这条日志反馈（含面包屑）', healed);
        }
      })
      .catch(() => {});
  }
}