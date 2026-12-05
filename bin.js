#!/usr/bin/env node
//   dsh plugin --profile <name> exec dsh-free-models status    # 兼容修复：只读，绝不改文件（该改也只报 cli-read-only）
//   dsh plugin --profile <name> exec dsh-free-models fix       # 兼容修复：探测不可用时也按已知变化改写
//   dsh-free-models models                                      # 列出 OpenCode 当前免费模型
//   dsh-free-models reset [-m <模型>]                            # 清本地额度记账（全部或单个），让下次重新问上游
//   dsh-free-models ask -m <模型> "提示词"                        # 至多一次成功调用（auto 遇 429/403 最多换 3 个候选）
//   dsh-free-models serve --port 8787 [--api-key <key>]          # OpenAI 兼容本地端点（绑非环回地址必须给 key）
//   dsh-free-models doctor [--json] [--offline]                  # 换机器/换系统（Linux、安卓）后自检：逐项判定能不能用
const argv = process.argv.slice(2);
const command = argv[0] ?? 'status';

if (command === 'models' || command === 'reset' || command === 'ask' || command === 'serve' || command === 'doctor') {
  // 注意：这条分支绝不能 import host/fix-code-mode.js —— 那个模块一 import 就会执行改写。
  const { main } = await import('./host/free-api.js');
  const code = await main(command, argv.slice(1));
  if (code !== null) process.exit(code);
} else if (command === 'status' || command === 'fix') {
  process.env.DSH_FREE_MODELS_CLI = '1';
  const { fixCodeMode } = await import('./host/fix-code-mode.js');
  const result = await fixCodeMode({ force: command === 'fix' });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  process.exit(0);
} else {
  process.stderr.write('用法: dsh-free-models [status|fix|models|reset|ask|serve|doctor]\n');
  process.exit(2);
}