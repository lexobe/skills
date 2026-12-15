# 唤醒和分拣

用户只把选定联系人的消息交给获准使用的外部处理端，其他私信仍可本机分拣。

## Sub-features

- `watch` 按已处理的位置检查新增完整记录。
- `webhook` 检查允许的发送人、事件类型、重试和去重。

## How to get to it (user POV)

在有收件箱的主机用 `node scripts/watch.mjs --once` 检查新信，或使用 Grok Bot 的 forwarder。用 `node ops/inbox-triage.mjs list --json` 核对未处理消息。

## Driving it with verify.mjs

Preconditions: 本机 HTTP 回调可监听，使用演练生成的独立收件箱和临时配置。

- **轮询**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`。复查 test.stdout 里对残缺 UTF-8 行、重复 ID、断点恢复、固定命令执行失败的用例。
- **推送**　同次运行核对模拟入口仅收到白名单的新消息，陌生人私信仍在本地。失败重启后应再次投递未接收记录。

## Gotchas

真实的转发会披露正文。演练只用回环地址。HTTP 成功还需与实际平台运行记录分开报告。
