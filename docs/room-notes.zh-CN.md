# 房间便签（追加式）

永久房的共享面板，默认所有人都能**追加**和**删除**，房主可以收紧权限。不能编辑已有内容。
除文字外，便签还可以记录房间共同进度、下次约定或两者。使用方法见[播放器与房间说明](player-interactions.zh-CN.md)。

## 标题与季集

从 v1.5.9 开始，书签可带服务端生成的 `media`。只取标题和解析出的季集号，不复制播放链接、查询、认证信息或封面。普通标点可以保留，集号紧跟中文时也会保留完整剧名。旧便签按同房间片源指纹尽量补齐，缺少证据时只显示原有时间。无需变更数据库字段。

## 目标与明确不做的

**做**：永久房在房间标签页中多一个「便签」页；每条便签带作者与时间；全房间实时同步；
刷新、重连、重启后仍在。

**不做**：

- 编辑已有便签、版本历史、软删除回收站。
- Markdown / 富文本渲染（会引入 sanitizer 与 XSS 面）。
- @提醒、通知推送、跨房间聚合。
- 临时房不提供该页（临时房空闲回收会清掉状态，没有可靠载体）。

## 数据模型

新表 `RoomNotes`，**按房间名关联**而不是房间 id：内存中的 `Room` 没有数据库 id，
`Room.name` 是唯一且受 `ROOM_NAME_REGEX` 约束的标识。

| 列                        | 类型                     | 说明                               |
| ------------------------- | ------------------------ | ---------------------------------- |
| `id`                      | INTEGER PK autoincrement |                                    |
| `roomName`                | STRING，非空，索引       | 关联 `Room.name`                   |
| `authorName`              | STRING，非空             | 展示用的显示名                     |
| `authorId`                | STRING，非空             | 写入时的 ClientId，仅用于审计/调试 |
| `text`                    | TEXT，非空               | 正文                               |
| `moment`                  | JSON，可空               | `bookmark`、`startsAt` 或两者      |
| `createdAt` / `updatedAt` | DATE                     | Sequelize 时间戳                   |

`20261214120000-add-room-note-moment.js` 增加 `moment`。普通文字便签的 `moment` 可为 `NULL`；没有正文的进度或约定用空字符串表示 `text`。书签为 `{ source, position }`，`source` 是小写房名、服务和视频 ID 组成的数组经 JSON 序列化后的 SHA-256 指纹，不另存媒体地址。`position` 取服务端收到请求时房间进度的整秒，不采用客户端上报的时间。`startsAt` 是未来的 Unix 毫秒时间戳，按查看者本地时区显示。

不建外键：删除永久房时在 `storage/room.ts` 的 `deleteRoom` 里显式调用 `deleteAllNotes`
清理（临时房在库里根本没有房间行）。

**上限（服务端强制）**：去除首尾空白后正文最多 1000 个 UTF-16 码元，单房 200 条，进度和预约也占名额；
超限分别抛 `NoteTooLongException` / `TooManyNotesException`，客户端按错误名映射中文文案。

## 权限

新增权限位 `configure-room.set-notes`（`1 << 27`），`defaultPermissions()` 里授予
`Role.UnregisteredUser`，继承机制会让它向上覆盖所有角色；房主/管理员恒为全部权限。
语义是「可追加 + 可删除任意便签」：`authorId` 是会话级 ClientId，重连后会变，
做「只能删自己的」反而制造困惑，小房间里「谁都能删」更简单。

**已有房间必须回填**：`storage/room.ts` 直接使用数据库里持久化的掩码，不会合并新默认值。
迁移 `20260913120100-backfill-notes-permission.js` 用 JS 读改写把该位 OR 进每一行的每个
角色掩码（`down` 对应 AND 掉）。不用 JSONB 原生操作符，否则 sqlite 环境迁移直接失败。

## 协议

`common/models/messages.ts`：

- `RoomRequestType.AddNoteRequest` / `DeleteNoteRequest` **追加在枚举末尾**——这是数字枚举，
  值直接上线，插在中间会让所有已有请求错位。
- `AddNoteRequest { text, moment?, submissionId? }`，其中 `moment` 可含 `source`、`startsAt`。`DeleteNoteRequest { noteId }` 不变。
- `ServerMessageNotes { action: "notes", notes, maxNotes, maxLength, submissionId? }`，`RoomNote` 的
  `createdAt` 是 ISO 字符串，避免共享层引入 Date 序列化差异。
- `submissionId` 为客户端每次发送时随机生成的 32 位小写十六进制串，仅在对应追加广播中回显，其他新服务端快照为 `null`。它不入库，不是权限凭据或幂等键，重复提交仍可能创建多条。旧服务端缺字段时只能按新增 ID、正文、预约时间和片源尽力匹配，同内容并发不能可靠区分。
- **不进 `sync`**：sync 走 50 ms 防抖的房间热路径，便签是可变长列表；独立消息、变更时全量
  广播、加入时补发一次。

## 服务端

| 文件                         | 改动                                                                     |
| ---------------------------- | ------------------------------------------------------------------------ |
| `server/models/roomnote.ts`  | 新模型（`tableName: "RoomNotes"`，`roomName` 索引）                      |
| `server/models/index.ts`     | `buildModels()` 注册                                                     |
| `server/storage/roomnote.ts` | `listNotes` / `countNotes` / `addNote` / `deleteNote` / `deleteAllNotes` |
| `server/storage.ts`          | barrel 导出                                                              |
| `server/storage/room.ts`     | `deleteRoom` 时清理便签                                                  |
| `server/room.ts`             | 权限映射、handler 映射、`addNote` / `deleteNote` / `publishNotes`        |
| `server/clientmanager.ts`    | 请求白名单加两条；加入房间后补发一次便签                                 |
| `server/migrations/`         | 建表、权限回填、`moment` 可空列                                          |

仅在没有 `moment` 且正文为空时忽略追加。临时房请求被拒绝；删除不存在的便签抛 `NoteNotFoundException`。追加与删除后广播**完整列表**。回到书签还需要 `playback.seek`，服务端会重新校验当前片源与位置范围。

同一内存 `Room` 通过独立的 `notesLock` 串行执行计数、写入、读取和广播；加入时的 `notesSnapshot()` 与保留临时房后的便签发布也使用这把锁。不让数据库等待改变采集到的播放点，不把便签操作并入播放器同步锁。这不是多实例数据库事务，同一房间不能由多个进程无协调地同时写入。

## 客户端

| 文件                                                      | 改动                                                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `client/src/stores/notes.ts`                              | Pinia store：`notes` / `maxNotes` / `maxLength`，`setNotes` 接收快照、`clear` 用于换房 |
| `client/src/components/RoomNotes.vue`                     | 输入框 + 追加按钮、列表（作者、时间、删除）、空状态、上限提示                          |
| `client/src/views/Room.vue`                               | 桌面侧栏和窄屏标签共用当前房间的文字草稿；换房清空                                     |
| `client/src/components/SharedPlayback.vue`                | 记下这里、回到共同进度、约下次                                                         |
| `client/src/components/composables/note-submission.ts`    | 发送中订阅 Pinia notes store，匹配确认、超时和卸载清理                                 |
| `client/src/util/roomapi.ts`                              | `addNote` / `deleteNote` 走既有 `{action:"req"}` 通道                                  |
| `client/src/components/composables/room-server-bridge.ts` | 注册 `notes` → `notes.setNotes`                                                        |

正文用 `{{ }}` 插值渲染，不使用 `v-html`。便签放在 store，面板未打开时仍可更新条数。文字草稿只存在本页内存；等待确认时改过的文字不会被旧提交清空。套接字发送失败或 8 秒未收到确认，保留内容并提示先核对列表，不自动重发。刷新页面不保存草稿。

## 验证

- **单元**：`server/tests/unit/notes.spec.ts` 覆盖权限位与默认授予、掩码不撞位、两个新请求
  类型编号、追加/空文本/超长/超上限/临时房/无权限/删除不存在；`RoomNotes.component.spec.ts`
  覆盖空态、trim 后发送、纯文本渲染（断言不产生 `<b>` 元素）、删除与上限禁用。预览十一另测最后一个名额并发、非对应广播、发送后继续编辑和确认超时，见[验收记录](archive/windows-preview11.zh-CN.md)。
- **迁移**：`NODE_ENV=test npx sequelize db:migrate` 在 sqlite 上跑通，并实测插入旧掩码行
  → 迁移后含 `1 << 27`，`down` 后恢复原值（已在本地验证）。
- **端到端**：两个浏览器进同一永久房，A 加一条 B 立即看到；B 删除 A 立即消失；刷新仍在；
  临时房没有该标签页；超限提示正确。

## 已知边界

- 房间改名功能目前不存在；将来若加入，需要一并迁移便签的 `roomName`。
- 公开房若被滥用，可收紧 `configure-room.set-notes`（房主可在权限编辑器里关掉）或后续加
  每客户端频率限制；当前只有每房 200 条与单条 1000 字的硬上限。
