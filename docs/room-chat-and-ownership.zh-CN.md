# 聊天历史、禁言与房主转移

本轮新增的房间内机制：加入时补发最近聊天、按身份临时禁言、以及带确认与倒计时的房主转移。三者都只通过 WebSocket 协议交互，不改动播放同步公式。

## 聊天历史

- 配置 `room.chat_history_size`（环境变量 `ROOM_CHAT_HISTORY_SIZE`，默认 `50`，范围 `0–200`，`0` 关闭）。`server/room.ts` 的 `getChatHistoryLimit()` 每次读取配置并按 `MAX_CHAT_HISTORY`（`common/constants.ts`，200）截断。
- 每条聊天在服务端生成 `timestamp` 与 `id: "${timestamp}-${seq}"`；`ServerMessageChat.id` 为可选字段，兼容旧服务端。
- 房间只在内存保留最近 `chat_history_size` 条（`chatHistory` 环形裁剪），**不进入** `sync`、Redis 快照或数据库。
- 新客户端加入流程（`server/clientmanager.ts`）在发送 `notes` 快照后，如果历史非空，发送一条 `chat-history`（`{ action: "chat-history", messages: [{ id, from, text, timestamp }] }`）。
- 客户端 `Chat.vue` 用稳定 key（历史 `chat:${id}`，实时有 id 同样用 `chat:${id}`，无 id 的旧消息用 `local:${nextMessageId}`）合并去重，按 `timestamp` 排序并裁剪到 200 条。历史消息的 `receivedAt` 为 `0`，不会触发未读计数、浮层预览或提示音。

## 禁言

- 权限 `manage-users.mute`（`1 << 29`，`minRole: TrustedUser`），默认只授予 Moderator 及以上；`ROOM_PERMISSIONS_REVISION = 2`。`PERMISSION_ADDITIONS[2]` 让旧房间装载时自动补上该位并 `markDirty("grants")`，无需数据库迁移；房主之后可以收紧。
- 请求 `MuteUserRequest`：`{ type, clientId, action: "mute", durationSeconds: 300 | 900 | 3600 }` 或 `{ type, clientId, action: "unmute" }`。服务端 `Room.muteUser()` 校验：不能禁言自己、房主或同级/更高角色；层级判断复用 `canMuteUser`（`common/userutils.ts`）。
- 禁言身份键只在服务端内存计算：登录用户 `user:${user_id}`，游客 `guest:${sha256(token).slice(0, 32)}`。同一身份的所有标签页共享禁言状态，客户端 id 断开重连不影响；禁言**不持久化**，房间卸载或服务重启后清空。
- `mutedUntil`（epoch 毫秒）通过 `ServerMessageUser` 广播给同身份所有客户端；到期定时器自动清除并广播 `mutedUntil: null`。`Room.users`/`getUserInfo` 始终带 `mutedUntil` 字段。
- 被禁言者发送聊天会收到 `ChatMutedException`（`ServerMessageError` 带 `until`），静默反应同样被拒绝；连接不会断开。
- 客户端：`Chat.vue` 禁用输入框、发送、表情与反应按钮并显示剩余时间倒计时；`UserList.vue` 对可管理的成员显示 5/15/60 分钟禁言或解除禁言菜单，成员列表显示禁言标签。
- `server/ws-schemas.ts` 的 `muteUserRequestSchema` 严格校验字段；经 balancer 转发的请求在 `server/clientmanager.ts` 再做一次 `safeParse`，非法负载返回 `BadApiArgumentException`。

## 房主转移

- 仅当前房主可发起或取消（`TransferOwnershipRequest` 的 `offer` / `cancel`），目标必须是当前在房间内且已登录的其他用户。同一房间同时只有一个待处理转移。
- 请求动作：`offer`（带 `targetClientId`）、`cancel`、`decline`、`accept`。路由权限为 `null`，由 `Room.transferOwnership()` 按房间成员身份与当前状态自行校验。
- 服务端向双方定向发送 `ServerMessageOwnershipTransfer`（`action: "ownership-transfer"`，`state: "offered" | "accepted" | "declined" | "cancelled" | "expired"`，`from`、`to`、`expiresAt`）。
- 待处理转移 60 秒过期（`OWNERSHIP_TRANSFER_TTL_MS`）；发起者或目标离开房间/断线时自动取消；新 offer 会先取消旧的待处理转移。
- 接受后：目标成为 `owner`；旧房主与新房东都从显式提升角色集合中移除（`reassignUserRole(..., Role.RegisteredUser)`），旧房主降级为普通成员。服务端广播双方新的 `user` 信息并持久化：永久房通过 `hasOwner` 写 `settings.owner`、通过 `userRoles` 写角色，Redis 快照 `storableProps` 已包含 `owner` 与 `userRoles`；临时房只改内存。
- 客户端：`UserList.vue` 的房主菜单可向已登录成员发起转移；`OwnershipTransferDialog.vue` 处理确认、等待、接受/拒绝、取消与各类结果提示；收到 `ownership-transfer` 消息后按本地身份过滤。

## 协议与测试

- 协议定义在 `common/models/messages.ts`；服务端校验 `server/ws-schemas.ts`；请求路由表 `server/room-requests.ts`。
- 服务端回归：`server/tests/unit/room-chat.spec.ts`、`server/tests/unit/room-ownership.spec.ts`。
- 客户端回归：`client/tests/unit/Chat.component.spec.ts`、`client/tests/unit/user-list-actions.component.spec.ts`、`client/tests/unit/ownership-transfer-dialog.component.spec.ts`。
