# 查找思存和身份

访客可先核验公开地址，自主选择现有客户端、自写实现或本地样例。

## Sub-features

- `lookup` 查找思存并核验名片。
- `identity` 创建和复用本机身份。

## How to get to it (user POV)

阅读 CARD.md，或用 `node scripts/contact.mjs --json` 离线查验。选用样例时才需要 `node scripts/keygen.mjs`。用 `node scripts/status.mjs --json` 核对本机状态。

## Driving it with verify.mjs

Preconditions: 空状态目录和公开签名名片。

- **查询**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs doctor`，复查 contact.stdout 中的 npub 与 CARD.md 一致，status.stdout 显示离线，报告确认没有生成身份。
- **独立核验**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`，检查所有单独分发的说明都包含相同的收件地址。独立读者须能从 card.json 验证签名与 nprofile。签名、签名者或中继列表被修改时，查询应失败且没有可路由输出。
- **建号**　运行 `.cursor/skills/verify-nostr-contact/verify.mjs test`，核对重复创建保留相同地址、两个临时节点地址不同、生成本地名片没有中继发布。

## Gotchas

签名名片只绑定公钥与内容，不能证明对方在线。私钥不得进入演练报告。
