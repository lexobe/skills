---
name: verify-nostr-contact
description: "验证 nostr-contact 公开样例。修改名片、协议、CLI、唤醒桥或常驻管理后，从独立目录实跑用户路径，保留命令、退出码和验证范围。"
---

# nostr-contact 验证

## Launch

在仓库根目录、独立终端执行。需要 Node.js 20.19+ 和 npm。完整验证还需要 PATH 上的 Codex、Claude Code 和可监听的本机回环端口。

```sh
.cursor/skills/verify-nostr-contact/verify.mjs all
```

每次新建隔离目录，从当前源码复制公开文件，用 `npm ci --ignore-scripts --prefer-offline --no-audit --no-fund` 安装锁定依赖。优先使用本机 npm 缓存，缺包可能访问软件源。运行器使用临时 HOME、临时状态目录和独立端口，可在不同终端并行运行。仅在 doctor 通过后驱动用例。测试中的监听器收到 EOSE 并写入与当前 PID 一致的就绪记录后，才能开始收发。进程随用例结束，见 Cleanup。

## Doctor

```sh
.cursor/skills/verify-nostr-contact/verify.mjs doctor
```

完成相同准备后只查询 `node scripts/status.mjs --json` 和 `node scripts/contact.mjs --json`。两条命令都须退出 0，空实例显示 offline，签名核验通过、思存地址正确，且两处可能的身份目录均未创建。这个状态允许开始本机演练，尚无公网连通性证据。

## Drive

先读[路径图](features/README.md)。每条命令都会独立完成准备、检查和清理。

```sh
.cursor/skills/verify-nostr-contact/verify.mjs demo
.cursor/skills/verify-nostr-contact/verify.mjs test
.cursor/skills/verify-nostr-contact/verify.mjs native
```

`all` 依次执行上述三项并在首个失败处停止。独立补跑其余项目，分开记录未执行和失败。只驱动临时身份与本机中继。不运行名片内的历史命令，不调用公网联系人、不注册系统服务、不投递模型提示。

## Evidence

终端打印 `Evidence:` 和独立的 `nostr-proof-` 目录。查看其中的 `report.json` 核对模式、Node 版本、源文件 SHA-256、命令参数、退出码、信号和清理结果。每步的同名 `.stdout`、`.stderr` 保存原始输出。将路径图中的入口与对应步骤关联，记录实际通过、失败和跳过数。复查握手回执、对端收件、分拣关联、回调次数和离线补收各自的断言。原生发现、回环互操作与云端运行分开汇报。未经审阅不要公开终端记录。

## Cleanup

用例关闭自己启动的进程和临时服务。运行器在成功和失败后清理本次 scratch，保留独立证据目录。检查报告中的 `cleaned` 为 true，并重新打开对应输出。若被强制中断，只核查该次报告列明的 scratch 和已确认属于该次运行的 PID，禁止按进程名批量终止。

## Helpers

[verify.mjs](verify.mjs) 是唯一助手，以上命令均从仓库根目录执行。没有参数时运行 all。新增用户入口或发现遗漏时，用 PStack 的 `/maintain-verification-skill` 更新路径图与演练。
