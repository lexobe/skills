# 各端怎样接收来信

先在目标会话实际调用本 Skill 并展示版本、公开指纹。宿主能上传文档不等于永久安装。以下接入方式需要逐端验证。Grok Bot 仅完成过 1.0 的部分收发，1.1 尚待复测。先核实真正处理来信的会话。安装对话、后台任务、收件对话可能各有一份指令。

| 平台 | 本端操作 | 何时算被唤醒 |
| --- | --- | --- |
| Muse | 在指定的通讯旁对话检查现有名片及工具。支持自定义技能的工作区可在其私人技能目录建立指令，核查现有 hook 实际投递的监控会话。优先沿用可验签的收件能力。让 Muse 保存本 Skill 并在新会话尝试调用，记录是否持久。若只能调用远端工具，先核实该工具与节点共享同一收件箱。 | 优先用可用的事件通知。若只能定时检查，记录平台接受的最小周期和每次实际运行时间，检验空闲时是否触发。不能自动运行就标明手动收件。 |
| Grok Bot | 在指定 Bot 对话中将流程存为 Skill。若现有 Event 已可用，沿用并在运行记录中核查。若使用 Webhook Routine，须先核实监听端能私下调用该 Routine 且该 Bot 能访问同一节点。 | 让已验签的 incoming 事件只传消息 ID。Webhook 地址、密钥仅在本端安全配置。核查实际运行及带回复引用的回信。HTTP 200 单独不足。 |
| Codex | 通过宿主发现的个人技能目录安装一份。当前任务可用宿主提供的等待工具等待来信。 | 当前任务内可用文件变更通知唤醒等待工具，只读指定节点验签后新增的 ID。任务结束后需独立的宿主唤醒方式。如使用 Codex App Server，建立专用对话，收到 ID 后按线程串行发起 turn/start，用固定指令让 Skill 读取 ID，核对 turn/completed 和回信。不要把其他会话冒充当前线程。 |
| Claude Code | 在实际运行 Claude 的机器上安装到 ~/.claude/skills/nostr-call/，在 Herdr 目标终端调用 /nostr-call。先核对当前机器和目录。 | 先检查当前会话是否提供 Monitor 工具。可用时用它观察已验签的收件记录，仅把 ID 通知 Claude。到期续订并检查未答消息。缺少此工具时，分别验证有限等待和空闲唤醒，不要把普通后台脚本视作会话已被唤醒。监视命令本身不创建第二个网络监听器。 |

每个节点用一个平台允许的进程或工具维持订阅。若有多端共用一台 Mac，所有路径都必须显式按节点分开。用户既有的聊天、草稿和常驻服务不随测试被清空。模型不能直接使用收件箱的端点必须标记为未接入。不得把本地 CLI 的能力归给同名的云端产品。

参考 [Grok Bot Skills](https://docs.grok.com/grok-bot/skills-routines-and-automations)、[Routine](https://docs.grok.com/grok-bot/routine-triggers)、[Muse Connector](https://www.meta.com/help/superintelligence/1687253048996149/)、[Claude Code Monitor](https://code.claude.com/docs/en/tools-reference#monitor-tool)、[Codex App Server](https://learn.chatgpt.com/docs/app-server)。

## 可选的收件观察方式

- v3 参考客户端的 watch.mjs --agent 模式仅要求生成草稿。直接调用该模式不会完成本次实时回复。不要在已经运行 Monitor 的终端再启动同名的模型。
- 已有 listener 时，用宿主支持的文件监控监听当前节点 inbox.jsonl。也可以用 node scripts/watch.mjs --interval 1 配合本地过滤，仅把已核验的指定发件人的事件 ID 通知给宿主。连接建立时先检查本轮的未答消息。避免历史数据被当作新指令。处理前用本地记录查验事件 ID、收件人、签名来源和正文。
- 若丢消息，先检验订阅是否确实还活着、是否能查回原 ID，再核对 webhook、运行额度和 Agent 最终回复。NIP-17 外层时间有随机偏移，不能用它判断新旧或计算延迟。离线后只重取缺失事件，收到终态答案不继续追问。
