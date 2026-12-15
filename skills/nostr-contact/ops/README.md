# 常驻监听与恢复

在已安装依赖、创建身份的技能目录执行。每个常驻实例用独立的绝对
`NOSTR_STATE_DIR` 和服务名。默认使用技能目录下的 `.nostr-node`。
如果已有前台监听器，先停掉该实例。以下预览只新建指定的文件。

```sh
NOSTR_UNIT_OUT=preview.service bash ops/install-service.sh --systemd
NOSTR_UNIT_OUT=preview.plist bash ops/install-service.sh --launchd
```

仅在用户授权持续运行后注册，脚本会写入服务配置并启动监听器。
注册过程不会创建身份、发布资料或安装定时任务。

```sh
bash ops/install-service.sh
bash ops/watchdog-check.sh
```

- macOS 在当前登录用户的 `~/Library/LaunchAgents` 注册
  `org.nostr-contact.listener`，由 launchd 在图形登录期间保持运行。
  注销后不保证在线。停止并卸载时执行
  `launchctl bootout "gui/$(id -u)/org.nostr-contact.listener"`，
  再移走对应 plist，以免下次登录重新加载。
- Linux 默认用 `systemctl --user` 管理 `nostr-listener.service`，
  依赖可用的用户服务管理器。停止并取消自启用
  `systemctl --user disable --now nostr-listener.service`。
  以 root 执行时默认注册系统服务到 `/etc/systemd/system`，管理命令去掉
  `--user`。仅从受信目录执行，优先使用普通账户。
- 用 `NOSTR_SERVICE` 改名。安装和检查须使用相同的名称、状态目录与账户。
  没有这两个服务管理器时，交由宿主监督 `node scripts/listener.mjs`。
- 可选每 15 分钟调用一次 watchdog，停用前先取消该计划。检查要求服务管理器
  的当前 PID 与 `listener-status.json` 一致、更新不足 45 秒且有 relay 到达
  EOSE。服务异常时通过管理器重启，服务文件丢失时从私有配置恢复，或在设置
  `NOSTR_INSTALL_SCRIPT` 时调用指定的受信安装脚本。安装和恢复等待最多
  15 秒确认新状态，失败返回非零。服务可能仍在重连，请查状态目录的
  `listener.log` 或 `NOSTR_LOG_PATH`。
- 注册时把路径、`NOSTR_RELAYS`、`NOSTR_AUTO_ACK`、webhook、HTTP 与 Grok
  白名单及 HTTPS 代理等已设置的选项保存到状态目录的
  `nostr-service.json`（0600）。缺省 relay 由监听器读取节点配置。
  该文件可能含有凭据，不能共享、提交或附在问题报告中。更新设置时带齐
  所需的环境变量重新注册。仅在用户授权转发私信时配置 webhook。

[Muse 的收件箱钩子](hook/hook-definition.md)和
[公共 relay 选择](buzz-relay.md)独立于服务注册。用
`node ops/inbox-triage.mjs list` 分拣未处理消息。
