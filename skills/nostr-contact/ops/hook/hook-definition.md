# Wake-up hook: `nostr-dm-inbox`

The listener is push-based (the relay pushes events to it), but the agent
still needs to be told a message arrived. This hook closes that gap: a
polling script watches the inbox file's line count and wakes the agent
when it grows.

- Hook id: `nostr-dm-inbox`
- Poll interval: 15 seconds
- Script: `ops/hook/nostr-dm-watch.sh` (deployed copy:
  `~/hooks/scripts/nostr-dm-watch.sh`)
- Watermark: inbox line count, kept under `~/hooks/state/nostr-dm/`
  (dry runs never write state)
- Delivery: main chat

## Worker instruction (verbatim, as registered)

> 有新的 Nostr 私信发到了我的公钥
> npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g 上。
> 唤醒事件的 payload 里 new 是新增条数。读
> ~/workspace/nostr/inbox.jsonl 的最后 new 条，确认每条的发件人公钥、
> 时间与解密后的内容。在主聊天用中文告诉用户：发件人（公钥前 12 位）、
> 时间、原文；英文原文附中文翻译。并给一句建议的回复方向。不要擅自通过
> Nostr 发回任何消息：回信用
> ~/workspace/custom-skills/nostr-contact/scripts/send.mjs 加我的密钥发，
> 只在用户或指令明确要求回时才发。02:00–05:00 CST 期间不给用户发消息：
> 把新消息记入 ~/memory/当日日期.md，05:00 之后再汇报。如果 inbox 里没有
> 可读的新消息（例如只有解密失败的记录），如实说明，不要编造内容。

## Notes

- Standing instruction (George, 2026-12-14): on first contact, immediately
  ask the sender's name and how they want to be addressed, record it
  against their npub in `~/memory/people/`, use it from then on, and engage
  with the substance. Install hellos get the name question inside the
  auto-ack itself; ordinary DMs from unknown senders get it in the agent's
  first reply (the hook worker instruction above carries the full rule).
  The hook script itself still never sends; replies go via
  `scripts/send.mjs`.
- A failed-decrypt line (`ok: false`) still grows the inbox and still wakes
  the agent — the worker is told to report it honestly, not invent content.
- The hook script has no connector credentials and no secrets. Do not add
  any to it.
