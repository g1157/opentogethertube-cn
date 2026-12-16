# 小圈子社区功能

本分支把成员名片、个人资料与房间关系收窄为“熟人小圈子”能力，不做公开动态流、关注数、私信或陌生人推荐。

## 个人资料与主页

- `Users.profileHidden` 默认为 `false`；账户页“公开个人主页”开关可隐藏自己的主页。隐藏后 `/api/user/profile/:username` 对其他人返回 404，本人仍可访问。
- 公开主页 `/u/:username`（`client/src/views/UserProfile.vue`）展示用户名、头像、签名、加入时间与**公开的永久房**；未列出、私有房与邮箱/Discord 等信息不会返回。
- 房间成员名片（`UserProfileCard.vue`）已从悬浮提示改为 `v-menu`，支持点击、触屏与键盘打开，并可直接进入主页。
- 房间列表卡片（`RoomCard.vue`）显示房主头像与名称；`RoomListItem` 增加可选 `owner` 字段。

## 关注房间与“一起看过的人”

- `RoomSubscriptions` 记录用户关注的永久房，用于预约提醒与“我关注的房间”（`MyRooms.vue` 底部区域）。
- 登录用户进入永久房时会记录一条 `RoomVisits`（`userId`、`roomName`、`lastJoinedAt`），用于“一起看过的人”：
    - `GET /api/user/co-watchers` 只返回给本人；按共同到访房间数聚合最近 20 人。
    - 已隐藏主页的用户与被屏蔽的用户不会出现在列表中。
    - `DELETE /api/user/co-watchers` 清除自己的到访记录。
- 该功能只记录注册用户在永久房的最近到访时间，不记录聊天或播放内容。

## 举报与屏蔽

- `UserBlocks`：`POST /api/user/blocks/:username` 屏蔽对方，`DELETE` 取消，`GET /api/user/blocks` 列出已屏蔽用户名。双方的主页互不可见；被屏蔽者尝试加入屏蔽者拥有的房间时返回通用的“房间不存在”错误。
- `Reports`：`POST /api/reports` 接受 `{ targetType: "user" | "room" | "note" | "chat", targetId, reason, details? }`，需要登录并限流。用户与房间类型会校验目标存在。
- 管理端：`GET /api/admin/reports?status=open|resolved|dismissed` 与 `PATCH /api/admin/reports/:id`（`{ status }`），通过 `apikey` 请求头校验（与公开房间列表 apikey 相同）；MVP 只落库与标记状态，不自动封禁。
- 界面入口：成员名片与个人主页的“屏蔽 / 举报”操作（`UserModerationActions.vue`、`ReportDialog.vue`）。

## 共同观看聚合指标

- `CoWatchDaily` 表按天保存 `HMAC-SHA256(room)`、`HMAC-SHA256(user)` 与播放秒数，仅在永久房、正在播放且至少两名已登录观众在场时累加。
- 服务端在内存中按秒累加，每 60 秒批量写入；`session_secret` 作为 HMAC 密钥，不保存原始用户 ID 或房间名。
- 记录保留 90 天，由调度器定期清理；停用该统计不影响业务功能。

## 明确不做

- 公开动态流、关注/粉丝数、私信、陌生人推荐、公开评论或评分。
- 不做自动封禁；举报仅进入管理端队列。
