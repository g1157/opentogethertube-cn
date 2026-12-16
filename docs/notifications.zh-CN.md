# 通知与预约提醒

## 配置

Web Push 默认关闭；未配置 VAPID 密钥时，账户页显示“服务器尚未启用通知功能”，不会影响其他功能。在 `env/<环境>.toml` 或环境变量中配置：

```toml
[push]
enabled = true
vapid_public_key = "..."
vapid_private_key = "..."
subject = "mailto:admin@example.com"
lead_minutes = 10
```

| 配置项                   | 环境变量                      | 说明                          |
| ------------------------ | ----------------------------- | ----------------------------- |
| `push.enabled`           | `ENABLE_PUSH_NOTIFICATIONS`   | 总开关                        |
| `push.vapid_public_key`  | `PUSH_VAPID_PUBLIC_KEY`       | 浏览器 `applicationServerKey` |
| `push.vapid_private_key` | `PUSH_VAPID_PRIVATE_KEY`      | 仅服务端使用，勿提交到仓库    |
| `push.subject`           | `PUSH_VAPID_SUBJECT`          | `mailto:` 地址或 `https:` URL |
| `push.lead_minutes`      | `PUSH_SCREENING_LEAD_MINUTES` | 提前多少分钟提醒，默认 10     |

生成密钥可执行 `npx web-push generate-vapid-keys`（`web-push` 已是服务端依赖），把公钥/私钥填入部署配置。轮换密钥会使旧订阅失效，用户需要在账户页重新开启通知。浏览器推送要求 HTTPS（`localhost` 为例外）；iOS 需要把站点“添加到主屏幕”后使用 PWA。

## 订阅与推送

- 浏览器订阅保存在 `PushSubscriptions`（`userId`、`endpoint`、`p256dh`、`auth`、`failureCount`）。同一浏览器登录其他账号时会改写为该账号的绑定；登出会解除绑定但保留浏览器订阅。
- 推送发送在 `server/push.ts`：404/410 自动删除失效订阅，其他失败记录 `failureCount` 与 `ott_notification_failed_total{type,reason}` 指标，不阻塞其他收件人。
- 客户端逻辑在 `client/src/util/push-notifications.ts`；Service Worker（`client/public/sw.js`）处理 `push` 与 `notificationclick`，点击通知会聚焦已有标签页并跳到对应房间。
- 推送目前只在生产构建注册 Service Worker（`installServiceWorker()`），本地验证请使用生产构建。

## 预约提醒

- 永久房中“约下次”并勾选“到点提醒我”会自动关注该房间（`RoomSubscriptions`）；也可以在房间头部点击铃铛手动关注/取消关注。
- `server/notifications-scheduler.ts` 每 30 秒扫描 `RoomNotes` 中 `moment.startsAt` 未处理的便签：到达提前量后给房间关注者发通知，并把 `reminderSentAt` 写入便签防止重复发送；超过开始时间 30 分钟仍未处理的记录直接标记跳过。
- 只有注册用户能接收通知；偏好 `screeningReminders = false` 的用户会被跳过。`roomActivity` 字段为后续房间动态通知保留，当前不产生该类通知。
- 通知文案按用户偏好中的 `locale`（`zh-CN` 以外以 `en` 处理）生成；站内链接保存为不带部署前缀的 `/room/<name>`，推送载荷中的 URL 会带上 `base_url`。

## 站内通知中心

- 顶栏铃铛（`NotificationBell.vue`）显示未读数，展开后列出最近通知；页面可见时每 60 秒轮询一次，页面隐藏时暂停。
- `Notifications` 表保存站内通知；点击条目会标记已读并跳转，支持“全部已读”与加载更多。
- 已读/过期通知由调度器每小时清理一次，保留 90 天。

## 接口

| 方法与路径                                | 鉴权                     | 说明                                                      |
| ----------------------------------------- | ------------------------ | --------------------------------------------------------- |
| `GET /api/notifications/config`           | 无需登录（需会话 token） | 返回 `{ enabled, publicKey, leadMinutes }`                |
| `POST /api/notifications/subscriptions`   | 登录                     | 注册/更新浏览器订阅                                       |
| `DELETE /api/notifications/subscriptions` | 登录                     | 删除指定 endpoint 的绑定                                  |
| `GET /api/notifications/preferences`      | 登录                     | 读取通知偏好                                              |
| `PUT /api/notifications/preferences`      | 登录                     | 部分更新 `screeningReminders` / `roomActivity` / `locale` |
| `GET /api/notifications`                  | 登录                     | 站内通知列表，支持 `before` 与 `limit`（≤50）             |
| `POST /api/notifications/read`            | 登录                     | `{ ids: number[] }` 或 `{ all: true }`                    |
| `GET /api/room/:name/follow`              | 可选登录                 | 查询是否关注房间                                          |
| `PUT /api/room/:name/follow`              | 登录                     | 关注永久房（未列出/密码房需当前有访问权限，最多 100 个）  |
| `DELETE /api/room/:name/follow`           | 登录                     | 取消关注                                                  |
| `GET /api/user/followed-rooms`            | 登录                     | 我关注的房间列表                                          |

## 数据保留

- `PushSubscriptions`：失效订阅自动删除。
- `Notifications`：保留 90 天，由调度器清理。
- 通知不记录聊天内容、房间内播放数据或 IP。
