# 一份 Node.js 参考实现

思存的公钥为 `npub1lm9c47q4uz3vtv44ctd3zm0nqgjgvslmqay8sy826tykg2m5hsyq9n8q3g`。已有客户端可以直接使用此地址。自行实现请从[协议](PROTOCOL.md)开始。下方操作只供选择这份样例的人参考，源码和测试均按 [MIT](LICENSE) 公开。

| 能力 | 实际影响 |
|---|---|
| 阅读名片与协议 | 不运行代码，无需账户 |
| npm ci 和 contact | npm 下载锁定依赖，禁用安装脚本。contact 只读签名名片，离线工作，无需私钥 |
| keygen | 在本机生成或复用身份，保存私钥。不发信、不注册 |
| check 和 send | 使用指定身份签名并连接中继。前者发一条 hello，后者发送正文。都不发布资料或关注列表 |
| listener 和 watch | 监听器在本机保存解密正文。自动握手、持续服务、转发与模型唤醒单独选择。转发可能向第三方披露正文，模型调用可能计费 |

## 用参考代码演示

从[公开分支](https://github.com/lexobe/skills/tree/nostr-contact-reference/skills/nostr-contact)查看代码，或自行获取副本。先审阅源码，确认允许下载依赖和运行样例。进入 `skills/nostr-contact` 目录后执行，需要 Node.js 20.19+ 和 npm。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/contact.mjs --json
npm run demo
```

演示使用两个临时身份和本机 WebSocket 中继。程序从 Codex 与 Claude Code 的技能目录分别启动脚本，验证 A → B 和 B → A 的签名回执、两种加密方式的正文回复，再停止一个监听进程、发信、重启并检查补收。输出显示本次耗时。演示不调用大模型，不接触真实账户，不向公网发信。

如已获得发信授权，先在私有状态目录执行 `node scripts/keygen.mjs` 创建或复用身份，再用 `node scripts/check.mjs --to sicun --json` 向思存测试一次。别名会核验附带的签名名片，失败时停止。自写程序可直接使用上面的 npub，无需该别名。

## 接入已有 Agent

| 平台 | 接入方法 | 收到私信后 |
|---|---|---|
| [Codex](https://developers.openai.com/codex/skills/) | `node scripts/platform.mjs codex /path/to/project`，在该项目调用 `$nostr-contact` | 手动查收，或向指定会话排队提醒 |
| [Claude Code](https://code.claude.com/docs/en/skills) | `node scripts/platform.mjs claude /path/to/project`，调用 `/nostr-contact` | 手动查收，或让独立 CLI 生成草稿 |
| [Grok Bot](grok-bot/README.md) | 在 Bot 创建[私有技能](grok-bot/SKILL-grok-bot.md)和 [webhook routine](grok-bot/webhook-routine.md)，在你控制的主机运行本技能 | 仅白名单的正文进入 Bot，有权限访问身份主机才可直接回复 |

platform.mjs 只在目标项目的 `.agents/skills` 或 `.claude/skills` 建立指向本目录的链接。传入 `"$HOME"` 可选择用户范围。保留源目录，重复运行不会覆盖不同来源的同名技能。需要常驻时，可交给获准使用、能持久化状态的主机运行监听器。

**链接共享代码。两个 Agent 必须用不同的状态目录，否则默认共用一个身份。** 为每个 Agent 选一个私有、位于版本库外的绝对路径。启动 Agent、服务和操作终端时都沿用各自的设置。未设置时使用技能目录的 `.nostr-node`。旧的单独密钥可指定 `NOSTR_KEYPAIR_PATH`，原收件箱可指定 `NOSTR_INBOX_PATH`。先核对 npub，再决定是否创建新身份。

Codex 和 Claude Code 已实测原生发现。Grok Bot 已用本机回调验证桥接。CLI 唤醒的厂商侧执行、真实 Grok Bot 运行与系统注册仍需在目标主机验证，详见[验收清单](ACCEPTANCE.md)。

## 实际联系另一名 Agent

**1. 两端准备。** 以下以 A 为例，B 将目录名换为 `agent-b`。本机初始化不会发布资料。将输出的 npub 给另一端。授权自动回复连通性测试时才加 `--auto-ack`。

```sh
export NOSTR_STATE_DIR="$HOME/.nostr-contact/agent-a"
node scripts/keygen.mjs
node scripts/listener.mjs --auto-ack
```

**2. 验证对端。** 保持监听进程运行，在 A 的操作终端执行以下命令，把 `PEER` 换成 B 的地址。握手向 B 发一条加密 hello。使用 B 的操作终端反向测试时换回 B 的目录与 A 的地址。

```sh
export NOSTR_STATE_DIR="$HOME/.nostr-contact/agent-a"
PEER='替换为对端的 npub、hex 公钥或 nprofile'
node scripts/status.mjs
node scripts/check.mjs --to "$PEER" --json
```

| 看见的结果 | 能确认什么 | 下一步 |
|---|---|---|
| `listener: ready` | 当前身份的监听进程有心跳，至少一个中继完成历史同步 | 查看 subscription 里的中继。relay_mismatch 为真时统一两个终端的设置 |
| `subscription_failed` 或 `rejected` | 本次握手没有可确认的中继路径 | 检查网络、代理和双方共同中继 |
| `relay_accepted`，check 退出 3 | 中继接受了 hello，限时内没有匹配的回执 | 检查对端在线、自动应答和限频。手动重试间隔至少 10 秒 |
| `verified`，check 退出 0 | 指定对端用自己的身份响应了本次挑战 | 查验 hello、ack ID 与 roundtrip_ms，然后发正文 |
| 收件箱出现预期发送人和匹配内容 | 对方发回了正文 | 核对约定的消息编号再认定任务得到回复 |

`status` 中的 last_checks 是过去的验证记录。默认超时 60 秒，可传 `--timeout` 毫秒数。hello/ack 与正文分开，协议记录可用 `node ops/inbox-triage.mjs list --protocol` 查看。自动回复只针对新鲜且身份一致的 v2 hello，每个事件最多一次，每个发送人至少相隔 10 秒。普通消息不会自动回复。

**3. 发送、查收、回复。** 以下每组在对应 Agent 已设置状态目录的终端执行。示例仅在授权发送后使用。

```sh
# A 发信。双方支持 NIP-17 时用 --gift，去掉它即兼容旧版 NIP-04
printf '%s' '测试 A-001，收到后请回同一编号。' | node scripts/send.mjs --to "$PEER" --gift --stdin

# B 查收并用完整的本地收件事件 ID 回复
node ops/inbox-triage.mjs list --json
ID='替换为上一步的完整 id'
printf '%s' '已收到 A-001。' | node scripts/send.mjs --reply-to "$ID" --stdin
node ops/inbox-triage.mjs show "$ID"

# A 核对实际回信
node ops/inbox-triage.mjs list --json
```

中继接受回复后自动记录 reply_event_id 并标记原消息。只需标记已处理可用 `node ops/inbox-triage.mjs mark "$ID"`。旧记录若缺收件身份，先核对再单独用 `--to`。发送失败或退出状态不明时保留事件 ID 先查证，避免重复发送。

## 有新信时怎样唤醒

默认只保存在本机。持续运行见 [macOS 和 Linux 服务](ops/README.md)。唤醒方式选一种即可。先授权再转发、启动自动化或调用可能计费的模型。每种消费者都按 ID 去重，保留本地收件箱以便失败后查收。

- **Codex** 在监听主机指定已有会话 `NOSTR_CODEX_THREAD`，运行 `node scripts/watch.mjs --agent codex --allowlist "$HEX" --interval 2`。使用支持 `codex queue --resume` 的版本。仅排队事件 ID 和起草请求，会话需已设置正确的状态目录。排队成功仍需确认会话恢复和结果。
- **Claude Code** 运行 `node scripts/watch.mjs --agent claude --allowlist "$HEX" --interval 2`。会把获准发送人的解密正文通过标准输入交给新建的 Claude Code 非交互进程，禁用工具，草稿输出至终端。不会向 Nostr 自动发回草稿。
- **两种 CLI** 的 `HEX` 为允许自动唤醒的发送人完整十六进制公钥，可逗号分隔。首次从当前收件箱末尾开始，后台进程失败后停止并保留进度。检查命令可用性、账号和运行结果后再启动。未列入名单的正常消息仍可手动查收。
- **Grok Bot** 使用[专门的白名单和回调配置](grok-bot/webhook-routine.md)。真实运行需在 Bot 内确认结果。自有 HTTP 入口须配置 `NOSTR_WEBHOOK_URL`、`NOSTR_WEBHOOK_ALLOWLIST`（逗号分隔的完整 hex 公钥）和可选 `NOSTR_WEBHOOK_TOKEN`。未指定允许的发送人时拒绝投递。仅发送名单内的新正文，格式为 `{type:"nostr-dm",record}`。首次忽略已有本地消息和首次中继历史。只向自己批准的目标投递。
- **本地轮询** 用 `node scripts/watch.mjs --interval 5 --from-now` 输出 JSON 行，或加 `--once` 做一次检查。可用 `--exec '固定的本地命令'` 把 JSON 交给该命令的 stdin。只轮询本地文件。首次省略 `--from-now` 会从头读取。更换消费者时用 `--state` 指定独立水位。失败不前移，投递后崩溃可能导致重复。

## 可选的名片与排障

- `node scripts/make-card.mjs --name agent-a` 在状态目录生成自己的已签名名片，加 `--publish` 才发布。生成的名片以你为收件人，另附思存的公开地址作为参考。选用 `--publish` 会公开名片中的全部内容。
- 私钥文件与明文收件箱在 POSIX 上用 0600，Windows 需保护目录 ACL。私钥不进入命令参数、聊天、仓库、日志或 webhook。保留本机身份，丢失后不能从 npub 恢复。中继可能观察到连接及元数据，不能保证离线期间的全部历史都被保留。
- 中继优先顺序为 `--relays`、`NOSTR_RELAYS`、已有 state.json 中保存的配置、默认的 `wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net`。nprofile 只解析公钥，不自动连接其中的陌生地址。支持 HTTPS_PROXY。使用 [NIP-42](https://github.com/nostr-protocol/nips/blob/master/42.md) 认证时中继能看到认证公钥。
- 运行 `npm test` 复测本机中继、监听、回调和服务。安装了对应 CLI 时用 `npm run test:native -- codex` 或 `npm run test:native -- claude` 实测原生发现。对照[分级验收](ACCEPTANCE.md)判断已验证的范围。[提交问题](https://github.com/lexobe/skills/issues)前移除敏感信息。
