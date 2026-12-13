# 2026-12-13 项目审查与续接记录

> 归档记录：本文记录 2026-12-13 审查阶段的问题与基线证据。文中待查假设（Rust 采集器、Grafana 聚合）、边缘 1101 异常、全套测试复核及全部 UX P1（5 项）/ P2（15 项）问题均已修复并随 **v1.5.4** 发布（详见[版本记录](../version-notes.zh-CN.md)）。当前机制见[播放同步](../playback-sync.zh-CN.md)。

## 先读这里

起点为 `main` 的 `4bf373662fbb63d6f41979f94384ab321375934e`。初始工作区干净，共 1,029 个 Git 跟踪文件。
本轮沿播放、建房、持久化、构建和边缘版的数据流审查，未逐行覆盖所有文件。改动保存在工作区，未提交、推送或部署，未变更版本号。
继续前先看 `git status --short` 和 `git diff --stat`。新文件不会出现在普通的 `git diff` 中，尤其要保留：

- [语言加载测试](../../client/tests/unit/language-loading.spec.ts)
- [建房并发测试](../../client/tests/unit/roomcreator.spec.ts)
- [房间增量同步测试](../../server/tests/unit/room-sync.spec.ts)
- 本文及文档索引中的链接

本轮另补做了桌面与手机 UX 实测，结果见「用户体验实测」；该节只记录问题，未修改对应代码。

## 已落地的改动

| 范围       | 复现与处理                                                                                                                                                                                            | 主要证据                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 多人换片   | 原先后续检查把所有人的身份与首位观众比较，第二位即使已出画也可能无法回执。现在按本人、轮次、片源和播放器核对，后台退出本轮后不重复回执。等待界面显示服务器确认的就绪人数。                            | [客户端状态机](../../client/src/util/playback-preparation.ts)、[组件测试](../../client/tests/unit/RoomFirstViewer.component.spec.ts)             |
| 短片与片尾 | 已缓冲到片尾仍可能达不到固定秒数。直接播放默认 3 秒，HLS/DASH 默认 6 秒，均受有效片长和裁剪终点剩余时间限制。停回目标位置后复查缓冲。                                                                 | [共享规则](../../common/constants.ts)、[客户端测试](../../client/tests/unit/playback-preparation.spec.ts)                                        |
| 定时起播   | 服务端用单调时钟计等待和提前量，协议仍交换毫秒时间戳。单人立即开始。多人均有 RTT 样本时按最慢者估算，缺样本沿用 1 秒。唯一就绪者退出或所有人失去播放权限时撤销相应安排。                              | [调度器](../../server/room-preparation.ts)、[53 项测试所在文件](../../server/tests/unit/playback-preparation.spec.ts)                            |
| 房间同步   | 只读需要广播的字段，纯内部状态变动不再发空消息。临时房间跳过永久队列快照。首个修改触发 50 毫秒合并窗口，连续修改不再无限延后。Redis 写入最长合并 5 秒，失败后下次房间更新重新排队。                   | [Room](../../server/room.ts)、[增量同步回归](../../server/tests/unit/room-sync.spec.ts)                                                          |
| 边缘预览版 | 继续采用单人负责准备的模型。后台或失败回执不能直接开播，依次交接，候选耗尽时暂停。直播跳过点播准备和片尾闹钟。显式跳转带序号和采样时间。减少无变化的写入。                                            | [状态机](../../packages/ott-edge/src/room-state.ts)、[Miniflare 测试](../../packages/ott-edge/tests/edge.test.mjs)                               |
| 入口和弱网 | 去掉全量依赖强制合包，使用 Vue 运行时构建，按需加载登录、建房表单和自定义媒体清单校验器。语言切换只应用最后一次选择。缓存打开或读取失败时回源。双击建房只发送一次，取消后旧请求的结果不能接管新请求。 | [Vite 配置](../../client/vite.config.js)、[应用入口](../../client/src/App.vue)、[缓存测试](../../client/tests/unit/service-worker-cache.spec.ts) |

建房取消只让本机忽略旧结果。请求如果已到达后端，仍可能创建成功。边缘版未改成主站的多人调度模型。

## 构建实测

Windows、Node.js 22.19.0、Yarn 4.1.0。以 Vite 生产模式、一个 Sass 工作线程测量。取 `index.html`、
`src/locales/zh-CN.ts`、`src/views/Home.vue` 及其静态依赖并集，再加入 `src/views/Room.vue`。
逐文件 gzip 后求和，单位为字节。右栏是拆包后阶段快照，后续语言加载等改动需重新构建。

| 依赖范围           | 基线 gzip | 拆包后 gzip |      减少 |
| ------------------ | --------: | ----------: | --------: |
| 中文首页 JS        |   369,033 |     270,936 |     26.6% |
| 中文首页 CSS       |    31,916 |      23,240 |     27.2% |
| 首页至房间累计 JS  |   461,749 |     398,593 |     13.7% |
| 首页至房间累计 CSS |    39,913 |      41,814 | 增加 4.8% |

首页 JS 文件数 10 → 4，首页至房间累计 JS 文件数 12 → 14。体积改善不能直接推断首屏耗时、弱网延迟或播放成功率。
[构建检查](../../client/scripts/check-bundle-css.mjs)按清单去重，校验原始和压缩后体积、必要组件样式及禁用样式，不再依赖固定的 vendor 文件名。

## 用户体验实测（未修改代码）

本地 `wrangler dev` 启动 edge worker，用 Playwright + Chrome 走查；桌面 1440×900，手机 iPhone 13 390×664（DPR 3、触摸），语言 zh-CN，另跑 axe-core。覆盖首页、浏览、建房、加片、播放、队列、聊天、房间设置、登录/注册、404、断线、全屏、主题与语言。以下只记录问题，未修改对应代码；P1/P2 是体验优先级，不是发布阻断级别。

本地 client 未带 `OTT_EDGE_PREVIEW=true` 构建，edge 服务端又禁用账号、密码和 YouTube，因此账号、永久房、YouTube 搜索、Emby、语音只做源码审查，未实测。截图中的“已发布新版本”横幅是本地 `GIT_COMMIT` 与 edge 版本号不一致的产物，不是线上问题。本地 `dist` 构建于 11:58；`App.vue` 12:05 的登录/建房表单懒加载未进入该构建，相关结论按 `LogInForm.vue` 与弹窗结构复核。

### P1：先修

| 问题                           | 复现与证据                                                                                                                                                                                                                                                                                                                                          | 建议                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 空房间点进度条抛异常           | 空房点进度条，控制台出现 `TypeError: Cannot read properties of undefined (reading 'disabled')`（`dragStartOnProcess`）。播放、快进、音量等控件均可用，但无片源时没有效果。见 [VideoProgressSlider.vue](../../client/src/components/controls/VideoProgressSlider.vue)、[VideoControls.vue](../../client/src/components/controls/VideoControls.vue)。 | 无 `currentSource` 时禁用整条控制栏（保留设置/全屏/聊天）；滑块加 `max > 0` 保护。 |
| 加片后不回到播放器             | 点预览“+”后 active tab 仍为“添加”，`scrollY` 不变；手机端播放器在视口外，只看到 toast 和仍然填着的输入框。见 [AddPreview.vue](../../client/src/components/AddPreview.vue)、[Room.vue](../../client/src/views/Room.vue)。                                                                                                                            | 添加成功后切到队列 tab、滚动到播放器、清空输入。                                   |
| 手机聊天浮层过小               | iPhone 13 实测 226×142；`Room.vue:1252-1253` 的 250px 宽、70% 高，在 240px 高的播放器内被压到 142px，半透明盖在画面上。                                                                                                                                                                                                                             | 手机端改底部抽屉/全宽面板，不透明背景，高度至少 45–50vh。                          |
| 登录/注册手机弹窗              | [App.vue](../../client/src/App.vue) 的 dialog 没有可见关闭按钮；[LogInForm.vue](../../client/src/components/LogInForm.vue) 的 `v-divider vertical` 在手机上留下约 150px 空白，登录按钮贴底、注册按钮在首屏外。Discord 按钮 `#7289DA` + 白字实测 3.33:1。                                                                                            | 加关闭按钮；手机端 `fullscreen` 或压缩间距；竖线改横线；Discord 底色加深。         |
| 房间设置自动保存与保存按钮并存 | [RoomSettingsForm.vue](../../client/src/components/RoomSettingsForm.vue) 的 `watchDebounced` 在改标题 1 秒后自动 PATCH 并弹“设置已应用”，同时还有“保存”按钮，按钮随即变灰；还会出现“房间发生了一个操作”。                                                                                                                                           | 二选一；推荐显式保存。同时抑制自己操作产生的房间事件通知。                         |

### P2：批量修

**手机布局**

- 分享卡排在标签栏前：iPhone 13 上标签栏 y=669、视口 664，正好被推到首屏下方；空房提示“点击下方的添加”，但“添加”不在首屏。见 [Room.vue](../../client/src/views/Room.vue) 的 `under-video-grid` 媒体查询。
- 长房间标题没有截断：390px 下实测 8 行，把播放器推得很远。见 [Room.vue](../../client/src/views/Room.vue) 的 `.room-title`；建议 `line-clamp: 2` + 小屏字号。
- 房间列表卡片在手机上一屏一张（16:9 全宽缩略图），标题也没有 clamp。见 [RoomList.vue](../../client/src/views/RoomList.vue)；建议手机改横向卡片或缩小缩略图。
- 竖屏全屏控制栏折成三行；只在无方向锁的浏览器复现，未在真机验证。

**反馈与文案**

- 自己的操作会同时出现“访客添加了一个视频”（20 秒）和“视频已添加”两个 toast；手机端三条叠起来会盖住标签栏。见 [events.ts](../../client/src/stores/events.ts) 与 [AddPreview.vue](../../client/src/components/AddPreview.vue)。
- 无效 URL 的错误文案是输入框占位符“输入视频网址添加到队列”，不是错误原因。见 [AddPreview.vue](../../client/src/components/AddPreview.vue) 的 `requestAddPreviewExplicit`。
- 复制邀请链接失败时只 `console.error`，界面无反馈。见 [copy-from-textbox.ts](../../client/src/components/composables/copy-from-textbox.ts)。
- 登录、注册、账户和加入房间的密码框都没有显示切换。

**可访问性与分享**

- axe 报出的明确 ARIA 错误：[RoomSettingsForm.vue](../../client/src/components/RoomSettingsForm.vue) 的 `role="submit"` 无效；应去掉或改 `type="submit"`。
- 标签名不一致：[UserList.vue](../../client/src/components/UserList.vue) 的“改名”按钮 aria-label 不含可见文字；[Room.vue](../../client/src/views/Room.vue) 队列 tab 的可见“待播 0”不在 aria-label 里。
- 对比度：Discord `#7289DA` 3.33:1；[RoomSettingsForm.vue](../../client/src/components/RoomSettingsForm.vue) 的 `#2196f3` 约 3.1:1。
- 分享预览无图：[index.html](../../client/index.html) 没有 `og:image`。
- iOS 独立 PWA 安全区：[index.html](../../client/index.html) 缺 `viewport-fit=cover`，现有 `env(safe-area-inset-*)` 不生效；manifest 的 `theme_color` 还是 `#100d0a`，与页面 `#04191c` 不一致。
- 断线/房间不存在页的 footer 跑到消息上方，视觉上像页头。见 [Room.vue](../../client/src/views/Room.vue)。
- edge 建房把 `title` 写成 `name`（[packages/ott-edge/src/index.ts](../../packages/ott-edge/src/index.ts)），快速房显示 `room-uuid` 而不是“临时房间”；房间列表和页面标题都受影响。

### 已确认良好

- 跳过链接、focus-visible、减少动效、主题对比度脚本（10 个主题 / 130 对）全部通过。
- 加入播放 gate、播放错误覆盖层、断线重连、队列撤销、权限提示、聊天输入法不误发、手机精简控件。
- axe 只报出少量问题；除 `role="submit"` 和标签名不一致外，没有发现新的明确 ARIA 错误。

### 发布面观察

已发布地址 `https://ott-edge-preview.a1157143860.workers.dev` 的首页与 `/api/status/version` 均返回 500（`error code: 1101`），最后部署时间为 2026-09-10。若该地址仍作为入口，这是当前最大的 UX 问题，需要重新部署并检查 D1/DO 迁移；它与本轮工作区改动没有直接关系。

### 未覆盖

真机 iOS Safari / Android Chrome、屏幕阅读器、弱网、真实双人房、主服务器账号/永久房/YouTube/Emby/语音。本地 Chrome headless 的 390×664 不能替代真机；键盘弹出、刘海安全区、iOS 全屏旋转需真机复核。

## 验证状态与下一步

1. **已验证，高置信度**。服务端定向 6 文件、110 项通过，覆盖准备、房间增量同步、持久化、更新隔离、消息与缓冲门控。此前新增的 10 项中有 9 项复现问题。重跑命令见下方。
2. **客户端需复核**。第一轮全量 1,367 项通过、24 项跳过，两个 Vitest 子进程内存不足退出，整轮失败。已启动低内存重跑。日志位于忽略目录 `verification/review-4bf3736/` 中的 `client-tests.log` 和 `client-unit-2.log`，不可只按通过数判定整轮成功。
3. **边缘版需复核**。本地 Miniflare 定向 6 项通过，此后调整了离开交接逻辑，须重新跑完整套件。仅使用 dry-run，不执行云端部署。
4. **尚未验收**。全仓 lint、类型检查、完整生产构建、完整服务端与公共包测试、Grafana、Rust、浏览器双人实测和真机网络测试。已有 `server/db/test.sqlite` 和 `development.sqlite`，执行数据库测试时先使用隔离副本，避免覆盖用户数据。没有验证真实 PostgreSQL、Redis、Cloudflare 生产实例。
5. **待查假设，中置信度**。Rust 采集器依次请求各节点且请求失败会提前返回。需用本地慢节点和故障节点验证是否丢失健康节点结果。另查省略采集周期时的默认值、断流后的任务退出及 Grafana 合并大批房间时的开销。上述模块本轮仅阅读，尚未修改。
6. **UX 实测，未修改**。P1 5 项、P2 15 项，证据见上节。空房滑块异常和加片后不回播放器影响核心循环，建议优先；其余按手机布局、反馈文案、可访问性分批。

```powershell
$env:NODE_ENV = 'test'
$env:DB_MODE = 'sqlite'
$env:VITEST_MAX_WORKERS = '1'
yarn workspace ott-server exec vitest run --maxWorkers=1 tests/unit/room-sync.spec.ts tests/unit/playback-preparation.spec.ts tests/unit/room-access-persistence.spec.ts tests/unit/room-update-isolation.spec.ts tests/unit/ws-messages.spec.ts tests/unit/buffer-gate.spec.ts
yarn workspace ott-client exec vitest run --coverage --maxWorkers=1
yarn workspace ott-edge test
git diff --check
```

UX 修复后至少重跑桌面与 iPhone 13 两条路径：空房点进度条、加片后回播放器、手机聊天、登录弹窗、房间设置保存；并在真机复核键盘、安全区与全屏旋转。

## 资料与结论边界

- [W3C，High Resolution Time，Monotonic Clock](https://www.w3.org/TR/hr-time-3/#sec-monotonic-clock) 与 [MDN，High precision timing](https://developer.mozilla.org/en-US/docs/Web/API/Performance_API/High_precision_timing) 支持用单调时钟测量经过时间。跨设备时间仍须单独校准。
- [WHATWG，HTML 媒体元素](https://html.spec.whatwg.org/multipage/media.html#dom-media-buffered) 与 [MDN，媒体缓冲区间](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Audio_and_video_delivery/buffering_seeking_time_ranges) 说明如何读取缓冲区。3/6 秒、8/20 秒以及 350–1,000 毫秒均为本项目参数，实际最优值未知。
- [Vue，Code Splitting](https://vuejs.org/guide/best-practices/performance.html#code-splitting) 与 [Vite，Backend Integration](https://vite.dev/guide/backend-integration.html) 用于核对分包与清单依赖关系。百分比只来自本地构建。
- [W3C，Service Workers，respondWith](https://www.w3.org/TR/service-workers/#fetch-event-respondwith) 与 [MDN，CacheStorage](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage) 用于核对缓存不可用时的处理。回源仍要求设备能访问网络。
- [WCAG 2.2，Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、[Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)、[Name, Role, Value](https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html) 用于判定 3.33:1、3.1:1 与 `role="submit"`。
- [axe-core](https://github.com/dequelabs/axe-core) 只覆盖可自动检测的一部分；本地 Chrome 结果不能替代真机与屏幕阅读器。
