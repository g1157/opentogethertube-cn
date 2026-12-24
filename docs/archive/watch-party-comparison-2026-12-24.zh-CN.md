# 同步观看产品调研与实现审视（2026-12-24）

> **已归档（历史快照）**：本文的事实、行号与结论只代表写作时的版本（`v1.5.19-6-g3239dc5e`，2026-12-24）。当前实现请以 [文档索引](../README.md) 与代码为准。

本次工作分两部分：一是调研市面上的“一起看 / 同步观影”产品及 2026 年 12 月前后的市场变化；二是对照调研结果，逐模块审视本仓库当前实现，给出分级问题清单与可执行建议。计划与依据见本地 `.local/market-research-and-review-plan-2026-12-24.md`（未提交）。

## 0. 研究范围、方法与验证边界

- **信息来源**：竞品能力、价格、限制与退场时间线来自官方页面、官方帮助文档、公开源码与公开报道，访问日期均为 2026-12-24；本仓库结论来自直接读源码与运行定向单元测试。
- **未做的事**：没有注册或付费使用商业产品，没有对其做端到端延迟、画质或并发压测；没有做公网多机同步实测；没有运行全量 `lint-ci`、`build`、`test` 或 Cypress e2e。因此下文对竞品的“同步质量”只比较**公开机制与协议**，不做性能排名。
- **与 2026-11-17 报告的关系**：[上一份对比](watch-party-comparison-2026-11-17.zh-CN.md) 侧重 CyTube、Syncplay、Jellyfin、VideoTogether、Metastream、Watch2Gether、Hyperbeam 的源码与媒体管线；本文增量覆盖 Teleparty、Kosmi、Scener、Rave、Plex、Apple SharePlay、Discord/YouTube 内置共看、国内视频平台，以及本仓库 v1.5.19 之后的实现审视。
- **口径说明**：竞品价格与人数上限常因地区、渠道、促销变化；下文标出“官方/第三方”及不确定项，不把第三方教程当官方承诺。本项目仓库的 `AGENTS.md` 等本地文件不随本文修改。

## 1. 2026-12 市场格局

### 1.1 关键时间线

| 时间               | 事件                                                                                                                    | 含义                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 2020               | Prime Video Watch Party、Twitch Watch Parties 上线                                                                      | 疫情期间平台内置共看高峰                                 |
| 2023-09-18         | Disney+ GroupWatch 停止服务                                                                                             | 平台内置共看开始收缩                                     |
| 2024-03-31 / 04-02 | Prime Video Watch Party / Twitch Watch Parties 停止                                                                     | 平台把共看视为非核心功能；Twitch 称使用率下降            |
| 2024-08            | Metastream 停止开源                                                                                                     | 商业实现不再公开；浏览器扩展仍维护（v2.4.0，2026-07-19） |
| 2025-02            | Plex 宣布新体验 App 移除 Watch Together，仅保留 Web、HTPC、Desktop                                                      | 桌面/移动端同步体验一度回退                              |
| 2025-08            | Rave 被 Apple 从 App Store 下架；2026-05 起诉 Apple（多地反垄断诉讼，Apple 否认相关指控）                               | 独立共看 App 面临平台规则与分发风险                      |
| 2025-09-25         | Discord Activities 的 Watch Together 支持桌面浮窗                                                                       | 共看被收进既有语音/社交场景                              |
| 2026-05            | OpenTogetherTube 上游 v0.15.0                                                                                           | 上游仍在维护，本分支已明显领先                           |
| 2026-08-04         | Syncplay 1.7.6                                                                                                          | 桌面同步工具稳定迭代                                     |
| 2026-12-15         | Plex 宣布 Watch Together 回归新 App（2026.24.0 起支持 mobile / Android TV / Apple TV / Fire TV，Roku 9.24.15 即将推出） | 自有媒体库场景的共看需求被重新确认                       |
| 2026-12-15         | Teleparty 扩展 v5.9.3                                                                                                   | 浏览器扩展型产品仍在活跃维护                             |

### 1.2 产品地图

#### 浏览器房间与扩展

| 产品          | 入口与安装                                                          | 媒体来源                                                                                    | 同步与协作                                                                 | 商业化与规模                                                                                    | 备注                                             |
| ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Watch2Gether  | 纯浏览器，免安装免账号                                              | 原生支持 YouTube / Vimeo / Dailymotion / SoundCloud；Netflix / Disney+ / Prime 等需安装扩展 | 官方声明同步播放；播放列表、聊天、Webcam/语音（≤10 人，>50 人禁用音视频）  | 免费有广告；PLUS 约 $2.90/月、PRO 约 $7.90/月（年付口径）；临时房 24h 删除；无自动审核          | 上手路径最短，是最直接的 SaaS 参照               |
| Teleparty     | Chrome 等浏览器扩展 + 移动 App                                      | Netflix / YouTube / Disney+ / Hulu / HBO Max 等流媒体网页                                   | 同步播放 + 文字聊天 + emoji；官方宣称支持 1000+ 人房间；每位观众需自有订阅 | 免费基础同步；Premium 约 $6.59/月或年付约 $3.99/月，7 天试用（以结账页为准）                    | 扩展型、强绑定流媒体订阅；价格口径不同页面有出入 |
| Kosmi         | 纯浏览器，免账号免扩展                                              | 屏幕共享、虚拟浏览器、多个内置房间应用/游戏                                                 | 免费语音、游戏、屏幕共享、虚拟浏览器                                       | Premium 提供 1080p/4K 屏幕共享、无限虚拟浏览器等，约 $7.99/月或 $59.99/年                       | 更像“线上聚会空间”，同步观影只是功能之一         |
| Scener        | Chrome 扩展（约 100 万用户，2026-08-06 仍有更新）                   | Netflix / Disney+ / Prime Video 等流媒体网页                                                | 同步播放 + 聊天/语音（扩展桥接）                                           | 免费 + 订阅档（以官网为准）                                                                     | 扩展型长尾玩家                                   |
| Hyperbeam     | 浏览器 + 移动端；共享云端虚拟浏览器                                 | 任意网页（共享渲染画面而非同步状态）                                                        | 多人共同控制同一远端浏览器，避免逐人控制本地播放器                         | API 每月 10,000 免费 participant-minutes，之后 $0.007/participant-minute；官方称月超 100 万小时 | 成本模型与“共享状态”产品完全不同                 |
| Rave          | 跨平台 App（iOS 已下架，Android / PC 仍可用）                       | 流媒体平台与用户内容                                                                        | 同步播放、聊天、语音                                                       | 免费 + 订阅；与 Apple 的诉讼进行中                                                              | 移动 App 路线的代表，也说明平台分发风险          |
| Metastream    | 浏览器扩展（v2.4.0，2026-07-19；约 20 万用户）                      | 网页播放器/iframe                                                                           | 历史实现为 startTime + serverClockSkew + playbackRate，admin / DJ 权限     | 2024-08 停止开源，商业实现不公开                                                                | 上一份报告已审其历史归档 v0.10.4                 |
| VideoTogether | 开源扩展 / 油猴脚本（Chrome 商店 v3.0.22，2025-10-15；约 2 万用户） | 用户当前网页中的 `<video>`                                                                  | 房间主状态外推，读取并修正 currentTime / paused / rate                     | 开源免费                                                                                        | 覆盖已有网页成本低，但依赖站点适配与脚本权限     |

#### 桌面播放器与媒体库

| 产品                | 同步机制要点                                                                                                                                                                                                                                   | 协作与限制                                     | 许可/状态                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------- |
| Syncplay            | 桌面客户端控制 mpv / MPC-BE / MPC-HC / VLC 3 / IINA / memento；协议 v1.2.7 JSON over TCP；ping 约 4s 超时；区分主动 seek 与被动漂移；doSeek + ignoringOnTheFly 强制 seek；慢速播放纠偏（0.95×）；Play when all ready；共享播放列表与自动下一条 | 成员需自备媒体；不传媒体内容                   | Apache 2.0；1.7.6（2026-08-04）           |
| Jellyfin SyncPlay   | 服务端组状态机 `WaitingGroupState` 等全员 ready；`POST /SyncPlay/Buffering`、`/Ready`、`/SetIgnoreWait`；约 30s 等待超时（社区 issue #18121 记录超时后强制暂停）；不限人数                                                                     | 需要 Jellyfin 媒体库与存储，可能触发转码       | GPL；社区持续修复无限等待、僵尸连接等问题 |
| Plex Watch Together | 服务端同步 + 客户端播放；2025-02 从新 App 移除，2026-12-15 回归新 App（2026.24.0，Roku 9.24.15 即将推出）                                                                                                                                      | 需要 Plex 订阅/媒体库；早期仅 Web/HTPC/Desktop | 商业；回归说明“自有媒体库 + 共看”需求稳定 |

#### 平台内置与会议/社交场景

| 产品                                           | 现状                                                                                                                                                                       | 说明                                              |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Disney+ GroupWatch                             | 2023-09-18 停止                                                                                                                                                            | 平台内置共看退潮的标志事件                        |
| Prime Video Watch Party / Twitch Watch Parties | 2024-03-31 / 2024-04-02 停止                                                                                                                                               | Twitch 称使用率下降、资源转向其他功能             |
| Apple SharePlay                                | 在 FaceTime 生态内同步 Apple TV+、Apple Music、部分第三方 App                                                                                                              | 强绑定 Apple 设备与 FaceTime；不面向任意网页/直链 |
| Discord Activities（Watch Together）           | 仅官方 YouTube 共享播放列表；2025-09-25 起支持桌面浮窗                                                                                                                     | 把共看放进既有语音频道，社交分发强                |
| YouTube                                        | 无独立 Watch Party 功能；YouTube Co-Watch 以 Google Meet add-on 形式提供（Workspace 管理员可控制，部分个人/Workspace 档位限制不同）；2025 年 “Watch With” 是创作者反应功能 | 官方把共看放进 Meet 会议场景，而不是开放网页同步  |
| 哔哩哔哩 一起看/放映室                         | 官方告知未公布人数上限；第三方教程普遍称最多 8 人（含房主）；放映员可换片、换集、控制进度和管理成员                                                                        | 平台内闭环，依赖 B 站账号与内容                   |
| 腾讯视频 一起看                                | 第三方较新说明称最多 50 人同时在线，VIP 内容双方需 VIP；2021 年旧口径为 8 人                                                                                               | 人数口径随版本变化，以 App 内提示为准             |
| 爱奇艺 一起聊                                  | 官方帮助页：好友房最多 9 人（含房主）；V3+ 会员房主每月 1 次可邀非会员免费看 VIP 内容 4 小时                                                                               | 会员权益型共看                                    |
| 优酷 一起看                                    | 2023 年报道上线一月约 50 万用户邀请；人数上限以 App 为准                                                                                                                   | 平台内闭环                                        |
| 微光 App                                       | 独立社交观影 App，邀请码/匹配房间，支持弹幕与语音                                                                                                                          | 国内独立产品代表，移动端优先                      |

#### 开源与自托管

| 产品                  | 要点                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| CyTube                | MIT；Node + Socket.IO；频道、队列、聊天、多播放器；演示站 cytu.be；2025 年仍在 awesome-selfhosted 列表                                            |
| OpenTogetherTube 上游 | v0.15.0（约 2026-06）；本项目分支基于其协议与房间模型，已扩展权限、语音、推送、弹幕、字幕、永久房、Cloudflare 预览等                              |
| 本项目                | Vue 3 + Pinia + Vuetify；Express + 原生 ws + Redis + PG/SQLite；Rust balancer/collector 与 Cloudflare Durable Object 预览版为可选扩展；不转发视频 |

### 1.3 需求侧信号

- MRI-Simmons 2025-04-14：**78% 的美国成年人（约 2.02 亿人）会与他人一起看视频内容**；57% 为了共度时间，49% 因为口味相近。注意这是 “co-viewing / watch video content with others” 的调研口径，**不是**“专用 watch party 产品市场规模”。
- 未找到可靠的 2025–2026 年独立 watch party 产品市场规模数据；公开报道与产品动作更支持“共看是稳定需求，但专用产品商业化困难、平台内置功能随战略收缩/回归”的判断。

### 1.4 从市场格局能读出的结论

1. **纯浏览器、免安装房间仍是独立产品的主流形态**（Watch2Gether、Kosmi、Teleparty 扩展、Scener），竞争点是上手成本、平台覆盖、语音/聊天与可发现性。
2. **平台内置共看并未消失，而是向会议/社交/媒体库场景集中**：Disney+/Prime/Twitch 退场，但 Discord、Google Meet、Apple SharePlay 仍在，Plex 在 2026-12 回归。
3. **共享状态 vs 共享渲染**两条路线并存：Hyperbeam 代表共享云端浏览器渲染，成本高、适合无法逐站控制的站点；本项目与 Syncplay、Jellyfin、Plex 代表每位观众独立解码，画质与成本更优，但依赖片源可播放与浏览器能力。
4. **国内平台的一起看是会员权益与平台内闭环**（8–50 人、VIP 限制），不开放第三方同步协议；独立产品的空间在跨平台自选片源、弹幕/字幕、语音与自托管。

## 2. 同步与房间机制对照（增量）

| 机制             | 本项目现状                                                                                                                                  | 可核实的同类做法                                                                                                               | 评价                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 起播准备         | `server/room-preparation.ts` 控制起播；客户端首帧就绪、准备超时、旧回执迟到均有处理                                                         | Jellyfin `WaitingGroupState` 等全员 Ready，超时约 30s 强制暂停；Syncplay “Play when all ready”                                 | 本项目准备协议与超时处理更细，且区分缓冲门模式；建议把状态机文档化，便于排障                                 |
| 缓冲与迟到       | 缓冲门（`bufferGateMode`）、15s 超时 + 30s 冷却、后台排除、`resumeOnNextJoin`                                                               | Jellyfin `/SyncPlay/Buffering` + `/Ready`；Syncplay 等待未就绪客户端                                                           | 本项目在“后台标签页不拖累房间”上更细；与 Jellyfin 的显式 Buffering 协议相比，客户端上报语义可继续补文档/测试 |
| 漂移纠偏         | 300/150ms 迟滞、±8% 起逐步放宽、同方向保持、8–30s 截止硬跳、WebKit 降级、媒体恢复、时钟补偿                                                 | Syncplay 固定 0.95× 慢放，低于 0.1s 退出，持续落后才快进；Jellyfin 主要靠服务端未来时间安排命令；CyTube 客户端按 accuracy 硬跳 | 本项目纠偏层次最多，已有 126 个客户端 playback-sync 单测；保持“少硬跳、可预测”是优势                         |
| 队列与自动下一条 | `VideoQueue` + Mutex；Loop / Vote 等模式；`MAX_QUEUE_ITEMS=200`；`dequeue` 在锁内发布交接；永久房 `prevQueue` 30s 去重写入                  | Watch2Gether 播放列表 ≤1000 项、导入 ≤100 项；Syncplay 共享播放列表自动下一条；Jellyfin 队列由服务端组管理                     | 本项目队列能力足够；REST 批量上限 200 与 WS 50 不一致（见问题 7）                                            |
| 权限与角色       | 29 个权限位（bit 0..28）；未注册 / 已注册 / 信任 / 管理员 / 房主；`ROOM_PERMISSIONS_REVISION=1` 回填；`Grants` 强制 Owner/Admin 全权限      | Syncplay admin/controller；Jellyfin 组内控制；Watch2Gether 房主/主持人；Teleparty 房主                                         | 本项目的细粒度权限明显多于同类开源方案；代价是前端/文档与回归测试面更大                                      |
| 房间持久化       | Redis 5s debounce 快照 + 30s 定时快照；永久房 PG 持久化；`RoomPersistenceCoordinator` 与内存 tick 分离；从存储恢复保持暂停                  | 多数 SaaS 不公开实现；CyTube 有频道数据库；Watch2Gether 临时房 24h 删除                                                        | 本项目在开源自托管中属于较完整；需注意 PATCH 双写语义（见问题 9）                                            |
| 语音/协作        | WebRTC P2P mesh，默认单房 6 人；TURN 凭据按需签发、月度预算刹车；闪避、屏蔽静音                                                             | Watch2Gether Webcam/语音 ≤10 人；Kosmi 语音/游戏；Discord/SharePlay 依托平台语音                                               | 本项目默认人数保守、成本可控；与 Kosmi/W2G 的“开房即用语音”相比，首次使用门槛需靠引导弥补                    |
| 弹幕/字幕        | 服务端 girigiri 代理解析 XML→JSON、SSRF 防护、缓存、信号量；字幕上传 .vtt/.ass/.srt 校验与每房 50 配额、孤儿清理                            | 国内平台内置弹幕；Watch2Gether/Teleparty 无弹幕上传；Kosmi 侧重虚拟浏览器                                                      | 弹幕/字幕是本项目对海外同类产品的明显差异化                                                                  |
| 扩展与部署       | 单节点内存房间注册表；Rust balancer/collector 需配置启用；Cloudflare 预览版为功能子集（每房 100 WS、队列 200 项、消息 ≤64 KiB、D1/DO 限额） | Watch2Gether/Kosmi/Teleparty 为托管 SaaS，横向扩展由平台承担                                                                   | 本项目可自托管、成本可控，但单节点并发与多实例能力弱于 SaaS；边缘版适合演示/小房间，不宜等同完整版宣传       |

## 3. 功能对照：我们有什么、缺什么

以下只谈产品功能，不含前文的安全与运维问题。

### 3.1 功能矩阵

| 功能域         | 本项目（证据/说明）                                                                                                                                                                                                                                                                 | 同类产品对照                                                                                                                                                                 | 判断                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 片源与服务     | `ALL_VIDEO_SERVICES`：YouTube（含播放列表/频道）、Vimeo、直链 MP4/MKV、HLS、DASH、Tubi、Reddit、Google Drive、PeerTube、Pluto、Invidious、Odysee、Bilibili；Emby 浏览器直连；自定义 JSON 清单（多清晰度 + textTracks）；YouTube 关键词搜索（需 API key）；同剧集探测；队列导入/导出 | Watch2Gether 原生 YouTube/Vimeo/Dailymotion/SoundCloud；Teleparty/Scener 扩展覆盖 Netflix/Disney+/Prime/Hulu；Kosmi 虚拟浏览器/屏幕共享；Syncplay/Jellyfin/Plex 本地或媒体库 | 开放片源、直链、媒体库与播放列表导入领先；DRM 流媒体不在定位内     |
| 同步与起播     | 权威时钟 + 漂移纠偏 + 首帧准备 + 缓冲门（Off/Pause，15s 超时、30s 冷却）+ 媒体恢复 + WebKit 降级 + 隐藏标签页处理 + 空房保留进度 + 15s 慢加载提示                                                                                                                                   | Syncplay/Jellyfin 的 ready/waiting；Watch2Gether/Teleparty 官方同步（实现不公开）                                                                                            | 同步深度领先，且模式可配                                           |
| 队列与播放模式 | `MAX_QUEUE_ITEMS=200`；Manual / Vote / Loop / DJ 四种队列模式；投票跳过、撤销、立即播放、拖动排序、换源保留进度、恢复队列行为、批量添加（200 行、单请求 50）、YouTube 播放列表/频道、同剧集探测、即将连播下一集                                                                     | Watch2Gether 播放列表 ≤1000、导入 ≤100；CyTube 播放列表/投票跳过；Jellyfin 队列；Syncplay 共享播放列表自动下一条                                                             | 模式更丰富；容量上限低于 W2G                                       |
| 房间与持久化   | 临时房/永久房；Redis 快照 + Postgres 持久化；Public/Unlisted/Private；房主认领与 `promote`；房间列表分页；删除永久房；无人在线仍可恢复                                                                                                                                              | Watch2Gether 临时房 24h 删除；CyTube 频道数据库；Jellyfin/Plex 媒体库与组；Syncplay 临时房间                                                                                 | 开源自托管中领先                                                   |
| 权限与治理     | 29 个权限位、5 级角色、逐角色权限编辑器、`ROOM_PERMISSIONS_REVISION=1` 回填、踢出、房主拉黑、举报与管理端处理、房间密码                                                                                                                                                             | CyTube 频道权限与聊天管理；Watch2Gether 房主管理；Syncplay admin/controller；Jellyfin 管理员                                                                                 | 细粒度领先；缺禁言/慢速/敏感词/房间级封禁                          |
| 聊天与互动     | 实时聊天（上限 300 字符）、表情选择器、5 种无声轻互动、浮层/侧栏聊天、用户进出与跳转提示、消息提示音、@高亮、草稿保留、中文输入法适配、手机分屏聊天                                                                                                                                 | Teleparty 聊天 + emoji；Watch2Gether 聊天；Syncplay 聊天；CyTube 聊天过滤/禁言/表情；Discord/Meet 语音                                                                       | 交互细节领先；聊天不持久化、治理工具少                             |
| 语音与视频     | WebRTC P2P mesh 音频、默认单房 6 人、3A、说话检测、闪避到 40%、屏蔽自动静音、TURN 多通道与预算刹车                                                                                                                                                                                  | Watch2Gether Webcam/语音 ≤10；Kosmi 语音/游戏/屏幕共享；Discord/Meet/SharePlay 全音视频                                                                                      | 小房间音频够用；无摄像头/屏幕共享/大房间                           |
| 弹幕           | girigiri 服务端代理 + danmu_api（自配聚合 API）；房间级弹幕源绑定与同步；时间偏移、密度、区域、类型屏蔽、防碰撞、帧同步                                                                                                                                                             | B 站等平台内置弹幕；海外独立产品大多没有                                                                                                                                     | 显著差异化；不支持观众实时发送自建弹幕                             |
| 字幕           | 外挂 URL、上传 `.vtt/.ass/.ssa/.srt`（2 MB、每房 50）、自定义清单 textTracks、ASS/SSA（JASSUB + 轻量对白）、字号/底衬、Emby 字幕提取                                                                                                                                                | Jellyfin/Plex 媒体库字幕；浏览器房间产品多数没有上传与 ASS 渲染                                                                                                              | 领先；无 OpenSubtitles 等字幕站检索                                |
| 本地观看增强   | WebGPU/WebGL2 画质增强（清晰化、影视、Anime4K 快速/质量/极致，自动降档、锐化/倍率）、10 段本地音效（低音/人声预设）与最高 300% 音量增益、画面填充/镜像、熄灯模式、画中画、播放详情面板、11 套主题                                                                                   | 独立浏览器房间产品普遍没有；桌面播放器需外挂滤镜；Plex/Kosmi 无此深度                                                                                                        | 明显领先，是最容易被低估的差异化                                   |
| 账户与社区     | 注册/登录、Discord OAuth、头像/简介/公开主页、关注房间（上限 100）、我的房间、一起看过的人、屏蔽、举报、通知收件箱、Web Push（最多 10 订阅）、放映预约提醒、`.ics` 导出、房间便签（200 条、1000 字）、共同进度/约下次、最近访问（本机 6 条）、匿名 HMAC 共看统计                    | Watch2Gether 可选账号；CyTube/Jellyfin/Plex 账号；Teleparty 订阅账号；预约/推送/共同进度少见                                                                                 | 社区与房间资产明显领先                                             |
| 发现与上手     | 首页粘贴链接快捷开房、免账号临时房、公开房列表（已加载 + 永久房分页，可按正在播放/无需密码筛选）、邀请复制与系统分享、最近房间、命令面板（Ctrl K）、可安装 PWA                                                                                                                      | Watch2Gether/Kosmi 免账号开房；CyTube 频道列表；Teleparty 扩展一键同步                                                                                                       | 开房路径短；公开房搜索只作用于已加载房间，发现规模弱于 W2G/CyTube  |
| 移动与客户端   | 响应式布局、PWA（manifest + 最小 Service Worker）、手机横屏与网页全屏旋转回退、手势、亮度/音量滑动、手机聊天布局                                                                                                                                                                    | Teleparty/Rave/Plex 有原生 App；Discord/SharePlay/国内平台有 App；Watch2Gether 以 Web 为主                                                                                   | PWA/移动 Web 可用；无原生 App、TV 端与投屏，部分手机真机验证仍待补 |
| 部署与形态     | Docker Compose 自托管（PG/Redis）、Cloudflare 预览版（功能子集）、Rust balancer/collector（需启用）、Grafana 插件                                                                                                                                                                   | Watch2Gether/Kosmi/Teleparty 托管 SaaS；Jellyfin/Plex 自托管媒体库；Syncplay 桌面                                                                                            | 自托管形态独特；单节点容量与 CF 子集需说明                         |

### 3.2 明显领先或独有的功能

- **同步深度**：多级纠偏、首帧准备、缓冲门、媒体恢复、隐藏标签页与弱网提示，已由 126 个客户端 playback-sync 单测覆盖；同类开源方案多在“硬跳”或简单等待。
- **本地观看增强**：WebGPU/WebGL2 的清晰化、影视去噪去带与 Anime4K 多档，10 段本地音效与 300% 音量增益，画中画、画面镜像/填充、熄灯模式；全部只影响本机，不改变房间同步。
- **弹幕 + 字幕组合**：服务端弹幕代理、房间级弹幕源、时间偏移/屏蔽/防碰撞；字幕上传、ASS 渲染与轻量对白、自定义清单；这是海外同类产品几乎空白的区域。
- **房间内容资产**：永久房、队列恢复、便签、共同进度书签、约下次、放映提醒、Web Push、`.ics` 导出；把“一次性房间”变成可回访的放映室。
- **细粒度权限**：29 个权限位与 5 级角色、逐角色权限编辑器、版本回填；比 CyTube、Syncplay、Jellyfin 更细。
- **开放片源与媒体库**：直链/HLS/DASH、自定义清单、YouTube 播放列表/频道、Emby 浏览器直连、同剧集探测；覆盖自托管用户常见片源。
- **上手与体验**：免账号临时房、首页粘贴链接开房、最近房间、邀请复制/系统分享、命令面板、11 套主题、8 种语言、快捷键与手机手势、可安装 PWA。
- **社区闭环**：公开主页、关注房间、一起看过的人、屏蔽、举报、通知与推送；不做公开动态/私信，边界清晰。
- **语音成本控制**：P2P mesh 默认 6 人、TURN 多通道与月度预算刹车、凭据按需签发且不下发前端产物。

### 3.3 功能短板与改进建议（非安全）

| 优先级               | 短板                                                                                   | 现状与证据                                                                                                                                                           | 竞品参照                                                                                | 建议                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| P1（公开房治理）     | 聊天治理与历史                                                                         | 聊天仅广播不落库（`server/room.ts:2092-2111`），客户端历史仅内存且有上限；缺禁言/超时/慢速模式/敏感词/房间级封禁，现有工具是踢出、房主拉黑（跨房主的房间生效）与举报 | CyTube 有聊天过滤/禁言/投票等频道管理；Watch2Gether 房主管理；Teleparty 聊天            | 增加房间级禁言/超时、慢速模式、可选敏感词；加入时补发最近 N 条（可配置保留时长）；明确踢出与封禁的差异。若面向公开大房，这是最该补的功能 |
| P1/P2（核心协作）    | 语音仅音频 mesh、默认 6 人、无摄像头/屏幕共享                                          | `docs/voice.zh-CN.md`、`server/voice.ts`：P2P mesh、默认 6 人、3A、闪避、TURN 预算刹车                                                                               | Watch2Gether Webcam/语音 ≤10；Kosmi 语音/游戏/屏幕共享；Discord/Meet/SharePlay 全音视频 | 先把人数上限与弱网提示做成可配置；评估“外链会议”或可选屏幕共享，不自建 SFU；明确“小房间语音”定位，避免与 Kosmi/Discord 正面对比          |
| P2（发现）           | 公开房搜索只作用于已加载房间                                                           | `docs/player-interactions.zh-CN.md` 明确“搜索和筛选只作用于已加载的房间”；`/api/room/list` 合并已加载房与数据库永久房分页，无服务端关键词搜索/标签/分类              | Watch2Gether 公共房目录；CyTube 频道列表                                                | 对公开、无密码、非临时房做服务端搜索与标签/分类；增加分享卡片/OG 预览；严格排除未列出/密码房                                             |
| P2（队列容量/导入）  | 队列 200 项上限；批量导入 200 行、单请求 50                                            | `MAX_QUEUE_ITEMS=200`；`AddPreview.vue` 分批；`docs/player-interactions.zh-CN.md`                                                                                    | Watch2Gether 播放列表 ≤1000、导入 ≤100                                                  | 队列上限可配置或支持分页/分卷队列；批量导入显示进度与可取消；与 REST/WS 批量上限统一（见问题 7）                                         |
| P2（移动/大屏）      | 无原生 App、TV 端与投屏；部分手机真机验证待补                                          | PWA（`client/public/manifest.webmanifest`、`sw.js`）与响应式/横屏回退已有；`docs/player-interactions.zh-CN.md` 多处写“仍待手机真机验证”；未见 Cast/AirPlay 实现      | Teleparty/Rave/Plex 有原生 App；Discord/SharePlay/国内平台有 App                        | 先完成 iOS Safari / Android Chrome 真机验收与 PWA 安装引导；长期再评估壳应用/投屏，不并行铺开多端                                        |
| P2/P3（弹幕互动）    | 弹幕以匹配外部轨道为主，观众不能实时发送/保存自建弹幕                                  | `common/models/messages.ts` 只有 `danmakuSource` 与设置，没有发送弹幕消息；现有 girigiri/danmu_api、偏移、屏蔽、防碰撞                                               | B 站等平台内置实时弹幕                                                                  | 若强化“弹幕一起看”，加轻量发送（限流、长度、可选审核/屏蔽、房间内短期存储）；否则在帮助页明确“只读弹幕”定位                              |
| P2/P3（搜索/字幕源） | 关键词搜索仅 YouTube 且需 API key；无 OpenSubtitles 等字幕检索                         | `server/infoextractor.ts:667-700`；字幕靠 URL/上传/Emby/自定义清单                                                                                                   | Watch2Gether 站内搜索；Jellyfin/Plex 媒体库字幕                                         | 补全搜索未启用时的引导（已有文案）；可选接字幕站检索或元数据检索；保持 URL/Emby 为主路径                                                 |
| P3（平台覆盖）       | 不支持 Netflix/Disney+/Prime/Hulu 等 DRM 流媒体；Bilibili iframe 只能粗同步            | `common/constants.ts:74-88` 服务列表；`BilibiliPlayer.vue` 注释为 documented downgrade                                                                               | Teleparty/Scener/Watch2Gether 扩展覆盖流媒体                                            | 不追 DRM；在添加页/帮助页显著列出支持清单与 Bilibili 限制；如确需，评估外部屏幕共享/虚拟浏览器（成本高，不建议主版本）                   |
| P3（边缘版差异）     | Cloudflare 预览版无账号登录、搜索、SponsorBlock、撤销、队列恢复选择、ffprobe，配额更低 | `packages/ott-edge/README.md`                                                                                                                                        | 无直接对照；主版本功能更全                                                              | 在入口与文档标注功能子集与配额，避免与主版本等价宣传                                                                                     |
| P3（社区深度）       | 无好友/私信/公开动态/关注的房间开播推送（有意不做）                                    | `docs/community.zh-CN.md`；现有主页/关注/一起看过的人/屏蔽/举报/通知/放映提醒                                                                                        | Watch2Gether/Kosmi 社交较轻；国内平台有好友体系                                         | 维持现有边界；可选“关注的房间开播/更新”通知，需尊重屏蔽、密码房与未列出房                                                                |
| P3（多语言）         | 8 种 locale（de/en/es/fr/pirate/pt-br/ru/zh-CN）中非中英文可能滞后                     | `client/src/locales/`                                                                                                                                                | Watch2Gether 多语言                                                                     | 新文案以 zh-CN/en 为主并检查其余语言回退；在版本记录说明                                                                                 |

## 4. 当前实现审视（快照 `v1.5.19-6-g3239dc5e`）

### 4.1 能力盘点

| 模块             | 证据                                                                                                                                                                                         | 结论                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 同步引擎         | `common/timestamp.ts` 唯一外推公式；`server/room.ts` 权威时钟；`server/room-preparation.ts`；`client/src/util/playback-sync.ts`；`client/src/util/playback-preparation.ts`                   | 结构清晰，纠偏/准备/恢复覆盖充分；定向单测通过                                                     |
| 状态投影与持久化 | `server/room-projection.ts` 四类投影；`RoomState`/`Syncable`/`Storable`/`Persistable`；`buildPersistentChanges`、`buildDirtySyncMessage`、`serializeRoomState`；`server/room-persistence.ts` | 投影边界明确；临时倍速不污染持久化；永久房队列从 `prevQueue` 切片与检查点一致                      |
| WebSocket        | `common/models/messages.ts`；`server/ws-schemas.ts` Zod；`server/clientmanager.ts`；`server/websockets.ts`；`client/src/plugins/connection.ts`                                               | token 不放 URL，连接后首条 `auth` 消息；Origin 校验；重连退避 + 半开探针；有单测                   |
| 权限             | `common/permissions.ts` 29 位；`ROOM_PERMISSIONS_REVISION=1`；`Grants` 与 `setRoleGrants`；`server/tests/unit/room-permissions.spec.ts`                                                      | 细粒度且可迁移；需与 REST 路径保持一致（问题 7）                                                   |
| REST API         | `server/api.ts` 挂载顺序；`server/api/room.ts`；`user.ts`；`danmaku.ts`；`subtitle.ts`；`playback.ts`；`data.ts`；`reports.ts`；`notifications.ts`                                           | 面广、校验细；发现 token 错误码、批量上限、PATCH 双写问题                                          |
| 安全             | `server/security-headers.ts`；`rate-limit.ts`；`services/media-access.ts`；ffprobe/transcoder SSRF 收敛；`api/subtitle.ts`；`api/danmaku.ts`；`push.ts`；`voice.ts`                          | 主要攻击面防护到位；CSP 仍 Report-Only；`TRUST_PROXY` 默认值易踩坑                                 |
| 部署与运维       | `deploy/next-compose.yml`；`deploy/README.md`；`docs/deployment.zh-CN.md`；`server/client-assets.ts`                                                                                         | 非 root、只读根、cap_drop、资源上限、备份脚本齐全；healthcheck 与 `/api/status` 语义不符（问题 1） |
| 社区与通知       | 关注房间、公开主页、一起看过的人、屏蔽、举报、Web Push、预约提醒、`CoWatchDaily` 匿名聚合                                                                                                    | 功能完整，隐私边界有文档；推送有白名单、失败清理、配额                                             |
| 扩展形态         | `packages/ott-edge`（Cloudflare 预览版 `cloudflare-preview-0.1.3`）；Rust balancer/collector；Grafana 插件                                                                                   | 定位与限制文档清楚；与主版本功能差异需持续同步说明                                                 |
| 测试             | server `tests/unit/` 107 个 `*.spec.ts` + 1 个 `*.spec-d.ts`；client 163 个 `*.spec.ts` + 3 个旧 `.spec.js`；common 12 个；e2e 9 个                                                          | 覆盖面广；本次定向运行 374 个测试通过；文档计数滞后（问题 8）                                      |

### 4.2 问题清单

严重级别：**P1** 影响线上正确性/安全治理，建议尽快修；**P2** 明确风险或运维陷阱，排期处理；**P3** 一致性/文档/体验改进。

#### P1

**1. `/api/status` 不探测 Redis/Postgres，Compose healthcheck 无法识别依赖故障**

- 证据：`server/api/status.ts:15-20` 直接返回 `{status:"ok", searchEnabled, discordEnabled}`；`deploy/next-compose.yml:88-94` 的 healthcheck 调用 `/api/status`，注释称“A hung Redis wait or a wedged event loop still looks like 'the process is up'… asking the app for /api/status is what tells the two apart”。
- 影响：Redis 卡死/断开或 Postgres 不可用时，容器仍返回 200 与 `healthy`，orchestrator 不会重启或摘除；实际请求可能 500、超时或限流失效。注释与实现不一致，误导运维。
- 建议：新增轻量依赖健康检查（例如 `GET /api/health` 或 `GET /api/status?deep=1`），对 Redis 做短超时 `PING`、对 Postgres 做 `SELECT 1`，任一失败返回 503 并带简短组件状态；仅允许本机或 admin apikey 访问以防被外部探测放大。Compose healthcheck 改用它，并补 Vitest 回归。保留 `/api/status` 供客户端/探针读取非敏感状态。

**2. 匿名可创建永久房，且任意登录用户可认领无主永久房**

- 证据：`server/api/room.ts:263-272` 永久房创建不要求 `req.user`（`if (req.user) createRoom({...owner}) else createRoom(body)`）；`server/api/room.ts:339-363` 的 `PATCH /:name {claim:true}` 只检查“房无 owner + 请求者已登录”，无任何创建凭据或时间窗口；`server/api/room.ts:1042-1043` 的 `promote` 注释明确以“与现有 claim 相同的信任级别”为由允许登录用户认领无主房。
- 影响：永久房名称通常用户自选（如 `movie-night`），可被猜测；任何登录用户在房主未认领前都可抢先接管，形成所有权纠纷与治理风险；匿名创建永久房也便于批量占用/垃圾房，且缺少可追责主体。临时房名是 uuid，风险较低，但 `promote` 后仍存在无主窗口。
- 建议：至少三选一并写入文档与配置：
    1. 永久房创建强制登录（若保留匿名创建，则创建响应返回一次性 claim secret，仅持有者可 claim）；
    2. claim 增加审计与限制（例如仅创建后 N 分钟内、同一 IP/session，或仅管理员可认领无主历史房）；
    3. 对 `room.enable_create_permanent` 增加“允许匿名创建永久房”的独立开关，默认关闭。
       同时为 `promote` 复用同一策略，补 API 单测。

#### P2

**3. `TRUST_PROXY` 默认 0，反向代理后限流、密码尝试计数与 WS 连接上限会塌缩到代理 IP**

- 证据：`deploy/next-compose.yml:20` 默认 `TRUST_PROXY: ${TRUST_PROXY:-0}`；`deploy/.env.example:15` 同为 0；`docs/deployment.zh-CN.md:185-228` 已说明反代需设 1；`server/websockets.ts:13-23` 仅在 `trust_proxy>0` 时解析 `X-Forwarded-For`；REST 限流与房间密码尝试计数均按 `req.ip`（`server/rate-limit.ts`、`server/api/room.ts` 密码验证路由）。
- 影响：按默认配置放在 Nginx/Caddy/Traefik 后，所有访客共享代理 IP：REST 限流、密码尝试限流、WS 每 IP 32 连接上限同时失效或误伤；`req.secure`、HSTS、secure cookie 也可能判断错误。
- 建议：启动时若 `base_url` 为 https 且 `trust_proxy=0`，输出显式告警（或检测到 `X-Forwarded-For` 存在时告警）；`docs/deployment.zh-CN.md` 把这一步放到反代部署的显著位置；增加配置校验测试。注意不要自动信任转发头（会引入伪造 IP 风险）。

**4. 每 IP 32 个 WebSocket 连接上限固定且不可配置**

- 证据：`server/websockets.ts:9` `MAX_WS_CONNECTIONS_PER_IP = 32`；`server/websockets.ts:108` 在非 test 环境计数超限时拒绝升级（429）。
- 影响：学校/公司/家庭 NAT、或反代未设 `trust_proxy` 时，一个出口 IP 很快达到 32；大型房间或同一网络多人观看会被误拒。这是“一起看”典型场景。
- 建议：配置化上限（如 `websocket.max_connections_per_ip`），并支持按已认证用户/房间维度分桶或对已认证连接放宽；对 429 计数并加监控；文档说明与 `trust_proxy` 的联动。补连接计数与释放（close/error 不泄漏）测试。

**5. CSP 仍为 Report-Only，且策略仅 4 条**

- 证据：`server/security-headers.ts:96-108` 策略为 `base-uri 'self'; object-src 'none'; frame-ancestors 'self'; report-uri /api/csp-report`，默认 `Content-Security-Policy-Report-Only`，`security.csp_enforce` 开启才强制；客户端无 `v-html`（`.eslintrc.json` 禁用 `vue/no-v-html`，源码检索无模板使用），Vue 转义是当前主要防线。
- 影响：缺少 `script-src`/`connect-src`/`frame-src`/`img-src` 等约束，一旦出现注入或第三方脚本失陷，CSP 无法提供纵深防御；已有 `/api/csp-report` 收集但策略太窄，报告价值有限。
- 建议：分阶段扩展报告策略（先 `script-src 'self'`、`connect-src 'self' ws: wss:`、`img-src 'self' data: https:`、`frame-src` 平台白名单、`style-src` 兼容 Vuetify 的 inline 需求），观察报告；在真机/两浏览器验证后，按部署配置启用 `security.csp_enforce`。不要一次强推导致平台 iframe 与样式全坏。

**6. 单节点扩展限制与多实例能力未启用**

- 证据：`server/roommanager.ts` 房间注册表在进程内存，`roommanager:load_epoch` 仅用于 Redis 快照装载协调；`server/balancer.ts` 需配置 `balancer.enabled` 才连接；Rust balancer/collector 与 Cloudflare 预览版（`packages/ott-edge`，每房 100 WS、队列 200 项、无账号/解析/搜索等）均为可选形态；生产 compose 为单 `ott` 实例。
- 影响：与 Watch2Gether/Kosmi/Teleparty 等托管 SaaS 的横向扩展能力相比，本项目 Node 版单实例承载上限取决于单机内存/事件循环；多实例需额外启用 balancer 且功能有边界。这不是代码缺陷，但属于路线与容量风险。
- 建议：明确“单节点自托管”是当前推荐部署形态并给出容量基线（压测房间数、并发 WS、tick 抖动）；若要走多节点，先验证 balancer + collector 的故障切换与房间迁移；文档中区分主版本、Cloudflare 预览版与 Rust 组件的支持范围，避免宣传为等价能力。

**7. REST 与 WebSocket 行为不一致：无 token 报 500、批量上限 200 vs 50、绕过 WS 预算**

- 证据：`server/api/room.ts:378`、`:638`、`:656`、`:693` 调 `processUnauthorizedRequest(roomRequest, { token: req.token! })`，未传 `ottsession`；`server/room.ts` 的 `deriveRequestContext` 在 `tokens.getSessionInfo(undefined)` 后无 session 时抛普通 `Error("Invalid token, unauthorized request")`，经 `apiErrorHandler` 落到 500；`common/models/zod-schemas.ts:134` `videos: z.array(VideoAddSchema).max(MAX_QUEUE_ITEMS)`（200）；`server/clientmanager.ts:797-800` WS 批量限 50。
- 影响：REST 客户端缺少/过期 token 时得到 500 而非 401/400，难以诊断；REST 批量 200 条是 WS 的 4 倍，且不经过 WS 消息预算与入房流程，可被用来放大单请求 CPU/数据库工作量；REST 与 WS 权限语义虽大体一致（默认 Unregistered 含 `manage-queue.edit` 等），但错误码与限制不一致。
- 建议：让 `deriveRequestContext` 对无/无效 token 抛带 HTTP 映射的认证错误（401），REST 显式传入 `ottsession`；统一批量上限（建议 REST 与 WS 同为 50，或保留 200 但按条数扣限流点并强制 `MAX_QUEUE_ITEMS`）；为“无 token 调 REST 队列/投票/撤销/设置”和“超量批量”补回归测试。

**8. 机制文档计数与版本漂移**

- 证据：`docs/ai-handbook.zh-CN.md:29,49` 仍写“当前最新标签 `v1.5.17`”，实际为 `v1.5.19`（当前 HEAD `v1.5.19-6-g3239dc5e`）；`:98` 写 client `155` 个 `*.spec.ts`，实际 163；`:111` 写 server `104` 个，实际 107；`:114,204` 写“28 个权限位”，实际 29（新增 `configure-room.set-danmaku-source`，`ROOM_PERMISSIONS_REVISION=1`）；`:348-352` 的核查命令注释同步滞后。`AGENTS.md:3` 仍写“Vuex 客户端”，实际已用 Pinia（该文件按仓库约定留在本地，不应提交）。
- 影响：新接手者按文档核对会误判测试数量、权限位与版本；机制文档与代码不一致会降低审查可信度。
- 建议：更新 `docs/ai-handbook.zh-CN.md` 的版本、计数与核查命令；在 `docs/archive/README.md` 补本次报告行；`AGENTS.md` 由用户自行在本地更新（本次不改）。后续可考虑把计数命令纳入 CI 文档检查，减少漂移。

#### P3

**9. `PATCH /:name` 双写与部分失败语义**

- 证据：`server/api/room.ts:378-410` 先 `processUnauthorizedRequest(ApplySettingsRequest)`（触发 50ms debounce 广播与异步持久化），随后对永久房显式 `storage.updateRoom(...)`；后者失败时返回 500，但内存房间与已广播客户端状态已经改变；`grants` 等设置依赖异步持久化，HTTP 200 不代表已落库。
- 影响：数据库短暂故障时客户端收到 500 但看到新设置，重试可能覆盖或困惑；`grants` 的持久化时序与响应不一致。
- 建议：统一由 `RoomPersistenceCoordinator` 负责持久化并在 PATCH 路径显式 `await` 一次持久化，失败时回滚内存或返回可重试错误；至少把“PATCH 成功仅代表已广播，持久化异步”写入 API 文档并加日志/指标。

**10. Cloudflare 预览版与主版本的能力差异需要持续显式说明**

- 证据：`packages/ott-edge/README.md` 明确功能子集（无账号登录、无平台解析/搜索、无 DJ/SponsorBlock/撤销/队列恢复选择、无 ffprobe；每身份最多 20 房、每房 100 WS、每身份每房 4 连接、队列 200 项、消息 ≤64 KiB、媒体解析 2 MiB/16 请求/20s、MP4 Range 4 KiB 头、临时房空闲 300s 清除、媒体缓存 30 分钟；Free 额度 10 万 Worker/DO 请求、13000 GB-s、D1/DO 500 万读/10 万写、D1 500MB）。
- 影响：若对外只宣传“Cloudflare 版”，用户会按主版本预期使用账号、搜索、SponsorBlock、大房间，产生预期落差；配额与限制是平台硬约束，不是 bug。
- 建议：部署选项文档继续并列主版本与预览版差异，并在预览版入口/房间界面标注功能边界；若长期保留，建立两版能力对照的维护清单。

**11. 容量与多机同步缺少公开基线**

- 证据：本次只跑定向单测；仓库文档有 Cloudflare 限额与 compose 资源上限（ott 512m/1 CPU、PG 384m、Redis 128m noeviction），但没有 Node 单实例“房间数 × 并发 WS × tick 延迟”的公开基线；`server/roommanager.ts` 每秒遍历所有房间更新，`MAX_CONCURRENT_ROOM_UPDATES=8` 仅限制 checkpoint。
- 影响：自托管者难以判断 2 vCPU/2 GiB 推荐配置能承载多少房间；大房间/多房间下的 tick 抖动与持久化排队缺少数据。
- 建议：补一次可复现的本地压测（合成房间 + WS 客户端 + Redis/PG），记录不同规模下的 tick 延迟、checkpoint 排队、内存与 WS 连接数，把结果写入部署文档；重点观察 `runUpdate` 遍历与 `scheduleRoomCheckpoint` 背压。

### 4.3 已确认的良好基线（防回归）

- **认证与传输**：WS token 不进入 URL（`client/src/plugins/connection.ts` 连接地址无 token，连接后首条 `auth` 消息发送），避免日志/Referer 泄漏；WS Origin 校验允许无 Origin 的非浏览器客户端但依赖 Bearer token；每 IP 计数在 close/error 释放防泄漏。
- **XSS 与输出**：无 `v-html` 模板，ESLint 禁止 `vue/no-v-html`；CSP 已限制 `object-src 'none'`、`base-uri 'self'`、`frame-ancestors 'self'`；字幕与头像带 `nosniff`；弹幕 XML 在服务端解析为 JSON，避免第三方 XML 在本源直接执行。
- **SSRF 收敛**：`assertPublicMediaUrl` 用于弹幕、媒体探测、预览、ffprobe/transcoder；ffprobe 使用自定义 lookup 防 DNS 重绑定、手动重定向、协议白名单、输出/时间限制；转码器同样有 `-max_redirects` 与输出大小限制。
- **资源与滥用防护**：REST 分路由限流点（房间创建/查询/队列/字幕/关注/举报等）；房间密码尝试独立限流 + `Retry-After`；`/api/playback/quality` 按客户端令牌前缀 + IP 双桶；弹幕代理固定上游域名、并发信号量、超时与字节上限、正/负缓存；字幕上传魔数/结构校验 + 每房 50 配额 + 孤儿清理；Web Push endpoint 白名单 + 私网拒绝 + 失败累计删除；语音默认关闭、单房默认 6 人、TURN 按需签发与预算刹车、凭据不下发前端产物。
- **状态一致性**：`buildPersistentChanges` 临时房返回空；永久房队列结构脏时写 `prevQueue` 快照；`serializeRoomState` 按当前时间重新锚定播放位置，缓冲门持有期间 `resumeOnNextJoin=true`，临时倍速存回原速度；`promote` 保存失败回滚 `isTemporary`/`prevQueue`；`RoomPersistenceCoordinator` 与 `scheduleRoomUpdate`/`scheduleRoomCheckpoint` 分离，慢持久化不阻塞内存 tick。
- **同步与恢复**：`common/timestamp.ts` 唯一外推公式；起播准备、缓冲门、媒体恢复、WebKit 降级、重连半开探针均有单测；从存储恢复保持暂停；永久房队列广播从 `prevQueue` 尾部切片与检查点逻辑一致。
- **部署**：migrate 服务只读根、`cap_drop ALL`、`no-new-privileges`、tmpfs、mem/cpus/pids 限制；ott 仅绑定 `127.0.0.1`；Redis appendonly + `maxmemory 128mb noeviction`；静态资源 Brotli/gzip 协商与哈希长缓存；备份脚本与镜像发布门禁存在。

## 5. 改进建议与优先级

| 优先级 | 事项                   | 对应问题   | 建议动作                                                                                                                                            |
| ------ | ---------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1     | 依赖健康检查           | 1          | 新增带短超时的 Redis/PG 探测端点，失败 503；Compose healthcheck 切换；补测试                                                                        |
| P1     | 永久房创建与认领策略   | 2          | 永久房创建要求登录或签发 claim secret；claim/promote 加窗口/审计/管理员限制；文档与单测                                                             |
| P2     | `TRUST_PROXY` 启动告警 | 3          | https + trust_proxy=0 或检测到转发头时告警；强化部署文档；不自动信任转发头                                                                          |
| P2     | WS 每 IP 上限可配置    | 4          | 配置化 + 按用户/房间分桶或认证后放宽；监控 429；补测试                                                                                              |
| P2     | CSP 分阶段收紧         | 5          | 扩展报告策略 → 观察 → 按部署启用 `security.csp_enforce`；覆盖平台 iframe 白名单                                                                     |
| P2     | 扩展能力与容量基线     | 6, 11      | 明确单节点推荐形态；压测并公开基线；区分主版本/CF 预览版/Rust 组件支持范围                                                                          |
| P2     | REST/WS 一致化         | 7          | 无 token 返回 401；REST 传 `ottsession`；统一批量上限；补回归                                                                                       |
| P2     | 机制文档同步           | 8          | 更新 handbook 版本/计数/权限位；补归档索引；本地更新 AGENTS.md                                                                                      |
| P3     | PATCH 持久化语义       | 9          | 统一持久化路径并显式 await/回滚，或文档化异步语义 + 指标                                                                                            |
| P3     | CF 预览版差异标注      | 10         | 入口/文档持续标注子集能力与配额                                                                                                                     |
| 功能   | 功能短板（第 3.3 节）  | 3.3        | 优先补公开房聊天治理、服务端公开房搜索、队列容量/导入体验；语音形态与移动端按定位取舍                                                               |
| 路线   | 产品层借鉴             | 第 2、3 节 | 保持“共享状态 + 自托管 + 深同步/权限/弹幕/字幕/语音”的差异化；不引入视频转发/DRM 绕过/自建 SFU/TURN；评估移动浏览器与首房引导，而非盲目扩展平台插件 |

**明确不建议做的事**（与现有文档决策及竞品对照一致）：

- 不转发视频、不代理片源、不做 DRM 绕过：成本与法律风险高，且与 Hyperbeam 的共享渲染路线不同，不应混入主版本定位。
- 不自建 SFU/TURN 基础设施：语音定位 2–6 人 P2P mesh，TURN 仅按需签发并带预算刹车；Watch2Gether 的 ≤10 人 Webcam 是不同产品定位，不必对齐。
- 不做公开动态/私信/自动审核平台：社区功能已限定为关注、主页、屏蔽、举报与管理端标记，避免引入内容审核与合规负担（与 Watch2Gether “无自动审核”类似，但本项目有举报/屏蔽闭环）。

## 6. 验证记录

环境：macOS，Node.js（仓库要求 24），`yarn` 不在 PATH，按 `AGENTS.md` 使用 `node .yarn/releases/yarn-4.1.0.cjs` 替代。以下命令均在仓库根目录运行，结果来自实际输出：

```sh
NODE_ENV=test node .yarn/releases/yarn-4.1.0.cjs workspace ott-server exec vitest run tests/unit/room-sync.spec.ts
# 1 file passed, 11 tests passed

NODE_ENV=test node .yarn/releases/yarn-4.1.0.cjs workspace ott-client exec vitest run tests/unit/playback-sync.spec.ts
# 1 file passed, 126 tests passed

NODE_ENV=test node .yarn/releases/yarn-4.1.0.cjs workspace ott-server exec vitest run \
  tests/unit/buffer-gate.spec.ts tests/unit/playback-preparation.spec.ts \
  tests/unit/room-permissions.spec.ts tests/unit/room-<房间密码路由>.spec.ts \
  tests/unit/voice-admission.spec.ts tests/unit/push.spec.ts \
  tests/unit/ffprobe-admission.spec.ts tests/unit/ws-messages.spec.ts
# 8 files passed, 139 tests passed

NODE_ENV=test node .yarn/releases/yarn-4.1.0.cjs workspace ott-client exec vitest run \
  tests/unit/playback-preparation.spec.ts tests/unit/connection-latency.spec.ts \
  tests/unit/media-recovery.spec.ts tests/unit/media-seek.spec.ts \
  tests/unit/room-playback-controller.spec.ts
# 5 files passed, 98 tests passed
```

合计本次定向运行 **16 个测试文件、374 个测试通过**（另有此前上下文中运行过同样的 room-sync / playback-sync 两组，结果一致）。服务端批次同时报告 Type Errors: no errors。

**未执行/未验证**：

- `NODE_ENV=test yarn db:migrate`、`yarn lint-ci`、`yarn build`、全量 `NODE_ENV=test yarn test` 与 Cypress e2e（`tests/e2e/` 9 个 spec）未跑；本次只读审视，未改业务代码。
- 商业产品的注册、付费、房间同步实测未做；没有公网多机延迟/丢包/弱网测试，也没有对竞品做同片源画质/延迟排名。
- 竞品价格、平台支持与人数上限会随地区和版本变化，引用处已注明来源与口径。
- `git status -sb` 起始与结束时仅有未跟踪的 `.local/` 与 `server/tests/unit/client-room-lookup.spec.ts`，本次均未触碰；未提交、未推送。

## 7. 来源（访问日期 2026-12-24）

**竞品官方页面与文档**

- Teleparty：https://www.teleparty.com/ ，https://support.teleparty.com/
- Watch2Gether：https://w2g.tv/en/ ，https://w2g.tv/en/faq
- Kosmi：https://kosmi.io/
- Hyperbeam：https://hyperbeam.com/
- Scener：https://scener.com/
- Rave：https://rave.io/
- Syncplay：https://syncplay.pl/ ，https://syncplay.pl/protocol/ ，https://github.com/Syncplay/syncplay
- Jellyfin SyncPlay：https://jellyfin.org/ ，https://github.com/jellyfin/jellyfin （`Group.cs`、`WaitingGroupState.cs`、SyncPlay API 文档；issue #18121 超时记录）
- Plex Watch Together：https://www.plex.tv/blog/watch-together-is-back-what-else-did-we-ship-in-2026/ ，https://forums.plex.tv/t/an-important-watch-together-change/906796/1 ，https://support.plex.tv/articles/frequently-asked-questions-watch-together/
- Apple SharePlay：https://www.apple.com/family-sharing/ （SharePlay 支持以 Apple 官方支持页为准）
- Google Meet YouTube 共看 add-on：https://support.google.com/meet/answer/13961388
- Discord Activities：https://support.discord.com/hc/en-us/articles/21334461140375-Using-Apps-on-Discord
- 哔哩哔哩放映室用户告知：https://www.bilibili.com/blackboard/protocal/activity-pweBuKt30.html
- 爱奇艺一起聊帮助：https://help.iqiyi.com/m/v2/iqiyi-app-help/questionInfo/28317.html
- CyTube：https://github.com/calzoneman/sync （及 cytu.be 演示站）
- OpenTogetherTube 上游：https://github.com/dyc3/opentogethertube ，https://opentogethertube.com/

**公开报道、第三方资料与研究**

- Plex 移除与回归：https://www.pcworld.com/article/2619590/plex-is-dropping-a-popular-feature-from-its-new-streaming-apps.html ，https://www.macrumors.com/2026/05/07/apple-rave-app-store-lawsuit/ （Rave 下架与诉讼，2026-05-07）
- Rave 诉讼后续：https://betakit.com/rave-takes-fight-with-apple-over-app-store-removal-to-canadas-competition-tribunal/ ，https://appleinsider.com/articles/26/11/05/raves-anti-sherlocking-suit-delayed-as-apple-gets-it-moved-to-california/
- Disney+ GroupWatch 停止：https://comicbook.com/irl/news/disney-plus-groupwatch-feature-no-longer-available/ ，https://www.digitalspy.com/tv/ustv/a45205577/disney-plus-groupwatch-removed/
- Prime Video / Twitch Watch Parties 停止：https://www.engadget.com/twitch-is-ending-its-pandemic-era-prime-video-watch-parties-110004438.html ，https://www.gigazine.net/gsc_news/en/20240306-amazon-prime-video-watch-party/ ，https://www.tubefilter.com/2024/03/15/twitch-let-users-co-watch-prime-video-during-the-pandemic-now-that-feature-is-going-away/
- 国内平台人数口径（第三方，仅作参考）：https://www.woshipm.com/pd/4218799.html ，https://shouyou.3dmgame.com/gl/379419.html ，https://m.ali213.net/news/gl2506/1668609.html
- 共看需求调研：https://www.mrisimmons.com/2025/04/14/leveraging-co-viewing-tv-habits-for-effective-advertising/ （2025-04-14，78% 美国成年人/约 2.02 亿人）
- 历史共看数据对照：https://www.streamingmedia.com/PressRelease/Half-of-all-video-viewing-time-is--spent-with-others-%E2%80%93-MRI-_48499.aspx
