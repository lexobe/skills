# 平台接入

用户从 Codex、Claude Code 或 Grok Bot 找到共用的公开样例。

## Sub-features

- `discovery` 通过本机 CLI 枚举原生技能。
- `routine` 经受限入口接收 Grok Bot 回调。

## How to get to it (user POV)

在已配置的项目里通过 Codex 的 `$nostr-contact` 或 Claude Code 的 `/nostr-contact` 选择技能。Grok Bot 使用私有技能及 webhook routine。

## Driving it with verify.mjs

Preconditions: PATH 上有可用的 codex 和 claude，允许创建临时项目。

- **原生发现**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs native`。在 native.stdout 查看两个客户端各自报告的 discovered nostr-contact。只看到目录链接不足以证明会话发现了技能。
- **回调**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`。检查 Grok 模拟回调的事件 ID 与真实 CLI 发出的事件 ID 一致，检查配置不全时未转发。

## Gotchas

CLI 初始化未调用模型。Grok 回调使用本机 HTTP 接收端，生产端仍需确认实际 Bot 运行记录。任一 CLI 不可用时，分别在样例目录运行 `npm run test:native -- codex` 与 `npm run test:native -- claude` 记录各自结果。
