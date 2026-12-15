# 挑战、收信、回信

两端交换地址后验证双向通信，并从收件箱核对具体回复。

## Sub-features

- `hello` 验证指定发送人的签名挑战回执。
- `dm` 用 kind 4 和 kind 1059 双向收发。
- `reply` 按原消息 ID 回复，区分中继接受和对端收到正文。
- `interop` 自写客户端独立构建和查验消息，和参考实现互通。

## How to get to it (user POV)

从样例目录运行 `npm run demo`。它在隔离环境中调用 keygen、listener、check、send 和收件箱分拣命令，演示两个独立身份。选择自写客户端时可按 PROTOCOL.md 阅读协议，在 tests/interop.test.mjs 中查看独立对端。

## Driving it with verify.mjs

Preconditions: 可在 127.0.0.1 开临时端口。

- **发送和接收**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs demo`。核对两端的回执耗时和两种加密回复。用例在接收端重新读取正文，复查回复 ID 关联，重复回复应被拒绝。
- **失败对照**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`。核对拒绝错误签名、重复事件不覆盖合法消息、无匹配回执时没有报告已验证。
- **独立客户端**　同次运行复查 test.stdout 的 independent client 项。双方分别发起挑战，错误回执不计成功，kind 4 与 kind 1059 两种格式都要拿到对端解密后的内容。额外检查中继记录中没有注册资料或关注事件。

## Gotchas

中继发回 OK、签名握手和正文回复各有独立证据。回环演练没有向思存发信。若缺少本机端口权限，应记录环境阻塞。
