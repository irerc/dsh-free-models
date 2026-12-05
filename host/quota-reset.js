/**
 * 浏览器设置页的「重置 OpenCode 免费模型的本地额度记账」宿主路由。
 *
 * 为什么必须放在宿主侧：
 *  - 台账（`$DSH_HOME/.dsh-free-models-quota.json`）是宿主进程的文件，浏览器页面
 *    不能直接读写；
 *  - 页面只发同源 `fetch`（`credentials: 'same-origin'`），宿主代读代写，浏览器
 *    拿到的始终是 JSON 摘要。
 *
 * 边界（与 `host/free-api.js` 的记账语义一致）：
 *  - 只读 / 只写 `$DSH_HOME` 下那一份台账（经 `listQuota` / `resetQuota`），
 *    **不联网、不碰 cordis 配置**；
 *  - 清台账**不会让上游多给额度**，只是让下一次请求重新去问上游（见
 *    `free-api.js` 的 `resetQuota` 注释）；
 *  - 处理函数里的任何异常都收敛成 `{ ok: false, error }` 响应，绝不向宿主抛。
 *    webServer 的兜底只回一个没有 body 的 400，浏览器无从判断真因。
 *
 * 路由（挂到 DSH 宿主的同源 webServer，auth 用服务默认的 `required`）：
 *  - `GET  /plugins/dsh-free-models/quota`        → `{ ok, path, models }`
 *  - `POST /plugins/dsh-free-models/quota/reset`  → `{ ok, cleared, model, path }`
 *
 * @module dsh-free-models/host/quota-reset
 */
import { listQuota, resetQuota } from './free-api.js';

/** 台账摘要路由的路径名。 */
export const QUOTA_ROUTE_PATH = '/plugins/dsh-free-models/quota';

/** 重置台账路由的路径名。 */
export const QUOTA_RESET_ROUTE_PATH = '/plugins/dsh-free-models/quota/reset';

/** 请求体上限：这里只收 `{ model?: string }`，64 KiB 已经极宽松。 */
const MAX_BODY_BYTES = 64 * 1024;

/** 把任意抛出值变成一行可放进 JSON 的文本。 */
function describeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * 写一个 JSON 响应。
 *
 * `Cache-Control: no-store` 是必须的：设置页每次打开都会重新读台账，
 * 缓存会让「刚重置完还显示用尽」重复出现。
 */
function sendJson(req, res, status, value, extraHeaders) {
  const payload = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...(extraHeaders ?? {}),
  });
  res.end(req?.method === 'HEAD' ? undefined : payload);
}

/**
 * 方法闸门。HEAD 由 GET 路径回答（同 qoder `methodAllowed` 的既有做法）。
 * @returns true 表示继续处理；false 表示已经回过 405。
 */
function methodAllowed(req, res, respond, ...methods) {
  const method = req?.method ?? 'GET';
  if (method === 'HEAD' && methods.includes('GET')) return true;
  if (methods.includes(method)) return true;
  const advertised = methods.includes('GET') ? [...methods, 'HEAD'] : methods;
  respond(405, { ok: false, error: 'method not allowed' }, { Allow: advertised.join(', ') });
  return false;
}

/**
 * 读完整个 JSON 请求体，最大 `maxBytes`；空体返回 `undefined`。
 *
 * 用流式读而不是 `req.json()`：node:http 的 IncomingMessage 没有 `json()`，
 * 这里和 qoder 的 `readJsonBody` 保持同一套（`on('data')` / `on('end')` /
 * `on('error')`）。上限在读取过程中检查，超限立即拒绝并销毁请求。
 */
async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  await new Promise((resolvePromise, rejectPromise) => {
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        rejectPromise(new Error(`body exceeds ${maxBytes} bytes`));
        try {
          req.destroy();
        } catch { /* 已经出错，销毁失败不再放大 */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', resolvePromise);
    req.on('error', rejectPromise);
  });
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.length === 0) return undefined;
  return JSON.parse(text);
}

/**
 * 把一条路由处理函数包成「永不向宿主抛」的版本。
 *
 * `answered` 用来区分「还没回包就出错」（回 500 JSON）和「已经回了 200 之后才
 * 出错」（只能记日志并结束响应，不能再写第二次头）。
 */
function guarded(logger, run) {
  return async (req, res) => {
    let answered = false;
    const respond = (status, value, extraHeaders) => {
      answered = true;
      sendJson(req, res, status, value, extraHeaders);
    };
    try {
      await run(req, res, respond);
    } catch (error) {
      if (answered) {
        logger?.warn?.('dsh-free-models: 额度路由在响应后失败（已回包，只记日志）', error);
        try {
          res.end();
        } catch { /* 连结束都失败，只能放弃 */ }
        return;
      }
      try {
        respond(500, { ok: false, error: describeError(error) });
      } catch (sendError) {
        logger?.warn?.('dsh-free-models: 额度路由连 500 响应都写不出去', sendError);
      }
    }
  };
}

/** GET：返回当前台账摘要（只含未过期条目，按 `until` 升序）。 */
async function handleQuotaRead(req, res, respond) {
  if (!methodAllowed(req, res, respond, 'GET')) return;
  const snapshot = listQuota();
  respond(200, { ok: true, path: snapshot.path, models: snapshot.models });
}

/** POST：清台账。空体 = 全清；`{ model }` = 只清该模型。 */
async function handleQuotaReset(req, res, respond) {
  if (!methodAllowed(req, res, respond, 'POST')) return;

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    respond(400, { ok: false, error: `请求体不是合法 JSON：${describeError(error)}` });
    return;
  }

  let model;
  if (body !== undefined) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      respond(400, { ok: false, error: '请求体必须是 JSON 对象，形如 {"model":"<模型 id>"}' });
      return;
    }
    if (body.model !== undefined && typeof body.model !== 'string') {
      respond(400, { ok: false, error: 'model 字段必须是字符串' });
      return;
    }
    model = body.model;
  }

  const result = resetQuota({ model });
  respond(200, { ok: true, cleared: result.cleared, model: result.model, path: result.path });
}

/**
 * 注册额度台账的两个同源 HTTP 路由。
 *
 * `ctx.inject(['webServer'], ...)` 是 Cordis 的「服务可用后再注册」写法：宿主没有
 * webServer 时回调根本不会执行，插件其余部分照常工作。注册结果（`register()`
 * 返回的释放函数）全部收起来，插件卸载时经 `ctx.effect` 撤销；任一条注册失败
 * 就整组回滚——半组路由（比如能读不能重置）比完全没有更难排查。
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx 宿主上下文。
 * @param {{ logger?: { warn?: (message?: unknown, error?: unknown) => void } }} [options]
 * @returns {{ release: () => number }} 手动撤销全部路由（宿主卸载时也会自动撤销）。
 */
export function registerQuotaRoutes(ctx, options = {}) {
  const logger = options.logger ?? ctx?.logger;
  const releases = [];
  const release = () => {
    let released = 0;
    while (releases.length > 0) {
      const undo = releases.pop();
      try {
        undo();
        released += 1;
      } catch {
        // 释放失败不能挡住后面的路由撤销（同 qoder 的 releaseRoutes）。
      }
    }
    return released;
  };

  // 与 qoder 一致：把释放交给 fiber 的 effect，插件卸载时自动执行。
  if (typeof ctx?.effect === 'function') ctx.effect(() => release);

  const routes = [
    { kind: 'exact', path: QUOTA_ROUTE_PATH, handler: guarded(logger, handleQuotaRead) },
    { kind: 'exact', path: QUOTA_RESET_ROUTE_PATH, handler: guarded(logger, handleQuotaReset) },
  ];

  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx?.webServer;
    if (webServer === undefined || typeof webServer.register !== 'function') {
      logger?.warn?.('dsh-free-models: webServer 服务不可用，额度台账路由未注册');
      return;
    }
    for (const route of routes) {
      let undo;
      try {
        undo = webServer.register(route);
      } catch (error) {
        logger?.warn?.(`dsh-free-models: 注册 ${route.path} 失败，整组回滚`, error);
        release();
        return;
      }
      if (typeof undo === 'function') releases.push(undo);
    }
  });

  return { release };
}