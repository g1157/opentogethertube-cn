# 头像、个人签名与房间成员名片

## 存储与显示

- 头像二进制保存在 `UserAvatars` 表（`userId` 主键、`data` BLOB、`contentType`、`version`），不占用用户行查询。
- `Users.avatarVersion` 只保存短版本号；房间成员信息据此拼接版本化公开地址：
  `/api/user/avatar/<userId>?v=<version>`。带版本参数时响应 `Cache-Control: public, max-age=31536000, immutable`，
  并支持 `ETag` / `If-None-Match`；无版本参数时只缓存 60 秒。
- 上传接口 `PUT /api/user/account/avatar` 使用原始图片请求体（JPEG/PNG/WebP，≤256 KiB），
  服务端按魔数校验实际格式并拒绝不匹配内容；`DELETE /api/user/account/avatar` 清除头像。
- 浏览器上传前会把图片居中裁剪并压缩成 256×256（优先 WebP，不支持时回退 JPEG），控制体积；
  未上传头像时前端用用户名生成稳定的渐变首字母头像。
- 头像变更、签名变更通过 `userModified` 通知同账号的所有连接刷新房间成员信息。

## 个人签名与名片

- `Users.bio`（≤160 字）在账户页“个人资料”卡片中内联编辑，通过 `PATCH /api/user/account` 保存。
- `RoomUserInfo` 增加 `avatarUrl`、`bio`、`memberSince`（账号创建时间）与 `joinedAt`（加入当前房间时间）。
- 房间成员列表中的注册用户显示为名片卡；悬浮头像展示资料卡：封面渐变、头像、身份/播放状态标签、
  个人签名（纯文本，不使用独立色块）、本房间停留时长、加入 OTT 时间。
