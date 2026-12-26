# AI 工作手册（opentogethertube-next）

**架构边界与模块化（v1.5.10）** `scripts/tests/module-boundaries.test.mjs`（随 `yarn test` / `yarn test:tooling` 执行）自动阻止 `client`/`server`/`common` 出现静态循环依赖及 `common` 反向依赖应用层。服务端房间状态投影、权限策略、撤销匹配、请求表、队列准入与公开片源脱敏已拆到 `server/room-{projection,permissions,undo,requests}.ts`、`queue-admission.ts`、`public-video-source.ts`；客户端播放器写入收敛到 `player-state-writer.ts` 与 `useCaptions()`/`usePlaybackRate()` 的上报/指令分离接口；`Room.vue` 拆出 `RoomHeader.vue`、`RoomSidebar.vue` 及 `room-{sidebar,invite,commands}.ts`、`portrait-chat-viewport.ts`；超分 GPU 生命周期抽离至框架无关的 `client/src/util/upscale/lifecycle.ts`。

**小版本推送前审查** 每个小版本合并本批改动后，在推送前请 Pi Agent 集中审查一次。比较本批起点与待推送提交（例如 `git diff origin/main..HEAD`），只提供本次变更，排除私有文件、密钥和本地配置。用只读方式审查，核实并处理有效发现，复测通过后再推送。日常单次编辑和中间提交可一起送审。

**共看分支预览十三** 弹幕开启后视频也不流畅时，先做[覆盖层对照](archive/windows-preview13.zh-CN.md)。`DanmakuLayer.vue` 按完整画面排道，`canvas-size.ts` 只裁剪显示画布，不改排道高度。字形缓存跟随画面 DPR，不跟随显示画布换档。固定弹幕仍要推进引擎以处理过期和新条目。复测要看视频丢帧、页面帧率和实际文字位移，尤其要测分批涌入，不能只测固定条数。

**共看分支预览十二** 滚动弹幕看 `DanmakuLayer.vue`、`util/danmaku/clock.ts` 和[逐帧对照](archive/windows-preview12.zh-CN.md)。不要从片源帧率推定 `currentTime` 的更新频率。改动后检查缓存位图 `drawImage` 的小数横坐标，不能只测 `strokeText` 或数绘制次数。房间跳转时 `pause` 可能已读到目标时间；定位中等待 `seeked` 再重排。

**共看分支预览十一** 先看 [Windows 交接清单](archive/windows-handoff.zh-CN.md) 和[本机验收记录](archive/windows-preview11.zh-CN.md)。`server/room.ts` 的 `notesLock` 保护单房间便签变更与快照；`note-submission.ts` 只根据对应广播清草稿，`submissionId` 不持久化、不去重。首页和「我的房间」共用 `recent-rooms.ts`，不额外请求房间内容。日历提示使用 `screening-clock.ts` 的共享定时器，不要用播放帧回调计时。

**播放器维护** `jassub-subtitles.ts` 按下载、就绪与补绘分别计时。升级 JASSUB 时检查 `destroy()` 是否仍等待 `ready` 和工作线程应答，确认 `_worker` 兜底只影响废弃实例。`webgl-context.ts` 记录真正取得的上下文，卸载时不要直接调 `getContext()`。WebGL 驱动需在成功绘制后更新增强尺寸，尤其要测暂停时缩放和原地换档。

**共看分支预览十** Windows 拉取、迁移与实机检查见[交接清单](archive/windows-handoff.zh-CN.md)。外挂 ASS / SSA 的入口为 `jassub-subtitles.ts`，`ass-dialogue.ts` 只转换可完整表示的普通对白。区分本机偏好 `simpleCaptions`、本轨能力 `canSimplifyAss` 与实际显示方式 `assPresentation`。改动后核对慢启动、轻量切回原版、浏览器拒绝临时轨和离开时释放资源。菜单由 `SubtitleMenuPanel.vue` 共用。

**共看分支预览八** 全屏容器的 class 由 Vue 重绘，`player-fullscreen.ts` 的 `rotated` 要绑定到 `Room.vue`。网页内旋转时，进度条、滑动和亮度音量共用 `player-coordinates.ts`。Vuetify 的弹窗和菜单会重置默认值，内部选择列表用 `usePlayerMenuProps()`。要实点到二级选项，并在退出全屏后复查。只检查 DOM 存在会漏掉画面背后和视口外的菜单。

**共看分支预览三** 首页入口与邀请生成共同使用 `client/src/util/room-invite.ts`。同源媒体按文件后缀识别，邀请以首次完整同步后的房间名为准。调整房间路由或短链接时同步检查 `router.ts`、`ShareInvite.vue` 和 `Home.vue`。首屏插画分两种尺寸，横屏测试包含 568 × 320 与 844 × 390。公开房间列表的搜索与「无需密码」筛选走 `/api/room/list` 的 `q`/`open=1` 参数，服务端合并在线房与永久房后分页；`q` 按名称、标题和描述大小写不敏感匹配，最长 64 字符。`RoomList.vue` 负责 250 毫秒防抖、重置分页和丢弃过期响应；「正在播放」与排序仍只作用于已加载结果。

**共看分支预览二** 先跑 `yarn db:migrate` 更新 `RoomNotes.moment`。共同进度和下次时间沿用便签权限及广播。服务端按房间、服务与视频 ID 派生 `bookmarkSource`，换片和保留房间时随 `sync` 更新。队列快照会改写 `startAt`，不能用它标识片源。客户端 `SharedPlayback.vue` 收到便签广播再清空提交内容，`room-moments.ts` 选择同片最新标记与最近的未来约定。回归用例见 `notes.spec.ts`、`room-sync.spec.ts`、`SharedPlayback.component.spec.ts`、`RoomNotes.component.spec.ts`、`recent-rooms.spec.ts`。使用与隐私边界见[播放器说明](player-interactions.zh-CN.md)。

> 2026-12-14 发布说明：`v1.5.7` 包含 PostgreSQL 索引迁移；升级与回退见 [版本记录](version-notes.zh-CN.md)。
> 下文历史快照并非线上状态。核对 Git 标签、镜像 revision 和 `/api/status/version`，不要以目录中的 `SOURCE_COMMIT` 代替运行版本。

给在本仓库工作的 AI 代理的速查手册：**改哪里、怎么跑、有哪些坑**。目标是让新会话不必重新
调查代码结构。人类可读的完整架构说明见 [architecture.zh-CN.md](./architecture.zh-CN.md)。

**版本快照**：`v1.7.0` 的实现（其他并行修复与审查持续合并）。发布身份以 Git 标签与
镜像 revision 为准。[本轮审查](archive/project-review-2026-11-17.zh-CN.md)记录已修、剩余事项和实际验证范围。
**维护规则**：发版或大改后更新本文件（§9 有核查命令）；过期信息比没有信息更糟。

---

## 1. 一分钟速览

- **是什么**：实时视频同步观看（"一起看"）服务的简体中文分支，基线是上游
  [OpenTogetherTube](https://github.com/dyc3/opentogethertube) `v0.15.0`（见 `docs/upstream.md`）。
  免注册开房；当前工作重心是**同步边界情况**与**浏览器内画质增强（Anime4K/FSR）**。
- **形态**：Yarn 4 monorepo（`client`/`server`/`common`/`packages/*`）+ Cargo workspace（`crates/*`）。
- **技术栈**：Vue 3 + **Pinia** + Tailwind CSS v4 + Reka UI；Express + **原生 `ws`（不是 socket.io）** +
  Sequelize（PG/SQLite）+ Redis；Rust `ott-native` 原生探测/解析/分享卡/Argon2（默认加载）、可选单容器 Rust 混合网关
  （`OTT_RUST_GATEWAY` 默认关）、独立多实例 balancer/collector 与 `ott-engine` 全量切换未启用；Cloudflare Worker 预览版（能力子集）。
- **Git 事实**：`origin` = `https://github.com/g1157/opentogethertube-cn.git`；`origin/main` 是主干和发布线。
  `feat/upscale-quality` 已合并进 main，旧实验提交保存在
  `archive/upscale-webgpu-frame-check`。其他 worktree 的本地 main 可能是陈旧指针，操作前核对
  `git status -sb`、`git rev-parse HEAD origin/main` 和 `git worktree list`，不要把某个 worktree 的情况当成全局事实。
- **语言**：文档、审查记录、版本记录以中文为主；UI 文案 `en.ts` 与 `zh-CN.ts` 必须成对更新。
- **版本号注意**：`package.json`/`Cargo.toml` 里写的是 `0.14.1`（上游遗留），**发布身份是 git 标签与镜像标签**
  （当前最新标签 `v1.7.0`），不要去"修正"这些版本号。

---

## 2. 命令速查

环境：Node 22–26（`engines: >=22 <27`，CI 跑 22/24/26，推荐 24）；Yarn 固定 4.1.0（走 `corepack`）。

| 目的                                                         | 命令                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装依赖                                                     | `corepack enable && yarn install --immutable`                                                                                                                                                                                                                                                                   |
| 本地开发（后端 3000 + 前端 8080，Vite 代理 `/api`、含 WS）   | `yarn dev`（Windows：`yarn dev-windows`）                                                                                                                                                                                                                                                                       |
| 构建全部                                                     | `yarn build`；单包 `yarn workspace ott-{server,client,common} build`                                                                                                                                                                                                                                            |
| Lint（CI 等价，改完代码必跑）                                | `yarn lint-ci`（= `biome ci` + `prettier --check "**/*.vue"` + 各 workspace `lint-ci`）                                                                                                                                                                                                                         |
| Lint（自动修复）                                             | `yarn lint`                                                                                                                                                                                                                                                                                                     |
| 全部测试                                                     | `NODE_ENV=test yarn test`（各 workspace 依次跑；服务端需要测试环境）                                                                                                                                                                                                                                            |
| 服务端测试                                                   | `NODE_ENV=test yarn workspace ott-server test`（**必须带 NODE_ENV=test**，否则 session_secret 为空）                                                                                                                                                                                                            |
| 单个服务端用例                                               | `NODE_ENV=test yarn workspace ott-server exec vitest run tests/unit/room.spec.ts`                                                                                                                                                                                                                               |
| 客户端测试                                                   | `yarn workspace ott-client test`（脚本自带 `NODE_ENV=test`）；单例 `yarn workspace ott-client exec vitest run tests/unit/foo.spec.ts`                                                                                                                                                                           |
| 组件测试                                                     | `yarn test:component`（= 客户端 `test:component`）                                                                                                                                                                                                                                                              |
| common 测试                                                  | `yarn workspace ott-common test`                                                                                                                                                                                                                                                                                |
| Playwright E2E（需先起本地服务或指定 `E2E_BASE_URL`）        | `yarn test:e2e` / `yarn test:e2e:ui`                                                                                                                                                                                                                                                                            |
| 数据库迁移                                                   | `yarn db:migrate`（= `yarn workspace ott-server run sequelize db:migrate`）                                                                                                                                                                                                                                     |
| 测试库迁移                                                   | `NODE_ENV=test yarn workspace ott-server run sequelize db:migrate`                                                                                                                                                                                                                                              |
| 回退一个迁移                                                 | `yarn db:migrate:undo`                                                                                                                                                                                                                                                                                          |
| typeshare 生成（改过 `crates/ott-balancer-protocol` 后必跑） | `./scripts/codegen.sh`（会重写 `server/generated.ts`；CI 用 `git diff --exit-code` 校验漂移；本机 `typeshare` 在 `~/.cargo/bin/typeshare`）                                                                                                                                                                     |
| Rust 检查（CI 等价）                                         | `cargo fmt --all -- --check`；`cargo clippy --workspace --no-deps --all-features --all-targets -- -D warnings -W clippy::uninlined_format_args`；`RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --all-features`；`cargo test --workspace --exclude harness --exclude harness-tests --all-features` |
| 构建原生 addon（开发）                                       | `yarn build:native`（构建 `ott-native` 并复制到 `server/native/ott-native.node`，已 gitignored）                                                                                                                                                                                                                |
| 启动 balancer（开发）                                        | `cp env/balancer.example.toml env/balancer.toml && cargo run -p ott-balancer-bin -- --config-path env/balancer.toml`（`--validate` 校验配置）                                                                                                                                                                   |
| Cloudflare 预览版测试/部署                                   | `yarn workspace ott-edge test`；`yarn workspace ott-edge deploy:preview`（流程见 `docs/deployment-cloudflare.zh-CN.md`）                                                                                                                                                                                        |
| 负载测试                                                     | `k6 run tests/load/<script>.js`（部分脚本需手动准备房间）                                                                                                                                                                                                                                                       |

---

## 3. 仓库地图

```text
client/src/
  main.ts App.vue store.ts（Pinia 实例与 store 导出） router.ts i18n.ts common-http.ts
  plugins/        connection（WS 连接服务）、ui（Tailwind v4 + Reka UI 组件注册）、sfx
  stores/         app blocks events inbox misc notes room settings toast users（Pinia defineStore）
  views/          Room.vue（房间布局与舞台装配壳）、Home/RoomList/Account/…
  util/           playback-sync / playback-preparation / media-recovery / media-seek /
                  connection-latency / roomapi / player-* / client-update / voice / upscale/{lifecycle,...}
  components/     players/*（含 NativeVideoShell、薄封装 UpscaleLayer）、controls/*、
                  RoomHeader / RoomSidebar / Chat / VideoQueue / RoomNotes / PlayerStatsPanel / EmbyBrowser…
                  composables/{room-server-bridge,room-playback-controller,room-voice-display,room-shortcuts,
                  room-sidebar,room-invite,room-commands,portrait-chat-viewport,player-state-writer,
                  native-video-player,jassub-subtitles,media-player}.ts
  locales/        en.ts zh-CN.ts de/es/fr/pirate/pt-br/ru（按需加载，非中英普遍缺键）
client/tests/unit/  172 个 *.spec.ts（含组件用例）

server/
  app.ts          入口（无 index.ts）：启动顺序/优雅停机见架构文档 §4.1
  api.ts api/     REST 路由（status/playback/auth/data/user/room/announce/dev）
  auth/           路由 + tokens.ts（Redis 会话 token）
  clientmanager.ts client.ts websockets.ts ws-schemas.ts   WS 层与房间路由
  room.ts room-{buffer-gate,preparation,sponsorblock,projection,permissions,undo,requests}.ts
  queue-admission.ts public-video-source.ts roommanager.ts   房间状态机、投影/权限/准入协作者与规范注册表
  usermanager.ts rate-limit.ts admin.ts   用户/限流/API key
  infoextractor.ts serviceadapter.ts services/* ffprobe.ts sponsorblock.ts native-bridge.ts   媒体管线
  share-card.ts   分享卡 SVG/PNG（Rust resvg 优先）
  storage.ts storage/*  models/*  migrations/（45 个）   持久化（PG/SQLite）
  redisclient.ts ott-config.ts metrics.ts logger.ts exceptions.ts voice*.ts balancer.ts
  tests/unit/     117 个 *.spec.ts + 1 个 *.spec-d.ts（fixtures/、redis mock）
  config/config.mjs + .sequelizerc    Sequelize CLI 配置

common/           共享 TS：models/messages.ts（协议）、permissions.ts（30 权限位）、
                  exceptions.ts、timestamp.ts、constants.ts、nicknames.ts、result.ts…
crates/           15 个 crate：ott-native、ott-media-core、ott-net-guard、ott-share-card、ott-danmaku-wasm、
                  ott-transcoder、ott-balancer(-bin/-protocol)、ott-collector、ott-common、ott-engine、
                  ott-protocol、harness(-tests)
packages/         ott-edge（Cloudflare 预览版）
deploy/           init.sh、next-compose.yml、next.Dockerfile、docker-entrypoint.sh、next-backup.sh、transcoder/；
                  其余为上游 Fly/Ansible 遗留
docker/           本地开发 compose（含 with-balancer 变体）
env/              example.toml、balancer.example.toml 等模板；真实 *.toml 全部 gitignored
scripts/          codegen.sh、anime4k-glsl-to-webgl2.{mjs,sh}、set-version.sh
tests/            e2e/（Playwright 4 spec）、load/（k6 7 脚本）、assets/
docs/             中文专题文档（见 §10）；ai-handbook 与 architecture 是本套
```

---

## 4. 子系统速查卡

### 4.1 服务端（`server/`）

- **入口**：`app.ts` 的 `main()`；配置先加载（`ott-config.ts`），随后 Redis/限流器初始化，再按
  中间件顺序装配（细节见架构文档 §4.1）；优雅停机 = 踢客户端 → 1s → 卸载房间 flush → 退出。
- **请求路径**：REST → `api/*.ts` → `room.processUnauthorizedRequest()`；WS → `clientmanager`
  校验（Zod + 白名单）→ 同一个房间入口。开启 `OTT_RUST_GATEWAY` 时公网先经 `ott-balancer-bin`，再代理到 Node。
- **原生扩展**：`server/native-bridge.ts` 加载 `server/native/ott-native.node`；直链探测优先 10s Rust Range
  与 CORS/Referer 诊断，失败降级 ffprobe 策略；HLS/DASH 解析、弹幕 SoA、CORS/防盗链探测、分享卡 PNG 与
  Argon2id 都优先走原生实现，addon 缺失时由 JS 降级接管（`OTT_DISABLE_NATIVE=1` 可强制关闭）。
- **关键常量**（改动前先知道）：
    - 房间广播 debounce **50ms**（`room.ts` `throttledSync`）；`sync()` 有 Mutex。
    - Redis 快照 debounce **5s**（`saveStateToRedisDebounced`，TTL `room.expire_after`=7200s）。
    - tick **1s**（`roommanager.runUpdate`）：每房单飞、最多 8 项并发、每房最多一项排队；周期调度不等全部房间。
      房间 `unload_after`=300s；8 项永久挂起仍会耗尽槽位。指标 duration 是单房执行时间，skipped 是繁忙房间跳过数。
    - WS：`maxPayload` 256KB；auth 超时 10s；心跳扫描 10s；令牌桶 40 突发/10 每秒（聊天 5/0.5）。
    - 延迟探测 pong 服务端限 1 次/秒/连接。
    - 全局限流 1000 点/小时/IP（封 120s）；各端点扣点见架构文档 §6.4。队列上限 `room.max_queue_items`（默认 200，1–1000）与导入行数 `room.max_queue_import_lines`（默认 200，≤队列上限）由 `/api/status` 公开；REST/WS 单请求批量上限 50。
    - token：512 字节随机 base64（约 684 字符），游客 14 天 / 登录 240 天，登录类操作轮换。
- **四种状态投影**（`RoomState` / `Syncable` / `Storable` / `Persistable`）与 `*Props` 列表在 `server/room-projection.ts`（`server/room.ts` 重导出类型）：
  **加字段必须同步加到对应列表**，否则不广播/不落盘（架构文档 §5.2）。
- **房间请求**：`RoomRequestType` → 权限名映射在 `server/room-requests.ts`；角色与设置写权限策略在 `server/room-permissions.ts`；客户端可发起的类型白名单在
  `clientmanager.ts`。
- **聊天历史、禁言与房主转移**：见 [聊天历史、禁言与房主转移](room-chat-and-ownership.zh-CN.md)。聊天历史只存内存并按 `room.chat_history_size` 截断；禁言按登录身份或游客 token 哈希在内存生效；房主转移 60 秒过期，接受后旧房主降级为 `RegisteredUser`。
- **房间密码**（可选，房主设定）：`server/room-password.ts`（argon2 哈希 + Redis 通行证，24h）。
  校验点：WS join（踢 `ROOM_PASSWORD_REQUIRED=4006`，在 full sync 之前）与 REST `getRoomChecked()`（401）；
  `PATCH/POST /api/room/:name/password` 负责设置/校验；hash 只存 Postgres `Rooms.passwordHash`，
  **绝不进 Redis 快照与 sync**（只同步布尔 `hasPassword`）。细节见 `docs/room-password.zh-CN.md`。
- **测试**：`server/tests/unit/**`；Redis mock helper 在 `tests/unit/redisV4Mock.ts`。
- **本轮生命周期修复**：同名建房 / 装载 / 卸载按小写名字加 Mutex；loadEpoch 成功后才发布房间；
  token 校验先于缓存成员身份；grants 与 permissionsRevision 同一落盘 checkpoint；
  SponsorBlock 请求脱离 tick、单飞并绑定片源；早到的 status 等待加入完成，断开后停止旧命令。
  语音预算判断与座位保留同步执行，relay 选择单飞且绑定本次参与者 Set。

### 4.2 客户端（`client/`）

- **入口**：`main.ts` 装 Pinia/router/i18n/Vuetify/connection/sfx；生产另装版本更新检查
  （`util/client-update.ts`，120s 轮询 `/api/status/version`）。
- **状态**：全部 Pinia（stores 见 §3）；设置持久化 `localStorage["settings"]`，`update` 持久、
  `updateTransient` 仅本次会话（自动降档在用）。
- **连接**（`plugins/connection.ts`）：重连是**线性退避** `min(30s, (1s+2s×次数))×(0.5–1.5)`，不是指数；
  `connected` 在**收到第一条 `sync`** 后才为 true；`send()` 在未 connected 时抛错；服务端关闭码 ≥4000
  为踢出。`visibilitychange`（回到前台）与 `online` 时，若已知断线（`issue` 非空）且未连接则立即重连，
  首次连接在途时不动；断线横幅（`RoomConnectionNotice`）有 **10 秒宽限**，短暂掉线不提示，只有持续
  失败才显示。
  服务端错误文案走 `util/server-error.ts`：按 `name` 映射到 `errors.*`，**拿不到响应时用
  `errors.network`**（不要再落回泛化的 `errors.unknown`）；新增服务端错误名要同步 en/zh-CN 文案。
- **同步**：`util/playback-sync.ts`（常量与状态机见架构文档 §5.4，**不要凭记忆改数值**）；
  `views/Room.vue` 每 250ms tick 一次；首帧对齐 `playback-preparation.ts`、恢复 `media-recovery.ts`、
  seek `media-seek.ts`、延迟 `connection-latency.ts`（8 样本，`min/2`）。
- **换片就绪（Playback Start v2）**：`server/room.ts` 的 `playbackPreparation` 现在是准备轮次
  （`eligible` / `ready` / `deadlineAt` / `hardDeadlineAt` / `fallback`）；所有 eligible 客户端在
  “首帧 + 缓冲跑道”后上报 ready，多人全体 ready 走 +1 秒定时开始，8 秒未齐则 partial，
  20 秒无人 ready 则 forced。客户端 `playback-preparation.ts` 负责上报与失败/后台标签页回执；
  `playback-sync.ts` 有 8 秒初始冷却、“缓冲不足不硬跳”和 live 源跳过 VOD 硬跳。
  预览六的点播在卡顿后最多保护 12 秒，前向硬跳要检查落点后的余量。`media-buffer.ts` 按当前进度读连续缓存。
  DASH 弱网下还需测零速停表、等待中修改倍速和切片。改阈值时同步更新 [同步说明](playback-sync.zh-CN.md)。
- **直接点播恢复** 见 `util/media-recovery.ts` 的 `tryRefilledFrame`。前台先耗尽又补足、仍卡在同一帧时才尝试原位定位。只在 `DirectPlayer.vue` 启用。回归要覆盖同帧反复就绪、倍速、后台、超时和浏览器拒绝定位。
- **播放器**：接口 `components/composables/media-player.ts`；实现 `components/players/*`；
  分发 `OmniPlayer.vue`；只有 Direct/HLS/DASH 支持速率微调（`supportsRateBend()`）。
- **原生播放器共用逻辑** 见 `NativeVideoShell.vue`。HLS 与 DASH 共用 `stream-captions.ts` 管理片内和外挂选择，点播预算在 `util/hls-buffer.ts`，网络吞吐量只用于自适应选档。
- **字幕** `video-captions.ts` 监听 cue 事件及画中画切换。`jassub-subtitles.ts` 只挂载选中的外挂 WebVTT，管理 ASS 下载、工作线程、静帧补绘和底部对白样式。测关闭、慢切轨、失败后重选、暂停跳转及增强时的横屏遮挡。
- **同片更新** `util/media-access.ts` 中的 `mediaSourceKey` 供缓冲、加载状态和校时共用。换字幕、补标题或时长不会换片。回归需让 `RoomFirstViewer.component.spec.ts` 跨过多次 250 毫秒校时，检查播放、暂停和定位次数，也要覆盖服务端带 `serverTime` 的字幕消息。单看 `loadstart` 会漏掉误跳。
- **画质增强**：`util/upscale/*`（机制和边界见 [video-enhancement](video-enhancement.zh-CN.md)）（档位、渲染器选择、WebGPU 探针、目标池、自动降档、帧节奏判据
  `pacing.ts` 检查媒体时钟、帧率下限、管线丢帧和漏回调，`frame-queue.ts` 限制在途帧）；UI 在
  `components/controls/VideoSettings.vue` 与 `components/players/UpscaleLayer.vue`。
  核显或粗指针设备在开启自动降档时走 WebGPU 轻量 M，关闭时恢复 Mode A。核对 `anime4k.ts` 的画布归属与 `UpscaleLayer.vue` 的尺寸观察，实测需包含 HLS 切档和拖动侧栏。
  生成文件 `anime4k-glsl.ts` / `anime4k-ultra-glsl.ts` **由脚本生成，禁止手改**。
  共用 `video-render-loop.ts`：rVFC 按 mediaTime 去重、暂停 / seek / resize 重绘、后台跳过、fatal 释放；
  WebGPU 首帧等待 4s 可取消，旧 generation 不覆盖新实例；WebGL CNN 闲置 15s 释放中间目标。
  片源能力由 `MediaPlayer.isVideoEnhancementSupported` 提供，Direct CORS 回退响应式禁用菜单，偏好保留。
  `frame-assist.ts` 在持续漏回调时用呈现计数补绘。用编号片对照两条调度路径，测前确认输出尺寸与实际后端。
- **播放诊断** 见 `components/composables/player-stats.ts`。呈现、页面刷新、绘制请求、显卡跳过和媒体丢帧分开统计。按当前缓存段计算可回看和前方时长。改面板尺寸时同步检查 `Room.vue` 的 `--details-clearance`、WebVTT 和 `MediaLoadingNotice.vue`。测横屏要滚到底，检查关闭键、控制栏、每行字幕与 15 秒后的重试键。窄竖屏分别测普通和全屏。
- **i18n**：默认 `zh-CN`、回退 `en`；两者立即加载，其余按需 import；新增文案两边都要加。

### 4.3 共享层（`common/`）

- 协议唯一来源 `models/messages.ts`（服务端→客户端 16 种、客户端→服务端 11 种、房间请求 25 种）；
  客户端消息另有 Zod 校验（`server/ws-schemas.ts`）。
- 权限 `permissions.ts`：30 个权限位、角色继承；`Grants` 始终强制 Owner/Administrator 全权限（两处 `HACK`）。
  默认值里 `manage-queue.remove` 与 5 个 `configure-room` 设置位只给 RegisteredUser 及以上（游客不能改房间/删队列）；
  收紧既有权限靠抬高 `minRole`（装载时 validation 自动剥离），不是回填迁移。
- `timestamp.ts:calculateCurrentPosition` 是全系统唯一的位置外推公式，改同步逻辑从这里对表。
- 导入约定：**服务端引用要带 `.js` 扩展名**，client 不带；`exports` 默认解析原始 TS，生产镜像
  `--conditions=lean` 用 `ts-out/`。

### 4.4 Rust 层（`crates/`）

- **生产形态**：默认由 Node 单进程提供服务；`ott-native.node` 是默认运行路径的一部分（镜像构建时编译并 strip）。
  单容器混合网关由 `OTT_RUST_GATEWAY=true` 开启（默认 `false`，入口脚本 `deploy/docker-entrypoint.sh`）；
  独立多实例 balancer/collector 与 `ott-engine` 完整切换仍未部署，文档不要写成"生产多实例负载均衡"。
- **混合网关布局**：开启时 Node 监听 `127.0.0.1:8081`（`BALANCING_ENABLED=true`、控制端口 3002），
  `ott-balancer-bin` 监听 `:8080` 并拨入 `127.0.0.1:3002`；入口生成 `/tmp/ott-balancer.toml` 并强制端口/绑定，
  任一子进程退出容器退出。`TRUST_PROXY` 在 `.env` 仍填外部层数，入口自动为 Node 加 1。
- **路由与边缘**：`/api/balancer/health` 本地返回 `OK`；`/api/status` 代理 monolith（无 monolith 回
  `503 {"status":"degraded"}`）；`/api/status/metrics`、`/api/status/voice` 鉴权（Bearer 或 `apikey`）后由边缘
  注入 API key 代理；`/api/balancing`、`/api/balancing/metrics` 鉴权后本地返回状态/指标；`/api/room/list`
  完整代理；静态 `client/dist` + SPA fallback，房间分享路由（`/room/:id`、`/rooms/:id`、`/r/:id`）交 Node。
  WS Origin 校验与 `server/websockets.ts` 对齐，`?reconnect=true` 解析为 `B2MJoin.reconnect`，每连接令牌桶、
  1/s 应用层 ping、`M2BKick` 关闭码 4006；代理清理 hop-by-hop 头、追加 XFF 并补 XFP，请求体上限 16 MiB
  （仍全量收集，未流式）。
- monolith 侧开关：`server/balancer.ts` + `BALANCING_ENABLED`（默认 false）/`BALANCING_PORT`（3002）。
- 配置样例 `env/balancer.example.toml`；命令 `cargo run -p ott-balancer-bin -- --config-path env/balancer.toml`
  （`-c`/`--validate` 均可）；也支持 `BALANCER_*` 环境变量（`BALANCER_HOSTNAME`、`BALANCER_STATIC_DIR`）。
  全局配置 `OnceLock`，region 用 `RwLock` 包装。
- 改动协议类型后必须 `./scripts/codegen.sh`（本机 `typeshare` 位于 `~/.cargo/bin/typeshare`），检查
  `server/generated.ts` 差异，否则 CI lint 作业漂移检查失败。
- **原生与转码**：`ott-native`（napi-rs）暴露直链探测、CORS/安全抓取、HLS/DASH/弹幕 SoA、分享卡 resvg、
  Argon2id 与字体检测；`yarn build:native` 生成开发用 addon。`ott-transcoder` 为独立 Rust 转码网关镜像，
  由 `publish-transcoder.yml` 发布；`deploy/transcoder/Dockerfile` 构建上下文必须是仓库根目录。

### 4.5 Cloudflare 预览版（`packages/ott-edge`）

- Worker 静态资源 + `/api/*`；Durable Object `RoomObject` 持房间与 WS，D1 存索引/身份/缓存，
  `MaintenanceObject` 每 6h 清理。能力子集：无账号/语音/SponsorBlock/DJ/undo。
- 客户端构建走专用脚本 `build:client`（`OTT_EDGE_PREVIEW=true`）；版本串在两处（`package.json` 的
  `build:client` 与 `wrangler*.jsonc` 的 `vars.OTT_CLIENT_REVISION`），升级要同时改。
- 测试：`yarn workspace ott-edge test`（wrangler dry-run + `node --test`）。

### 4.6 部署与 CI

- 生产：`deploy/init.sh` 生成 `compose.yml`+`.env`；四容器 `migrate`/`ott`/`postgres`/`redis`；
  `ott` 512m/1CPU、128 pids、read_only、仅绑 127.0.0.1；镜像含 stripped `ott-native.node`、
  `/app/bin/ott-balancer-bin` 与 `/app/bin/docker-entrypoint.sh`（`CMD` 调入口脚本；不设 `ENTRYPOINT`
  以免覆盖 `migrate` 的 `command:`）。`OTT_RUST_GATEWAY` 默认 `false` 直启 Node `:8080`；切 `true` 需
  `ADMIN_API_KEY` 与 `OTT_PUBLIC_HOSTNAME`，Node/Rust 共享 `ott` 容器限额；回滚只需改回 `false` 后
  `up -d --no-deps --no-build ott`。升级 = 改 `.env` 里的 `OTT_IMAGE` 再 `up -d`；先 18080 验收、同镜像晋升 8080。
- 发布：推 `vX.Y.Z` 标签 → `publish-image.yml` 复用 `main.yml` 和 `rust.yml`，全部门禁通过后构建推
  GHCR（`ghcr.io/g1157/opentogethertube-cn:<tag>` 与 `:latest`）。镜像按本仓锁文件安装生产依赖，
  推送前用 `check-runtime-dependencies.mjs --image` 核验依赖、补丁、原生 addon ABI、`ott-balancer-bin --help`、
  入口脚本、非 root 身份与应用产物；client revision 必须等于发布提交。
  发版同时要更新 `docs/version-notes.zh-CN.md`（见 §6 约定）。
- CI：`main.yml`（Node 24 lint+codegen 漂移、Node 22/24/26 客户端与服务端 SQLite 测试、Postgres 测试、typos）、
  `rust.yml`（fmt/check/clippy/doc/test，Rust 1.88.0，`--cfg tokio_unstable`；Windows MSVC 排除进程型 harness）、
  `publish-transcoder.yml`（`transcoder-v*` 或手动，多架构 Rust 转码镜像）、CodeQL；`docs/**.md` 改动不触发 CI。

---

## 5. 常见任务 → 改哪里

| 任务                        | 步骤                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 新增媒体源适配器            | `server/services/<x>.ts` 继承 `ServiceAdapter` → `server/infoextractor.ts` 注册 → `common/constants.ts` `ALL_VIDEO_SERVICES` → 配置允许列表 `info_extractor.services` → 如需嵌入播放器加 `client/src/components/players/*` 并在 `OmniPlayer.vue` 分发 → 测试 `server/tests/unit/services/`                           |
| 新增 WS 消息                | `common/models/messages.ts` → 客户端消息：`server/ws-schemas.ts` + `clientmanager` 路由；服务端消息：`client/src/components/composables/room-server-bridge.ts`（`useRoomServerBridge`）映射 + 对应 store action                                                                                                      |
| 改命令面板/房间快捷键       | `RoomCommandPalette.vue`（条目定义 + `onKeyDown`）→ `composables/room-commands.ts`（指令与 `Ctrl/Cmd+K` 热键）→ `Room.vue` 的 `setup()` **返回对象**（模板用到的 ref/回调都得列出来）→ `composables/room-shortcuts.ts`（全局键位）→ en + zh-CN 文案                                                                  |
| 新增房间设置                | `common/models/types.ts` + `zod-schemas.ts` → `server/room-projection.ts`（投影列表）+ `server/room-permissions.ts`（设置写权限）+ `server/room.ts`（字段/setter/`applySettings`）→ `RoomSettingsForm.vue` → en+zh-CN 文案                                                                                           |
| 新增权限                    | `common/permissions.ts`（位 + 默认授予）；新增位要历史房间生效则加回填迁移（`ROOM_PERMISSIONS_REVISION`）；收紧既有位改 `minRole` 即可追溯生效                                                                                                                                                                       |
| 改同步算法                  | `client/src/util/playback-sync.ts` + 单测 + `docs/playback-sync.zh-CN.md` 同步更新                                                                                                                                                                                                                                   |
| 改画质增强                  | `client/src/util/upscale/*`（含生命周期控制器 `lifecycle.ts`）+ `stores/settings.ts`（`UPSCALE_MODES`）+ `VideoSettings.vue` + `UpscaleLayer.vue`（薄封装）+ `docs/video-enhancement.zh-CN.md`                                                                                                                       |
| 改音效/画面本机偏好         | `client/src/util/audio-eq.ts`（均衡曲线、CORS 路由判断与 WebKit 熔断 `elementAudioRoutingSupported`）+ `stores/settings.ts` + `composables/media-audio-boost.ts`（Web Audio 图）+ `players/{Direct,Hls,Dash}Player.vue`（CSS 类与接线）+ `VideoSettings.vue` + `ClientSettingsDialog.vue`（音量增强）+ en/zh-CN 文案 |
| 改播放器设置菜单/控制条按钮 | `VideoSettings.vue`（主菜单与二级页）+ `DanmakuSettingsMenu.vue`/`DanmakuSettingsPanel.vue`（弹幕面板，两处共用）+ `QualitySwitcher.vue`/`QualityMenuPanel.vue` + `ClosedCaptionsSwitcher.vue`/`SubtitleMenuPanel.vue` + `VideoControls.vue`（按钮排布）+ `tests/unit/PlayerMenus.component.spec.ts`                 |
| 改播放器全屏                | `client/src/util/player-fullscreen.ts`（原生全屏、网页内回退、手机横屏锁定）+ `stores/settings.ts`（`fullscreen` 状态）+ `tests/unit/player-fullscreen.spec.ts`                                                                                                                                                      |
| 数据库变更                  | `server/migrations/YYYYMMDDHHMMSS-描述.js` + 模型；`yarn db:migrate`；在版本记录注明"有迁移"（大多数版本是"无数据库迁移"）                                                                                                                                                                                           |
| 加 UI 文案                  | `client/src/locales/en.ts` 与 `zh-CN.ts` 同时加                                                                                                                                                                                                                                                                      |
| 加 API 端点                 | `server/api/<组>.ts` + 挂载；如需限流调用 `consumeRateLimitPoints(res, req.ip, 点数)`；考虑更新 `docs/api.yaml`                                                                                                                                                                                                      |
| 发版                        | 更新 `docs/version-notes.zh-CN.md` → 提交 → 打 `vX.Y.Z` 注释标签推送 → CI 出镜像 → 服务器改 `OTT_IMAGE` 拉取；18080 验收后晋 8080                                                                                                                                                                                    |

---

## 6. 约定

- **格式**：tabs、双引号、分号、print width 100、`arrowParens: avoid`（`.prettierrc`，只作用于 `*.vue`；
  其余由 Biome 管）。提交前跑 `yarn lint-ci`（CI 等价），别用 `yarn lint` 掩盖违规。
- **风格**：TypeScript strict；`import type`；服务端导入带 `.js`；不新增依赖（能自实现就自实现，
  仓库明显偏好小而自包含的方案）；错误用 `OttException` 子类 + Zod 校验边界。
- **测试**：文件名 `*.spec.ts`（仓库里没有 `*.test.ts`；`*.spec-d.ts` 是类型测试）。
    - 服务端测试要 `NODE_ENV=test`（否则 `session_secret` 空、express-session 抛错）。
    - 客户端 `@vue/test-utils` 的 `emitted()` 在 production 构建下静默失效——测试必须 `NODE_ENV=test`。
    - fake timers 只伪造必要项：`vi.useFakeTimers({ toFake: ["setTimeout","clearTimeout"] })`；
      全量 fake 会连 `setImmediate` 一起伪造，`flushPromises()` 静默挂起；路由 `isReady()` 需要
      `await vi.advanceTimersByTimeAsync(0)`。
- **提交**：conventional commit、英文祈使句标题 + 说明性正文；不加 `Co-authored-by` 尾注；只提交本任务相关文件/区块，别扫入无关在途改动。
- **文档**：长文放 `docs/`，中文，`<主题>-<YYYY-MM-DD>.zh-CN.md`（审查类）或稳定名（机制类）；
  机制文档与代码同一提交更新；版本改动写进 `docs/version-notes.zh-CN.md`（每版一条，按领域分组）。
- **README**：`README.md`（中文）与 `README.en.md` 必须同步维护，结构一致。

---

## 7. 陷阱清单

1. **状态用 Pinia**（`defineStore`）。`client/src/store.ts` 导出应用级 Pinia 实例与 `use*Store`；新状态加到 `client/src/stores/*`。
2. **`connected` = 收到第一条 `sync`**，不是 WS 打开；`send()` 在未 connected 时会抛。
3. **重连是线性退避**（最多 30s + 抖动），文档/注释都按此描述，别"顺手改成指数"。
4. **投影清单**：新字段不加进 `RoomStateSyncable`/`Storable`/`Persistable` 的 props 列表就静默不同步/不保存。
5. **`sync()` 的 Mutex 与脏集合回滚**：不要在 setter 里 await sync；广播失败时脏字段会重新入队。
6. `room-sync:<name>` 是遗留键，当前只删不写；别把它当活跃机制。
7. `env/*.toml` 默认 gitignored（只有 `example.toml`、`docker.base.toml`、`heroku.base.toml`、
   `balancer.example.toml` 入库）；不要提交真实配置/密钥。
8. AI 的临时产物放系统 scratchpad 或已 gitignore 的本地临时目录，不要进 `docs/`。
9. **生成物禁手改**：`server/generated.ts`（`./scripts/codegen.sh` 重生成）、
   `client/src/util/upscale/anime4k-glsl.ts` 与 `anime4k-ultra-glsl.ts`（脚本生成；Biome 已排除这些文件）。
10. **迁移在 `server/migrations/`**；根目录 `db/` 与 `server/db/*.sqlite` 只是本地 SQLite 产物。
11. **NODE_ENV=test 的两个坑**见 §6；服务端单测不带它会直接报配置错误。
12. **locale 只补 `en.ts` 或只补 `zh-CN.ts`** 会导致另一语言回退显示英文键；两个都要改。
13. **独立多实例 balancer 不在生产 compose 里，但单容器混合网关可选**：`OTT_RUST_GATEWAY` 默认 `false`；
    `true` 时同一 `ott` 容器内运行 Node `:8081` + `ott-balancer-bin` `:8080`，共享 512 MiB/1 CPU/128 pids，
    collector 与 `ott-engine` 全量切换仍未部署；改 Rust 后本机没工具链时 CI 会兜底（`rust.yml`），别宣称已验证。
14. **各 worktree 的本地 main 可能不同步**；先核实，主干参照 `origin/main`。
15. **版本号 0.14.1 是上游遗留**；不要全局替换成 vX，发布身份只有 git tag/镜像 tag。
16. Cypress 用例含上游英文选择器与外部媒体假设，**不在 CI**；改动 UI 别以它绿为准。
17. `docs/` 里的日期审查文档（`*-2026-*.zh-CN.md`）是**历史记录**，不要改写结论；新发现写新文档并在
    版本记录引用。
18. **房密 hash 不进 Redis/同步**：只存 `Rooms.passwordHash`；Redis 只放通行证
    `room-password:<房>:<hash版本>:<token>`（24h，改密即失效）；`serializeState` 永远不包含它。
19. **收紧默认权限别写回填迁移**：抬高 `Permission.minRole`，老房间在 `setRoleGrants` 装载时自动剥离；
    `ROOM_PERMISSIONS_REVISION` 机制只用于"加权限"，不能用于收紧。
20. **Options API + `setup()` 返回对象漏项是静默故障**：`Room.vue` 用 `setup()` 返回对象暴露模板上下文，少写一个名字
    不会报错——`v-if="x"` 直接按 `undefined`（falsy）处理，而 `foo.bar.value` 这种点号访问会在渲染时抛 `TypeError` 并让
    整个组件不挂载（命令面板曾因此完全打不开）。改模板后回头核对返回对象，别只看模板。
21. **Vuetify `v-dialog` 的焦点在 `.v-overlay__content`，不在你写的输入框上**：依赖 `@keydown` 挂在输入框上的键盘交互会
    时灵时不灵。面板类交互把按键处理挂到 window（用 `props.modelValue` 守卫），再配 `@after-enter` 聚焦输入框；房间全局
    快捷键在任意 `.v-dialog.v-overlay--active` 存在时会自动短路，不会和面板抢键。
22. **表达式索引只在 postgres 建**（`rooms_lower_name` 的迁移在 sqlite 上是空操作）：Sequelize sqlite 的
    `describeTable` 遇到表达式索引会让 `removeColumn`/`changeColumn` 直接崩；Rooms 的列删除（down）改用
    直落 SQL 绕开建表重建。

---

## 8. 已知剩余项（更新至 2026-11-19）

结合 [11-17 全项目完善清单](archive/project-review-2026-11-17.zh-CN.md) 与
[11-19 优先修复及验证记录](archive/project-review-2026-11-19.zh-CN.md) 阅读；未复核的分区线索不能当作运行事实。

- 高档 GPU 成本和真实增强完成时间 / 在途提交尚未进入自动降档判据；Windows、移动设备与 HDR 缺少本轮真机验收。
- 跨房间 tick 已隔离并限制并发；pause / seek 的 prevQueue 落盘仍存在写放大，建房 DB / 密码 / sync 失败的完整回滚待设计。
- RunFfprobe 已使用校验后的最终 URL，仍有独立 DNS 解析与后续 HTTP 资源边界；DNS 5s 超时不取消底层 lookup。
- `corsFromHeaders` 仍将非空 ACAO 作为诊断，未匹配实际 Origin；最终纹理能力由浏览器加载与回退决定。
- HLS / DASH 清单已限制 2 MiB / 5s；弹幕 XML 已有 8 MiB / 100,000 评论、单条文字 2000 UTF-16 单元、
  4 个下载槽和缓存记账上限。隐藏页准备回执、字幕与换源生命周期仍需继续核对；记账预算不等于实测 heap。
- 队列导出已覆盖 `ALL_VIDEO_SERVICES` 的 13 种服务；新增服务时同时补导出 URL 与导入往返测试。
- Bilibili 官方 iframe 无控制 API，暂停不能直接作用到 iframe，位置为估算；该限制必须在产品里清楚说明。
- 非中英 locale 仍缺键；移动布局、键盘焦点、屏幕阅读器和字幕 / 语音 / 外部平台还需完整实机矩阵。
- Rust 混合网关的 HTTP 代理请求体仍以 16 MiB 上限全量收集（未流式）；collector 的入站鉴权与 CORS 仍未处理，
  独立多实例部署与 `ott-engine`/`ott-protocol` 全量房间引擎切换未启用。混合网关默认关闭，开启后需按实际并发观察
  共享 512 MiB / 1 CPU / 128 pids 的余量，并核对静态/SPA/分享卡路由与 Express 行为差异。
- SponsorBlock 不再阻塞 tick，Edge probe 已有 AbortController，socket 登录可原地 reauthenticate；这些旧“未修”项已失效。
- CI Rust 门禁固定 1.88.0；Windows MSVC 仍排除进程型 harness（只验证非 harness 单测）。历史记录中的 1.84/1.89
  与本地 macOS 结果都不能外推到 Linux/Windows 或生产结果。

---

## 9. 事实核查与维护

发版或大改后，用这些命令刷新本手册里的数字，别凭记忆：

```bash
git describe --tags --always HEAD          # 版本快照
git rev-parse HEAD origin/main             # 主干是否同点
rg --files server/migrations | rg '\.js$' | wc -l   # 45 migrations
rg --files server/tests | rg '\.spec\.ts$' | wc -l   # 117 runtime specs, plus 1 type spec
rg --files client/tests | rg '\.spec\.ts$' | wc -l   # 172 runtime specs
rg --files common/tests | rg '\.spec\.ts$' | wc -l   # 13 runtime specs, plus 1 type spec
rg --files tests/e2e/integration | rg '\.spec\.ts$' | wc -l   # 4
rg -n "debounce" server/room.ts
rg -n "MAX_BEND|HARD_SEEK_DRIFT|CATCHUP_FULL" client/src/util/playback-sync.ts
```

同时核对：`README.md` 文档表、`AGENTS.md` 是否仍指向本文、`docs/version-notes.zh-CN.md` 最新条目。

## 10. 文档索引

- **架构**：[architecture.zh-CN.md](./architecture.zh-CN.md)（详细）、`architecture.md`（英文 WIP 遗留）。
- **机制专题**：`playback-sync`、`buffer-gate`、`video-enhancement`、`upscale-*`、`player-stats`、
  `media-parsing`、`voice`、`room-notes`、`security-headers`。
- **运维**：`deployment.zh-CN.md`、`deployment-cloudflare.zh-CN.md`、`deployment-options`、`cloudflare-quotas`。
- **审查记录（已归档）**：[project-review-2026-11-17](archive/project-review-2026-11-17.zh-CN.md)、
  [watch-party-comparison-2026-11-17](archive/watch-party-comparison-2026-11-17.zh-CN.md)。
- **历史/审查（已归档）**：`version-notes`、`archive/code-review-2026-09-30`、`archive/fix-report-2026-09-30`、
  `archive/project-overview-2026-09-21`、`archive/adversarial-review-2026-09-21`、`archive/ux-review-*`。
- **上游遗留（英文）**：`synchronization.md`、`api.yaml`、`config.md`、`db.md`、`custom-media-format.md`、
  `how-to-deploy.md`、`how-to-add-new-language.md`。
