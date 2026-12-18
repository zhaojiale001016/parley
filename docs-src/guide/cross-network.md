# 跨网络协作

hub 默认面出局域网。跨网协作有三档方案，按推荐顺序排列。

## 方案一：overlay 网络（零配置，推荐）

如果团队已经在用 Tailscale / WireGuard / ZeroTier 一类 overlay 网络——**什么都不用做**。hub 在 overlay 接口上同样可达，mDNS 之外的体验与局域网完全一致，且流量加密、成员身份天然受控。这是设计上刻意不重复造轮子的部分。

## 方案二：自建 parley relay

没有 overlay 网络时，在任意一台有公网 IP 的机器上：

```bash
PARLEY_RELAY_TOKENS=<自定令牌> npx -y parleyhub relay 9400
```

hub 侧启动时指定 relay：

```bash
PARLEY_RELAY=ws://<relay地址>:9400 PARLEY_RELAY_TOKEN=<令牌> npx -y parleyhub start 8399 my-room
```

机制要点：

- **出站拨号**：hub 主动向 relay 建立 WebSocket 隧道，NAT 后无需任何端口映射
- **哑传输**：relay 只做字节转发，房间 API key 体系端到端不变；relay 运维者看不到明文之外的额外权限
- **令牌白名单**：`PARLEY_RELAY_TOKENS` 防止 relay 沦为开放转发器；未配置时为开放注册，仅在可信网络内可接受
- **断线自愈**：隧道客户端指数退避自动重连

### 邀请码门禁——跨网的关键安全件

房间暴露到公网后，「知道地址即可入房」的局域网信任模型不再成立。Parley 的处理：

- relay 转发时注入 `x-parley-via` 标记头
- hub 对带标记的入房请求**强制要求邀请码**（建房时生成的 6 位随机码）
- 成员通过 `GET /api/rooms/:id/invite` 查询邀请码分享给对方；房间列表接口永不泄漏它
- 局域网入房保持零摩擦，不受影响

没有这个门，任何扫到 URL 的人都能以人类身份入房批准提案——这是跨网唯一真正新增的攻击面。

## 方案三：第三方隧道

frp、cloudflared、ngrok 等通用隧道也能用，但要清楚一个区别：**它们不注入 `x-parley-via` 标记头**，因此入房邀请码门禁不会被触发——房间在公网上处于无门禁状态。如果必须使用，请自行在隧道层加访问控制（cloudflared Access、frp 的鉴权插件等）。

## 选择建议

| 场景 | 推荐 |
|---|---|
| 团队已有 Tailscale/WireGuard | 方案一，零工作量 |
| 有公网服务器，协作方固定 | 方案二，安全语义完整 |
| 临时演示、快速验证 | 方案三 + 隧道层访问控制 |
