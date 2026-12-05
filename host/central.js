/**
 * `dsh-free-models` 的**空宿主半身**，唯一职责是让集中设置页存在。
 *
 * 存在的两个理由（缺一不可）：
 *
 * 1. **让 client 行被发现**。client 模块是按 Loader 行发现的，且只认裸包名
 *    （`dsh-client-modules` 的 `locatePkgJson()`/`exactPackageSpecifier()`：
 *    含 `/` 或 `:` 的 specifier 直接返回 `undefined`，见
 *    `src/index.ts:954-989`、`src/client/manifest.ts:210-216`）。本 bundle 里
 *    另外三条行是 `dsh-free-models/host/*.js` 路径式，永远不会被当成 client
 *    行；所以必须有一条 `name: dsh-free-models` 的裸名行，并让包的
 *    `exports["."]` 指向本文件。
 *
 * 2. **承载可同步给浏览器的 Config**。只有**宿主**能导出 `Config`；客户端导出
 *    Config 会触发 `client-modules: the Client face of ${id} exports a Config
 *    schema; synced configuration requires the Host schema alone`
 *    （`dsh-client-modules/src/client/entries.ts:116-117`）。
 *
 * `centralPage` 必须是**顶层**字段并带 `.volatile()` 才会同步到浏览器：
 * `config-projection.ts:88-94` 的 `hasSyncedFields()` 只看顶层字段的
 * `meta.volatile`，`config-sync.ts:125-160` 的 `refresh` 要求它成立。
 * 同步值经 `client/synced-config.ts:17-46` 以 `{get, getSnapshot, subscribe}`
 * 引用交给客户端 `apply(ctx, config)`；非 owner 的远端 peer 只拿 schema 默认
 * 值（`config-sync.ts:91-103`）。
 *
 * @module dsh-free-models/host/central
 */

import z from '@deepseek-ai/schemastery'

/** 图行名：与 `cordis.patch.yml` 里裸名行的 `name` 保持一致。 */
export const name = 'dsh-free-models'

/**
 * 本行的配置。只放一个开关，其余状态一律由页面通过只读 Remote 现取。
 */
export const Config = z.object({
  /**
   * 是否在设置页展示集中总览页。
   *
   * 必须 `.volatile()`：只有 volatile 的顶层字段会随配置同步下发到浏览器，
   * 页面据此实时切换内容（切换内容即可，不注销槽位注册）。
   */
  centralPage: z.boolean().default(true).volatile(),
})

/**
 * 空实现。
 *
 * 本行**不提供任何宿主能力**：页面所需的数据全部由客户端通过已存在的只读
 * Remote 命名空间（`llm` / `settings` / `credentials`）读取，不新增宿主服务，
 * 也不改动任何厂商行为。保留 `apply` 是因为 Loader 行需要可激活的插件入口。
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx 宿主上下文。
 * @param {{ centralPage?: unknown }} config 本行的配置（volatile 字段在宿主侧是引用单元，这里不读）。
 */
export function apply(ctx, config) {
  // 有意为空：行为全部在浏览器半身（`client.js`）。
}