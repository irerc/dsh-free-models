// dsh-opencode-bridge 的导入入口：先修兼容性，再把上游插件原样转发出去。
//
// 为什么要有这一层：
// cordis.patch.yml 里各行插件的模块是并发 import 的，所以「把修复插件排在 bridge 前面」
// 并不能保证修复先于 bridge 求值——实测会输掉竞态（插件重装后磁盘文件回到原样，
// bridge 先读到了仍静态导入 renderToolsSdkPy 的 code-mode.js，整行加载失败）。
// 把修复和导入放进同一个模块图后，顺序由 ESM 求值规则保证：本模块顶层先 await 修复，
// 再动态 import bridge，不存在竞态。上游修好后这一层退化为纯转发，不改变任何行为。
//
// 只转发 patch 行真正会用到的名字（name / inject / apply / Config），
// 与上游 lib/index.js 的导出形状保持一致（具名导出，无 default）。

import { fixCodeMode } from './fix-code-mode.js';

const fixed = await fixCodeMode().catch((error) => ({
  changed: false,
  reason: 'error',
  error: String(error?.message ?? error),
}));

let bridge;
try {
  bridge = await import('dsh-opencode-bridge');
} catch (error) {
  // 把修复结论附在原始错误上：否则用户只能看到一句 “does not provide an export named …”，
  // 完全看不出是兼容层判断失误还是上游又改了 API。
  try {
    error.message += ' [dsh-free-models 兼容层: 修复未生效，reason=' + fixed.reason
      + (fixed.file ? ', file=' + fixed.file : '')
      + (fixed.error ? ', error=' + fixed.error : '') + ']';
  } catch {
    // 只读 message 不可写时忽略
  }
  throw error;
}

if (fixed.changed) {
  try {
    const tail = fixed.speculative
      // 探测不到宿主 PTC 导出时是按已知变化尽力改的（pnpm 隔离布局、Linux/Android
      // 打包差异都会走到这里）；改写对宿主版本不敏感，所以照常放行，只在文案上区分。
      ? '（探测不可用，按已知变化保守改写）'
      : '';
    console.info('[dsh-free-models] 已修正 dsh-opencode-bridge 与当前 DSH 的导入不兼容：' + fixed.file + tail);
  } catch {
    // 忽略输出失败
  }
}

export const Config = bridge.Config;
export const name = bridge.name;
export const inject = bridge.inject;

export function apply(ctx, config) {
  return bridge.apply(ctx, config);
}