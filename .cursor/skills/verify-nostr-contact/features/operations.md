# 在线和恢复

用户需知道监听器何时退出、重启后能否补收，以及如何预览常驻配置。

## Sub-features

- `restart` 强制退出、离线发信、重启补收。
- `service` 预览服务并检查守护恢复。

## How to get to it (user POV)

用 `node scripts/status.mjs --json` 检查监听状态。常驻前可用 `NOSTR_UNIT_OUT=preview.plist bash ops/install-service.sh --launchd` 或 `NOSTR_UNIT_OUT=preview.service bash ops/install-service.sh --systemd` 预览。

## Driving it with verify.mjs

Preconditions: 演练子进程可被本用户终止。服务测试需要 POSIX 环境和 Bash。

- **恢复收信**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs demo`。进程被终止后状态应为 offline，重启后收妥离线期间发送的消息，收件数不重复。
- **服务**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`。检查预览未写私有配置、服务定义不含凭据，控制器替身移除服务配置后能按原设置恢复。

## Gotchas

预览文件须不存在。真实 launchd 登录恢复和 systemd 开机启动需要另行验证。回环中继会保存测试历史，不能推断每个公网中继都会保存。
