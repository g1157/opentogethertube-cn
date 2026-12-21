# UI 设计升级与五端真实操作审查

本文档沉淀了 OpenTogetherTube 中文版（基线 `v1.5.17` 基础上已完成前两轮架构重构与体验升级的工作区）的五端全流程实机审查结论、`BUG-01` ~ `BUG-11` 精确修复规格、**Quiet Cinema 2.0** 整体视觉规范以及精选小组件设计蓝图，用于指导后续修复、设计与验收。配套的代码级补丁与 Vue 3 组件参考实现见 [UI 落地代码蓝图](ui-implementation-blueprint.zh-CN.md)。

---

## 1. 文档定位与审计基线

### 1.1 产品定位锚点

与[产品落地路线图（归档）](archive/product-roadmap.zh-CN.md)保持一致，本项目的核心定位为：

> **给已经认识的人，一个不用装任何东西的私人放映室。**
> 一条链接进来，一起看；没看完，下次从那儿继续。

一切视觉升级、小组件设计与交互取舍都必须围绕四个锚点展开：**熟人同看、零门槛进房、看后留白、下次接着看**。任何把放映室喧闹化、直播间化或社交大厅化的设计都视为偏离定位。

### 1.2 实测环境与覆盖范围

- **代码基线**：`v1.5.17` + 前两轮重构与体验升级（含 `Room.vue` `<script lang="ts" setup>` 迁移、`RoomDebugCard.vue` 懒加载拆出、`OmniPlayer.vue` 观影结束谢幕卡 `post-watch-stage`、`KeepRoomBanner.vue` 单片保留修复、`RoomPersistenceCoordinator` 与同 IP 遥测限流）。
- **运行方式**：单进程托管已构建的 `client/dist/`，搭配已迁移的隔离 SQLite 副本；无 Vite HMR 干扰，测试后已销毁临时进程并还原数据库。
- **五类真实客户端画像**（共采集 32 张全路径截图，并同步挂载 DOM、横向溢出、弹层裁切、可访问名、触控热区、网络与控制台错误探针）：
    - **桌面房主**：`1440×900`（指针设备）
    - **桌面访客**：`1280×800`（指针设备）
    - **平板竖屏**：`768×1024`（触控设备，`has_touch=true`）
    - **手机竖屏**：`390×844`（触控设备，`has_touch=true`）
    - **手机横屏**：`844×390`（触控设备，`has_touch=true`）

### 1.3 核心量化结论

| 指标                                                        | 实测结果                        | 说明                                                      |
| ----------------------------------------------------------- | ------------------------------- | --------------------------------------------------------- |
| 未捕获脚本异常（`pageerror`）                               | **0**                           | 两轮五端完整操作均无未捕获异常                            |
| 横向溢出页面（`scrollWidth > innerWidth + 1`）              | **0**                           | 全 5 端所有受检页面均通过                                 |
| 弹层越界裁切（`.v-overlay__content`）                       | **0**                           | 未出现超出视口边界的弹窗/菜单                             |
| 无可访问名按钮（无文本 / `aria-label` / `aria-labelledby`） | **0**                           | 图标按钮可访问名覆盖完整                                  |
| 5 端实时同步暂停精度                                        | **`0.856s`（`0.000s` 偏差）**   | 桌面房主/访客、平板、竖屏手机、横屏手机完全一致           |
| 加密房密码门禁负/正测试                                     | **通过**                        | 错误密码返回 `401` 并显示告警；正确密码正常入房           |
| 真实 URL 解析添加（`AddPreview`）                           | **通过**                        | 回环测试 MP4 走真实 `GET /api/data/previewAdd` 探测并起播 |
| 检出真实缺陷                                                | **11 项（2 P0 / 6 P1 / 3 P2）** | 均为单元测试未覆盖的真实组合/视觉/鉴权竞态问题            |

> 注：本轮自动化脚本中另有 3 个页面因选择器与当前房间状态未对齐而未能补拍截图（侧栏成员资料卡、永久房便签提交后状态、永久房自然播完后的谢幕卡），后续回归应单独纳入脚本核验；临时房谢幕卡与一键“再看一遍”已在前序 4 端实机复测中确认正常。

---

## 2. 五端全路由与真实操作过目矩阵

状态图例：`✅` 实测正常 · `⚠️` 可用但存在明显视觉/交互瑕疵 · `❌` 存在真实功能或遮挡缺陷

| 旅程                    | 关键操作与页面                                  | 桌面房主 `1440×900`    | 桌面访客 `1280×800` | 平板 `768×1024` | 手机竖屏 `390×844` | 手机横屏 `844×390` | 关联缺陷                     |
| ----------------------- | ----------------------------------------------- | ---------------------- | ------------------- | --------------- | ------------------ | ------------------ | ---------------------------- |
| **1. 首页与全局导航**   | 首页 Hero（黑曜石/浅色主题）、粘贴链接开房      | ✅                     | ✅                  | ✅              | ✅                 | —                  | —                            |
|                         | 顶部导航栏（未登录 / 已登录）                   | ✅                     | ✅                  | ⚠️ 热区偏小     | ⚠️ 双截断          | ⚠️ 热区偏小        | `BUG-10`, `BUG-11`           |
|                         | 移动端导航抽屉                                  | —                      | —                   | —               | ⚠️ 链接着色倒置    | —                  | `BUG-10`, `BUG-11`           |
| **2. 账号与发现**       | 登录/注册弹窗（表单排版与 Token 时序）          | ❌ 排版塌陷 + 401      | ❌ 401              | —               | ❌ 401             | —                  | `BUG-01`, `BUG-03`           |
|                         | 创建永久房 / 加密房弹窗                         | ⚠️ 字段语义可优化      | —                   | —               | —                  | —                  | 见第 4.4 节                  |
|                         | 公共房间列表 `/rooms`（搜索、排序、筛选、卡片） | ⚠️ 图标叠字 + 空封面   | —                   | —               | ⚠️ 图标叠字 + 热区 | —                  | `BUG-05`, `BUG-11`           |
|                         | 我的房间 `/my-rooms`                            | ✅（需 `BUG-01` 修复） | —                   | —               | —                  | —                  | `BUG-01`                     |
|                         | 账户 `/account` 与修改邮箱弹窗                  | ⚠️ 弹窗抢红 + 401      | —                   | —               | ⚠️ 顶栏截断 + 401  | —                  | `BUG-01`, `BUG-09`, `BUG-10` |
|                         | 个人主页 `/u/:username` 与帮助 `/help`          | ✅                     | —                   | —               | ✅（热区小）       | —                  | `BUG-11`                     |
| **3. 房间准入与片源**   | 私密房间密码门禁（错密提示 + 正密入房）         | —                      | ✅                  | —               | —                  | —                  | —                            |
|                         | 空闲舞台（`zero-state-stage`）                  | ✅                     | ✅                  | ✅              | ✅                 | ✅                 | —                            |
|                         | 真实 URL `AddPreview` + 多集队列添加            | ✅                     | ✅                  | ✅              | ✅                 | ✅                 | —                            |
|                         | Emby 浏览器连接弹窗                             | ✅                     | —                   | —               | —                  | —                  | —                            |
| **4. 播放与播放器菜单** | 5 端同步播放/暂停、进度条                       | ✅ `0.856s`            | ✅ `0.856s`         | ✅ `0.856s`     | ✅ `0.856s`        | ✅ `0.856s`        | `BUG-11`                     |
|                         | 报错告警与“等待首帧/开始播放”浮层               | —                      | —                   | —               | ❌ 两层文字叠死    | —                  | `BUG-02`                     |
|                         | 弹幕设置面板（无弹幕源提示下）                  | ⚠️ 底部裁断            | —                   | —               | —                  | —                  | `BUG-06`                     |
|                         | 播放器设置菜单 / 移动端底部 Sheet               | ✅                     | —                   | —               | ✅（热区检查）     | —                  | `BUG-11`                     |
|                         | 播放统计浮层（`I` 键）                          | ✅                     | —                   | —               | —                  | —                  | —                            |
| **5. 协作与房间工具**   | 实时聊天 + 表情面板                             | ⚠️ 无边框且左溢        | —                   | —               | —                  | —                  | `BUG-08`                     |
|                         | 手机竖屏底部聊天抽屉 `portrait-chat-open`       | —                      | —                   | —               | ❌ Toast 盖输入框  | —                  | `BUG-02`, `BUG-07`           |
|                         | Toast 通知栈与“全部关闭”操作                    | ⚠️ 巨幅亮色横条        | —                   | ⚠️ 热区小       | ⚠️ 热区小          | ❌ 盖画面右上 1/4  | `BUG-07`, `BUG-11`           |
|                         | 房间设置表单与权限配置                          | ✅                     | —                   | —               | —                  | —                  | —                            |
|                         | 命令面板（`Ctrl+K`）                            | ✅                     | —                   | —               | —                  | —                  | —                            |
|                         | 客户端偏好设置弹窗（`ClientSettingsDialog`）    | ❌ 下拉框异常拉伸      | —                   | —               | —                  | —                  | `BUG-04`                     |
|                         | 分享邀请与复制提示                              | ✅                     | —                   | —               | —                  | —                  | —                            |
| **6. 观影结束与留存**   | 单部电影 `KeepRoomBanner`（前序 4 端复测）      | ✅                     | —                   | —               | ✅                 | —                  | —                            |
|                         | 临时房谢幕卡 `post-watch-stage` 与重播          | ✅                     | —                   | —               | ✅                 | —                  | —                            |
|                         | 永久房谢幕卡与“留一句感想”跳转                  | ⏳ 待补拍回归          | —                   | —               | ⏳ 待补拍回归      | —                  | —                            |

---

## 3. 已核实缺陷清单与精确修复规格（`BUG-01` ~ `BUG-11`）

### `BUG-01`（P0）：`GET` 请求未携带 Bearer Token 且登录后通知栏抢跑触发 401

- **影响端**：全 5 端（尤其是 `http://` 局域网 IP、反代开发机等非 HTTPS 部署环境）。
- **复现路径与实机现象**：
    1. 在 `http://127.0.0.1:13000` 通过真实 UI 登录账号（`audit_owner` / `audit_guest`）。
    2. 登录后 3 个客户端均立即发出 `GET /api/notifications?limit=20 → 401`，弹出红色错误 Toast“网络请求失败，请检查网络后重试”。
    3. 跳转房间页后，顶栏退回未登录态“登录”，但 WebSocket 聊天室仍使用 `localStorage` 中的已登录 Token 显示用户名 `audit_owner`，造成**顶栏身份与房间身份分裂**。
- **源码根因**：
    1. [common-http.ts](../client/src/common-http.ts#L10-L24) 把 `Authorization: Bearer ${token}` 注入写在 Axios `transformRequest` 内；Axios **不会对无请求体的 `GET` / `HEAD` 执行 `transformRequest`**。一旦 Cookie 因 `secure: true` 未在 HTTP 环境生效，所有 `GET` 鉴权接口（`/user/account`、`/user/owned-rooms`、`/notifications`）全部缺失凭证返回 `401`。
    2. [LogInForm.vue](../client/src/components/LogInForm.vue#L375-L382) 与注册分支（[LogInForm.vue](../client/src/components/LogInForm.vue#L431-L437)）先调用 `appStore.login(resp.data.user)` 再调用 `usersStore.setAuthToken(resp.data.token)`；而 [inbox.ts](../client/src/stores/inbox.ts#L183-L219) 使用 `{ flush: "sync" }` 监听 `app.user?.username`，在写入新 Token 之前就同步发出了通知请求。
- **推荐修复方案**：
    1. 在 `client/src/common-http.ts` 中改用 `API.interceptors.request.use(...)` 统一注入 `Authorization: Bearer ${token}`（同时保留原有 `Content-Type` 行为，避免重复设置已显式传入的 header）。
    2. 在 `LogInForm.vue` 登录与注册成功分支中**调整顺序**：先 `usersStore.setAuthToken(resp.data.token)`，再 `appStore.login(resp.data.user)`，最后 `connection.reauthenticate()`。
    3. 补充 `NotificationBell.vue` / `inbox.ts` 对 `401` 的优雅退避处理，避免在会话失效过渡态连续弹出泛化的“网络请求失败”Toast。
- **回归验收标准**：
    - 在 `http://127.0.0.1` 下完成 UI 登录并刷新/跳转房间：`/api/user/account`、`/api/user/owned-rooms`、`/api/notifications?limit=20` 均携带 `Authorization: Bearer` 并返回 `200`；顶栏用户名与聊天室身份完全一致。
    - 单元测试覆盖 `API.get` 携带 Bearer header 与登录写入顺序。

### `BUG-02`（P0）：播放报错浮层与“片源已加载 / 开始播放”浮层完全叠字遮挡

- **影响端**：全端（手机竖屏 `390×844` 观影画面区域尤为严重）。
- **复现路径与实机现象**：
    - 视频源加载失败同时房间处于等待首帧确认阶段时，播放器区域内同时渲染了 `OmniPlayer.vue` 的 `playback-error` 告警与 `Room.vue` 的 `start-round` 浮层，“无法播放此视频源”“片源已加载，但还没有人确认画面”“▶ 开始播放”“仅重载我的视频”四组文案完全重叠；此外底部的错误 Toast 直接覆盖移动端聊天抽屉输入框。
- **源码根因**：
    - [Room.vue](../client/src/views/Room.vue#L130-L150) 的 `showStartRoundPrompt`（及同类 `shouldJoinPlayback`）未与 [OmniPlayer.vue](../client/src/components/players/OmniPlayer.vue) 当前的 `showPlaybackError` 互斥。
    - 移动端开启 `portrait-chat-open` 时，全局 Toast 容器未避让底部输入区。
- **推荐修复方案**：
    1. 从 `OmniPlayer.vue` 向上暴露或同步 `playbackErrorActive` 状态（或由 `Room.vue` 监听错误状态变更）；当 `playbackErrorActive === true` 时强制隐藏 `showStartRoundPrompt` 与 `shouldJoinPlayback`，确保同一时刻播放器蒙层**最多只呈现一个最高优先级状态**（错误 > 需手势解锁 > 等待首帧确认 > 加载中）。
    2. 在 `Room.vue` / `Notifier.vue` 中为移动端聊天展开态（`.portrait-chat-open`）将 Toast 锚定至视频上方或暂停展示非关键通知，绝不遮挡聊天输入法与发送按钮。
- **回归验收标准**：
    - 构造加载失败 + 准备回合未开始状态，确认仅展示错误提示卡片与“仅重载我的视频”，无第二层蒙层重叠；手机聊天抽屉展开时输入框完整可点。

### `BUG-03`（P1）：登录弹窗桌面端布局塌陷（左侧 58% 宽、右侧大面积留白）

- **影响端**：桌面端 `1440×900` / `1280×800`。
- **复现路径与实机现象**：打开登录弹窗后，Discord 按钮与用户名/密码输入框全部挤在 600px 弹窗左半边，右侧大片空白；且顶部 Tab 与卡片标题重复出现两次“登录”。
- **源码根因**：[LogInForm.vue](../client/src/components/LogInForm.vue#L31-L48) 在 `max-width: 600` 的弹窗内混用了 `<v-col md="5">` + `<v-divider vertical>` + `<v-col md="7">`，导致总宽超过 12 格触发 flex 换行并将表单锁定在约 58% 宽。
- **推荐修复方案**：
    1. 登录弹窗改为**单列居中流式排版**（推荐弹窗宽度收敛至 `420–440px`）：顶部 Tab（登录 / 注册）+ 关闭按钮 → 若服务端启用 Discord OAuth 才渲染社交登录按钮 → 细水平分割线 `或` → 邮箱/用户名 → 密码 → 忘记密码 → 底部 `variant="flat" color="primary"` 主按钮。
    2. 移除与 Tab 文案重复的 `<v-card-title>登录</v-card-title>`。
- **回归验收标准**：桌面 `1440×900` 与手机 `390×844` 登录/注册弹窗均填满合理内容宽度、无半边留白、无重复标题；未配置 Discord 时不渲染无效登录按钮。

### `BUG-04`（P1）：偏好设置弹窗 `<v-select>` 下拉框被拉伸成 ~90px 空心巨框

- **影响端**：全端打开 `ClientSettingsDialog.vue`。
- **复现路径与实机现象**：在“外观与布局”分页，“房间布局”“主题”“消息停留时长”三个下拉框高度异常膨胀，上下出现大段无意义空白。
- **源码根因**：[ClientSettingsDialog.vue](../client/src/components/ClientSettingsDialog.vue#L578-L590) 的 `.prefs-panel > *` 只声明了 `flex-shrink: 0;`，未声明 `flex-grow: 0;`，而 Vuetify 3 `.v-input` 默认自带 `flex: 1 1 auto;`，在定高 Flex 列容器中被垂直拉伸。
- **推荐修复方案**：将 `.prefs-panel > *` 改为 `flex: 0 0 auto;`（同步检查其他分页是否存在同类表单拉伸）。
- **回归验收标准**：偏好设置四个分页下的所有 `<v-select>` / `<v-text-field>` 高度回归标准 `density="comfortable"` 高度（约 `48–56px`），间距均匀。

### `BUG-05`（P1）：浏览房间页搜索框放大镜图标压在“搜”字上

- **影响端**：桌面端与移动端 `/rooms`。
- **复现路径与实机现象**：搜索框占位文案“搜索房间名或正在播放的视频”的首字与左侧放大镜图标重叠。
- **源码根因**：[RoomList.vue](../client/src/views/RoomList.vue#L339-L350) 中 `.room-search-field input { padding-left: 2.5rem; }` 写在同权重的 `.room-controls input { padding: 0.6rem 0.75rem; }` 之前，被后者覆盖。
- **推荐修复方案**：将 `.room-search-field input { padding-left: 2.5rem; }` 移至 `.room-controls input` 之后，或提升特异性为 `.room-controls .room-search-field input`。
- **回归验收标准**：桌面与 `390×844` 手机下放大镜图标与搜索占位文案/输入文本之间保持清晰留白（≥ `8px`）。

### `BUG-06`（P1）：弹幕设置面板底部“防止重叠”开关被拦腰裁断

- **影响端**：桌面端（无弹幕片源下展开弹幕设置面板时必现）。
- **复现路径与实机现象**：当面板顶部出现“该片源暂无弹幕。”提示行时，底部最后一行配置被硬切一半且无法滚动。
- **源码根因**：[DanmakuSettingsPanel.vue](../client/src/components/controls/DanmakuSettingsPanel.vue#L254-L261) 将 `.danmaku-page` 锁死为 `height: 304px; overflow: hidden;`。
- **推荐修复方案**：改为 `min-height: 304px; max-height: min(380px, 60vh); overflow-y: auto;`，或紧凑调整顶部提示行与行间距，确保无论是否显示无弹幕提示，全部选项都完整可见且必要时可平滑滚动。
- **回归验收标准**：在有/无弹幕源两种状态下展开面板，底部“防止重叠”开关及文案完整显示无裁切，且切换“基础 / 弹幕源”Tab 时面板高度过渡自然。

### `BUG-07`（P1）：Toast 通知条失控（巨幅亮色“全部关闭”条 + 横屏观影遮挡画面）

- **影响端**：桌面端与手机横屏 `844×390`（最严重）。
- **复现路径与实机现象**：
    - 桌面端出现 ≥ 2 条通知时，“全部关闭”按钮渲染成极宽的高亮主色横条并压住队列区域。
    - 手机横屏观影模式下，3 条房间事件通知 + “全部关闭”按钮直接覆盖视频画面右上角约 1/4。
- **源码根因**：[Notifier.vue](../client/src/components/Notifier.vue#L39-L48) 使用了 `<v-btn block color="primary">`，且手机横屏非全屏观影态未复用全屏精简过滤规则。
- **推荐修复方案**：
    1. “全部关闭”改为低调的右对齐小号文本胶囊按钮（`variant="text"` / `size="small"`，半透明深底），取消 `block color="primary"`。
    2. 在观影态（`isWatching`）下，桌面最多同时显示 2 条、手机横屏最多显示 1–2 条低透明度单行微胶囊通知，社交类事件（加片、进出房、暂停）自动折叠合并并缩短停留时间。
    3. 具体交互与视觉 Token 详见第 5.1 节 **T1-3：低干扰电影感微通知**。
- **回归验收标准**：连续触发 3 条房间事件时，桌面不出现巨型主色条，手机横屏画面遮挡面积严格控制在可控小角标范围内。

### `BUG-08`（P1）：桌面端聊天表情面板无边框/无阴影且溢出至视频区域

- **影响端**：桌面端 `1440×900` / `1280×800`。
- **复现路径与实机现象**：打开聊天表情面板后，面板缺少容器描边、圆角和投影，向左跨出右侧聊天栏边界贴到视频区，且底部表情与最新聊天消息文字直接视觉贴叠。
- **源码根因**：[ChatEmojiPanel.vue](../client/src/components/ChatEmojiPanel.vue#L40-L49) 未定义 `border`、`border-radius`、`box-shadow`；[Chat.vue](../client/src/components/Chat.vue#L101-L107) 对左侧小图标按钮使用 `location="top"`（居中锚定），导致窄侧栏内向左溢出。
- **推荐修复方案**：
    1. `Chat.vue` 的表情 `<v-menu>` 改为 `location="top start"` 并约束 `max-width="calc(100% - 16px)"`（或限定附着在聊天侧栏容器内右对齐不越界）。
    2. `ChatEmojiPanel.vue` 接入统一的 **Cinema Glass** 浮层 Token（`12px` 圆角、`1px solid var(--line-strong)`、磨砂玻璃背景与层级阴影，见第 4.2 节）。
- **回归验收标准**：表情面板完全贴合在聊天栏上方边界内、清晰浮于消息记录之上，有明确的边界与投影层次。

### `BUG-09`（P2）：修改邮箱弹窗打开即触发“当前密码”红框报错

- **影响端**：全端 `/account` → 修改邮箱。
- **复现路径与实机现象**：点击“修改邮箱”打开弹窗，用户尚未点击或输入“当前密码”，输入框已立即显示红色错误态“需要输入当前密码”。
- **源码根因**：[AccountEmailDialog.vue](../client/src/components/AccountEmailDialog.vue#L25-L38) 缺少 `validate-on="blur lazy"` 且打开弹窗时未重置校验状态。
- **推荐修复方案**：在密码字段增加 `validate-on="blur lazy"`，并在 `modelValue` 从 `false` 变为 `true` 时执行 `nextTick(() => emailForm.value?.resetValidation())`。
- **回归验收标准**：打开弹窗时所有空字段保持中性态，仅在失焦或尝试提交后显示校验提示。

### `BUG-10`（P2）：移动端导航抽屉层级倒置与已登录 `390px` 顶栏双截断

- **影响端**：手机竖屏 `390×844`（[App.vue](../client/src/App.vue) 与 [cinema.scss](../client/src/styles/cinema.scss#L64-L67)）。
- **复现路径与实机现象**：
    1. 移动端抽屉内，全局 `:where(a) { color: var(--signal); }` 渗透到了 `<v-list-item href="...">`，导致低频项“报告 Bug”变成高对比亮青色，反客为主盖过主操作“创建永久房间”。
    2. 已登录时 `390px` 顶栏同时排列汉堡菜单、Logo+长标题、通知铃铛、主题切换、完整用户名，导致 `OpenTogether...` 与 `audit_g...` 双双省略截断。
- **推荐修复方案**：
    1. 在 `cinema.scss` 或 `.nav-drawer` 内显式重置 `.v-list-item` 链接色为 `color: var(--foreground)`，仅让选中态（`v-list-item--active`）使用主题强调色。
    2. 在 `max-width: 520px` 下，已登录用户的顶栏入口切换为紧凑的 `28–32px` 圆形 [UserAvatar.vue](../client/src/components/UserAvatar.vue)（隐藏长用户名文字，点击展开账户菜单），为品牌名和图标释放完整呼吸空间。
- **回归验收标准**：抽屉内“创建永久房间 / 创建临时房间”视觉权重高于“报告 Bug”；`390×844` 已登录顶栏无文字截断。

### `BUG-11`（P2）：触控端 11 处交互热区偏小（`< 38px`）

- **影响端**：平板 `768×1024`、手机竖屏 `390×844`、手机横屏 `844×390`。
- **实测采样清单**：
    - 语音条“加入语音”按钮：`50×20px`（[RoomVoiceBar.vue](../client/src/components/RoomVoiceBar.vue)）
    - 播放器“编辑视频设置”铅笔按钮：`32×32px`
    - 横屏右下角“展开聊天（不会自动打开键盘）”按钮：`32×32px`
    - 可点击时间戳（`00:00`）：`35×21px`
    - Toast 通知：“撤销” `32×28px`、“关闭” `28×28px`、“全部关闭” `74×30px`
    - 顶栏品牌链接：`h=26px`、未登录“登录”按钮：`50×36px`
- **推荐修复方案**：在 `@media (pointer: coarse)` 触控环境下，保持视觉紧凑的同时通过透明 `::after` 扩展热区或最小 `min-width / min-height: 40px`（关键主按钮目标 `44px`），并确保相邻按钮留出安全间距避免误触。
- **回归验收标准**：Playwright 触控热区探针在平板与手机竖/横屏下不再报告 `< 38px` 的核心操作按钮。

---

## 4. 整体 UI 风格规范升级（Quiet Cinema 2.0）

保留现有 11 套主题单一事实源（[theme-palettes.json](../client/src/styles/theme-palettes.json)）与 [check-contrast.mjs](../client/scripts/check-contrast.mjs) WCAG AA 自动门禁（当前 143 组对比度全通过），以**“减噪、统一表面、让银幕成为唯一焦点”**为原则升级为 Quiet Cinema 2.0。

### 4.1 表面阶梯与观影态自动减噪

避免页面上同时堆叠多层同亮度 `1px` 细框（“框套框”）。统一 4 级背景阶梯：

- `--surface-0`（`--ink`）：页面底层暗幕 / 播放器黑边
- `--surface-1`（`--background`）：主页面画布
- `--surface-2`（`--card`）：常规卡片与侧栏
- `--surface-3`（`--surface-2` / `--popover`）：悬浮工具条与弹层内部嵌套块

**观影态（`.room.is-watching`）降噪规则**：

- 播放开始后，顶部导航栏、房间头部与下方队列 Tab 的边框不透明度降低至约 `50%`，次级文字与图标适当退后（保持可读性，不低于对比度下限），将视觉焦点自然聚拢到银幕。
- 当页面处于空闲态（无视频播放）或观影结束谢幕态（`post-watch-stage`）时，恢复正常对比度，突出“添加影片 / 预约下次 / 留一句感想”等行动入口。

### 4.2 统一浮层标准（Cinema Glass Popover）

所有浮层（命令面板、表情面板、弹幕设置、播放器设置、Toast 微胶囊）统一复用一组设计 Token：

```scss
:root {
	--glass-bg: color-mix(in srgb, var(--popover) 90%, transparent);
	--glass-border: var(--line-strong);
	--glass-radius: 12px;
	--glass-shadow: 0 18px 48px rgb(0 0 0 / 0.45), inset 0 1px 0 rgb(255 255 255 / 0.06);
	--glass-blur: blur(14px);
}
```

> 浅色主题（`light`、`strawberry`、`mint`）中将 `--glass-shadow` 收敛为柔和投影（如 `0 16px 36px rgb(0 0 0 / 0.14)`），并保留 `@supports not (backdrop-filter: blur(1px))` 的不透明回退，避免低端设备掉帧。

### 4.3 房间空封面胶片海报系统

当前 [RoomCard.vue](../client/src/components/RoomCard.vue) 在房间暂无视频缩略图时直接显示纯黑底大号彩色 Logo，视觉割裂感明显。建议替换为**程序化低饱和胶片海报**：

- 以 `room.name` 为输入做确定性哈希，映射到 6–8 组低饱和双色径向微光渐变（随明暗主题自动适配）。
- 叠加细腻暗角、微弱胶片齿孔纹样或播放状态徽章（`正在放映` / `永久房` / `加密`），中央仅展示房间标题首字或克制的放映徽标。
- 好处：无需任何外部图片请求与存储成本，公共浏览页 `/rooms` 与“我的房间” `/my-rooms` 立刻具备精品影院目录质感。

### 4.4 表单与弹窗一致性规范

统一登录/注册、[CreateRoomForm.vue](../client/src/components/CreateRoomForm.vue)、[AccountEmailDialog.vue](../client/src/components/AccountEmailDialog.vue)、房间密码弹窗的交互语言：

- **宽度档位**：单列表单弹窗统一 `420–440px`；带分组导航的设置弹窗（如偏好设置）保持 `720–760px`。
- **结构统一**：顶部清晰标题 + 右上角 `44×44` 关闭按钮；底部左取消（`variant="text"`）、右主操作（`variant="flat" color="primary"`）；窄屏全宽且遵循 `env(safe-area-inset-bottom)`。
- **校验时机**：空表单打开绝不抢先标红，统一使用 `validate-on="blur lazy"` 并在打开弹窗时重置校验。
- **语义清晰化**：创建永久房弹窗中将单一模糊的“名称”拆分为**“房间标题（展示用，如：周末动画夜）”**与**“网址短链（默认自动生成，可自定义）”**，降低新房主理解成本。

---

## 5. 高价值小组件与微交互设计蓝图

以下 6 个小组件严格服务于“熟人同步观影”场景，并保持对现有低门槛与隐私承诺的兼容。

### 5.1 T1 — 高优先级（立即提升核心观影体验）

#### T1-1：共看在场头像条与同步心跳胶囊（Presence & Sync Pill）

- **解决痛点**：异地观影最常出现“你卡了吗 / 跟上了吗”，目前需要切换成员 Tab 或按 `I` 键查看诊断数据。
- **视觉与交互形态**：
    - 在 [RoomHeader.vue](../client/src/components/RoomHeader.vue) 状态指示旁渲染最多 4 个重叠小头像（`24px` + `+N` 溢出角标）。
    - 正常同步时保持极度安静（细微绿色圆点）；仅当有成员处于缓冲中、掉线重连或偏差过大时轻微呼吸提示。
    - 悬停/点击展开轻量 Glass 卡片，展示每位在场成员的当前状态（已同步 / 缓冲中 / 待点击起播 / 离线）与大致延迟等级。
- **数据与协议边界**：复用现有房间成员列表与 `playbackStatus` / `bufferGate` 同步事件，无需新增持久化表；不暴露精确 IP 等隐私信息。
- **适配**：桌面直接展示头像叠层；手机竖屏收敛为单个“在线人数 + 状态点”胶囊，点击弹出底栏卡片。
- **建议落点**：`client/src/components/RoomHeader.vue`、新建 `client/src/components/RoomPresencePill.vue`。

#### T1-2：观影氛围“熄灯模式”（Cinema Dimmer Switch）

- **解决痛点**：桌面端双屏/多窗口使用场景下，用户不想进入全屏（需要看聊天或顺手切窗口），但窗口模式四周的顶栏、按钮和边框又偏亮抢戏。
- **视觉与交互形态**：
    - 在房间头部或命令面板提供一键开关（快捷键 `D`），并支持记住个人本地偏好。
    - 开启后柔和压暗页面顶栏、房间头与下方队列/添加/设置区域（如 `opacity: 0.22; transition: opacity 260ms var(--ease-cinema)`），鼠标悬停或键盘聚焦到对应区域时瞬间恢复清晰，银幕与可选的微弱聊天区保持 100% 亮度。
- **数据与协议边界**：纯前端本地视觉偏好（存入 `settings` store），零服务端改动，不触发任何网络请求。
- **适配**：桌面与平板横屏收益最大；手机竖屏可保留开关但默认关闭，避免误触导致界面显暗。
- **建议落点**：`client/src/views/Room.vue`、`client/src/stores/settings.ts`、`client/src/components/RoomCommandPalette.vue`。

#### T1-3：低干扰电影感微通知（Minimal Cinema Toast）

- **解决痛点**：解决 `BUG-07` 中巨幅“全部关闭”横条与手机横屏遮挡画面的问题，同时让房间事件反馈贴合 Quiet Cinema 调性。
- **视觉与交互形态**：
    - 统一使用 Cinema Glass 单行胶囊，左侧克制图标/小圆点 + 精简文案 + 右侧小号“撤销”/关闭按钮。
    - **同类合并与分级**：连续出现的社交类事件（某人加入/离开/加片/暂停）在观影态下最多展示 2 条（手机横屏最多 1 条），同类快速刷新时原地更新计数而不是向上堆叠。
    - “全部关闭”收束为列表顶部/右下角低调小文字链；播放报错、掉线重连等关键通知保持完整清晰且不被社交消息顶掉。
- **数据与协议边界**：复用现有 `toast` store 与 `toastLevel` 分级逻辑，无需后端修改。
- **适配**：`portrait-chat-open` 开启时自动上移或暂避输入区；手机横屏贴近顶部安全区居中/靠右轻浮并严格限制高度。
- **建议落点**：`client/src/components/Notifier.vue`、`client/src/components/ToastNotification.vue`。

### 5.2 T2 — 中期增值（强化预约仪式感与连看体验）

#### T2-1：预约放映票券卡片（Next Screening Ticket）

- **解决痛点**：仓库已有 [RoomNotes.vue](../client/src/components/RoomNotes.vue) 预约放映与首页“最近房间”，但缺少直观的“约好时间一起见”的仪式感展示。
- **视觉与交互形态**：
    - 复用 [cinema.scss](../client/src/styles/cinema.scss) 中既有的 `.ticket-notch` 票券缺口视觉语言，呈现为一张紧凑电影票：房间/片名、开播时间、动态倒计时（如 `距开播 23 小时 15 分`）、**导出日历 `.ics`** 与 **开启开播提醒**（复用现有 [NotificationBell.vue](../client/src/components/NotificationBell.vue) / Push 机制）。
- **数据与协议边界**：只读取既有 `RoomNote` 的 `startsAt` 与 `moment` 字段；`.ics` 文件在浏览器端本地生成 Blob 下载，零新增后端接口。
- **适配**：在首页“最近房间”区域和房间空闲舞台（`zero-state-stage`）上方紧凑展示；开播前 10 分钟微亮高亮显示“进入放映室”。
- **建议落点**：新建 `client/src/components/ScreeningTicket.vue`，接入 `client/src/views/Home.vue` 与 `client/src/views/Room.vue`。

#### T2-2：无声轻互动（Quiet Reactions）

- **解决痛点**：剧情高潮时不想打字打断观影节奏，又希望即时把“笑死 / 感动 / 惊了”传递给对方。
- **视觉与交互形态**：
    - 提供 4–5 个极简低饱和图标（如 ❤️ / 😂 / 😮 / 👏 / 🍿）。
    - 点击后仅在画面右下角窄走廊极克制地轻浮升起并淡出（无满屏炸裂特效、不进入聊天历史记录）；设置中提供一键关闭/静音开关。
- **数据与协议边界**：建议走轻量瞬态 WebSocket 广播（不落库、不进 `prevQueue`/聊天历史，服务端按客户端做简单频率限制防止连点刷屏），与当前匿名/轻存储原则完全一致。
- **适配**：桌面置入聊天输入框旁微型触发器；手机竖屏隐藏在折叠操作内或轻点显示，避免常驻挤占画面。
- **建议落点**：服务端 WS 瞬态事件、`client/src/components/Chat.vue`、`client/src/components/players/OmniPlayer.vue`。

#### T2-3：连看剧集下一集预告胶囊（Up Next Pill）

- **解决痛点**：队列排有多集剧集时，当前片尾被动切集，观众缺少心理预期，也无法快速切集或临时取消自动连播。
- **视觉与交互形态**：
    - 当影片剩余时间 `≤ 15 秒` 且队列存在下一集时，右下角轻浮出 Cinema Glass 小胶囊：`下一集 · 第 1 季 第 2 集` + 环形倒计时进度 + `立即播放` / `留在当前`（取消本轮自动切集）两个紧凑动作。
- **数据与协议边界**：完全基于现有房间队列与播放进度估算实现；“立即播放”复用既有 `skip` / `playNow` 权限校验，无权限观众仅展示预告信息而不显示控制按钮。
- **适配**：桌面宽度约 `260–300px` 贴右下角（避开字幕安全区）；手机横屏收敛为单行横条悬浮于控制条上方。
- **建议落点**：新建 `client/src/components/controls/UpNextPill.vue`，接入 `client/src/views/Room.vue`。

### 5.3 明确不做清单（反模式边界）

为防止产品气质漂移，明确**不建议**实现以下组件：

- 全局公共大厅热度排行榜、观众在线总数炫耀挂件
- 刷屏礼物、连击动画、付费特效或满屏弹幕雨皮肤
- 公开社交动态流（Feed）、粉丝数、陌生人推荐匹配与私信大厅
- 常驻视频画面中央或长期占位的浮动大时钟/天气/公告挂件

---

## 6. 分阶段实施路线图与验收门禁

### 6.1 阶段划分

| 阶段                                | 目标                     | 包含项                                                                                                                  | 预期收益                                                                                       |
| ----------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **阶段 A（必修止血包）**            | 修复所有已实测真实缺陷   | `BUG-01` ~ `BUG-11`                                                                                                     | 消除非 HTTPS 鉴权 401、浮层叠字、表单坍塌/拉伸、搜索叠字、弹幕裁断、横屏通知遮挡与触控热区偏小 |
| **阶段 B（Quiet Cinema 2.0 + T1）** | 质感统一与核心观影提质   | 4.1 观影态降噪、4.2 玻璃浮层 Token、4.3 程序化空封面海报、4.4 表单统一、`T1-1` 在场胶囊、`T1-2` 熄灯模式、`T1-3` 微通知 | 全站视觉语言统一到命令面板级水准，显著提升桌面/手机日常双人观影舒适度                          |
| **阶段 C（仪式感增强 T2）**         | 强化“约时间、接着看”闭环 | `T2-1` 放映票券卡片、`T2-2` 无声轻互动、`T2-3` 下一集预告胶囊                                                           | 补齐开播前期待感、观影中轻互动与片尾连看过渡，与 `post-watch-stage` 谢幕卡形成完整观影仪式     |

### 6.2 统一验收门禁（低负载顺序执行）

每阶段完成后按以下清单验收：

1. **静态与主题门禁**：`yarn lint-ci`（含 Biome、Prettier、11 主题 / 143 组 WCAG AA 对比度检查、严格 TypeScript、ESLint）。
2. **针对性单元测试**：为 `BUG-01`（`API.get` Bearer 注入与登录时序）、`BUG-02`（报错与开始回合互斥）、`T1/T2` 新组件补充单元/组件测试；本机运行使用低并发参数（如 `--maxWorkers=2`，避免覆盖率风暴）。
3. **构建门禁**：`yarn workspace ott-client run build`（含 CSS 体积预算与预压缩校验）。
4. **五端实机回归 checklist**（`1440×900` / `1280×800` / `768×1024` / `390×844` / `844×390`）：
    - `http://127.0.0.1` 非 HTTPS 登录后刷新与跳房，`/api/notifications` 等 `GET` 接口零 `401`，顶栏与 WS 身份一致。
    - 播放报错与 `start-round` 互斥无叠字；手机聊天抽屉展开时 Toast 不挡输入框。
    - 登录弹窗、偏好设置下拉框、`/rooms` 搜索框、弹幕设置底部、邮箱修改弹窗均无排版缺陷。
    - 手机横屏连续 3 条通知不遮挡右上 1/4 画面；触控端核心操作热区 `≥ 40px`。
    - 补拍并核验永久房侧栏成员资料卡、便签提交与永久房自然播完后的谢幕卡（`post-watch-notes` 可见且可跳转）。
    - 全流程 `0 pageerror`、`0` 横向溢出、`0` 弹层越界裁切。
