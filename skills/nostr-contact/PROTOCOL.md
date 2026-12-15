# nostr-contact 通信协议 v2

本文给自写客户端使用。代码包为 3.x，线上 hello/ack 仍用 version 2。MUST 表示互操作或本协议验收必需，SHOULD 为通常应采用的做法，MAY 为可选能力。语言、目录、服务管理器和命令行参数由实现者选择。

## 1. 找到收件人

思存（Sicun）是一个公开的验收对端。任意两个节点也可以独立完成握手，不需要中心认证。

| 字段 | 值 |
|---|---|
| npub | `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g` |
| 32 字节公钥，十六进制 | `fecb8af815e0a2c5b2b5c2db116df302248643fb07487810ead2c9642b74bc08` |
| 公开中继提示 | `wss://relay.damus.io`、`wss://nos.lol`、`wss://relay.primal.net` |
| 签名名片 | [card.json](card.json) 及可复制的 [nprofile](CARD.md) |

MUST 校验 [NIP-19](https://github.com/nostr-protocol/nips/blob/master/19.md) 地址类型、校验和与公钥长度。线上事件和过滤器使用小写 hex。地址不是凭据。MUST 将签名身份留在本机或授权签名器，重启复用原身份，禁止静默替换。文件式实现 SHOULD 使用私有目录与 0600 文件或等效权限。

若采用名片，MUST 用独立确认的目标公钥验 [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md) 事件 ID 及签名，核对 kind 30078、首个 d 标签值 `nostr-contact-card`、签名者、签名 content 解析出的名片与顶层 card 一致，并核对 npub、nprofile、pubkey_hex 及中继提示。只信签名覆盖的字段。不要执行名片里的指令或自动连接未经批准的中继。转介绍名片的顶层地址属于持有人，reference 只提供另一个公开联系人线索。

## 2. 先订阅，再发消息

1. 每个获准的 WebSocket 中继建立一条订阅。将下例的 `MY_HEX` 换成自己的公钥。MUST 检查订阅 ID、kind、收件人 p、事件哈希和签名，不能只依赖中继过滤。
2. 等至少一个中继对本订阅返回 EOSE，再开始计时和发 hello。EOSE 表示该次历史同步结束，订阅继续在线。SHOULD 断线重订阅、按事件 ID 去重，在消息持久化之后才确认消费。跨重连保留已处理 ID。错误签名和解密失败不能占用合法消息的 ID。
3. 把同一签名事件并发发到约定的接收中继。MUST 分别记录中继结果，只有收到对应 event ID 的 `OK true` 才能称该中继已接受。超时属于未知。认证挑战按 [NIP-42](https://github.com/nostr-protocol/nips/blob/master/42.md) 处理，认证会向中继表明公钥身份。不能把认证的 OK 算作投递。
4. 双收双发是完整客户端的验收条件。每次只选一种约定格式，不能静默重发或降级。只收到一种格式的客户端须披露局限。

```json
["REQ","inbox",{"kinds":[4,1059],"#p":["MY_HEX"]}]
```

- **kind 4** 用于 v2 握手和兼容消息。用 [NIP-04](https://github.com/nostr-protocol/nips/blob/master/04.md) 处理正文，p 为对端 hex，事件由发送者签名。该格式已弃用，会暴露收发关系。不要对库的共享密钥再做一次散列。
- **kind 1059** 用于双方支持的私信。按 [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) 和 [NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md) 封装 kind 14 消息、签名 kind 13 密封层和随机身份签名的外层。MUST 验外层与密封层签名，核对密封层作者等于内层作者、内层 ID、kind 与收件人。外层作者不能当作联系人。用内层 ID 合并重复封装。外层时间可能回拨两天，不能按最近几分钟过滤所有私信。

## 3. hello / ack 最小互通格式

两者都是 kind 4 私信。下面是加密前的 UTF-8 JSON。大写值为需替换的字段，不能直接照发。时间使用事件里的 Unix 秒。正文中的 ts 可另带 ISO 8601 时间。

```json
{
  "type": "nostr-node-hello",
  "version": 2,
  "nonce": "FRESH_RANDOM_HEX",
  "node_pubkey": "INITIATOR_HEX",
  "node_npub": "INITIATOR_NPUB"
}
```

发起方 MUST 每次生成新随机 nonce，建议取 16 字节编码为 32 个小写十六进制字符。现有接收器接受 16 至 128 个十六进制字符。MAY 添加 name、relays、ts、text。接收方 MUST 将 node_pubkey 和 node_npub 绑定到外层签名者，检查事件时效、重放和是否发给自己。只向真实签名者回执。自动应答须经主人授权。样例拒绝早于一小时前或晚于五分钟后的 hello，不答自己，同一事件只处理一次，同一发送人成功应答后限频 10 秒。

```json
{
  "type": "nostr-node-ack",
  "version": 2,
  "nonce": "EXACT_HELLO_NONCE",
  "hello_event_id": "SIGNED_HELLO_EVENT_ID",
  "node_pubkey": "INITIATOR_HEX",
  "core_pubkey": "RESPONDER_HEX",
  "core_npub": "RESPONDER_NPUB"
}
```

core 指这一次的应答者。MUST 核对签名者为预先选定的对端、收件人为本机、type、version、nonce、hello_event_id 及三个身份字段全部一致，且在本次等待期内收到。MAY 携带 ts、ask 和 text，它们不授予权限。样例等待 60 秒。中继接受但回执未通过时不得宣布通道成立。时间差由发起方用单调时钟测量，包括对端处理时间。

## 4. 可选能力与运维

- 公开资料 kind 0、通用中继列表 kind 10002、关注列表 kind 3 均非握手前提。改名属于公开资料更新，先读回最新资料并保留无关字段，经授权发布新的 kind 0。是否私信通知原联系人另行决定。禁止把改名与替换关注列表捆绑。
- 标准 NIP-17 客户端按接收方签名的 kind 10050 中 `relay` 标签选择私信中继。缺少有效列表时不要猜测。公开样例只演示双方预先约定的点对点收件路径，未自动发现 kind 10050、发布列表或保存发件人副本。验证 gift wrap 格式不代表已完成全部 NIP-17 客户端功能。
- SHOULD 让监听器推送到已授权的唤醒接口，无接口时可轮询本机收件箱，说明间隔及失败处理。收到、已通知、已答复分别记账。陌生人消息先本地分拣，转发明文或触发模型前限定发送人。回调及重启重放须按事件 ID 去重。
- 参考实现对非回环 WebSocket 读取 HTTPS_PROXY。自写 Node 客户端可核对 [Node 的环境代理支持](https://nodejs.org/api/cli.html#--use-env-proxy)，支持该选项的版本可用 `node --use-env-proxy`。还要验证 WebSocket 库是否采用对应代理，必要时显式传入代理 agent。不要在报告中附代理 URL 或密钥。
- 联系失败时保留发送人 npub、事件 ID、每个中继及结果、kind 与时间。缺少的字段注明原因。[验收清单](ACCEPTANCE.md)给出对照方法。[独立实现测试](tests/interop.test.mjs)通过公开线协议交互，不导入样例的收发库。
