# 版本记录（简体中文分支）

-   **v1.7.10（2026-12-29）**
    -   `v1.7.9` 因 `client/src/util/emby.ts` 注释英文拼写未通过 `typos` 门禁，未发布镜像；`v1.7.10` 修正该注释后正式发布。
    -   **Emby / Jellyfin / Airtrove 统一媒体库与影院级 UI 重构** 重写媒体服务器协议层 `client/src/util/emby.ts` 与弹窗界面：统一兼容 Jellyfin（含 12.4 `camelCase` 响应）、Emby 与 Airtrove 的 `Authorization: MediaBrowser` + `X-Emby-*` 双头鉴权，新增多服务器书签记忆（不落盘敏感凭据）、Jellyfin Quick Connect 6 位验证码免密登录、首页「继续观看」与「最近添加」影院货架、水平媒体库切换、实时检索与排序筛选、独立 `MediaInspectorDrawer`（多版本/音轨/外挂字幕/转码档位与原画直连合成修复）以及 `MediaSeriesView`（季切换与整季/从本集起批量入队）。
    -   **单人缓冲停播与首帧黑屏修复** 服务端 `room-buffer-gate.ts` 对单人房间取消 2 秒共享宽限期跳过，确保单人观看卡顿缓冲时立即暂停房间时钟；客户端 `OmniPlayer.vue` 修正缓冲状态在 seek 暂停/门控保持/恢复态被静默吞掉的问题，并在退出缓冲前要求已具备足够前向缓冲（`readyState >= 3` 且前向缓冲 `>= 1.5s`，末尾除外），避免误报 `HAVE_CURRENT_DATA` 提前放行；`media-recovery.ts`、`native-video-player.ts` 与 `HlsPlayer.vue` 新增首帧 PTS 缝隙跨跳与解码器唤醒（`nudgeInitialFrame`），`video-render-loop.ts` 监听 `loadeddata`/`canplay` 及时绘制首帧，消除有缓存却首帧黑屏的问题。
    -   **验证与升级** 本地通过全量 `yarn lint-ci`、`yarn build` 与客户端/服务端回归单测（`emby`、`EmbyBrowser`、`media-recovery`、`buffer-gate` 等）。相对 `v1.7.8` **无新增数据库迁移或必填环境变量**；备份数据库与 `.env` 后拉取 `v1.7.10` 镜像原地重建即可。

-   **v1.7.9（2026-12-29）**
    -   未发布镜像：`Publish Image` 的 `typos` 检查因 `client/src/util/emby.ts` 注释英文拼写失败，已取消，由 `v1.7.10` 取代。

-   **v1.7.8（2026-12-27）**
    -   **Rust 网关、媒体核与安全加固** 集中修复 Rust 与 Node 侧多处边界缺陷：`ott-balancer` 修复路径穿越绕过鉴权、补齐 WS 帧大小上限与在途代理请求指标收尾；`ott-media-core`/`ott-net-guard` 加固容器与清单解析及重定向边界；`ott-transcoder` 清理会话并发与超时边界；客户端修复重连 token 恢复、HLS 播放恢复与字幕状态竞争。
    -   **架构与性能升级** `ott-balancer` 新增 `HashRingSelector` 拓扑缓存（10 节点路由实测 7.76 µs → 564.2 ns，提速 13.8×）、HTTP 代理升级为共享 `hyper_util` 连接池零缓冲流式转发（保留 16 MiB `Content-Length`/`Limited` 413 防护与 60s 超时）、B2M 控制链路补齐 `Authorization: Bearer` 鉴权与 500ms→5s 指数退避重连；`ott-native` 新增 off-thread Rust 头像解码清洗 `sanitize_avatar`（4096×4096 / 32 MiB 解码防炸弹、≤256px 缩放、重编码剥离 EXIF/GPS/polyglot 尾部并拒绝截断伪造载荷）、异步 CJK 字体探测 `has_cjk_font_async` 与异步 HLS 解析 `parse_hls_manifest_json_async`；补齐 `json-fetch`/`manifest-fetch`/`odysee` 绕过 `ott-net-guard` 的缺口；前端弹幕引擎升级为零拷贝 `DanmakuSoaView`（`Float32Array` 直接二分、O(1) 偏移调节、按需惰性解码 UTF-8）；对齐 `ott-protocol`/`ott-engine` 30 个权限位与 `Role::Owner = -1`、持久化失败退避重试与优雅停机；Node 单体升级 O(1) 连接与房间索引、Postgres 连接池/15s `statement_timeout`、SQLite WAL/`busy_timeout`、共看批量 upsert、SQL `GROUP BY` 聚合与原子 `SET NX EX` 通知调度锁。
    -   **播放器缓存、全屏进度条与断点恢复修复** 将原生 `video.buffered` 改为不可变快照 `snapshotTimeRanges` 并在全屏切换、MSE 分片追加（`BUFFER_APPENDED`/`FRAG_BUFFERED`/`BUFFER_LOADED`）与 1s 前台轮询中同步刷新，同时修复空 `TimeRanges` 吞掉百分比回退并提升 `.scrubber-buffer` 对比度，解决全屏与 MSE 下看不到缓存进度条的问题；`media-recovery` 利用 `nextStart` 实现 ≤3s 缓存缝隙 1.5s 快速跨缝（绕过 16–24s 卡死，即使浏览器误报 `readyState >= 3`）；HLS/DASH 默认预算调整为安全落于 Chromium 150 MiB MSE 配额内的 128 MiB / 60s 后向缓存，新增非 fatal `BUFFER_FULL_ERROR` 动态降压与更宽容的分片首包超时/重试（20s / 6 次）及 `maxBufferHole: 1.0` / `startFragPrefetch: true`。
    -   **验证与升级** 本地通过 Rust 全量 `fmt`/`clippy`/`doc -D warnings`/`check --locked`/`test`、`ott-native.node` release 重建、全量 Vitest（common 133、edge 40、server 1,642、client 1,962、tooling 23）、`yarn lint-ci`、`yarn build`、生产 ESM `--validate`、依赖校验，以及经由真实 `ott-balancer-bin` + Node monolith + Redis 的 Playwright 端到端测试（4/4 官方用例 + 网关鉴权/流式代理/Rust 头像清洗/分享卡真机校验）。相对 `v1.7.7` **无新增数据库迁移或必填环境变量**；备份数据库与 `.env` 后拉取 `v1.7.8` 镜像原地重建即可。

-   **v1.7.7（2026-12-27）**
    -   **画质增强误禁用修复** `DirectPlayer` 收到 `MEDIA_ERR_SRC_NOT_SUPPORTED`（code 4）时不再直接当成 CORS 拒绝并永久记住 `rememberCors(origin, false)`：现先通过 `probeSourceCors` 做 cors 模式 Range GET 与 no-cors HEAD 探测，仅确认源站拒绝跨域时才移除 `crossorigin` 重试；探测为允许或不可达时保留 `crossorigin` 与超分能力，并分别给出格式/网络错误。无 CORS 回退的会话级拒绝只在播放真正成功后才记录，且不覆盖服务端明确的 `cors: true` 或已确认成功的跨域加载；新增探测结果、优先级与回退路径回归测试。
    -   **验证与升级** 客户端相关单测、`tsc`、ESLint、Prettier、Biome 通过；其余代码、镜像构建、迁移与配置同 `v1.7.6`。备份数据库与 `.env` 后拉取 `v1.7.7` 镜像原地重建即可；无新增数据库迁移或配置项。

-   **v1.7.6（2026-12-27）**
    -   **首页静态托管内容类型修复** `v1.7.4` 上线并开启混合网关后，浏览器访问网站首页变成下载文件：网关静态托管处理 `/` 时把空相对路径传给 `static_content_type`，扩展名为空回落 `application/octet-stream`，加上 `X-Content-Type-Options: nosniff` 后浏览器无法按 HTML 渲染 `index.html`。现根路径解析到 `index.html` 时按 `text/html; charset=utf-8` 返回，并新增根路径与 `/index.html` 的 Content-Type 回归断言；网关验收脚本增加首页 `Content-Type: text/html` 校验。
    -   **网关就绪指标修复** `v1.7.4` 上线并开启混合网关后，`/api/balancing/metrics` 显示 `balancer_discovered_monoliths 1` 但 `balancer_connected_monoliths 0`、`balancer_readiness_healthy 0`：`BalancerContext::add_monolith` 没有刷新连接计数，只有 `remove_monolith` 会更新，导致 monolith 连接建立后就绪 gauge 仍保持 0。现 `join_monolith` 在加入 monolith 后调用 `set_connected_monolith_metrics(b.monoliths.len())`，使连接数与就绪状态在首个连接完成时更新；网关验收脚本新增等待并断言 `balancer_readiness_healthy 1`。
    -   **验证与升级** 本地 `cargo test` 全量通过（`ott-balancer` 44 项、`harness` 8 项、`harness-tests` 19 项与全部文档测试），`cargo fmt --all -- --check`、`cargo clippy --workspace --no-deps --all-features --all-targets -- -D warnings`、`cargo doc --workspace --no-deps --all-features` 通过；其余代码、镜像构建、迁移与配置同 `v1.7.4`。备份数据库与 `.env` 后拉取 `v1.7.6` 镜像原地重建即可；灰度开启在 `.env` 设 `OTT_RUST_GATEWAY=true`，回退改回 `false` 并执行 `docker compose up -d --no-deps --no-build ott`。历史标签 `v1.6.1`、`v1.6.1-rust.1`、`v1.6.1-rust.2` 保持不变；`v1.7.0`、`v1.7.1`、`v1.7.3` 保留为失败发布记录，`v1.7.2`、`v1.7.4` 保留为被取代的记录，均不移动。

-   **v1.7.5（2026-12-27）**
    -   未发布镜像：推送标签后、`Publish Image` 仍在构建平台镜像时发现开启网关后首页返回 `application/octet-stream` 导致浏览器下载，已取消该运行，由 `v1.7.6` 取代。就绪指标修复内容见 `v1.7.6`。

-   **v1.7.4（2026-12-27）**
    -   **集成测试并发修复** `v1.7.3` 推标签后 `Rust` 的 Linux `Run tests` 失败：`ott-balancer` 的 `proxy_request_in_flight_guard_cleans_up_on_task_abort` 与 `http_proxy_forwards_path_query_peer_ip_and_room_list` 并行运行时共享进程级 `GAUGE_PROXY_REQUESTS_IN_FLIGHT`，前者在 `yield_now` 后读到 `2` 而非 `1`。`Publish Image` 已触发但尚未开始发布镜像，已取消该运行。现两个用例共用 `IN_FLIGHT_METRIC_TEST_LOCK`，abort 用例用 oneshot 等待 guard 建立，消除调度竞态。运行时代码与 `v1.7.3` 相同（含零值指标修复）。
    -   **验证与升级** 本地 `cargo test` 全量通过（`ott-balancer` 44 项、`harness` 8 项、`harness-tests` 19 项与全部文档测试），`cargo fmt --all -- --check`、`cargo clippy --workspace --no-deps --all-features --all-targets -- -D warnings`、`cargo doc --workspace --no-deps --all-features` 通过；其余代码、镜像构建、迁移与配置同 `v1.7.2`。备份数据库与 `.env` 后拉取 `v1.7.6` 镜像原地重建即可；灰度开启在 `.env` 设 `OTT_RUST_GATEWAY=true`，回退改回 `false` 并执行 `docker compose up -d --no-deps --no-build ott`。历史标签 `v1.6.1`、`v1.6.1-rust.1`、`v1.6.1-rust.2` 保持不变；`v1.7.0`、`v1.7.1`、`v1.7.3` 保留为失败发布记录，`v1.7.2`、`v1.7.4` 保留为被取代的记录，均不移动。

-   **v1.7.3（2026-12-27）**
    -   **网关零值指标修复** `v1.7.2` 部署后灰度开启网关时，验收脚本调用鉴权后的 `/api/balancing/metrics` 发现无客户端连接前缺少 `balancer_clients`（`GAUGE_CLIENTS` 仅在首个 WebSocket 客户端连接时惰性注册），网关脚本自动回滚到 Node 直启。现 `gather_metrics()` 在采集前强制注册客户端、发现与就绪 gauges，并新增单测确认零客户端时指标输出包含 `balancer_clients`、`balancer_connected_monoliths`、`balancer_readiness_healthy`。
    -   **集成测试稳定性** `harness-tests` 的 `sample_http` 在 balancer 完成 monolith 注册前立即发起 HTTP 请求，并发运行时偶发收到 `503`；现改为在 5 秒内短暂重试直到成功，消除启动竞态。
    -   **验证与升级** 本地 `cargo test` 全量通过（`ott-balancer` 44 项、`harness` 8 项、`harness-tests` 19 项与全部文档测试），`cargo fmt --all -- --check`、`cargo clippy --workspace --no-deps --all-features --all-targets -- -D warnings`、`cargo doc --workspace --no-deps --all-features` 通过；其余代码、镜像构建、迁移与配置同 `v1.7.2`。备份数据库与 `.env` 后拉取 `v1.7.6` 镜像原地重建即可；灰度开启在 `.env` 设 `OTT_RUST_GATEWAY=true`，回退改回 `false` 并执行 `docker compose up -d --no-deps --no-build ott`。该标签推送后 `Rust` 的 Linux 测试因并发竞态失败，未发布镜像，由 `v1.7.4` 取代。历史标签 `v1.6.1`、`v1.6.1-rust.1`、`v1.6.1-rust.2` 保持不变；`v1.7.0`、`v1.7.1` 保留为失败发布记录，`v1.7.2`、`v1.7.4` 保留为被取代的记录，均不移动。

-   **v1.7.2（2026-12-26）**
    -   **Rust 集成测试修复** `v1.7.1` 推标签后 `Rust` 与 `Publish Image` 的 Linux `Run tests` 在 15 分钟超时后被取消：混合网关将无 monolith 时的 `/api/status` 改为 `503 {"status":"degraded"}` 后，`crates/harness/src/test_runner.rs` 的 balancer 就绪探针仍等待 `/api/status` 返回成功，而 harness 的 monolith 发现只有在探针返回后才连接，导致 `harness` 的多个进程型用例卡住；`crates/harness-tests/src/routing.rs` 的 `route_http_room_list` 也仍断言 `/api/room/list` 不访问 monolith，与新代理语义不符。现就绪探针与 `test_balancer_restart` 改用本地 `/api/balancer/health`，`route_http_room_list` 改为断言恰好代理到一台 monolith。
    -   **验证与升级** 本地 `cargo test` 全量通过（含 `harness` 8 项、`harness-tests` 19 项与全部文档测试），`cargo fmt --all -- --check`、`cargo clippy --workspace --no-deps --all-features --all-targets -- -D warnings`、`cargo doc --workspace --no-deps --all-features` 通过；JS 侧代码未变（此前迁移、lint、构建与 3,785 项 Vitest 结果仍适用）。功能、镜像构建修复、迁移与配置同 `v1.7.1`：相对 `v1.6.1`/`v1.6.1-rust.2` **无新增数据库迁移**，新增可选 `OTT_RUST_GATEWAY`（默认 `false`）。备份数据库与 `.env` 后拉取 `v1.7.6` 镜像原地重建即可；灰度开启在 `.env` 设 `OTT_RUST_GATEWAY=true`，回退改回 `false` 并执行 `docker compose up -d --no-deps --no-build ott`。历史标签 `v1.6.1`、`v1.6.1-rust.1`、`v1.6.1-rust.2` 保持不变；`v1.7.0`、`v1.7.1` 保留为失败发布记录，`v1.7.2`、`v1.7.4` 保留为被取代的记录，均不移动。

-   **v1.7.1（2026-12-26）**
    -   **镜像构建修复** `v1.7.0` 推标签后 `Publish Image` 在 `linux/arm64` 的 Rust 构建阶段失败：`deploy/next.Dockerfile` 的 `COPY Cargo.toml Cargo.lock .cargo ./` 将 `.cargo` 目录内容摊平到 `/src`，导致 `/src/.cargo/config.toml` 的 `--cfg tokio_unstable` 未生效，`ott-common` 的 `tokio::task::Builder` 无法编译。现改为分别复制 `Cargo.toml`/`Cargo.lock` 与 `.cargo` 目录，其余功能、迁移与配置同 `v1.7.0`。
    -   **Rust 混合网关生产落地** 新增单容器可选网关开关 `OTT_RUST_GATEWAY`（默认 `false`，仍由 Node 直启 `:8080`，保留一键回滚）：开启后 `deploy/docker-entrypoint.sh` 启动监听 `127.0.0.1:8081` 的 Node（`BALANCING_ENABLED=true`、控制端口 `3002`）与监听 `:8080` 的 `ott-balancer-bin`，任一子进程退出则容器退出。网关将 `/api/status` 代理到 monolith（无 monolith 时返回 `503 {"status":"degraded"}`），新增自身探活 `/api/balancer/health`；`/api/balancing`、`/api/balancing/metrics` 经 `Authorization: Bearer`/`apikey` 鉴权暴露网关指标，`/api/status/metrics`、`/api/status/voice` 鉴权后透传并注入 API key；删除 `/api/room/list` 本地特判，恢复分页、`?q=` 与未加载永久房；WS 升级按 `Host`/`BALANCER_HOSTNAME` 校验 Origin（非法返回 403），支持 `?reconnect=true`（`B2MJoin.reconnect` → Node `isReconnect`）、`4006` 关闭码踢出闭环、每连接令牌桶（general 40/10s、chat 5/0.5s）与 1/s 边缘延迟 `pong`；静态托管 `client/dist`（哈希资源 immutable、`.br`/`.gz` 协商、SPA fallback），房间分享卡导航路由继续交 Node。HTTP/WS 代理透传 `X-Forwarded-For` 与 `X-Forwarded-Proto`，入口脚本按外部 `TRUST_PROXY` 自动为 Node 增加网关内部跳；镜像新增 stripped `ott-balancer-bin`、入口脚本与运行时依赖校验。
    -   **Rust 原生媒体与弹幕流水线** 媒体访问、CORS 与媒体文件状态探测下沉 Rust `SafeHttpClient`（固定 DNS、重定向/字节预算与超限降级），直链探测优先使用单连接 Rust Range 容器探测；新增异步 Rust XML 解析与二进制 SoA 弹幕响应（`application/x-ott-danmaku-soa`），浏览器经 Web Worker 零拷贝 `ArrayBuffer` 读取；`ott-native.node` 继续承载 Argon2、HLS/DASH 解析与分享卡 resvg 栅格化；独立 `ott-transcoder` 多架构镜像发布工作流（`transcoder-v*` 标签或手动触发）落地。
    -   **客户端修复** 修复 Emby 会话持久化（内存/`sessionStorage` 缓存，401 自动清除，不存 `localStorage`）、可滚动弹窗滚动链、移动端多选表情且不反复顶起软键盘，同剧集探测迁移至队列三点菜单；整合 `v1.6.1` 的弹幕设置、Toast、同剧集缓存隔离、预览元数据与 Firefox 对齐修复；修复 MP4 长暂停后恢复播放持续重声（先等待 `room-sync` seek 再 `play()`、`AudioContext` 在 `play`/`playing` 恢复、旧 `<video>` 卸载静音销毁、加载单飞保护、单音轨保护、长暂停恢复重置 stall/refill 计时），以及黑曜石主题进度条对比度与 3 处非法 CSS 语法（新增 `--scrubber-accent`）。
    -   **验证与升级** 本地通过 Rust 全量 `fmt`/`clippy`/`doc`/`test`（`--workspace --exclude harness --exclude harness-tests --all-features`）、`ott-native.node` release 重建与加载校验、`NODE_ENV=test yarn db:migrate`、`yarn lint-ci`、四个工作区构建、`scripts/check-runtime-dependencies.mjs` 与全量 Vitest（client 1,947、server 1,642、common 133、edge 40、tooling 23，共 3,785 项全部通过）；新增网关 Rust/TS 协议与路由等价性测试。相对 `v1.6.1`/`v1.6.1-rust.2` **无新增数据库迁移**；新增可选环境变量 `OTT_RUST_GATEWAY`（默认 `false`），开启网关需要有效的 `ADMIN_API_KEY`（compose 必填）并建议将 `OTT_PUBLIC_HOSTNAME` 设为访客实际访问的域名。备份数据库与 `.env` 后拉取 `v1.7.2` 镜像原地重建（`docker compose up -d`）即可；灰度开启时在 `.env` 设 `OTT_RUST_GATEWAY=true`，回退时改回 `false` 并执行 `docker compose up -d --no-deps --no-build ott`。历史标签 `v1.6.1`、`v1.6.1-rust.1`、`v1.6.1-rust.2` 保持不变；`v1.7.0`、`v1.7.1` 保留为失败发布记录，不移动。

-   **v1.7.0（2026-12-26）**
    -   未发布镜像：`Publish Image` 在 `linux/arm64` 的 Rust 构建阶段因上述 Dockerfile `.cargo` 复制问题失败；功能同 `v1.7.1`，请升级到 `v1.7.2`。

-   **v1.6.1（2026-12-26）**
    -   **弹幕设置与播放器浮层修复** 弹幕设置菜单去除双层边框与阴影，改为单层滚动容器并按视口高度自适应；播放速度 6 档单行等宽，屏蔽类型改为 2×2；修复 Firefox 窄视口下面板溢出与底部「防碰撞」行被裁切。Toast 提示条在右下角检测浮动聊天按钮位置并自动上移 8px，避免被遮挡。
    -   **Firefox 对齐与同剧集探测优化** 修复 Firefox 下 AddPreview 的 Emby 按钮与输入框底部不齐；同剧集探测缓存改为按具体集链接隔离，不再复用首次结果；确认存在后续剧集后以最多 5 路并发窗口探测（默认 10 集由 10 轮降至约 3 轮，仍保持两次连续未命中即停止），并在加入队列时携带客户端预览元数据，跳过服务端重复 ffprobe。
    -   **邀请链接使用配置的公网源** 服务端在 SPA HTML 注入 `ott-public-origin` 元标签，分享/邀请链接优先基于配置的公开源生成，避免通过裸 IP 或别名访问时生成无法预览的链接；未配置时保持原有行为。
    -   **验证与升级** 客户端相关 95 项、服务端分享卡片 16 项单测通过，`tsc`、ESLint、Biome 检查通过。相对 v1.6.0 无新增数据库迁移、依赖或配置项；备份数据库与 `.env` 后拉取 `v1.6.1` 镜像原地重建升级即可。

-   **v1.6.0（2026-12-25）**
    -   **前端 UI 架构重构（Tailwind CSS v4 + Reka UI）** 将全站 110 个 Vue SFC 从 Vuetify 3 完整迁移至自研轻量组件层 `client/src/components/ui/`（54 个 `Ui*` 组件，基于 Tailwind CSS v4 + Reka UI）、统一断点 `useDisplay` 与全局插件 `client/src/plugins/ui.ts`，彻底移除 `vuetify` 与 `vite-plugin-vuetify` 依赖；同时补全 `UiWindowItem` 惰性槽位挂载、`UiSlider` 弹性宽度、`UiTooltip`/`UiBottomSheet`/`UiSelect` 默认 `body` Portal 挂载与交互生命周期修复，消除全站父级触发 Tooltip 的运行时空指针报错。
    -   **端到端测试迁移至 Playwright** 将 E2E 框架从 Cypress 替换为 `@playwright/test@1.66.1`（`playwright.config.ts` 及 `tests/e2e/integration/` 下的中文界面核心用例），支持通过 `PW_CHANNEL=chrome` 直接复用本机 Chrome 执行端到端验证。
    -   **界面细节、配色与分享卡片重设计** 修复播放器报错层未居中、左下角音量滑块塌缩为单点及无片源时语音控制条漂移到左上角的问题；统一 `PermissionsEditor` 权限面板透明/柔光表面层级，不再出现突兀深色卡片；系统下调高饱和暗色主题与刺眼浅色主题（含 `strawberry` 草莓红与 `mint` 薄荷绿）的对比度与明度，11 套主题 / 143 组 WCAG 对比度校验全通过；全新设计 1200×630 Obsidian Cinema 风格动态与静态 Open Graph 分享图（`server/share-card.ts` 与 `client/public/og-default.png`）。
    -   **冷启动与路由切换体验优化** 为房间列表与「我的房间」卡片补充悬停/聚焦/触摸及列表空闲预加载 `Room` 路由分包，新增超过 120 ms 才显现的 2 px 顶部路由加载进度条，以及发版后旧哈希 chunk 失效时的带冷却防循环自动恢复（`router.onError` + `vite:preloadError`）。
    -   **验证与升级** 本地通过 `NODE_ENV=test yarn db:migrate`、`yarn lint-ci`、`yarn build`、`check:contrast`（11 主题 / 143 组）与全量 Vitest 套件测试。相对 v1.5.23 **无新增数据库迁移、无新增环境变量或配置项**，备份数据库与 `.env` 后拉取 `v1.6.0` 镜像原地重建升级即可。

-   **v1.5.23（2026-12-25）**
    -   **依赖瘦身与镜像精简** 移除生产未启用的 Grafana 插件工作区（`packages/ott-vis*`）及相关 CI/codegen 配置，清理零引用源码 `HeroShader.vue`、`common/typeutils.ts`、3 个全跳过旧 Vue 2 测试、空壳 `client/tests/e2e/`、失效脚本与空配置；修正 `server`/`common`/`client` 的运行时与开发依赖分层（移出生产镜像不再需要的 `typescript`、`ts-node`、`ts-essentials`、`tslib`、`express-session`/`sponsorblock-api` 纯类型依赖以及 `faker`），`server/ffprobe.ts` 改为仅在未配置 `FFPROBE_PATH` 时按需加载 `@ffprobe-installer/ffprobe`；为 `common`/`server` 新增 `tsconfig.build.json`，构建产物 `ts-out/` 不再包含测试文件。`yarn.lock` 唯一包数由 1,784 降至 914（-48.8%），体积由 842 KB 降至 372 KB。
    -   **测试与 CI 提速** 客户端消除 `AddPreview`/`upscale-layer` 真实 `setTimeout` 空等、拆分 `RoomInteraction.component.spec.ts` 为 3 个并发文件并补齐 jsdom `getContext`/`submit` stub；服务端按 Vitest worker 隔离 SQLite 测试库、`NODE_ENV=test` 使用轻量 Argon2id 参数、修复 `redisV4Mock.ts` 长 TTL 32 位溢出并支持慢流单测短超时；精简 CI 中空转 Redis 服务与重复 lint 矩阵。
    -   **验证与升级** 本地全量 `yarn lint-ci`、`yarn build`、生产 ESM `--validate`、`yarn npm audit --all --severity high`（0 告警）、`scripts/check-runtime-dependencies.mjs` 与 3,756 项全套件测试（含 `ott-edge` 与 tooling）全部通过；GitHub Actions `CI`（15/15）、`Rust`、`CodeQL` 全绿。相对 v1.5.22 **无功能/界面/API 变更，无数据库迁移或新增配置**，可直接拉取 `v1.5.23` 镜像原地重建升级。

-   **v1.5.22（2026-12-24）**
    -   **分享卡片匿名访问修复** v1.5.21 上线后发现 `GET /api/room/:name/og-image.png` 与 `og-image.svg` 位于 API 鉴权中间件之后，链接预览抓取器不带令牌会收到 401，分享卡片图片无法显示。现将两个公开图片路由拆到独立路由 `server/api/room-share-card.ts`，在 `server/api.ts` 的鉴权中间件之前挂载，保留 60 秒缓存、`stale-while-revalidate` 与按 IP 限流；私密、未列出、有密码或不存在房间仍返回默认卡片，不泄露房间信息。
    -   **验证** 新增通过完整 `buildApiRouter()` 匿名访问 `og-image.svg` 的回归测试（无需令牌返回 200 与缓存头），分享卡片、存储与缓存头测试 19 项通过；本地 `yarn lint-ci`、`yarn build` 通过。相对 v1.5.21 无新增迁移、依赖或配置变更，其余说明同 v1.5.20。

-   **v1.5.21（2026-12-24）**
    -   v1.5.20 因新增的 `sharp@0.35.2` 触发 `yarn npm audit` 高危告警（GHSA-rgj7-g3m4-5g8c、GHSA-wq5f-xc86-pv6w），CI 未发布镜像；v1.5.21 升级依赖后重新发布。
    -   **依赖修复** 将服务端 `sharp` 精确版本从 `0.35.2` 升级到 `0.35.6` 并更新锁文件；分享卡片 PNG 栅格化行为不变。本地 `yarn npm audit --all --severity high` 无告警，分享卡片与存储相关测试 17 项通过。其余改动、迁移与部署步骤同 v1.5.20。

-   **v1.5.20（2026-12-24）**
    -   **房间协作与治理** 新增聊天历史补发（`room.chat_history_size`，默认 50、上限 200，仅内存保留，加入时补发最近消息）、按身份临时禁言（5/15/60 分钟，登录用户按账号、游客按 token 哈希，重连后仍生效，到期自动解除）与房主转移（目标须已登录且在房、60 秒过期、可拒绝/取消，接受后旧房主降级为 `RegisteredUser`，永久房同步持久化 owner 与角色）。新增 `manage-users.mute` 权限与 `ROOM_PERMISSIONS_REVISION = 2`，旧房间装载时自动补齐该权限位。永久房创建支持登录用户直接成为房主，匿名创建返回一次性 `claimSecret`，服务端仅保存 SHA-256 哈希；`room.allow_anonymous_permanent_rooms` 默认 `true`（启动告警），公开部署建议设为 `false`。
    -   **搜索、队列与导入** 房间列表支持服务端关键词搜索 `q`（名称/标题/描述，大小写不敏感，最长 64 字符）与 `open=1` 无密码筛选，在线房与永久房合并分页；队列上限可配置 `room.max_queue_items`（默认 200，1–1000）、导入行数上限 `room.max_queue_import_lines`（默认 200，不超过队列上限），REST/WS 单请求批量上限统一为 50；队列添加与导入按批计费，补齐缺失/无效 token 的 401 与权限拒绝 403；客户端显示队列容量、批量导入进度、取消与部分失败汇总。
    -   **语音、移动端与 PWA** 语音消息下发 `maxParticipants`，界面显示当前/上限、满员禁用加入并保留服务端最终裁决；加入前预检浏览器采集能力、安全上下文、设备与麦克风权限，分类提示 `mic-permission`/`mic-no-device`/`mic-busy`/`insecure`/`unsupported`；补齐移动端语音控制条、竖屏聊天与窄屏交互；新增 PWA 安装引导（帮助页安装按钮、iOS/Android/桌面说明、安装事件捕获与 standalone 检测）。
    -   **分享卡片与系统分享** 公开房页面注入 OG/Twitter 元数据，提供 `GET /api/room/:name/og-image.png` 与 `og-image.svg` 动态分享图（1200×630，`sharp@0.35.2` 栅格化，CJK 字体探测与静态默认图回退，60 秒缓存与限流）；私密、未列出、有密码或不存在房间返回默认卡片并 `noindex`，不泄露标题、内容、密码或媒体地址。`ShareInvite.vue` 增加系统分享按钮（title/text/url，不支持完整内容时退回只分享链接），失败时提示复制链接。`robots.txt` 允许抓取房间页、仅禁止 `/api/`。
    -   **可观测性与安全边界** `/api/status` 增加 `maxQueueItems`、`maxQueueImportLines` 与数据库/Redis 依赖探测（缓存、超时、失败返回 503），新增 `TRUST_PROXY=0` 收到转发头时的一次性告警；同步更新 Cloudflare 预览版队列上限字段与部署文档（运行镜像安装 `fontconfig`、`fonts-wqy-microhei`）。
    -   **验证** 本地 `yarn lint-ci`、`yarn build`、`NODE_ENV=test yarn test` 全部通过（client/common/server 共 3,692 项测试通过，另有跳过项）；新增分享卡片、聊天历史/禁言/房主转移、永久房认领、队列上限、房间搜索、PWA、移动端等回归测试。未执行 Cypress 移动端 e2e、公网平台 OG 抓取与真机语音验收。
    -   **升级** 相对 v1.5.19 新增 1 个数据库迁移 `20261224100000-add-room-claim-secret-hash.js`（`Rooms` 增加可空 `claimSecretHash` 列）；新增服务端依赖 `sharp@0.35.2`，运行镜像已包含中文字体，自行构建镜像或裸机部署需安装 `fontconfig` 与中文字体。按部署指南备份数据库与 `.env` 后拉取 `v1.5.20` 镜像并 `docker compose up -d`（自动执行迁移）；回退应用可保留该新增列。

-   **v1.5.19（2026-12-21）**
    -   v1.5.18 因异步拆包 `VideoQueueItemEditDialog` 后单元测试未等待弹窗挂载完成，CI 未发布镜像；v1.5.19 补齐等待后正式发布。
    -   **视觉与中文字体升级（Cinema Obsidian）** 重构默认 `obsidian` 主题为中性影院黑曜石配色（底色 `#0c0d10` / 象牙白主按钮 `#ebedf2` / 克制矿青点缀 `#82c4c4`，11 套主题 / 143 组对比度全过），为 `zh-CN` 单独配置无衬线中文字体栈（优先 `PingFang SC`、`HarmonyOS Sans SC`、`MiSans`、`Noto Sans SC`）并收紧字重与层级；去除 `PageHeader` 左侧竖条与 `MyRooms` 虚线空态框，统一 `CreateRoomForm`、`ForgotPassword` 描边输入框、筛选药丸及 `RoomCard` 程序化胶片海报细节。
    -   **阶段 A–C 交互修复与小组件** 修复非 HTTPS 下 `GET`/`HEAD` 请求未携带 Bearer 鉴权、`LogInForm` 未失焦锁死提交、`CreateRoomForm` 短中文房名短链隐藏、Toast 合并误伤普通提示、`D`/`Shift+D` 快捷键分离，以及房间直链刷新时 `room-server-bridge.ts` 同步抛错丢失登录态并误报网络错误的根因缺陷；新增在房状态胶囊与侧栏成员去重（空闲且侧栏展开时隐藏冗余胶囊，播放中保留同步状态并支持一键跳至成员）、全站浮层与弹窗统一补齐 `×` 关闭入口、约片放映票 `ScreeningTicket`（支持 `.ics` 日历导出、房内导出自动收起与 `×` 记忆关闭）、片尾下一集倒计时胶囊 `UpNextPill`、无声轻互动 `QuietReactions`（纯内存非持久化广播、800ms 节流与设置开关）、`Shift+D` 影院关灯与片尾落幕卡；按需异步拆包 `ScreeningTicket`、`UpNextPill`、`QuietReactionOverlay`、`VideoQueueItemEditDialog`。
    -   **安全与架构收敛** 统一 `common/public-video-source.ts` 脱敏实现并收敛 SSRF 与转码网关校验（`ffprobe`、解析器、`deploy/transcoder/server.mjs`），抽离 `RoomPersistenceCoordinator` 统一房间持久化写入，`/api/playback/quality` 改为按令牌限流，`/api/status` 返回 `discordEnabled` 供登录页按需展示 Discord 入口；同步更新 Cloudflare 预览版 (`packages/ott-edge`) 与设计/实施文档（[UI 设计与多端审查](ui-design-and-client-audit.zh-CN.md)、[UI 实施蓝图](ui-implementation-blueprint.zh-CN.md)）。
    -   **升级** 相对 v1.5.17 **无新增数据库迁移**；备份数据库与 `.env` 后拉取 `v1.5.19` 镜像原地重建即可（`deploy/transcoder/server.mjs` 如有独立部署请按需同步重建）。

-   **v1.5.17（2026-12-17）**
    -   **核心热修（限流、保留房间与推送）** 下调通知收件箱、推送配置、关注状态、公开主页与共看接口的高频只读限流扣点（`GET /api/notifications` 由 60 点降至 1 点，其余只读降至 2–5 点），客户端收件箱新增 30 秒前台切回刷新节流与 `Retry-After` 429 退避，避免登录后持续观看触发全 IP 限流；修正 `KeepRoomBanner` 对已登录用户的判断，恢复「保留房间」入口；修复 `installServiceWorker()` 错失 `window.load` 导致首次访问无法注册 Service Worker 的问题，并在开启浏览器推送前先确认或按需注册 SW。
    -   **屏蔽、举报与社区闭环** 客户端新增 `blocks` store，登录后同步 `GET /api/user/blocks`，在账户页提供「已屏蔽用户」管理与解除入口，并在同房聊天、房间便签（按已登录作者精准区分，不误伤同名游客）与 WebRTC 语音中即时屏蔽；将 `<ReportDialog>` 移出悬浮 `v-menu` 防止桌面端悬停失焦闪退；服务端在 WebSocket `reauthenticate`、REST `getRoomChecked` 与关注房间接口补齐屏蔽校验，并在拉黑时实时移出房主在线房间内的被屏蔽者。
    -   **片源编辑、字幕与播放交互** 为正在播放的视频补齐编辑与上传外挂字幕入口（上传即应用、支持全屏弹窗），本地字幕读取自动识别 UTF-8/UTF-16 BOM 并在 UTF-8 失败时回退 GB18030，规范化 `srtToVtt()` 时间轴（1 位小时/无小时位补零、仅处理时间轴行、清理 `{\...}` 标签）；修复命令面板切换语言不即时生效的问题并补齐 `[` `]` `C` `P` `W` `I` `N` `V` `S` 全部 9 个快捷键绑定；修复清晰度面板越界崩溃、桌面全屏鼠标误触亮度/音量手势、`DirectPlayer` CORS 回退音量飙升 100% 以及过期本地 token 触发 WS `4004` 后不自愈的问题。
    -   **数据生命周期与安全收敛** 公开主页与离线关注列表统一遮蔽密码房片源并经 `sanitizePublicVideoSource()` 脱敏；Web Push `endpoint` 强制 HTTPS 与主流浏览器推送服务商白名单（拒绝私网/IP/非标端口）、限制单用户最多 10 个订阅、连续失败 5 次或历史非法 endpoint 自动清理；Discord OAuth 启用 `state: true` 防 Login CSRF；`SubtitleUploads` 增加临时房卸载与每小时孤儿清理及永久房 50 条配额自动淘汰最旧未引用字幕；`deleteRoom()` 级联清理 `RoomSubscriptions` 与 `RoomVisits`；`roomToDb()` 保留 `passwordHash`；放映预约提醒过滤被房主屏蔽的用户及私密/密码房外部订阅者；修复 `GET /api/user` 异常态挂起；移除 `deploy/gatus/config.example.yaml` 中的真实公网 IP；在 `publish-image.yml` 补齐推送前与容器内只读生产 ESM `app.js --validate` 冒烟门禁。
    -   **Cloudflare 预览版与文档卫生** `packages/ott-edge` 支持中文/Unicode 房名解码与校验、兼容 `subtitleUrl: null` 清空字幕，客户端为保留房间、关注、密码、上传字幕、便签与多行导入补齐 `isEdgePreview` 门控；同步更新架构与工作手册至 Pinia 架构并清理无引用死文件 `client/src/models/vuex.ts`。
    -   **验证** 累计新增 114 项单元测试与组件测试；本地全量检查（3,512 项测试、lint-ci、build、生产 ESM `--validate`）全部通过。
    -   **升级** 相对 v1.5.16 新增 1 个数据库迁移：`20261220100000-add-room-notes-author-logged-in.js` 为 `RoomNotes` 增加 `authorIsLoggedIn` 布尔列（默认 `false`）。按部署指南备份数据库与 `.env` 后拉取镜像并执行 `docker compose up -d --no-build`（自动执行 `migrate` 服务）；回退应用可保留该新增列。

-   **v1.5.16（2026-12-17）**
    -   v1.5.15 因测试代码中冗余的类型断言未通过生成文件一致性检查，未发布镜像。v1.5.16 移除该断言。
    -   **静态资源** 构建时为带哈希的 JS 和 CSS 生成 Brotli、gzip 副本，Node 服务按请求协商编码，保留原文和范围请求。视频码率、分辨率、播放器选档和缓冲策略保持不变。
    -   **性能与交互** 优化房间加载、队列渐进渲染、授权与重连、通知轮询、弹幕解析和服务端并发。详见[性能修复](performance-fixes.zh-CN.md)与[弱网实验](weak-network-experiments.zh-CN.md)。
    -   **升级** 从 v1.5.14 升级无需新增迁移或配置。需要回退时恢复原镜像并重建应用容器。

-   **v1.5.14（2026-12-16）**
    -   **构建修复** 修正服务端 `server/push.ts` 对 `web-push` 的导入方式：`web-push` 4.x 是纯 ESM 且没有 default export，改用命名导出 `sendNotification` / `setVapidDetails`。此前 `v1.5.13` 镜像启动时报 `The requested module 'web-push' does not provide an export named 'default'`，部署健康检查失败并已回滚到 v1.5.12，未影响线上。请使用 v1.5.14，不要使用 v1.5.13。
    -   **验证** 本地全量测试、lint、构建通过；发布镜像后在生产容器验证启动、健康检查、版本修订号与 `/api/notifications/config` 推送配置。
    -   **升级** 相对 v1.5.12 的数据库迁移与配置要求同 v1.5.13（11 个迁移、`web-push` 依赖、按需配置 `[push]` 与 `[security]`）。

-   **v1.5.13（2026-12-16）**
    -   **注意** 该标签构建的镜像在 Node ESM 下导入 `web-push` 失败，部署健康检查失败并已回滚，请使用 v1.5.14。
    -   **通知与回访** 新增 Web Push 订阅与预约放映提醒：永久房“约下次”可勾选“到点提醒我”并自动关注房间，房间头部提供关注铃铛；顶栏新增站内通知铃铛与未读角标（60 秒轮询、页面隐藏暂停），账户页可开关浏览器通知、预约提醒偏好并查看权限状态。见[通知与预约提醒](notifications.zh-CN.md)。
    -   **个人主页与名片** 成员名片改为可点击/触屏的 `v-menu` 资料卡并可进入公开主页 `/u/<username>`；主页仅展示签名、加入时间与公开永久房，账户页可一键隐藏主页。房间列表卡片显示房主与头像。见[头像与个人资料](avatars-and-profiles.zh-CN.md)。
    -   **小圈子社区** “我的房间”显示我关注的房间；账户页显示“一起看过的人”并可清除记录；新增屏蔽与举报（成员名片/主页入口、管理端 apikey 查询与状态流转）。明确不做公开动态流、关注数与私信。见[小圈子社区功能](community.zh-CN.md)。
    -   **状态管理与组件拆分** 客户端状态从 Vuex 迁移到 Pinia（`app`、`room`、`settings`、`users`、`events`、`misc`、`notes` store），并消除 store 与 HTTP/token 工具间的静态循环依赖；将 `Room.vue`、`Chat.vue`、`Account.vue`、`AddPreview.vue`、`EmbyBrowser.vue` 等大组件拆分为头部、侧栏、语音条、竖屏聊天栏、通知设置、资料卡等子组件与 composable，行为与路由保持不变；修复拆分后 `Chat.vue` 样式块残留导致的生产构建失败。
    -   **依赖与组件整理** 音量滑块从 `vue-slider-component`（beta）迁移到 Vuetify `v-slider`；队列拖拽改用 `sortablejs` 直接封装并保留权限与键盘排序；清理 `sortablejs-vue3`、common 未使用的 `lodash` 以及根目录错位运行时依赖。修复 SQLite 并发写入等待与测试隔离问题。
    -   **基线与留存指标** 新增低基数 Prometheus 计数（建房、入房、多人播放秒数、预约创建、通知发送/失败）；新增 `CoWatchDaily` 按天聚合共同观看秒数（HMAC 哈希、60 秒批量落库、90 天清理）。可选 CSP 强制开关 `security.csp_enforce` 默认关闭。
    -   **回归** 新增通知订阅/偏好/收件箱、预约提醒调度、房间关注、公开主页与隐私、举报/屏蔽、共同观看指标、滑块与拖拽排序、通知铃铛等测试；全量测试、lint、构建通过。
    -   **升级** 相对 v1.5.12 新增 11 个数据库迁移：`20261220000000-create-push-subscriptions.js`、`20261220010000-create-room-subscriptions.js`、`20261220020000-add-room-note-reminder-sent.js`、`20261220030000-add-user-notification-preferences.js`、`20261220040000-create-notifications.js`、`20261220045000-add-room-owner-index.js`、`20261220050000-add-user-profile-visibility.js`、`20261220060000-create-user-blocks.js`、`20261220070000-create-reports.js`、`20261220080000-create-room-visits.js`、`20261220090000-create-cowatch-daily.js`。新增服务端依赖 `web-push`；按部署指南备份数据库后执行 `yarn db:migrate`，按需在 `env/<环境>.toml` 或环境变量中配置 `[push]` 与 `[security]`（`deploy/next-compose.yml` 与 `.env.example` 已透传 `PUSH_*` 配置）。回退应用可保留新建表与可空列。

-   **v1.5.12（2026-12-15）**
    -   **账户与个人资料** 账户页改为紧凑的双栏布局：个人资料卡内联保存签名，邮箱、密码与 Discord 关联改为摘要行加对话框编辑。支持上传/移除头像（浏览器居中裁剪并压缩为 256×256，服务端按魔数校验 JPEG/PNG/WebP、上限 256 KiB），未上传时使用稳定的渐变首字母头像；签名上限 160 字。资料变更会通知同账号的其他连接刷新房间成员信息。见[头像与个人资料](avatars-and-profiles.zh-CN.md)。
    -   **成员名片** 房间成员列表中的注册用户显示头像名片；悬浮资料卡展示封面渐变、头像、身份/播放状态、个人签名、本房间停留时长、加入 OTT 时间与调试用成员 ID，并标记“这是你”。签名使用与卡片一致的纯文本样式。
    -   **房间与聊天** 房间名支持中文、字母、数字、连字符与下划线，WebSocket 连接会正确解码房间名。聊天消息显示本地时间并高亮 `@昵称`；浮动聊天窗口可拖动或键盘调整宽高、双击重置，尺寸随设置持久化。
    -   **队列与字幕** 有 `manage-queue.edit` 权限的成员可在队列项编辑框中修改直链 / HLS / DASH 视频地址，原地替换片源并保留队列位置、播放进度与共同书签，当前片源会重新准备首帧。支持上传本地字幕（`.vtt` / `.ass` / `.ssa` / `.srt`，最大 2 MB，SRT 自动转 VTT，每房最多 50 个，随机不可猜路径公开提供并在删除房间时清理）；HLS、DASH 也可使用外挂字幕。添加页支持整份队列多行导入：跳过空行与重复链接，按原始行号报告无效或读取失败的行，其余链接继续添加，单次最多 200 行并自动分批读取。见[操作说明](player-interactions.zh-CN.md)与 [API 文档](api.yaml)。
    -   **Emby 与转码** Emby 多音轨片源可选择音轨，选择非默认音轨会自动启用转码网关并把流索引交给网关；转码网关按索引选流并返回音轨列表。网关模式不再回退到带 Emby 令牌的字幕或封面地址，避免令牌随队列元数据泄露。见 [Emby 说明](emby.zh-CN.md)。
    -   **回归** 新增/更新账户、头像、成员名片、聊天时间与 @、浮动聊天尺寸、队列换源、字幕上传与解析、多行导入、Emby 音轨与转码安全测试；全量测试、lint、构建通过。
    -   **升级** 相对 v1.5.11 新增 3 个数据库迁移：`20261216120000-create-subtitle-uploads.js` 创建 `SubtitleUploads` 表，`20261216140000-add-user-avatars.js` 创建 `UserAvatars` 表并给 `Users` 增加可空 `avatarVersion` 列，`20261216150000-add-user-bio.js` 给 `Users` 增加可空 `bio` 列。按部署指南备份数据库与 `.env` 后执行迁移并切换镜像；回退应用可保留新表与可空列。

-   **v1.5.11（2026-12-15）**
    -   **构建修复** 固定服务端 TypeScript 的 `rootDir`，让生产构建稳定输出到 `server/ts-out/server/`，并同步镜像入口、`start-lean` 与镜像依赖检查；此前 `v1.5.10` 镜像缺少入口文件，部署时自动回滚，未上线。
    -   **验证** 本地全量测试、lint、构建通过；主干 CI、Rust 与发布镜像依赖检查通过。Chrome、Firefox 与 macOS WebKit 实测通过。
    -   **升级** 相对 v1.5.9 无新增数据库迁移。按部署指南备份数据库与 `.env` 后切换镜像并重建应用容器；请使用 v1.5.11，不要使用 v1.5.10。

-   **v1.5.10（2026-12-15）**
    -   **注意** 该标签构建的镜像入口路径错误，部署健康检查失败并自动回滚，请使用 v1.5.11。
    -   **房间与播放器架构** 服务端拆出房间状态投影、权限策略与撤销匹配，去掉三组静态循环依赖并加入模块边界检查；客户端把播放器字幕命令与状态回报分离，统一倍速写入，并抽出房间页头部、侧栏、邀请、命令菜单与超分生命周期的组合式模块。房间协议、持久化数据与校时行为不变。见[架构总览](architecture.zh-CN.md)。
    -   **移动端竖屏聊天** 窗口态竖屏聊天从播放器浮层改为视频下方紧凑栏，消息不再遮挡画面。打开聊天时画面固定在可视区顶部，聊天面板贴合软键盘上沿，关闭后恢复原滚动位置；全屏受限提示改为 3 秒短暂内容提示。见[操作说明](player-interactions.zh-CN.md)。
    -   **播放** macOS WebKit 上关闭实时倍速微调，避免正常倍速播放时反复调速造成顿挫与画面倒退；倍速微调控件在 WebKit 上禁用并说明原因，已保存的偏好不被覆盖。见[实测与限制](playback-sync.zh-CN.md)。
    -   **权限与会话** 登出用户的过期身份不再获得已注册角色基线；会话过期提示回调抛错不再覆盖原始 401；超分生命周期卸载后不再启动渲染器；捏合缩放不再被误判为打开软键盘。
    -   **文档与仓库整理** 过期审查、Windows 验收与调研记录移入 `docs/archive`；部署与上游说明移入 `docs/`；删除失效的根目录脚本和上游遗留配置。根目录只保留入口文档、许可证与构建配置。
    -   **回归** 新增房间权限、会话过期、竖屏视口、超分生命周期、模块边界与移动端竖屏聊天测试。全量测试、lint、构建通过；Chrome、Firefox 与 macOS WebKit 实测通过。
    -   **升级** 无新增数据库迁移。按部署指南备份数据库与 `.env` 后切换镜像并重建应用容器。

-   **v1.5.9（2026-12-15）**
    -   **房间界面** 重排播放器下方的整组标签页。队列按行显示，去掉重复占位图和完整地址，补充待播总时长。添加页提供可点的示例。设置按用途分区并保留切页前的修改。窄屏常驻文字标签，便签保留回看时间与片名。见[操作说明](player-interactions.zh-CN.md)。
    -   **弹幕** 修复跳转后密集文字挤到首行的问题。滚动与固定弹幕共用排道，缩小画面时重新分配，顶部为片名留白。
    -   **共同进度** 便签和播放器下方显示可用的剧名与季集，异源记录仍可读。历史标记按片源指纹补齐，无法匹配时保留时间。无需新增迁移。
    -   **播放** 修正 Mac Safari 正常倍速下反复调速引起的顿挫与画面倒退。小幅偏差改用固定 2% 调整，追齐较慢。见[实测与限制](playback-sync.zh-CN.md)。
    -   **字幕和画质** HLS、DASH 换片时清空旧轨，清单到达前的关闭操作生效。超分初始化期间改变视频区域，显示画面前复核画布尺寸。见[画质说明](video-enhancement.zh-CN.md)。
    -   **预约与开房** 提交预约时检查是否刚过期，保留留言并提示改选。首次排片时取消开房，迟到的成功或失败不再跳转或弹错。
    -   **隐私** 队列、片名和共同进度过滤带凭据的元数据，保留普通标点。公开目录和房间广播也会清理地址中的认证信息。首页仅为能在公开目录首页确认的无密码永久房显示进度和预约。「我的房间」沿用房主列表核对。
    -   **回归** 新增字幕换源、预约过期、超分异步尺寸、取消开房、首页回访、媒体标题及公开目录脱敏测试。Chrome 和 Firefox 检查了桌面、横屏和 320 至 390 像素窄屏的房间操作。

-   **v1.5.8（2026-12-15）**：共看分支预览一至十三合并发布。新增共同观看进度与预约、房间便签串行写入与草稿保留，修复弹幕卡顿/掉帧与播放稳定性，完善字幕、画质增强、移动端布局与首页邀请流程。
    -   **升级**：先备份数据库。迁移 `20261214120000-add-room-note-moment.js` 为 `RoomNotes` 增加可空 JSON 列 `moment`，已有便签保持原样；回退应用可保留该列。其余细节见下方各预览条目。

-   **共看分支预览十三（2026-12-15，未发布）**
    -   **弹幕与视频** 减少开弹幕后视频掉帧的风险。画布按在屏弹幕占用的纵向范围分配，固定文字不变时不反复重绘。高像素密度屏幕上，覆盖范围大时只降低弹幕层的渲染分辨率。
    -   **播放与缩放** 保留滚动弹幕的小数位移，暂停时缩放不再重复绘制同一帧。未改字幕、视频解码或房间校时。实测结果和物理撕裂的验证边界见[预览十三对照](archive/windows-preview13.zh-CN.md)。

-   **共看分支预览十二（2026-12-15，未发布）**
    -   **滚动弹幕** 修复视频流畅时弹幕仍间歇停顿或突然加速的问题。按显示帧时间与播放倍速推进，保留不足一个像素的横向位移。已知缓冲时停止，恢复后跟随视频。
    -   **共看跳转** 避免暂停和跳转完成时重复重排弹幕，保留暂停拖动后的即时回显。未改房间校时或字幕逻辑。见[双浏览器逐帧对照](archive/windows-preview12.zh-CN.md)。

-   **共看分支预览十一（2026-12-15，未发布）**
    -   **便签** 同一房间只剩一个名额时，并发提交不会同时成功。收到对应广播后再清空，切到聊天或窄屏保留本页文字草稿；超时不会自动重发。
    -   **继续共看** 「我的房间」和首页共用本机最近房间的共同进度和预约，不额外拉取每个房间的内容，进房不自动跳转。日历提示页面隐藏时暂停，返回时立即核对。
    -   **字幕** 外挂字幕下载、原排版启动与手动补绘有分阶段超时。能转换的 ASS 在原版无响应时保留对白；复杂轨道提示失败，不强行简化。
    -   **画质** 设置页延迟探测显卡。增强关闭时不再为闲置画布创建 WebGL 上下文；清晰化增加实际尺寸，影视和 WebGL2 Anime4K 在窗口缩放后刷新读数。
    -   **窄屏** 便签、设置和队列切换时不再横向撑开页面，保留底部设置按钮的吸附行为。
    -   **Windows** 修正 Yarn 启动环境变量，支持本机监听和独立的开发代理目标。见[接手步骤](archive/windows-handoff.zh-CN.md)与[双浏览器验收](archive/windows-preview11.zh-CN.md)。

-   **共看分支预览十（2026-12-15，未发布）**
    -   **字幕启动** 原排版准备较慢时，普通 ASS / SSA 先显示对白。快速启动时直接显示原版。
    -   **轻量对白** 本机可选。能转换的轨道使用浏览器字幕时钟，跳过原排版渲染器。含定位、特效或重叠对白的轨道仍使用原排版。
    -   **切换** 复用已下载的字幕文件。切回原版时保留当前对白，直到画布就绪。换轨和关闭会释放临时轨道。
    -   **异常处理** 原渲染器加载失败时保留可读对白，菜单说明实际显示方式。浏览器拒绝轻量轨道时尝试原排版。
    -   **桌面与横屏** 控制栏与设置共用首次打开时加载的字幕面板。单轨与关闭并排，选中轨道有勾选标记。菜单避开进度条，选项至少高 44 像素，矮屏可滚动。
    -   **验证** Chrome 和 Firefox 各测三类本地片源，轻量模式切轨时均未重载视频。另测慢启动、加载失败与全屏。见[字幕说明](player-interactions.zh-CN.md)和[Windows 接手步骤](archive/windows-handoff.zh-CN.md)。

-   **共看分支预览九（2026-12-15，未发布）**
    -   **共看同步** 换字幕和补充标题、时长时保留当前进度与连续缓冲，避免校时器误暂停、跳转或反复显示准备视频。
    -   **暂停看字幕** ASS / SSA 在切轨、拖动结束或重新出画面时按当前时间补绘，等待定位时隐藏旧字幕。
    -   **横屏** ASS 画布给控制栏与视频详情留出空间，收起后回到原位。
    -   **字幕样式** 外挂 WebVTT 与可调的 ASS 底部居中对白共用本机放大与底衬开关。关闭后恢复片源样式。
    -   **选轨** 关闭字幕后，本片更换外挂地址或再收到轨道列表时保持关闭。重选失效的 WebVTT 可以重试，失败时播放器内有提示。
    -   **资源释放** 离开慢速 ASS 轨道时可取消下载。切片时已取消的 WebGPU 初始化不会再报成显卡故障。
    -   **验证** 本轮桌面校时修正前后各切换 72 次字幕，意外暂停并定位从 8 次降至 0 次。见[同步实测](playback-sync.zh-CN.md)和[字幕说明](player-interactions.zh-CN.md)。

-   **共看分支预览八（2026-12-14，未发布）**
    -   **手机横屏** 网页内全屏的旋转状态会随播放器更新保留。进度条、快进后退、亮度与音量按画面方向响应。
    -   **进度预览** 调整窗口或侧栏后重新定位时间提示，隐藏时归中，避免切回竖屏时页面向右多滚。
    -   **房间顶部** 长房名给操作预留空间，窄屏把连接状态与房名放在同一行。命令、可见性、邀请与偏好按钮的高度至少 44 像素。
    -   **设置** 矮屏可固定分类和关闭键，方向键切换分类，Home 和 End 跳到首尾。全屏的命令面板、偏好和嵌套的下拉列表均在视频容器内显示。
    -   **邀请** 全屏从齿轮菜单邀请，复制失败可手动复制。根据浏览器的分享能力显示入口，忽略上个房间迟到的复制结果。
    -   **开房** 首页接受同源媒体文件，保留地址参数。房间路由和配置过的短链接仍优先按邀请处理。
    -   **验证** Chrome 和 Firefox 本地对照桌面、窄屏、原生网页全屏和模拟旋转。手机真机和实际对外分享未测。见[播放器交互说明](player-interactions.zh-CN.md)。

-   **共看分支预览七（2026-12-14，未发布）**
    -   **直接点播** 缓冲重新充足却仍然卡住时，尝试在同一帧恢复。限制重复定位，保留原有超时重载。
    -   **缓冲提示** 去掉重复横幅，改用半透明小窗展示等待和可播秒数。点击折线图可查详情，等待超过 15 秒可在原处重试本机。
    -   **视频详情** 把播放状态、等待、前方余量和房间偏差提前，减少横屏滚动。
    -   **字幕** 桌面和横屏给 WebVTT 和缓冲提示留出详情面板右侧的空间。窄竖屏详情移到播放器下方，全屏时收在顶部。
    -   **操作** 详情打开后可直接用键盘滚动，按 Esc 或单击画面空白处关闭。关闭键与重试键的高度至少 44 像素。
    -   **验证** 本地 Firefox 弱网 MP4 累计等待由 7.93 秒降至 6.19 和 7.18 秒，后一次包含再次等待。双浏览器各测八种宽度，样片字幕与详情相交由各 6 组降至 0 组。见[复测记录](playback-sync.zh-CN.md)与[界面说明](player-interactions.zh-CN.md)。

-   **共看分支预览六（2026-12-14，未发布）**
    -   **缓冲** MP4、HLS、DASH 根据当前进度读取连续余量，避免使用过期数据或把缺口以后的内容算进去。
    -   **共看同步** 卡顿后暂缓跳到没有缓存的房间位置。12 秒内优先等落点后也有余量，再直接跳到已缓存的帧。主动拖动立即执行。
    -   **倍速** 网络刚恢复时避免提速耗光余量。高速播放时为跳转留出更多可播时间。
    -   **DASH** 支持零速率时让音视频一起等较慢的轨道，恢复时使用最新房间倍速。
    -   **下集预取** 当前片缓冲告急时立即取消预取，系统省流量时不预取。
    -   **播放详情** 增加本片缓冲次数、累计时长和追上房间后还可连续播放的秒数。
    -   **验证** 本地两种浏览器、三种片源限速复测，第 27 秒与模拟房间相差 17 至 58 毫秒。Firefox MP4 首次等待仍较长。详见[限速对照](playback-sync.zh-CN.md)。

-   **共看分支预览五（2026-12-14，未发布）**
    -   **轻量超分** 核显或触屏设备的 AI 快速档开启自动降档时优先使用 WebGPU 模型 M。关闭自动降档可切回原模型 A，画质细节可能有差异。
    -   **切换画质** 分辨率变化时先显示原视频，避免旧画面定格。旧渲染器结束时不会解除新画布配置。
    -   **桌面布局** 拖动侧栏或切换影院模式后，根据视频实际尺寸更新画布。输入和输出都没变时继续复用管线。
    -   **增强菜单** 六个档位的点击区均高 44 像素，隐藏无效的锐化滑块。可点击实际模型和输出尺寸打开详情，查看 WebGPU 队列延时。
    -   **横屏交互** 齿轮菜单避开控制栏，滚动时固定返回键。通知移到导航下方，降档通知给出实际目标。
    -   **验证** Apple M5 本地 720p30 短片各测 9.1 秒。Chrome 的 MP4、HLS、DASH 媒体丢帧由 9、6、14 降至 0，三种格式均保留 AI 档。另测 1080p 转码片和五种视口。详见[测试条件与边界](video-enhancement.zh-CN.md)。

-   **共看分支预览四（2026-12-14，未发布）**
    -   **超分调度** 发现浏览器漏发视频回调时按已呈现帧数补绘。暂停、跳转、等待、后台和切片时停止补查，计数异常恢复原路径。
    -   **自动降档** 扣除已补回的帧，同时保留显卡队列和媒体管线丢帧判断。
    -   **窗口与换片** 输出和输入尺寸未变时保留 WebGPU 管线，避免拖动窗口或侧栏反复初始化。换片后阻止过期加载接管画布。
    -   **播放诊断** 按呈现计数差值计算帧率，独立显示绘制请求、显卡跳过和补绘状态。切片源后清空上一次的统计。
    -   **缓冲** 展示当前缓存段可回看时长和下一处缺口，不把跨缺口的数据算入连续缓冲。
    -   **横屏** 视频详情可滚动，关闭键固定在顶部。844×390 下实测底边从 430 降至 306 像素，距控制栏 8 像素。
    -   **验证** 本地 Chrome 与 Firefox 检查五种窗口及三种 720p 片源。Firefox 补绘后保留 AI 档，Chrome 仍触发降档。详见[实测范围](video-enhancement.zh-CN.md)。

-   **共看分支预览三（2026-12-14，未发布）**
    -   **首页** 原创湖畔插画随横竖屏选择尺寸，撤下模拟聊天和同步数字。开房与选片共用一个操作区，小屏导航保留清晰的品牌图标。
    -   **邀请入房** 输入框识别本站房间链接、路由别名与配置过的短链接。直接加入已有房间，格式错误时保留输入并提示修正。
    -   **回访** 最近房间提前到主操作区下方。临时房名称缩短，误删可在八秒内撤销，其他标签页的记录同步刷新。已过期约定自动隐藏。
    -   **房间列表** 可以同时筛选正在播放与无需密码的房间，显示已加载条数与匹配数，支持一键清空筛选和搜索。
    -   **分享** 保留房间大小写，移除网址查询和片段。复制失败弹出可手动复制的链接，支持系统分享的浏览器增加分享入口。
    -   **验证** Chrome 与 Firefox 本地检查 320 至 1440 像素、两种语言和明暗主题。验证清空输入、撤销、邀请跳转及剪贴板不可用时的全选。系统分享由访客发起，未向外发送邀请。

-   **共看分支预览二（2026-12-14，未发布）**
    -   **升级** 先备份数据库，执行 `yarn db:migrate`。迁移 `20261214120000-add-room-note-moment.js` 给 `RoomNotes` 增加可空 JSON 列，已有便签保持原样。回退应用可保留该列，删除列会丢失书签与时间。
    -   **共同进度** 永久房可以主动记下当前片源的播放位置。之后独自观看不会覆盖，进房时并列显示共同进度与当前进度。
    -   **同步跳转** 有权限的成员可带全房回到共同进度。切换片源后旧标记禁用，服务端也会拒绝途中换片的请求。
    -   **放映约定** 可单独约时间，也可同时标记位置、留言。按观看者的本地时间显示，保存超时保留草稿。
    -   **便签** 最近的未来约定置顶，可逐条查看、删除和跳回历史标记。删除后显示前一条共同进度。
    -   **回访** 首页为无密码的公开和未列出永久房显示本机最后收到的进度及未来约定。不会额外缓存片源地址、便签正文或片源指纹。
    -   **验证** 本地 Chrome 与 Firefox 双人联测走通记录、单人继续、回房选择、共同跳转、约定、刷新、换片和删除。使用本地视频和 SQLite，详见[使用说明](player-interactions.zh-CN.md)。

-   **共看分支预览一（2026-12-14，未发布）**
    -   **横屏布局** 手机横屏先显示完整影片和操作栏，标题与邀请入口移到画面下方。桌面开侧栏也会按剩余宽度调整工具栏。
    -   **播放交互** 播放键和跳转键保持 44 像素点击区，图标显示实际跳转秒数。桌面和紧凑菜单都在首次打开弹幕设置时加载面板。进度条支持方向键、Home、End 和翻页键。
    -   **字幕** MP4、HLS 与 DASH 共用事件驱动的 WebVTT 显示层，支持字号放大、深色底衬和控制栏避让。修复 Chrome 开启超分后原字幕与增强字幕重叠的问题。
    -   **ASS** 修复开发环境的加载路径。关闭字幕立即清理渲染器，换轨不再等待过期请求，限制高像素屏的渲染开销。
    -   **缓冲** HLS 不再将网络吞吐量当作视频码率，DASH 在切换清晰度时同步调整前向与回看预算。
    -   **超分** 修复 WebGPU 上传探测结束时过早销毁设备引发的解码中断。限制 Anime4K 的在途帧，连续测到漏帧时可更快降档，暂停与跳转后重新计时。
    -   **验证** Chrome 和 Firefox 实测 11 组视口。844 × 390 下操作栏从屏幕下方移到 y=314 至 390。用同一段 720p 本地测试片分别回放 MP4、HLS、DASH，开启超分后两款浏览器都能触发临时降档，仍需高码率外网片源和手机真机复验。详见[播放器说明](player-interactions.zh-CN.md)与[画质增强](video-enhancement.zh-CN.md)。

-   **未发布（`8d8ba2a` 之后）**：把「临时房间」接上「长期放映室」，让首页路径产生的房间能被留下。无数据库迁移（仅放宽一个应用层校验）。
    -   **保留房间（新增 `POST /api/room/:name/promote`）**：临时房间可原地转为永久房间，**名称与邀请链接不变**，同一请求内写入播放队列检查点；房主专属，无主房间由登录者认领，重复调用幂等。`server/room.ts` 的 `promote()` 同时刷新 Redis 快照（房间重建时 Redis 优先于数据库，只写库会让房间以临时身份回来并丢队列）。
    -   **修正房间名校验**：`Rooms.name` 的应用层校验由 `[3, 32]` 放宽到 `[3, 64]`。首页生成的临时房间名是 `uuidv4`（36 字符），此前**任何**此类房间都无法写入数据库，即临时房根本不可能被保存。
    -   **房间内提示**：`KeepRoomBanner.vue` 在临时房间且有队列时出现，仅对房主或无主房间的访客显示；未登录时打开登录弹窗，保存后写入本地「我参加过的房间」。新增 `misc/SET_LOGIN_FORM` 让页面能请求应用壳的登录弹窗。
    -   **自动播放引导**：浏览器拒绝无手势播放时（`mediaPlaybackBlocked` 此前只上报、无任何界面），`OmniPlayer.vue` 覆盖一层「点一下开始一起看」，整块画面可点。
    -   **首页**：新增「粘贴链接直接开房」（先排片再邀请，解析失败仍进入房间并提示）与「上次看到这里」（本地记录最近 6 个房间，可单独移除）。
    -   **验证**：服务端 1,345 项、客户端 1,433 项单测通过；`yarn lint-ci` 0 错误 / 23 条既有警告；`yarn build` 全工作区通过；本地启动服务端后以真实 HTTP 走通「注册 → 建临时房 → 加片 → 访客被拒 401 → 房主保留 200 → 房间 `isTemporary: false` 且队列仍在 → 出现在「我的房间」」。

-   **v1.5.7（2026-12-14）**：Quiet Cinema 界面、房间交互与播放性能更新。包含 PostgreSQL 索引迁移。
    -   **升级**：先备份数据库。迁移 `20261213100000-add-room-and-note-indexes.js` 在 PostgreSQL 为
        `Rooms(visibility, name)` 和 `RoomNotes(roomName, id)` 建索引，建索引期间可能阻塞写入；SQLite 不建索引。
        本次不改列或数据格式。应用回退可保留索引，切回原镜像；生产从 `v1.5.4` 升级时也要执行迁移。
    -   **界面**：首页、房间列表、我的房间和导航改为 Quiet Cinema 风格，新增 Obsidian 主题。房间采用通用侧栏、空房引导与即时偏好设置；修复命令面板开关与键盘导航。
    -   **播放**：重做进度条；弹幕缓存字形并限制画布像素，跳转后重放，默认透明度调整为 50%；字幕改用事件更新。
    -   **服务端**：合并仅由播放进度触发的历史队列写入，与换片、队列变更和房间卸载串行保存，失败后重试；调整房间列表展示、语音加入、弹幕代理和媒体探测逻辑。独立转码器需另行部署。
    -   **版本沿革**：`v1.5.5`（`f51ccc3`）发布了界面重做；`be810c9` 标注 `v1.5.6`，但未单独打标签。`6c28dd0` 回退界面后重新引入部分功能，本次以实际发布内容为准。

-   **v1.5.4**：多人同步起播与房间增量持久化重构、前端首屏拆包优化、全面 UX（P1/P2）修复，以及 Cloudflare Edge / Rust 采集器 / Grafana 面板可靠性修复（无数据库迁移）。
    -   **多人同步起播与缓冲准备（`common/`、`server/`、`client/`）**：
        -   客户端播放准备状态机（`client/src/util/playback-preparation.ts`）改为按本人、轮次、片源与播放器实例精确核对回执，避免多人换片时第二位观众无法回执或后台退出本轮后重复上报；等待界面（`MediaLoadingNotice.vue`）多人模式下显示服务端确认的就绪人数（单人不显示 `0 / 1`）。
        -   短片与片尾缓冲门槛统一收口至 `common/constants.ts`（`playbackReadyBufferSeconds`）：直链默认 3 秒、HLS/DASH 默认 6 秒，按有效片长与 `endAt` 剩余时间截断并修复 `position >= end` 处的边界跳变；`DirectPlayer.vue` 与 `OmniPlayer.vue` 在回位后复查缓冲。
        -   服务端起播调度器（`server/room-preparation.ts`）改用单调时钟计量等待与提前量，单人立即起播，多人均具备 RTT 样本时按最慢成员动态估算起播提前量，唯一就绪者退出或全员失去播放权限时自动撤销安排。
    -   **服务端房间增量同步与持久化（`server/`）**：
        -   `server/room.ts` 只读取并广播实际脏字段，纯内部变更不再发送空 `sync` 帧，临时房间跳过永久队列快照；以独立调度标记与 50 毫秒合并窗口防止高频修改无限延后，并修复持久化失败后 `throttledSync` 不再重排以及卸载前未重试失败 Redis 写入的漏洞；`server/storage/room.ts` 与 `server/ws-schemas.ts` 同步收紧。
    -   **前端入口瘦身与弱网健壮性（`client/`）**：
        -   `client/vite.config.js` 移除全量依赖强制合包、改用 Vue 运行时构建，`App.vue` 懒加载登录/建房弹窗表单，按需加载自定义媒体清单校验器；中文首页静态 JS gzip 体积由 369 kB 降至 271 kB（-26.6%），CSS 由 31.9 kB 降至 23.2 kB（-27.2%）；`check-bundle-css.mjs` 改为按清单去重校验。
        -   语言切换（`i18n.ts`、`LocaleSelector.vue`）只应用最后一次选择且仅在语言包加载成功后持久化设置；双击建房去重并在取消后忽略过期响应（`roomcreator.ts`）；Service Worker（`public/sw.js`）在缓存打开或读取异常时安全回源。
    -   **用户体验 P1（5 项）与 P2（15 项）全面修复（`client/`）**：
        -   **空房控制栏安全**：无片源（`!currentSource?.id`）时禁用进度条拖动与播放/音量/倍速/弹幕等控件，滑块增加 `max > 0` 守卫，消除空房点击进度条触发 `dragStartOnProcess` `TypeError`。
        -   **加片闭环**：预览项点击添加或立即播放后自动切至队列页、清空输入框并平滑滚动到播放器。
        -   **手机聊天与登录弹窗**：手机窗口模式下打开聊天改为固定全宽不透明底部抽屉（`50dvh`、最小 `280px`、支持底部安全区）；手机登录/建房弹窗启用全屏滚动、补齐可见关闭按钮、竖向分隔线在小屏改为横向、Discord 按钮底色加深至 `#4752C4`（对比度 6.27:1）、为全部密码框补齐显隐切换按钮。
        -   **房间设置与通知收敛**：移除 `RoomSettingsForm.vue` 的 `watchDebounced` 自动保存，统一采用显式「保存」；清除无效 `role="submit"` 并统一按钮对比度；`stores/events.ts` 抑制本人非可撤销事件（含 `ApplySettingsRequest`）与重复添加提示，不再弹出「房间发生了一个操作」或双条叠层通知。
        -   **移动端布局、文案、可访问性与分享**：手机端房间标签栏重排至分享卡之前（首屏可见）；房间标题在详情与列表页均为 2 行截断并适配手机横向卡片；竖屏全屏补充紧凑控制栏样式；无效 URL 提示改为清晰说明；邀请链接复制增加 `execCommand` 回退与失败可见反馈；补齐队列/便签标签 `aria-label` 与「改名」按钮一致命名；断线/房间不存在遮罩隐藏错位页脚；`index.html` 与 `manifest.webmanifest` 补齐 `viewport-fit=cover`、`og:image` 与统一主题色 `#04191c`。
    -   **Cloudflare Edge 预览版（`packages/ott-edge/`，`cloudflare-preview-0.1.3`）**：
        -   修复入口 `src/index.ts` 将跨请求 I/O Promise 缓存到模块变量并传入 `ctx.waitUntil` 导致的潜在 Cloudflare Error 1101，改为请求内局部调度并加 `try/catch` 隔离。
        -   修复快速房间将 `room-<uuid>` 写入 `title` 的问题（留空由前端统一展示「临时房间」）；持久化已跳过/失败准备者集合防止候选耗尽后循环重派；补齐 `SeekRequest` 终点边界、`status()` 时长回退与事件用户 `id`。
    -   **Rust 采集器与 Grafana 面板（`crates/`、`packages/ott-vis-panel/`）**：
        -   `crates/ott-collector` 复用单个 `reqwest::Client` 并改为并发拉取各 balancer，单节点超时/故障不再丢弃健康节点状态；修复省略 `collect_interval` 默认为 `0s` 的配置缺陷（默认 5 秒并校验非零）；改用 `tokio::time::interval`（`MissedTickBehavior::Skip`）、清理已移除节点的流任务，并修复 `event_bus.rs` WebSocket 断流后的任务退出与优雅停机；`crates/ott-common` 跳过空服务发现广播并在通道关闭时退出循环。
        -   `packages/ott-vis-panel` 将 `dedupeRooms` / `dedupeMonoliths` 与树遍历/合并改造为线性 O(N) 聚合与无展开栈溢出实现，修复 `superBoundingBox([])` 空输入与相邻层子节点重复问题。
    -   **验证**：`yarn npm audit --all --severity high` 0 告警；`yarn lint-ci` 退出 0（Biome 0 error、Prettier、TypeScript 5.9、ESLint 与 10 主题 130 对比对全过）；`yarn build` 全工作区通过；`scripts/check-runtime-dependencies.mjs` 退出 0；Rust `fmt` / `check` / `clippy -D warnings` / `doc -D warnings` 与非 harness 单测 44 项全绿；JS/TS 全套单测 2,905 项全绿（tooling 18、common 103、server 1,324、client 1,384 / 24 跳过、edge 37、ott-vis 2、datasource 6、panel 31）；并通过本地 `wrangler dev` + Playwright 桌面（1440×900）与手机（390×664）UX 路径实测。

-   **v1.5.3**：审计修复、仓库卫生与发布工具（无数据库迁移）。
    -   **安全修复**：`server/balancer.ts` 抽出 `toGossipRoom()`，让 `loaded` 广播与周期性 gossip 共用同一套脱敏规则；
        此前只有 gossip 做了 `hasPassword` 遮蔽，`loaded` 路径会把密码房的签名直链发给 balancer（已补回归测试）。
    -   **启动健壮性**：`initExtractor()` 的适配器初始化改为 `Promise.allSettled` + 每适配器 15 秒超时，
        单个第三方适配器抛错或网络挂起不再让整站无法启动（已补回归测试）。
    -   **日志与错误处理**：`serializeUser` 只记录用户 id（此前整对象含邮箱与密码哈希写进 silly 日志）；
        客户端 `onSync` 的异常不再变成 unhandled rejection。
    -   **体验**：`/api/room/list` 新增 `isPlaying`（仅已加载房间提供），房间列表卡片显示「正在播放」。
    -   **CI**：新增 `audit` job，`yarn npm audit --all --severity high` 成为门禁，防止高危/严重告警回流。
    -   **仓库卫生**：`deploy/collector.Dockerfile`、`deploy/balancer.Dockerfile` 基础镜像从已 EOL 的
        `buster`/`bullseye` 升到 `bookworm`；`docker/docker-compose.yml` 的口令改为
        `${POSTGRES_PASSWORD:-opentogethertube}` 并明确标注为本地开发用（同时移除废弃的 `version:` 字段、`redis` 固定 `7-alpine`）。
    -   **本地测试修复**：`client/vite.config.js` 的 test 配置把 `vuetify/styles` 直接解析到设置文件，绕开
        `vite-plugin-vuetify` 的虚拟模块（部分 Windows 环境下 Vitest 会以
        `/@id/virtual:plugin-vuetify:styles/...` 重新请求并加载失败），本地 124 个客户端测试文件恢复全绿。
    -   **发布工具与文档**：新增 `deploy/relay-image.sh`（GHCR 拉不动时的镜像中转发布）与 `deploy/gatus/`
        监控模板（域名解析 / 应用直连 / 公网入口 / 备用节点四条探针），用法见 `docs/deployment.zh-CN.md`。
-   **v1.5.2**：全工作区依赖大版本升级（消除全部 High/Critical 已知安全漏洞）、框架现代化、前端按需分块与文档同步（无数据库迁移）。
    -   **安全与核心运行时依赖升级（`yarn npm audit --all --severity high` 清零）**：
        -   移除含 6 个 High 级漏洞的废弃 `toml@3.0.0`，替换为现代标准解析器 `smol-toml@^1.9.1`（`server/ott-config.ts`、
            `server/config/config.mjs`）；移除已无必要的 `node-abort-controller`（直接使用 Node 22+ 原生 `AbortController`）。
        -   全工作区测试框架由 `vitest@^1.2.2` 跃升至 `vitest@^5.1.2` + `@vitest/coverage-v8@^5.1.2`（消除 2 个
            Critical 漏洞并与 Vite 8 原生对齐），顺带暴露并修复了服务端 4 处历史未 `await` 的 `.rejects.toThrow()`
            静默断言、1 处测试顺序耦合（`googledrive.spec.ts`）与 1 处 `mockResolvedValueOnce` 队列泄漏（`odysee.spec.ts`）。
        -   服务端核心运行时全面升级：`ws` `7 → 8.23.2`（适配 `WebSocketServer` 命名导出与 `RawData`/`Buffer` 回调签名，
            `scripts/check-runtime-dependencies.mjs` 最低版本基线同步升至 `8.23.0`）、`passport` `0.6 → 0.7.0`、
            `prom-client` `14 → 15.1.3`、`pg` `^8.23.1`、`argon2` `^0.45.3`、`winston` `^3.19.0`（补齐 `logger.ts`
            严格类型）、`axios` `1.22.0`、`supertest` `^7.3.2`。
        -   前端框架与播放器组件升级：`vue` `^3.5.47`、`vuetify` `^3.13.8`、`vue-router` `^4.6.5`、`vue-i18n` `^11.4.29`、
            `@vueuse/core` `^15.1.0`、`@tanstack/vue-query` `^5.108.7`、`hls.js` `1.7.5`、`dashjs` `5.3.0`、
            `jassub` `^2.5.38`、`vite` `^8.4.2`、`@vitejs/plugin-vue` `^6.1.1`、`vite-plugin-vuetify` `2.1.3`、
            `sass` `^1.109.0`、`@vue/test-utils` `^2.6.0`、`jsdom` `^26.1.0`。
        -   统一全仓工具链：`typescript@5.9.3`、`@biomejs/biome@^2.6.11`（完成配置迁移、移除 19 条失效抑制注释并排除
            生成的 `_theme-vars.generated.scss`，达到 0 error / 0 warning）、`prettier@^3.10.2`。
    -   **前端性能优化、框架现代化与细节修复（`client/`）**：
        -   `AddPreview.vue` 对 2,165 行的 `EmbyBrowser.vue` 启用 `defineAsyncComponent` + `v-if="showEmby"` 按需加载，
            从首屏房间包中剥离 43.4 kB JS + 9.8 kB CSS 独立异步块。
        -   `i18n.ts` 切换至 Vue I18n v11 Composition API 模式（`legacy: false, globalInjection: true`），消除遗留模式
            废弃告警。
        -   `vite.config.js` 启用 Dart Sass `modern-compiler` API；修复 `Room.vue` 非 scoped 样式中无效的 `:deep(...)`
            选择器，恢复标签页切换滑动动画并消除 15 条 LightningCSS 压缩告警。
        -   `index.html` 中文化 `<html lang="zh-CN">` 与页面/Open Graph 元信息；`cinema.scss` 扫描线改为使用主题变量
            `--v-theme-background`，改善浅色主题视觉表现；`RoomSettingsForm.vue` 为无修改权限的观众增加只读提示条；
            清理 `BilibiliPlayer.vue` 无效模板引用。
    -   **服务端启动与日志脱敏加固（`server/`）**：
        -   `server/app.ts` 在 `server.listen(...)` 之前 `await initExtractor()`，确保媒体信息提取器就绪后再对外提供服务。
        -   `server/api/data.ts` 新增 `redactPreviewInputForLog()`，写入日志前剥离预览 URL 中的查询参数、锚点与凭据，
            避免 Emby `api_key` 或预签名链接泄漏至服务端日志。
    -   **文档同步**：同步更新 `docs/architecture.zh-CN.md`、`docs/ai-handbook.zh-CN.md`、`docs/room-notes.zh-CN.md`
        与 `docs/upstream.md`，清除已删除幽灵组件与旧版本快照引用。
    -   **验证**：`yarn npm audit --all --severity high` 0 漏洞；`yarn lint-ci` 退出 0（Biome 0 error / 0 warning、
        Prettier 通过、TypeScript 5.9 0 error、10 主题 130 对比对通过）；`yarn build` 全工作区通过；
        `scripts/check-runtime-dependencies.mjs` 退出 0；全套跟踪单测 2,842 项全绿（tooling 18、client 1,351 / 24 跳过、
        server 1,300、common 103、edge 32、ott-vis 2、datasource 6、panel 30）。

-   **v1.5.1**：移动端播放卡顿根治、客户端/服务端核心架构重构、上游可靠性移植与体验细节修复（无数据库迁移）。
    -   **播放同步与移动端卡顿修复（`client/`）**：
        -   修复关闭「曲率弯曲」（或临时倍速/不支持速率微调的片源）时，`playback-sync.ts` 仍以 0.4s 阈值与
            1.75s 冷却反复触发硬 seek，以及硬 seek 时叠加 `seekLeadSeconds` 导致越追越偏、每隔几秒卡顿一次的循环
            （无曲率弯曲时收紧为 1.0s 触发阈值、8s 冷却并封顶 seek lead 为 0.5s，且不污染学习到的 `seekLeadSeconds`）。
        -   修复 `microBend → bend` 切换同 tick 写两次 `playbackRate` 的抖动，消除重复音频重采样。
        -   `media-session.ts` 对 `MediaMetadata` 与 `playbackState` 写入去重，避免 Android Chrome 通知栏高频
            重绘触发音频焦点抖动。
        -   `stores/room.ts` 对未变化的 `REANCHOR_FROM_SERVER_CLOCK` 跳过无效写入，并消除 `stateupdate` 中对
            Vuex 状态的直接修改；内部 seek-hold 暂停不再闪现控制栏、闪烁 MediaSession 或重复触发 `applyIsPlaying()`。
    -   **前端架构重构（`client/`）**：
        -   统一原生 HTML5 播放器底座：新增 `NativeVideoShell.vue`、`useNativeVideoPlayer` 与 `useJassubSubtitles`，
            重构 `DirectPlayer.vue`、`HlsPlayer.vue` 与 `DashPlayer.vue`；根除 `DashPlayer` 双 `createMediaSeek`
            缺陷并补齐外挂 VTT/ASS 字幕支持（`OmniPlayer.vue` 透传 `subtitleUrl`）。
        -   拆分 `Room.vue` 巨石（净减 ~1,250 行）并删除三个不可见幽灵组件（`ServerMessageHandler.vue`、
            `WorkaroundPlaybackStatusUpdater.vue`、`WorkaroundUserStateNotifier.vue`），下沉为
            `room-server-bridge.ts`、`room-playback-controller.ts`、`room-voice-display.ts` 与 `room-shortcuts.ts`。
        -   `useRoomServerBridge` 在单一 `sync` 监听内先同步派发 `room/sync` 再确定性触发房间同步回调；
            `usePlaybackStatusReporter` 过滤初始 `null` 状态，不再发送无效 `{ action: "status", status: null }`，
            并对未变化的前后台/阻塞切换去重。
    -   **服务端架构重构与上游修复（`server/`、`packages/ott-edge/`）**：
        -   从 `server/room.ts` 拆出三大独立状态机协作者：`room-buffer-gate.ts`（缓冲门控）、`room-preparation.ts`
            （首帧准备与同步起播）与 `room-sponsorblock.ts`（SponsorBlock 异步拉取与跳过），净减 530+ 行。
        -   移植上游 `#2076` 与 `#2048`：`server/roommanager.ts` 引入规范小写键 `Map<string, Room>` 注册表防重并
            提供 O(1) 查找；`UnloadReason.Keepalive` 拒绝卸载仍有在线观众的活跃房间并自动续期。
        -   移植上游 `#2072`：`server/infoextractor.ts` 跳过对未改动缓存命中与空元数据桩的回写，不完整搜索结果不入
            Redis，不完整批量预览不输出 7 天长缓存（`server/api/data.ts` 在 `cacheDuration <= 0` 时明确下发 `Cache-Control: no-store`）。
        -   `packages/ott-edge/src/room-object.ts` 在 `pong` 中补充 `serverTime` 并对齐 `playbackPrepared` 校验字段。
    -   **体验与安全细节修复**：
        -   **搜索能力真实声明**：`server/api/status.ts` 与 `InfoExtractor.isSearchAvailable()` 校验搜索适配器实际
            已注册，缺失适配器时抛出可本地化映射的 `FeatureDisabledException`；Edge `/api/status` 显式返回
            `searchEnabled: false`，非 URL 输入返回 `UnsupportedServiceException`；`AddPreview.vue` 修复缺失的
            `errors.rate-limited` 翻译键与小写 `retry-after` 响应头，并在搜索禁用时对纯文本回车直接给出清晰提示。
        -   **密码房与登录表单**：密码房取消弹窗后在断开遮罩提供「输入密码」按钮（`RoomDisconnected.vue`）；
            `LogInForm.vue` 补齐登录非空校验、改为单处 `<v-alert>` 展示错误、同步注册密码规则为与后端一致的
            「至少 8 位 + 2 类字符」并常驻提示；`ForgotPassword.vue` 改为键盘可达的 `<v-btn>`。
        -   **字幕提示与导航**：字幕加载失败自动关闭字幕开关，`stores/toast.ts` 对相同内容的活跃通知去重；
            `router.ts` 补充 `scrollBehavior` 路由切换回顶；修正 `zh-CN.ts`「会展缓存」错别字。
        -   **部署与多机安全卫生**：`server/balancer.ts` gossip 遮蔽密码房间 `currentSource`；移除遗留
            `deploy/jobs/backup_pg.sh` 与 `cleanup.sh` 的 `set -x` 与连接串回显；`.dockerignore` 补齐
            `.env`/`*.pem`/`*.key`；根 `docker-compose.yml` 标注仅本地开发并绑定 `127.0.0.1`。
    -   **验证**：`yarn lint-ci` 退出 0（0 error / 26 既有 warning，10 主题 130 对比对通过）；`yarn build`
        全工作区退出 0；`scripts/check-runtime-dependencies.mjs` 退出 0；`typos@v1.19.0` 0 告警；
        全套跟踪单测 2,840 项全绿（tooling 18、client 1,350 / 24 跳过、server 1,299、common 103、edge 32、
        ott-vis 2、datasource 6、panel 30），并通过本地 HTTP/房间生命周期/Keepalive 防护/Balancer 遮蔽冒烟验证。

-   **v1.5.0**：全项目安全与可靠性加固大版本（无数据库迁移；包含默认安全行为收紧与核心运行时依赖大版本升级）。
    -   **行为收紧提示（升级前注意）**：
        -   生产 Compose（`deploy/next-compose.yml`）的 `FORCE_INSECURE_COOKIES` 默认值由 `true` 改为
            `false`，HTTPS 反代/Tunnel 部署默认开启会话与登录 Cookie 的 `Secure` 属性；纯本地/局域网
            明文 HTTP 调试请在 `.env` 中显式设置 `FORCE_INSECURE_COOKIES=true`。
        -   可选外挂转码网关（`deploy/transcoder/server.mjs`）不再在空 `TRANSCODER_TOKEN` 时默认
            放行，未配置 token 时拒绝启动（仅显式设置 `ALLOW_UNAUTHENTICATED=1` 时放行）。
    -   **转码网关（`deploy/transcoder/`）**：
        -   封堵 `downloadSubtitle` 跟随 3xx 重定向导致的全回显 SSRF，改为最多 3 跳手动重定向且逐跳
            `assertPublicUrl` 校验，并用流式读取按 `MAX_SUBTITLE_BYTES` 边读边截断消除大响应 OOM。
        -   `assertPublicUrl` / `isPrivateIp` 支持剥离 IPv6 方括号与完整 128-bit CIDR 判定（拦截
            `::/96`、非规范压缩回环、NAT64、6to4、Teredo、site-local 与 RFC 6890 IPv4 特殊段）；
            媒体源预解重定向并在本地 `ffprobe`/`ffmpeg` 支持时传递 `-max_redirects 0` 与协议白名单。
        -   新增 `validateDurationSeconds` 校验有限数与时长上限，防止伪造 `durationSeconds: Infinity`
            或超大值跳过 `ffprobe` 触发 `buildVodPlaylist` 死循环/OOM；新增 `ffprobe` 并发信号量与输出
            字节上限；修复 `session.lock` 异常毒化；校验 `X-Forwarded-Proto`/`Host` 头部，脱敏 502 错误；
            加固 `compose.yml` 权限/资源上限并支持 `closeIdleConnections()` 优雅退出。
    -   **服务端与共享层（`server/`、`common/`）**：
        -   **房间名大小写全链路统一**：修复 `clientmanager.getClientByToken`（R1）与 `getClientsInRoom`
            大小写不一致；Redis 房间快照键统一为 `room:<lowercase>`（含旧大小写键兼容回退读取）；
            `RoomNotes` 增删查改改为不区分大小写，杜绝小写删房残留便签；`RESERVED_ROOM_NAMES`（`list`/
            `create`/`generate`）改为不区分大小写拦截；`room-password.ts` 通行证与限流键统一小写。
        -   **权限与账号安全**：封堵游客无权限调用 `PromoteRequest` 同级赋值并刷库清空 `prevQueue` 的
            缺陷（角色持久化仅更新 `userRoles`）；修复 `usermanager` 误检 `$argon2$` 子串导致的密码错误
            错走分支与三态枚举；`isUsernameTaken` 改为大小写不敏感且异常 fail-closed；账号登录/注册/改密
            与房间密码共享修复竞态且带队列上限的 Argon2 并发信号量（防止 512 MiB 容器 OOM）；修复
            `authTokenMiddleware` DB 异常时的过期 `req.ottsession` 挂起与 `deriveRequestContext` 忽略已
            登出会话的问题；`Grants.granted()` 对未知权限名改为 fail-closed；补齐删房/撤销/投票/改密/改
            昵称接口限流与参数类型校验。
        -   **SSRF 与输入边界**：`client-media-metadata` 强制字符串类型校验，封堵数组绕过长度限制；
            WS 批量 `AddRequest` 剥离非白名单字段并限制单批 50 项；`DirectVideoAdapter` 不再在 `.mp4`
            等后缀回退分支吞掉私网 SSRF 拒绝异常；`ffprobe` 升级 128-bit IPv6 过滤、支持 `-max_redirects 0`、
            限制 stdout/stderr 体积并为 `OnDiskPreviewFfprobe` 增加总超时；`OdyseeAdapter` 与弹幕代理
            `danmaku.ts` 增加公网校验与重定向防护；`CustomMediaManifestSchema` 仅允许 `http:`/`https:`；
            收紧 Google Drive / YouTube 主机名匹配与 `folderId` 校验。
        -   **房间生命周期与限流**：`createRoomUnlocked` / `rollbackRoomCreation` / `onBeforeUnload`
            确保取消残留防抖保存定时器，防止失败房间复活或覆写 DB；`Room.syncDirty` 先落库再广播避免
            PG 瞬断重复广播 `seekId`；修复 `Room.undo` 撤销 `AddRequest` 误清无关播放项与批量匹配错乱；
            修补 `addToQueue`/`playNow` 并发重复与满队列丢项；`removeFromQueue` 日志脱敏视频 id；
            WebSocket 升级增加按真实客户端 IP 的并发连接上限；`/api/playback/quality` 内存限流表设硬上限；
            `/api/room/list` 分页 offset 设上限。
    -   **客户端（`client/`）**：
        -   修复切房进入密码房时弹窗误向旧房间名提交密码，并为房间路由/WS 参数补齐 `encodeURIComponent`。
        -   `danmaku-bindings` 落盘前剥离 `api_key`/`token`/`X-Emby-Token` 等敏感参数并加 256 条 LRU 上限，
            杜绝 Emby 令牌持久化进 `localStorage`。
        -   修复 WebGPU Anime4K 在 HLS/DASH ABR 切分辨率瞬间误抛 `OperationError` 触发错误降档，并保护
            零尺寸帧、卸载释放 WebGL2 上下文、捕获 `webgpu-probe` 超时后 `mapAsync` rejection。
        -   修复大小写混合房间 URL 触发 `Room.vue` 整页卸载重建与双次 WS 加入；修复 `DirectPlayer`/`HlsPlayer`
            JASSUB 异步加载与卸载竞态（泄漏 Worker/WASM 与误报字幕失败），且不再阻塞首帧视频加载；修复
            `DirectPlayer` 旧可达性探针串源；修复 `DashPlayer` 单根节点、恢复态事件守卫与 `-1` 字幕重开。
        -   修复 `ProcessedText` 多 URL 丢中间文本与 prop 监听失效、`VideoSettings` 非 BCP-47 `srclang` 崩溃、
            `ClientSettingsDialog` 全屏切提示音失效与保存覆写无关设置、受限 `localStorage` 真正内存令牌回退、
            401 刷新单飞锁与 `store.ts` 动态导入告警；`dropConsoleLogs` Vite 插件改为仅按模块处理 `/src/`。
    -   **Cloudflare Edge、部署、Rust 与 CI**：
        -   `packages/ott-edge` 创建房间时显式拒绝不支持的 `password` 参数（返回 400），补齐单 IP 连接槽位
            上限与 WS/HTTP `AddRequest` 外部探测限流。
        -   `docker/with-balancer.docker-compose.yml` 将 collector 绑定改为 `127.0.0.1:8000:8000`，移除
            `ott-collector` 与通配符 CORS 冲突的 `Allow-Credentials: true`；修复 `ott-balancer` 启动明文打
            印 `api_key`、本地区下线后跨区回退失效、`/api/room/LIST` 大小写绕过与代理失败返回 200 的问题。
        -   `.github/workflows/main.yml` 与 `rust.yml` 补齐顶层最小权限 `permissions: { contents: read }`；
            `deploy/next-compose.yml` 为 `migrate` 容器补齐安全/资源限制，同步更新 `docs/deployment.zh-CN.md` 与
            `deploy/transcoder/README.md`。
    -   **依赖安全升级**：
        -   `zod` `3.22.4` → `4.6.7`（`zod-validation-error` `3.0.2` → `5.0.0`），清零 High 告警
            `GHSA-mrhx-c7xc-m3w5`。
        -   `vue-i18n` `9.2.2` → `11.4.25`，清零 `vue-i18n` 全部 High/Moderate/Low 告警。
        -   `vite` `8.0.14` → `8.4.1`，清零 `vite` 全部 7 条告警。
    -   **验证**：`yarn lint-ci` 退出 0（0 error / 26 既有 warning，10 主题 130 对比对通过）；`yarn build`
        全 workspace 退出 0；`scripts/check-runtime-dependencies.mjs` 退出 0；全套测试 2,831 项跟踪用例
        全绿（tooling 18、client 1,346 / 24 跳过、server 1,294、common 103、edge 32、ott-vis 2、datasource 6、
        panel 30）；Rust 改动在主干推送后由 GitHub Actions `rust.yml`（Linux + Windows MSVC）验证。

-   **v1.4.37**：`.strm` 指针类片源不再被直接判死，改为「直连尝试」。
    -   **原因**：共享 Emby 的 strm 库（网盘 / Alist 生成）里，`PlaybackInfo` 只给
        `DirectStreamUrl`，`Container` 报成 `strm`。`playableFromUrl` 先查 URL 扩展名（`stream.strm`）、
        再查容器（`strm`），两者都不在 MIME 表里，于是 `service` 为 `undefined`、候选列表为空，界面
        直接报「这台 Emby 只给了 strm 文件本身…浏览器放不了」——而这条路径连一个请求都没发过。
        实际上 strm 指向的多是 MP4/MKV，浏览器本来就能播。
    -   **修复**：`client/src/util/emby.ts` 新增未识别容器的直连候选（`unverified`），MIME 用
        `video/x-unknown`（不伪造容器，且能通过服务端 `video/*` 白名单）；排序为
        `已验证直连 > Emby HLS > DASH > 未识别直连尝试 > MKV 直连兜底`，Emby 真的准备了转码流时仍优先走转码。
        浏览器无法解码的容器（`avi` / `flv` / `wmv` / `ts` / `iso` 等）保留拒绝，避免把明确提示换成黑屏。
    -   **界面**：新增可播性状态「直连尝试」与对应提示（灰色 chip + 链接图标），说明这是猜测，
        黑屏或无声时改用自建转码网关或换片源；`unsupported-direct-only` 文案改为只在容器确实不能解码时出现。
    -   **验证**：新增真实本地联调用例 `client/tests/unit/emby.strm.integration.spec.ts`（真 HTTP 服务
        模拟 Emby：登录 / 媒体库 / PlaybackInfo / `stream.strm` → `302` → 真实 MP4 字节，并断言
        播放器拿到的地址能取回同一份字节），客户端 119 个测试文件 1343 条、服务端受影响单测、
        `tsc --noEmit`、`biome check` 与 `vite build` 均通过。

-   **v1.4.36**：修复外挂转码网关提交 HLS 片源时触发 `metadata.mime: is not a supported media type` 的问题，并优化外挂转码网关起播速度。
    -   **原因**：服务端 `server/mime.ts` 仅放行 `application/x-mpegURL`，而 `EmbyBrowser.vue` 为外挂转码网关生成的 HLS 元数据填写了 `application/vnd.apple.mpegurl`，导致入队与立即播放被参数校验拦截。
    -   **修复**：`EmbyBrowser.vue` 统一填写 `application/x-mpegURL`，同时 `server/mime.ts` 兼容放行标准 RFC 8216 MIME `application/vnd.apple.mpegurl`。
    -   **转码网关起播优化**：`deploy/transcoder/server.mjs` 在调用方已传入时长与视频编码（如 Emby `PlaybackInfo`）时跳过冗余的 `ffprobe`，缩短首次建流等待时间。

-   **v1.4.35**：支持用户自填外部 HLS 转码/转封装网关，并为 HLS 播放器补齐外挂 ASS/VTT 软字幕支持。
    -   **用户自填外部转码网关**：在 Emby 浏览器中新增可选的「自建转码网关」设置（网关地址、可选访问
        密钥与模式 `自动 / 极速转封装 / 全兼容 H.264 转码`，仅保存在浏览器 `localStorage`，主程序
        不内置任何固定地址）。配置后，MKV / HEVC / DTS 等非直连片源默认可一键通过用户自己的网关
        实时生成全平台 VOD HLS（支持 iPhone/iPad Safari、Firefox 与 Chrome/Edge）并可选代理字幕。
    -   **HLS 外挂软字幕**：`OmniPlayer.vue` 与 `HlsPlayer.vue` 接通 `subtitleUrl`，支持为 HLS 播放源
        挂载外挂 VTT 与 ASS/SSA 字幕（复用 `JASSUB` 与内置精简 `Noto Sans SC` 兜底字体）。
    -   **独立转码网关部署模板**：在 `deploy/transcoder/` 提供零外部依赖的 Node.js 24 + FFmpeg Docker
        独立转码网关，支持按需 VOD 分片、随机拖动（Seek）、字幕代理、SSRF 防护与可选 Bearer 鉴权。
    -   **验证**：`yarn lint-ci`、`yarn workspace ott-client build`、客户端 52 条受影响测试以及
        Oracle ARM64 节点实测 MKV 转封装与 x264 随机 Seek 均通过。

-   **v1.4.34**：为 ASS 字幕内置中文字体兜底，修复手机/无中文字体环境下字幕显示为方框（豆腐块）的问题。
    -   **原因**：`jassub` 默认自带的 `default.woff2`（Liberation Sans）不含任何中日韩字形；当 ASS
        字幕指定 `方正准圆_GBK`、`微软雅黑` 等设备未安装的字体（尤其是手机浏览器无本地字体 API）时，
        `libass` 回退到 Liberation Sans 会把所有中文/日文渲染成小方框。
    -   **修复**：新增基于 SIL OFL 1.1 协议的精简 `Noto Sans SC` 字幕专用 WOFF2 子集（`2.19 MB`，
        覆盖 10,402 字形：GB2312 简体、Big5 一级繁体、Shift_JIS 一级日文汉字、平片假名与拉丁/标点），
        在 `DirectPlayer.vue` 创建 `JASSUB` 实例时作为 `defaultFont` 与预加载字体按需下发（不播放 ASS
        字幕零流量，首次加载后由浏览器与 Service Worker 永久缓存）。
    -   **验证**：真实 Chrome 无头对照渲染实测“测试中文”在未匹配字体 `方正准圆_GBK` 下不再显示方框；
        `yarn lint-ci`、`yarn workspace ott-client build` 与客户端播放器单测全部通过。

-   **v1.4.33**：修复 ASS 字幕首次初始化崩溃与 Emby 移动端字幕选择框拉伸问题。
    -   **ASS 字幕（JASSUB）修复**：`DirectPlayer.vue` 首次创建 `JASSUB` 实例时必须传入 `subUrl`；
        此前漏传导致 worker 启动时拉取 `/assets/undefined` 并喂给 libass，触发 `exit(4)` 进而报
        “字幕轨道加载失败”。现在首轨走构造参数 `subUrl`，后续切轨复用 worker 调 `setTrackByUrl`，
        并在 `ready` 后校验 `renderer` 非空。
    -   **Emby 浏览器移动端 UI 修复**：侧栏与底部固定详情面板在 `flex-direction: column` 下将
        `.emby-panel-info` 与 `.emby-subtitle-select` 设为 `flex: 0 0 auto; width: 100%`，消除
        `flex-basis: 320px` 导致的字幕下拉框纵向异常拉伸，并为移动端底部面板加 `max-height: 60vh`
        可滚动上限。
    -   **验证**：真实 Chrome 无头验证 Emby ASS 字幕成功加载 365 条事件；`yarn lint-ci`、`yarn build`
        与客户端 `MediaPlayers` / `EmbyBrowser` / `emby` 测试全部通过。

-   **v1.4.32**：Emby 浏览器体验升级、MKV 浏览器直连兜底与外挂/内封文本字幕提取。
    -   **MKV 浏览器直连兜底**：服务端（`server/mime.ts`）与 Edge 预览版（`packages/ott-edge/src/media.ts`）
        放行 `video/x-matroska`；Emby 播放源选择保持 `MP4/WebM 直连 > Emby HLS/DASH 转码流 > MKV 直连兜底`
        的优先级——第三方 Emby 关闭转码且只提供 MKV 时，不再硬性禁用添加，而是以“限 Chrome/Edge 直连”
        零服务器流量播放（兼容桌面端与 Android 端 Chrome/Edge；Safari、Firefox 以及 iOS WebKit 版
        Chrome/Edge 会收到明确不支持提示）。
    -   **音视频编码预检与字幕提取**：解析 `MediaStreams` 识别默认音轨（AC3/EAC3/DTS/TrueHD 无声提醒、
        多音轨提醒）与视频编码兼容性；自动提取公开 Emby 地址上的 ASS/SSA（保留特效交由 `jassub` 渲染）
        和 SRT/VTT 文本字幕（跳过 PGS/VobSub 图形字幕，局域网 IP Emby 自动忽略以避免触发公开字幕校验失败），
        并在片源详情面板提供字幕轨道选择（中文界面优先默认中文 ASS）。
    -   **Emby 浏览器与文档**：拆分服务器协议/主机/端口表单、新增剧集层级浏览与可播性分级徽标，更新中英文
        README。
    -   **验证**：`yarn lint-ci` 退出 0；`yarn build` 退出 0；`ott-edge` 32/32、服务端受影响单测 60/60、
        客户端 Emby 单测与组件测试 27/27 全部通过。

-   **v1.4.31**：Emby 兼容性与混合内容提示。播放地址分类不再只看扩展名：没有 `.m3u8`/`.mpd`
    后缀时，先看 PlaybackInfo 的 `TranscodingSubProtocol`（hls/dash），再看 `Container`；因此
    Emby 返回 `/videos/{id}/stream?Static=false&TranscodingProtocol=hls` 这类无后缀转码地址也能
    正确走 HLS。HTTPS 页面尝试连接 HTTP Emby（localhost 除外）时直接给出“浏览器会拦截混合内容”
    的提示，而不是笼统的网络错误。Edge README 补充浏览器提供元数据的路径。**验证**：`yarn lint-ci`
    退出 0（0 error / 26 既有 warning）；`yarn build` 退出 0；`yarn test` 2790 通过 / 24 跳过
    （客户端 1320、服务端 1283、common 103、edge 32、tooling 14、ott-vis 2、datasource 6、
    panel 30）。**未覆盖**：这台 Emby 4.9 对 MKV 仍不返回 `TranscodingUrl`（`SupportsTranscoding`
    为 false），所以大量 MKV 仍会提示换 MP4/WebM；需要 Emby 侧开启转码后才会自动走 HLS。

-   **v1.4.30**：Edge 预览版接入 Emby，并修复 v1.4.29 的 CI 失败。**v1.4.29 的镜像没有发布**：
    CI 的 Node 26 jsdom 不提供可用的 `localStorage`，两个新测试直接调用 `localStorage.clear()`
    而全部失败；v1.4.30 改用内存 `Storage` 桩，产品代码的 `try/catch` 不变。Durable Object 的
    `videoAdd` 现在接受同一份客户端 `metadata` 边界（标题、描述、时长、MIME、封面、分辨率、
    CORS、live）；`resolveAdd` 在 metadata 存在时直接构造队列项，不再调用 `mediaUrl`/探针，
    因此局域网地址也不会变成 Worker 流量。没有 metadata 的公开直链仍走原来的探测、缓存和分段
    校验路径。添加界面在 Edge 预览版里也显示 Emby 按钮。**验证**：`yarn lint-ci` 退出 0
    （0 error / 26 既有 warning）；`yarn build` 退出 0；`yarn test` 2788 通过 / 24 跳过（客户端
    1318、服务端 1283、common 103、edge 32、tooling 14、ott-vis 2、datasource 6、panel 30），
    其中 Edge 新增“私有地址 + metadata 不探测”用例；`RoomLifecycle` 的重新入房用例预算 30 s，
    避免全量并行时 5 s 默认超时误报。真实 Emby API 与 CORS 同 v1.4.29。

-   **v1.4.29**：Emby 入口。**无数据库迁移；新增的 `metadata` 字段是可选的。**
    房间添加框新增 **Emby** 按钮：观众填写自己的 Emby 地址和账号，浏览器直接登录、列媒体库、
    搜索 `Movie,Episode`、取 `PlaybackInfo` 并播放。服务端不代理视频、不保存密码，只接收最终
    加入队列的播放地址和展示元数据。`direct` / `hls` / `dash` 的添加请求可以带可选的
    `metadata`（标题、描述、时长、MIME、封面、分辨率、CORS、live），服务端校验边界后直接入队，
    不再调用 `ffprobe`——家庭 Emby 或局域网地址因此不会变成服务器流量。校验会拒绝非 http(s)、
    带用户名密码、超过 2048 字符的 URL，未知 MIME 与 `video/x-matroska` 等浏览器不能直接播放的
    类型；只有 URL 型服务接受 metadata，YouTube 等适配器仍走原路径。播放地址里的 Emby 访问令牌
    会随队列分享给房间成员，界面和文档都明确提示。服务端日志不再打印完整视频 id（可能含令牌）。
    **验证**：真实 Emby 4.9 上已用 curl 验证认证、Views、Items 与 PlaybackInfo（含 CORS 预检与
    Range）；`yarn lint-ci` 退出 0；`yarn build` 退出 0；`yarn test` 2787 通过 / 24 跳过（客户端
    1318、服务端 1283、common 103、edge 31、tooling 14、ott-vis 2、datasource 6、panel 30）。
    **未覆盖**：CI 没有真实浏览器 + 真实 Emby 的端到端；MKV 需要 Emby 返回 HLS 转码地址才能播，
    否则界面会提示换 MP4/WebM。Edge 预览版暂时隐藏该按钮（它的 Durable Object 探针还未接入
    metadata）。

-   **v1.4.28**：界面与构建复查的第二批落地。**无数据库迁移，无线上协议改动。**
    **主题单一真源**：十套调色板移入 `client/src/styles/theme-palettes.json`，Vuetify 的
    `ThemeDefinition` 与 `_theme-vars.generated.scss` 都由它生成；生成文件入库，`lint-ci` 在两者
    漂移时失败；对比度脚本读同一份来源（130 对，默认只打印汇总）。三套浅色主题的正文、按钮、
    链接与 focus ring 全过 4.5:1 / 3:1，最差 4.5193（light）。
    **字体与 CSS**：Roboto 只保留 400 拉丁 / 西里尔两份（dist 8 文件 104.3 KB → 2 文件 25.4 KB，
    italic 与 500/700 从未被界面请求）；确认 `vite-plugin-vuetify` 已按组件注入 CSS，新增
    `check-bundle-css.mjs` 挂到客户端 build，断言 vendor CSS ≤ 170 KB / 24 KB gzip 且不出现未使用
    组件（实测 148.1 KB / 20.5 KB gzip；全量 Vuetify 为 598.3 KB / 73.7 KB gzip）。
    **Room.vue 拆分**：时钟、全屏、提示、手势拆成 `room-clock`（65 行）、`room-fullscreen`（46 行）、
    `room-notices`（96 行）、`room-gestures`（198 行）四个 composable，`Room.vue` 3,333 → 3,179 行，
    行为不变；读数前仍先取服务器时钟偏移，亮度实例整个房间只有一份。新增 14 项 fake-timer 单测。
    **文档**：新增 [文档索引](README.md) 与 [归档索引](archive/README.md)，21 份带日期的审查、诊断与
    修复快照移入 `docs/archive/` 并带回链；根 README 的旧审查入口改指索引。
    **测试稳定性**：`RoomDisconnected` 改用 stub route，不再为一个 `:roomId` 懒加载整个房间页
    （单测 5.2 s → 0.09 s）；`EdgePreview` 授权用例的预算 5 → 20 s；登录限流准入的两个 100+ 并发
    用例把 `vi.waitFor` 的 1 s 默认超时放宽到 15 s——全量并行时 110 个请求会超过 1 s，单独运行
    1.5 s 通过，属于测试误报而不是逻辑回归。
    **验证**：`yarn lint-ci` 退出 0（0 error / 26 既有 warning）；`yarn build` 退出 0；`yarn test`
    2758 通过 / 24 跳过（客户端 1305、服务端 1267、common 103、edge 31、tooling 14、ott-vis 2、
    datasource 6、panel 30）。Rust 未改动。**未覆盖**：真实浏览器与手机上的主题 / 字体渲染、生成 CSS
    在旧版 Safari 的回退，以及 100+ 并发登录在真实 Redis 上的表现。

-   **v1.4.27**：播放同步重做。**无数据库迁移；线上协议只新增可选字段，旧客户端与新服务端、
    新客户端与不发新字段的后端（Edge 预览）都按原路径工作。** 完整行为见
    [播放同步](playback-sync.zh-CN.md)。
    **纠错**：正在播放的临时房从 Redis 快照恢复后进度翻倍（快照写入实时位置却保留旧锚点；
    实测播放 600 秒的房间恢复在 1200 秒），现在位置与锚点取同一时刻，恢复时重新锚定；只带
    `currentSource` 的 sync（改字幕、补时长）不再重置客户端时钟锚点（实测 700 秒 → 100 秒），
    服务端凡发 `currentSource` / `isPlaying` / `playbackSpeed` / 位置都带上当时的位置；HLS 的起始
    位置改由 hls.js 配置项传入（清单解析前的 `startLoad(pos)` 会被 hls.js 1.6.12 丢弃，此前每个
    加入者都从 0 秒加载再 seek），DASH 走 `initialize` 第四个参数，直播源不传；房间暂停时原生
    播放器对齐到约一帧（此前各端可相差 0.3 秒以上）。
    **首帧握手**：重写为对齐、跑道、停靠三段。跑道从目标位置量，不够时先暂停等，暂停 2 秒不
    增长才改为播放着等；跑道慢不再让客户端判失败（此前下载慢于约 3 倍实时的观众约 1.3 秒后被
    踢出本轮）；回执前精确回到本轮位置；准备期间本机音量乘 0（iOS 上 `volume` 只读，不生效）。
    **房间时钟**：`pong` 与带位置的 `sync` 带服务端时间戳，客户端用最小往返的探测估计时钟偏移，
    锚点 = `serverTime − 偏移`，与消息何时读到无关；加入后连发 3 次探测，服务端探测回复改为容量 5
    的令牌桶；本机时钟跳变（校时 / 休眠）后丢弃样本并暂停纠偏，直到探测被回复。已回执的观众在
    `startAt` 本地起播，随后的 `isPlaying` 只作确认；每轮只尝试一次，未确认 3 秒后撤回。
    **纠偏**：60–300 毫秒之间新增细纠偏带（不超过 2% 的变速，`preservesPitch = false`，仅房间
    1× 时启用）；房间播放中的硬跳目标加上预计耗时（冷加载初值 0.5 秒、普通 0.3 秒，按结果修正，
    不超过片尾）。
    **度量**：新增 `ott_playback_drift_seconds{service,bucket}`（6 档时间加权漂移分布）与
    `ott_playback_bend_seconds{service}`。
    **发布前审查**（两路独立审查）中修掉的问题：硬跳提前量可越过片尾，使原生 seek 保持无法
    释放；细纠偏被倍速变化打断时把旧的 1× 写回，临时 2× 整段按 1× 播放；显式 seek 的 sync 没带
    时间戳；本地起播被撤回后会在本轮每次重新发布时再次独自起播；时钟跳变后沿用了旧偏移；提前
    量的倍速缩放依赖“速率弯曲”开关。
    **验证**：`yarn lint-ci` 退出 0（0 error / 26 既有 warning）；`yarn build` 退出 0；`yarn test`
    2699 通过 / 24 跳过（客户端 1264、服务端 1249、common 103、edge 31、tooling 14、ott-vis 2、
    datasource 6、panel 30）。Rust 代码未改动。**未覆盖**：真实浏览器
    双端同步、手机、弱网；细纠偏的 60 / 20 毫秒与 2% 上限没有做过听测，Firefox / Safari 在
    `preservesPitch = false` 下的表现未验证——听感不对时观众可在播放设置里关闭“速率弯曲”，
    细纠偏随之关闭。成对偏差（观众两两之间）仍没有度量。

-   **v1.4.26**：修复 v1.4.25 生产构建中**播放器设置按钮消失**。`VideoSettings.vue` 使用
    `<component :is="asSheet ? 'v-bottom-sheet' : 'v-menu'">` 的运行时字符串；v1.4.25 为减小
    vendor 移除了 Vuetify 全量全局注册，字符串组件无法解析，齿轮按钮不再渲染（开发/测试环境仍
    保留注册，所以没有暴露）。现在直接导入 `VMenu` / `VBottomSheet`；同时移除测试环境的全局
    注册，让组件测试与生产走同一解析路径，并给 `PlayerMenus` 测试补上本地 `VDefaultsProvider`。
    **v1.4.25 的播放器设置入口不可用，不要继续部署它。** 无数据库迁移。
    **验证**：客户端 1164 通过 / 24 跳过；`yarn lint-ci`、`yarn build` 通过。
    **部署**：v1.4.25 已先回滚到 v1.4.24；v1.4.26 镜像发布后重新覆盖。

-   **v1.4.25**：全项目复查后的可靠性与播放链路加固。**无数据库迁移。**
    **服务端**：Express 4 的 async 路由 rejection 不再让请求挂起；登录 / 注册 / 登出改为可 await，
    启动、关闭与 passport 错误统一进入 JSON 错误处理；body-parser 的 400/413/415 返回一致结构；
    API 默认 `no-store`；CORS 探针发送真实 `Origin` 并拒绝别的站点 allowlist；建房在密码或
    checkpoint 失败时清理数据库行与 Redis 键；VideoQueue 的插入/移动边界检查移入锁内。
    **Redis / 房间调度**：node-redis v4 的常用命令不再绕过 5s 截止（`multi().exec()` 同样有
    调用方截止）；内存 tick 与 DB/Redis checkpoint 拆分，8 个慢 checkpoint 不再阻塞其他房间的
    换片、准备轮兜底和周期同步。
    **播放同步**：tick 与收到 sync 共用 `passiveSeekLimit`（可微调 3s；无微调时原生 300ms /
    嵌入式 1s）；显式 seek 通过单调 `seekId` 立即硬定位；`media-seek` 死区 50ms → 250ms，避免
    开头不必要的 pause/seek；后台准备标签页主动上报 `visible:false`；准备轮启动使用相对定时器，
    墙钟回拨不再卡住；未知时长 VOD 通过准备回执时长完成片尾检测；同源元数据更新不再重置
    `playbackSync`；准备失败原因截断到 wire schema 上限；后台 90s 内的 buffering 报告不再暂停
    前台观众。
    **资源与首屏**：HLS 按当前码率把字节预算换算为前向/回退秒数，`maxBufferSize` 不再是名义值；
    HLS 带宽估计增加 7 天时效、网络变慢失效和 saveData 处理；DASH 与 HLS 共用隐藏标签页 60s
    上限；预取保持到响应体结束并限制 256 KiB / 8s；Vimeo / PeerTube / Sortable 移出启动 vendor
    （vendor 约 1119 → 931 → 852 KB）；非预览队列项不再安装 resize 监听。
    另核对了另一份审查的 10 条：9 条成立并已修，Balancer 仅完成请求体 16 MiB 上限，响应体流式
    转发仍未做。
    **验证**：`yarn lint-ci` 退出 0（0 error / 26 既有 warning）；`yarn build` 退出 0；`yarn test`
    2573 通过 / 24 跳过（客户端 1164、服务端 1237、common 103、edge 31、ott-vis 2、datasource 6、
    panel 30）；Rust fmt、严格 clippy、非 harness 全量测试通过。**未覆盖**：真实手机 / 弱网 /
    低内存 GPU / HDR，以及 HLS 切档后的瞬时内存峰值。
    **发布**：首轮 `v1.4.25` 标签的 checks 在 Node 26 的 jsdom `localStorage` 测试与
    Windows Cypress 9.5.1 二进制解包上失败，未产出镜像；修正测试与 Windows 安装环境后重建同名
    标签（此前没有任何镜像或部署引用它）。

各版本的改动与数据库迁移情况。发布提交对应 Git 标签 `v0.15.0-cn2` 起；更早的历史见
`archive/history` 分支与 `v0.14.1` 标签。`v1.0.0` 起跳出 cn 序列，作为本分支的正式大版本，
标签与镜像名不再带 cn 编号。

-   **v1.4.24**：撤掉 v1.4.23。那一条的立论是错的：`cas.ts` 的 program 缓存按 GL context 保存，
    `UpscaleLayer.vue` 又复用同一个 canvas，所以重建从来不会重新 link 整条链——它修的是一个不存在
    的成本，真正的成本在每帧。本次按实测重做：
    **（1）WebGL2 上下文声明 `powerPreference: "high-performance"`**（清晰化 / 影视 / S / HQ）。
    混合显卡笔记本上 Chrome 默认把 WebGL 放在核显，AI 档整条 CNN 链就跑在核显上。注意这只是提示：
    Windows 上适配器由系统的 per-app 图形首选项决定，实测三种 powerPreference（high-performance / 默认 /
    low-power）都返回同一个 intel/gen-12lp 适配器，要真的用上独显必须把 chrome.exe 设为「高性能」。
    **验证过的解法**：把 chrome.exe 写进 `HKCU\Software\Microsoft\DirectX\UserGpuPreferences`（`GpuPreference=2;`，
    等价于 设置 → 系统 → 显示 → 图形 → 高性能），或启动参数 `--force-high-performance-gpu`；两者均实测能让 WebGL 与
    WebGPU 都落到 RTX 4060。切换后单帧成本：WebGL2 S 1080p 26.4 → 1.0 ms，WebGPU fast 1080p→1350p 474 → 17.5 ms，
    WebGPU quality 1080p→1350p 974 → 24.5 ms；HQ 跨闸门到 4K 仍有 225 ms，所以下限只给 WebGPU 这条规则不能省。
    **（2）修自动降档死锁**：一帧超过 1 s 的间隔以前一律当作停顿并重置窗口，于是 0.9 fps 的档位
    永远攒不满 6 s 窗口、永远不降档（实测：按 1100 ms 连发 40 帧，档位纹丝不动）。现在用媒体时钟
    区分：`currentTime` 继续走而只有一帧呈现＝渲染器跟不上，记一次坏窗口；时钟也停住（缓冲 /
    暂停 / 后台）才是停顿。慢档位因此能在约 2–3 秒内降一级。
    **（3）CNN 的 1.25× 下限只给 WebGPU 后端**。1080p 片源越过 1.2× 闸门就会开 x2 段，之后**全部**
    pass 都在 3840×2160 上跑（HQ 为 46 段）；WebGL2 回退链不再加这个下限，需要放大段的用户显式选
    1.5×–2×。队列预览与播放详情面板读取同一份后端状态，不再预览一个不会渲染的尺寸。
    **（4）WebGL2 的视口变化恢复 250 ms 去抖**：v1.4.23 改成就地调尺寸后，拖窗口时每个 `resize`
    事件都会重规划并重新申请目标纹理（HQ@4K 约 390 MiB），一次拖拽就是幻灯片。片源 `resize`（HLS /
    DASH 切档）共用同一个计时器。
    **（5）核显提示**：新增 `util/upscale/adapter.ts`（WebGL2 渲染器串 → 独显 / 核显 / 未知，每页缓存，不依赖 WebGPU）。
    档位不隐藏：核显上选 CNN 档时设置面板多一条提示（含卡名）与一个「改用清晰化」按钮；降档通知在核显上
    点名原因与 Windows 图形设置路径；播放详情新增「显卡 / 显卡类型」两行，Firefox 这种没有 WebGPU 的浏览器
    也能看到实际适配器。新增 9 项测试（分类 / 脱字符串 / 面板提示两例 / 降档文案），逐项回滚确认会失败。
    **（6）画中画（Firefox）**：Firefox 的 PiP 会把页面里的画面一起留着，房间于是同时出现两个画面。现在进入 PiP 时
    房间用一个占位面板盖住画面（视频元素留在 DOM 里继续播放，否则浮动窗口会消失），并提供「退出画中画」；增强链同时
    停机——浮动窗口拿的是原始视频，继续跑只会白烧 GPU。另外：`pictureInPictureEnabled` 为 false（Firefox 的
    pref / 平台策略）不再摆一个必然失败的按钮；未拿到 metadata 时的 `InvalidStateError` 改为等一次 metadata；
    请求被拒会提示原因而不是只写 console；视频元素改为取自播放器而不是 `document.querySelector("video")`；
    Media Session 补上 `playbackState`，浮动窗口与系统媒体键的播放/暂停状态不再与实际相反。
    新增 13 项测试（可用性三态、metadata 等待、进入/离开/拒绝、事件捕获、降档时停机与恢复）。
    **发布**：第一次推 `v1.4.24` 时门禁在 biome 格式上失败（新增测试文件多一个空行，本地只跑了改动文件，没跑整仓
    `yarn lint-ci`），该次标签没有产出镜像；修正后重建同名标签并发布（版本号未变，因为从未有过镜像或部署引用它）。
    此后提交都是文档与门禁修正。
    **实测（本机 RTX 4060 Laptop + Intel UHD 780，Chrome / ANGLE D3D11，WebGL 落在核显）**：S 1080p
    → 1350p 82.7 ms/帧，HQ 1080p → 1350p 916 ms/帧（1.1 fps），HQ 720p → 1080p 462 ms/帧。
    **验收**：新增 5 项回归（1 fps 必降档、缓冲不降档、WebGL2 不加下限、WebGPU 仍加下限、一次拖拽
    只重绘一次），逐项回滚确认会失败；客户端 1126 项通过（24 skip），`tsc --noEmit`、biome、prettier
    干净。**未覆盖**：核显数据来自 headless Chrome，`--force-high-performance-gpu` 与注册表两条路径均在正常窗口验证过
    适配器切换，但长时间播放 / 4K 素材 / HDR 仍未真机对照。无数据库迁移。

-   **v1.4.22**：v1.4.21 的正式版本。
    `v1.4.21` 标签的镜像构建在 typos 门禁失败——发布说明为了解释该门禁的短哈希豁免，把被
    判为拼写错误的那个片段本身写进了文档与 `typos.toml` 注释，门禁报的正是这句解释。改写
    措辞后 CI、Rust、CodeQL 三套门禁在 `667c7d50` 全部通过，但按"标签不移动"的约定没有
    改动 `v1.4.21`，改为发本标签。**`v1.4.21` 没有产出任何镜像，不要部署它**；两个标签的
    代码差异仅为上述两处文档措辞。
    内容与 `v1.4.21` 记录一致：弹幕源迁移到站点 PHP JSON API、房间状态机与媒体管线的静默
    缺陷、安全默认值与崩溃恢复、语音重连与档位偏好、构建产物与 CI/备份链路加固。
    无数据库迁移。

-   **v1.4.21**：弹幕源迁移、播放与房间状态修复、发布与备份链路加固。
    **客户端**：语音重连与画质档位偏好的两处缺陷。
    **语音**：WebSocket 重连会为连接分配新的客户端 id，服务端随后发来的 voice 参与者列表
    里不再包含旧 id。客户端把"自己不在列表里"一律当作被移除，于是每次重连都静默执行
    `teardownLocal()`：麦克风释放、按钮回到"加入"，既无提示也不自动重进。现在记录本会话
    加入时的 id，若当前 id 已变化且不是服务端拒绝，就按新身份重新加入；服务端明确拒绝
    （`denied`）时仍然终止，不重试。
    **设置**：自动降档阶梯用 `UPDATE_TRANSIENT` 写入会话级档位，而客户端设置对话框保存时
    提交整份状态，`rememberPersistedTransient` 因此把降档值记成"用户自己的选择"——开着
    `anime4k` 的设备降档到 `sharpen` 后，只要点一次保存，偏好就永久变成 `sharpen`。该对话框
    本来就没有画质档位控件，现在把 `upscaleMode` / `upscaleScale` 一并排除在它提交的内容外。
    **验证**：新增 5 项语音重连判定与 1 项档位持久化回归，逐项回滚确认会失败；客户端
    **1118 / 24 跳过**通过。**未覆盖**：未在真实断网/重连下验证语音恢复，也未在真机验证
    降档后保存的实际表现。无数据库迁移。

    **构建**：`esbuild.pure` 在 Vite 8（Rolldown 构建）下是 `deprecated` 且不再进入构建，
    所以 `console.log` 一直随生产包发布；`build.minify` 被 Vite 强制设为 `"oxc"` 时也不会
    采纳 `output.minify.compress`。改为 `renderChunk` 插件只清理本仓库源码产生的 chunk
    （入口、Room、DirectPlayer 等全部 0 处），第三方库（dash.js、jassub worker、Vuetify
    debug 输出、WebGL 编译日志）保持原样；`console.debug/warn/error` 不受影响。
    **预览版**：`packages/ott-edge` 的消息 schema 里没有 `ping`，客户端每 15 秒的延迟探测
    被当作未知消息拒绝且不回 `pong`，两次无应答即断线重连——Cloudflare 预览版每个观众约
    每 30 秒掉线一次。现在按主服务端语义回显 `t0`，并补 1 项回归。
    **均衡器**：`Ordering::Greater` 分支先写房间映射再检查目标 monolith 是否存在，`bail!`
    返回后映射仍指向已消失的 monolith，随后三处 `monoliths.get(..).unwrap()` 会 panic；
    `join_client` 的调度任务该进程不退出但不再处理任何加入请求。改为先校验后写入，并把
    `join_client` 里的 `unwrap()` 全部改为可失败返回（剩余 `unwrap()` 仅在 `#[cfg(test)]`）。
    **CI**：缓存路径 `.yarn/cache` 从未存在（Yarn 4 默认走全局缓存），每个 Node 作业都在
    重新下载依赖；三个带缓存的作业设 `YARN_ENABLE_GLOBAL_CACHE=false`，让缓存落到被缓存的
    目录。
    **备份**：`pg_dump` 失败时只留下 `.partial`，它不在保留策略的通配符内且会被误认为可用
    备份；加 `trap` 清理，并对历史残留做一次清扫。仓库内没有任何 `pg_restore` 自动化，
    脚本现在打印恢复命令并说明这一步是手动操作。
    **未做**：Vuetify 全量注册与 `autoImport` 的重复已核实（首屏 `vendor` 1119→931 KB 的
    实验成立），但去掉全局注册后 18 项组件测试因组件未注册失败，回滚；该改动需要配合插件
    的编译期行为并做真机 UI 验证，暂不纳入。
    **验证**：`yarn build`、服务端 1145、客户端 1112、ott-edge 31 通过；本机无 Rust 工具链，
    均衡器改动只做了结构核查，未编译、未跑 `cargo test`。无数据库迁移。

    **合并**：两条独立修复线的取舍与交叉验证（详见[合并记录](archive/project-review-2026-11-20.zh-CN.md)）。
    远端分支与本地 `main` 从 `e5a6a8e4` 各自修了同一批缺陷：远端在批量媒体校验
    （身份泄漏、alias 改写 id、按请求顺序返回）、登录限流（先预留再认证）、`promoteUser`
    角色落盘、ffprobe 排队上更完整；本地在 girigiri 接口迁移、`trust_proxy` 默认值、
    崩溃恢复检查点、postgres 镜像、CI 缓存、ott-edge `ping` 与均衡器 panic 上是独有内容。
    合并取两边并集，`mergeVideo` 一处冲突按远端语义解决（空字符串属于"未报告"，
    必须跳过，本地的 `omitBy` 会保留它）。服务端 **1218**、客户端 **1118 / 24 跳过**、
    common **103**、ott-vis **2**、ott-edge **31** 通过，lint 0 错误、构建干净。取舍明细、
    交叉验证方式与未解决事项见 [合并记录](archive/project-review-2026-11-20.zh-CN.md)。
    **交付**：Rust `ott-balancer` 的定位写回顺序曾因本机无工具链而未编译，CI 报 `E0499`
    双重可变借用后改为先校验、再写定位、最后取可变引用；Windows MSVC 作业漏了
    `--cfg tokio_unstable`（`setup-rust-toolchain` 替换而非追加 `RUSTFLAGS`），导致
    `tokio::task::Builder` 在该作业找不到，现与 Linux 作业对齐；typos 把审查文档里的短哈希
    `020ba72` 判为拼写错误，改为按反引号包裹的十六进制短串忽略，而不是把该字段加进允许词。
    最终 CI、Rust、CodeQL 三套门禁在 `bde013b4` 全部通过。
    **安全**：`trust_proxy` 的代码默认值是 `1`，而 compose 与 `.env.example` 都是 `0`——
    不用 compose 直接跑或漏设该变量时，Express 会信任访客自带的 `X-Forwarded-For`，
    既能伪造 `127.0.0.1` 读取 `/api/status/metrics` 与语音用量，也能通过轮换该头绕过一切按
    IP 的限流（登录爆破、房间密码尝试）。默认值改为 `0`（与部署模板一致），文档同步说明按
    真实代理层数显式开启。此不一致在 2026-09-21 的审查里已被记为 P2-2，至今未统一。
    **崩溃恢复**：Redis 快照只保存 `playbackPosition`，而该字段只在暂停 / 调速 / 拖动时由
    `flushPlaybackPosition()` 重锚，播放过程中没有检查点；进程被 OOM 杀掉后房间回到上一次
    暂停时的位置。现在 `serializeState()` 始终写入实时位置，并且播放中的房间每 30 秒
    （`POSITION_CHECKPOINT_MS`）落一次快照，把崩溃损失限制在 30 秒内。
    **数据丢失**：房间设置端点把整个 `Room` 传给 `storage.updateRoom`，而运行中的房间
    `prevQueue` 为 `null`（队列检查点此时只存在 Redis 里），于是每次改设置都用手写的
    `null` 覆盖了数据库里的持久队列检查点。现在只写该端点能改的设置字段。
    **出站边界**：YouTube、Google Drive、Vimeo、Tubi、Pluto 五个适配器的 `axios.create`
    都没有 `timeout`，全局也没有默认值；到 googleapis 链路不稳时添加链接会一直挂到浏览器
    自己放弃。统一加 `ADD_PREVIEW_HTTP_TIMEOUT_MS`（15 秒，与 Invidious 既有值一致）。
    添加预览的异常处理按名称白名单分流，清单重定向上限（`maxRedirects: 0`）、上游 404 /
    超时、SSRF 拦截全部落到 `"Unknown error occurred"` 的 500；现在归因为输入 / 上游的失败
    都返回 4xx，保留原白名单并为 axios 请求错误单独判定。girigiri 代理在本地上游槽位耗尽时
    返回 `null`，与真正的上游失败不可区分，随后被写进 60 秒负缓存——一次本机瞬时繁忙会让
    所有访客读一分钟的"不可用"；现在区分 `busy` 与 `upstream`，只为后者写负缓存。
    **镜像**：`postgres:15-bullseye` 已停更（Docker Hub 最后推送 2025-07-22），换成
    `15-bookworm`（compose ×3、CI、文档）。**验证**：新增 Anime4K 片源分辨率回归并回滚确认
    会失败；服务端 1145、客户端 1112 通过。**未覆盖**：未做真实 OOM 击杀与重启演练，
    未实机验证 HLS 倍速切换与 15 秒超时在真实弱网下的体感。无数据库迁移。

    **房间**：从存储恢复的房间只在 `play()` 清除"交出暂停"标记，`playNow` 走首帧准备路径
    时不清，导致该集结束后 `dequeueNext` 把 `_playbackStart` 置空而 `isPlaying` 仍为真，
    自动连播中断（"第二天回到收藏房间点下一集"即触发）；现在准备开始也清除该标记。
    撤销批量添加时事件没有 `request.video`，旧逻辑落入"清空 `currentSource`"分支，删掉正在
    播放的视频而保留新加的 N 个；现在按 `additional.videos` 逐个出队，只有在添加物已不在队列
    时才回退。单个添加的撤销总是失败，因为 REST 层无条件写入 `subtitleUrl: undefined` 键，
    而撤销回显用 `_.isEqual` 匹配，存在但为 `undefined` 的键永远不等于不存在；现在只在非空时
    写入。临时房间的密码重启后失效：`RoomStateStorable` 刻意不含 `passwordHash`（密码材料不进
    快照），而临时房间没有 Postgres 行，哈希只活在内存里，每次重启后私有临时房间对所有人开放；
    现在哈希存独立的 `room-password-hash:<房名>` 键（同 `room.expire_after` 生命周期），装载时
    回读、卸载时删除、清除密码时一并删除。诊断心跳每人每 5 秒触发一次全房间 `user` 广播，而
    `RoomUserInfo` 不含 `diagnostics`，n 人房间约 n²/5 条/秒；现在只有可见字段真正变化才广播。
    **媒体**：`mergeVideo` 用 `!!x` 过滤，把探测得到的 `cors: false` 一起丢掉，客户端判断恒真，
    非 CORS 源每次播放都走一遍失败回退；现在只跳过 `null`/`undefined`。批量缓存未命中时把调用方
    对象原样塞进结果，`filterVideoInfo` 再把它当数据库列读并回写 `CachedVideos`，任何有添加权限的
    人都能为全实例尚未缓存的视频写入伪造标题/封面/时长；现在未命中只返回 `{service,id}`。
    **客户端**：密码重置在 `if` 块内重新声明 `const resp`，遮蔽了同一块内的验证响应，旋转后的
    令牌从未被采用（构建产物里读的是组件参数，不抛错而是静默走错对象）；修复并补回归测试。
    `SET_AUTH_TOKEN` 的 `localStorage.setItem` 在隐私模式/配额耗尽时抛错，会中断整个重置流程；
    读写改为容错。**验证**：新增 5 项房间/媒体回归与 1 项重置流程回归，逐个回滚修复确认测试
    会失败；服务端 1145、客户端 1109 通过。**未覆盖**：未在真实隐私模式浏览器复现，也未做真实
    重启验证（临时房间密码仅按存储语义测试）。无数据库迁移。

    **弹幕**：上游站点改版后，旧的 maccms `suggest` 接口与 `/playGV…/` 播放页都只返回 SPA
    外壳（`text/html`），搜索因此恒为空、分集恒为 404，而客户端又把失败静默成空列表，界面上
    只表现为"搜不到"。现改走站点自身的接口：搜索 `Vod/get_list`（`vod_name` / `offset` /
    `limit` / `format=json`，取 `info.rows` 的 `vod_id` / `vod_name` / `vod_pic`），分集与
    单集地址统一由 `Vod/get_detail` 的 `vod_play_url`（`$$$` 分线路、`#` 分集、`$` 分名称与
    地址）解析。`/playGV{id}-{line}-{ep}/` 的绑定格式保持不变，已保存的绑定无需迁移；
    弹幕文件仍按原路径规则镜像到 `danmu.girigirilove.com`（`.mp4` → `.xml`、`CHT` 读
    `CHS` 兄弟目录），这一段规则本身没有变化。API 基址 `https://m3u8.girigirilove.com/api.php`
    取自站点前端 bundle 里的唯一来源，仍受公网地址检查、2 MiB 正文上限、5 秒截止与零隐式
    重定向约束。**实测**：`孤独摇滚` 3 条、`一个人的〇〇小日子` 1 条搜索结果正确映射；
    后者首集弹幕 XML 3,432,062 字节含 `<d `。**未验证**：其它线路的镜像完整性与海外出口。
    无数据库迁移。

-   **v1.4.20**：全项目审查后的资源生命周期、媒体边界与发布链修复。
    **画质增强**：WebGL / WebGPU 共用按视频帧调度、暂停 / seek / resize 重绘和后台跳过；
    首帧等待 4 秒可取消，切源后迟到回调不再作用于新视频，设备 / context 丢失明确降级并释放。
    shader 链接后释放，program 按 context 复用，CNN 中间纹理与 framebuffer 闲置 15 秒回收；
    720p → 1080p 的 HQ 纹理申请存储从约 390.23 MiB 回落到 3.52 MiB。
    不可读取像素的片源和 iframe 禁用增强并解释原因，保留用户档位偏好；cover 目标预览与渲染一致。
    **播放**：未知时长的原生 VOD 参与首帧准备，直播排除；SponsorBlock 请求单飞、脱离房间 tick，
    同名房间按小写名字加锁，装载成功后才公开。WebSocket 重认证走消息预算并串行更新身份，
    失败保留原身份，断开后异步结果失效；单连接发送积压超过 8 MiB 时终止该慢连接。
    正在播放的视频也能更新 / 清空字幕，队列提升竞争不再返回 VideoNotFound，元数据变化不重置时钟；
    直链缺少 MIME 时按未知类型等待视频帧，不再抛错并留下“准备中”提示；
    队列导出覆盖全部 13 种服务，并验证各适配器的导入往返。
    **缓冲**：DASH 的三项时间缓冲目标即时跟随共享偏好；HLS 清单识别对象形式的 RESOLUTION。
    ffprobe 使用已校验最终 URL，DNS / 读取 / 子进程采用分阶段期限，pipe 尊重背压并清理资源。
    HLS / DASH / JSON 清单限制 2 MiB / 5 秒主动取消；DASH 改为有界严格 SAX 元数据解析，
    移除旧 DashMPD / xmldom，Invidious 同步迁移；Edge 探测主动 Abort 并保留有效直播元数据。
    **聊天与语音**：音效首次需要时才单飞加载，网络 / 解码 / 播放失败被捕获，入房不预加载；
    语音额度同步判断与预留，TURN 请求单飞并绑定当前参与者，离开后的旧结果失效。
    **交付**：发布标签复用完整 Node 22/24/26、PostgreSQL、typos、codegen、Grafana 与 Rust 门禁。
    镜像从固定 Node 官方层独立安装本仓生产依赖，推送前检查锁文件、补丁、非 root 身份、
    client revision 与运行产物；更新 ws / Sequelize / Axios 等依赖和兼容范围内的传递依赖。
    SW 缓存按 scope 隔离、限制 128 条，quota 失败不破坏成功响应；Grafana 查询取消清理资源。
    **文档**：新增 [完整审查与 20 项剩余完善清单](archive/project-review-2026-11-17.zh-CN.md) 和
    [同类产品与媒体管线详细对比](archive/watch-party-comparison-2026-11-17.zh-CN.md)，同步更新手册、
    架构、增强、播放、解析与部署机制；主观画质和未测设备保留明确验收边界。
    **测试**：客户端 1096 项通过（24 skip），服务端 SQLite / PostgreSQL 各 1089 项、common 78 项、Edge 30 项、
    Grafana core / datasource / panel 分别 2 / 6 / 30 项；lint 0 error（25 既有 warning）。
    Rust 71 项单元 / harness 与 1 项 doc test、严格 clippy / rustdoc 和协议生成校验已通过。
    无新增数据库迁移；发布提交、最终镜像摘要与线上验收以
    [GitHub Release](https://github.com/g1157/opentogethertube-cn/releases/tag/v1.4.20) 为准。

-   **v1.4.19**：速率弯曲改为按设备保存的偏好。
    **播放**：速率弯曲从会话级诊断开关改为普通用户设置，默认在所有设备开启；开关写入
    `localStorage["settings"]` 的 `rateBendEnabled`，刷新或重新进入房间后保持，关闭后同步只做
    硬跳纠偏（超过 1 秒的漂移仍会跳转）。没有按 UA 或机型设置不同默认值，每台设备/浏览器
    各自保存自己的选择。播放器设置与「视频详情」面板共用同一开关，切换时清零同步诊断计数。
    **界面**：「更多设置」里的速率弯曲开关右侧留出 6px 间距，不再贴住菜单边缘。
    **文档**：更新 `docs/playback-sync.zh-CN.md` 的按设备保存策略。
    **测试**：客户端 1061 项通过（24 skip）；`yarn lint-ci` 0 error；客户端生产构建通过；
    无数据库迁移、无新增依赖。

-   **v1.4.18**：播放诊断遥测与“新版本”提示循环修复。
    **诊断遥测**：客户端每 5 秒及进入缓冲瞬间通过独立的 `diagnostics` WebSocket 动作上报每观众快照；
    服务端在缓冲门触发日志追加 `diagnostics=[...]`，包含缓冲前瞻/增长、`readyState`/`networkState`、
    隐藏标签/暂停/自动播放受阻、起播与重缓冲、房间 RTT、`navigator.connection`、HLS 带宽/档位、丢帧与错误码。
    独立动作不改写 `playerStatus`，快照只存在房间内存，来源只记录 host。
    **版本提示**：v1.4.17 镜像里的客户端 dist 仍来自 `52a5c1fc`，而服务端 revision 是 `a7802ef3`，
    版本检查因此每次刷新后再次提示；根因是本地打镜像时复用了旧 `client/dist`。新增
    `scripts/check-client-revision.mjs`，CI 与本地构建都会校验 bundle 内嵌 revision 是否等于发布 commit，
    不一致直接失败。
    **测试**：客户端 1056 项通过（24 skip）、服务端 1022 项、common 76 项、edge 28 项通过；lint 0 error；
    `yarn build` 通过；无数据库迁移、无新增依赖。

-   **v1.4.17**：换片就绪轮次、直播处理与设置界面修复。
    **换片就绪**：换片、自动下一集、跳过和“立即播放”改为准备轮次；回合开始时快照有播放权限的
    观众，客户端在首帧渲染且缓冲前瞻达到跑道后上报 ready（直链 3 秒，HLS/DASH 6 秒）。
    多人房间全体 ready 后统一定时开始；8 秒未齐则带已 ready 的人开始，8 秒无人 ready 时显示
    “开始播放”，20 秒强制开始。准备失败、后台标签页和加入/离开不再阻塞房间；新增
    `ott_playback_start_total{result,service}` 记录 all-ready / partial / forced。
    **同步与直播**：新加入或刚换源的客户端有 8 秒初始同步冷却，缓冲前瞻低于 1.5 秒时禁止自动硬跳；
    直播 HLS 标记为 live，不按 VOD 窗口判播完，也不被房间时钟反复回跳；下一集预取在当前播放器
    缓冲不足或换源时中止，避免和首帧抢带宽。
    **设置界面**：播放器设置主菜单、子菜单和手机竖屏底部设置面板恢复不透明背景；手机端
    「视频详情」改为可滚动，不再被底部裁掉；「更多设置」新增速率弯曲开关，标题旁的小 i
    在悬停/点按时显示说明，开关只影响当前会话。
    **测试**：服务端 1020 项、客户端 1051 项通过（24 skip）、common 76 项通过；lint 0 error；
    客户端生产构建通过；无数据库迁移、无新增依赖。

-   **v1.4.16**：Cloudflare TURN 改为按账号独立额度，同渠道粘性切换。
    **额度**：取消全局 500 GB 刹车与「渠道共享 700 GB」；`VOICE_TURN_CHANNELS` 中每个 key
    使用自己的 `monthlyLimitMb`（默认 700 GB），渠道合计只用于展示。
    **选择**：同一渠道内固定优先 cf-a，只有它达到自己的额度或凭据签发失败才切 cf-b；不做
    轮询；房间在整段语音会话内固定 channel/endpoint，直连流量不计费。
    **对账**：估算与 Cloudflare 实际 egress 都按 endpoint 分开记录；cron 按 key 查询并写入
    `voice:cloudflare-egress:<YYYY-MM>:<channel>:<endpoint>`，单个账号查询失败只回退该账号
    的本地估算，不会把其他账号的额度算到它头上。
    **文档**：更新 `docs/voice.zh-CN.md` 与 `docs/archive/cloudflare-turn-2026-11-05.zh-CN.md`；
    文档只描述通用机制与配置，不记录实际部署细节。
    **测试**：服务端 1016 项通过（新增 per-account cap、粘性、失败切换与按 endpoint 对账）；
    客户端 1046 项、common 76 项通过；lint 0 error；无数据库迁移、无新增依赖。

-   **v1.4.15**：语音控制条左右箭头与收起态精简；服务端接入 Cloudflare Realtime TURN。
    **控制条**：展开/收起改为左右箭头；收起态只保留麦克风图标，人数、连接状态和错误只在
    展开后显示。
    **Cloudflare TURN**：新增 `VOICE_CLOUDFLARE_TURN_KEY_ID`、`VOICE_CLOUDFLARE_TURN_API_TOKEN`、
    `VOICE_CLOUDFLARE_TURN_TTL_SECONDS`；服务端签发短期凭据并缓存（TTL 80% 后台刷新、失败冷却
    30 秒、端口 53 过滤、静态 TURN 回退、启动预热）。`buildVoiceMessage` 异步化，只有实际拿到
    TURN 条目时 `relay` 才为 true。
    **配置**：在 `compose.override.yml` 填入 Cloudflare Key/Token（不提交）；重启后通过
    `/api/status/voice` 检查 `relayConfigured` / `relayAllowed`。
    **文档**：更新 `docs/voice.zh-CN.md` 与 `docs/archive/cloudflare-turn-2026-11-05.zh-CN.md`。
    **测试**：服务端 1010 项（新增 5 项 Cloudflare 签发/缓存/回退/TTL/端口过滤）；其中 ffprobe
    尾索引与 IPv6 URL 两项首轮受环境/边界波动，单文件重跑 96 项通过；客户端 1046 项；lint
    0 error；无数据库迁移、无新增依赖。

-   **v1.4.14**：房间语音的连接可见性、失败重连与手机可折叠控制条；移除 v1.4.13 的回声抑制。
    **连接状态**：每个远端 peer 维护「连接中 / 直连 / 中继 / 已连接（路径未知）/ 失败」，
    用 `getStats()` 的 selected candidate pair 判定实际路径；10 秒未连通判失败，由 clientId
    较小的一方按 1.5s / 4s / 8s 退避重建，最多 3 次。未配置 TURN 时显示「直连失败（未启用中继）」，
    不再有「加入成功但没声音」的静默失败。
    **控制条**：触屏默认收起为「麦克风 + 人数角标 + 状态 + 展开」，展开后显示挂断与连接状态；
    错误自动展开，收起时用红色图标提示。
    **回声**：v1.4.13 的半双工回声抑制已移除。2026-11-05 实机确认本次回声来自两台距离很近的
    设备同时开麦，不是单机 AEC 失效；保留浏览器 3A，避免对方说话时压住本端。
    **文档**：更新 `docs/voice.zh-CN.md` 与中英文 README；新增
    [稳定语音路线调查](archive/voice-stability-2026-11-05.zh-CN.md)。
    **测试**：客户端 1046 项通过（24 skip；新增 7 项路径/计数与 1 项折叠交互）；服务端 1005 项
    （首轮 1 项字幕 URL 用例受网络波动失败，单文件重跑 45 项通过）、common 76 项通过；
    无数据库迁移、无新增依赖。

-   **v1.4.13**：房间语音的连接可见性、外放回声抑制与手机控制条。
    **连接状态**：每个远端 peer 维护「连接中 / 直连 / 中继 / 已连接（路径未知）/ 失败」，
    用 `getStats()` 的 selected candidate pair 判定实际路径；10 秒未连通判失败，由 clientId
    较小的一方按 1.5s / 4s / 8s 退避重建，最多 3 次。未配置 TURN 时显示「直连失败（未启用中继）」，
    不再有「加入成功但没声音」的静默失败。
    **回声抑制**：监测每路远端音频的 RMS，别人说话时自动暂停本地麦克风，安静 350ms 后恢复；
    触屏默认开启、桌面默认关闭，可在展开的控制条内切换；麦克风图标会显示暂停状态。
    **控制条**：触屏默认收起为「麦克风 + 人数角标 + 状态 + 展开」，展开后显示挂断、连接状态与
    回声抑制；错误自动展开，收起时用红色图标提示。
    **文档**：更新 `docs/voice.zh-CN.md` 与中英文 README；新增
    [稳定语音路线调查](archive/voice-stability-2026-11-05.zh-CN.md)。
    **测试**：客户端 1046 项通过（24 skip；新增 7 项路径/计数与 1 项折叠交互）；服务端与 common
    套件通过；无数据库迁移、无新增依赖。
    **未上线**：打标签后未部署；实机确认回声源为两台近距离设备同时开麦，半双工回声抑制在
    v1.4.14 移除，其余改动保留。

-   **v1.4.12**：2026-10-21 全量界面审查后的修复批次——控件命名、断点收口、邀请入口前置、
    登录/认领后的身份原地刷新，以及刷新不再被算作「离开 + 进入」。审查全文见
    [ux-review-2026-10-21.zh-CN.md](archive/ux-review-2026-10-21.zh-CN.md)（含 10 档机型矩阵与 axe 审计）。
    **控件命名**：桌面「画质增强」菜单的 6 个档位改为 3×2 网格（此前挤在一行里，中文标签被压成竖排单字，
    「性能不足时自动降档」被裁掉）；标签页在 ≤960px 只剩图标且没有可访问名，现补 `aria-label`；
    关闭状态的导航抽屉仍留在 DOM 与焦点序里、重复全部导航名，现改为 `inert`，`menuitem` 只在真菜单里保留；
    进度条滑块、分享链接输入框、队列缩略图、偏好弹窗及其滑块补齐名称。
    **一致性**：前进/后退按钮此前写死 ±10 秒，而设置项、方向键与滑动手势用的是配置的步长（默认 7 秒），
    现统一为设置值并同步文案（「后退 7 秒」）。
    **可达性**：邀请链接此前在所有机型都在首屏之外（390px 手机 y=1043、1440px 笔记本 y=1000），
    现于窄屏置于播放器正下方、桌面置于用户列表之前，实测全部进入首屏；三套互不咬合的断点
    （控制条 800 / 标签文字 960 / 单列布局 960）收敛为 800+960 两档，801–850px 不再把控制条折成
    102px 两行，320px 也不再折行（窄屏隐藏总时长）。
    **提示**：访客不能移除队列项且无任何说明，现给出原因；语言选择器标注未完成的翻译
    （「Deutsch 部分翻译」）；「我的房间」的创建按钮改为永久房表单（此前静默建临时房）；
    片源长度未知时播完不再反复弹出「点击加入播放」（此前会盖住正在播放的画面）。
    **身份刷新**：新增 WS 消息 `reauthenticate`——登录/注册/认领房间后轮换的 token 会原地生效，
    观者留在房间里、保留队列位置与播放进度，并立即拿到新角色（此前必须刷新页面，设置项才可用）。
    **进出事件**：房间改按会话 token（标签页/登录身份）而不是连接判定在场——刷新页面或短暂断线
    不再向其他人播报「离开 + 进入」，真正离开的人仍会在 5 秒后被播报。
    **遮挡**：房间设置页的吸底保存条不再压住最后一行；偏好/观看偏好/弹幕设置面板加滚动阴影，
    不再静默裁掉下面的内容。
    **测试**：客户端 1025 项（新增 3）；服务端 839 项（新增 3：重新鉴权、刷新不播报、真实离开仍播报）；
    common 76 项未变动；无数据库迁移、无新增依赖。
    **安全边界（2026-10-31）**：独立对抗测试后的修复批次。**请求层**：WS 队列项更新改为白名单
    （只允许字幕 URL），seek 只接受 0–24h 的有限数，playNow 字幕先做公网校验再改房间，undo
    事件消费后不可重放，聊天/排序/权限掩码/视频 ID 长度都有上限，队列 200 项上限下沉到队列锁内
    并覆盖并发、restore 与 Loop 模式；队列项更新不再能改原型。**出站**：ffprobe 的重定向逐跳
    解析并校验，字幕 URL 增加 DNS 解析校验（拒绝回环/内网），IPv6 NAT64/6to4/site-local 视为
    私有。**访问**：新建 Private 房必须设置房间密码，改成 Private 也必须已有密码；WebSocket
    upgrade 增加同源 Origin 校验（反代需保留 Host 或正确设置 `OTT_PUBLIC_HOSTNAME`）。**资源**：
    房间密码 argon2 全局 2 并发，previewAdd 最多 50 行并按行计费。**客户端**：损坏的本地设置
    （音量/增强/主题/布局等）归一化。**测试**：服务端 1005 项、客户端 1038 项（24 skip）、
    common 76 项通过；新增 166 项对抗测试；lint-ci 0 error。无数据库迁移、无新增依赖。部署侧
    出站限制见 `docs/deployment.zh-CN.md` 的「安全边界」。

-   **v1.4.11**：修复直链 MP4 开头声音反复“播一下、顿一下”的同步重定时与恢复 seek。
    **同步**：追赶漂移时不再每 250–500ms 重写 `playbackRate`，同一方向只写一次并保持到 150ms
    停止死区；只有方向或追赶上限变化时才重写，避免浏览器反复做音频时间伸缩。
    **恢复**：元数据到达时不再对接近 0 的快照做“暂停 → seek 回 0 → 再播”；快照位置接近 0 且
    当前播放位置与目标相差不超过 0.25s 时跳过恢复 seek，真实恢复位置仍会恢复。
    **验证**：`oceans.mp4` 启动事件由 `play → pause → seeking → seeked → play` 变为
    `play → loadedmetadata → loadeddata → canplay → playing`，速率保持 1.0；客户端 1039 项通过、
    24 项跳过；服务端与 common 未变动；无数据库迁移、无新增依赖。

-   **v1.4.10**：缓冲整体加深——默认目标 120s → 300s（可选 60/120/300/600），前向缓冲、字节预算、回看与隐藏标签页一并放大。
    **默认值迁移**：此前出厂默认 120s 一次性迁移到 300s；其他已存值（60/300/600）保持不变（版本标记
    `defaultHlsBufferVersion`）。
    **HLS**：`maxMaxBufferLength` 倍率 4 → 6（目标值仍不是硬上限），字节预算 150MB → 256MB（设备内存 ≤4GB 时
    96MB，原 60MB），回看缓冲 90s → 180s，隐藏标签页前向缓冲 30s → 60s。
    **DASH**：`bufferTimeDefault` / `bufferTimeAtTopQuality` / `bufferTimeAtTopQualityLongForm` 跟随设置
    （默认 300s），新增 `bufferToKeep: 180`，与 HLS 的回看深度对齐。
    **测试**：客户端 1019 项（新增 1：缓冲默认迁移）；服务端 836 项、common 76 项未变动；无数据库迁移、无新增依赖。

-   **v1.4.9**：同剧集探测收口——只向后、上限可设置、结果可勾选，并补上真实存在性校验。
    **范围与设置**：探测改为只向后扫描（v1.4.8 为双向）；新增客户端设置「同剧集探测上限」
    （5/10/20/30/50，默认 10），即每次手动触发最多检查的集数；连续 2 次未命中提前结束。
    **选择加入**：探测结果改为复选框列表（默认全选，可全选/全不选），「加入所选（N）」只把勾选的集加入队列。
    **存在性**：普通预览对单条直链拒绝确定的 404/410（403/超时仍放行，避免误伤防盗链或探测不友好的源）；
    探测请求带 `verify=1`，服务端用 HEAD（拒绝 HEAD 时退化为 `Range: bytes=0-0`）判定，只有 2xx/3xx 算命中。
    修复不存在的集被探测出来：实测 `CowboyBebopDB/60.mp4`、`110.mp4` 均为 404，不再出现在结果里。
    不改变时长来源：真实文件即使 ffprobe 失败仍以未知时长入队，播放器用实测时长兜底。
    **测试**：客户端 1018 项（新增 4：上限设置、上限生效、勾选加入）；服务端 836 项（新增 8：状态探测 5、
    路由判定 3）；common 76 项未变动；无数据库迁移、无新增依赖。

-   **v1.4.8**：同剧集探测修正——粘贴链接时不再自动探测，改为预览项三点菜单里的显式操作；扫描范围从「只向后 4 步」
    改为整段双向扫描。
    **范围**：此前写死 `SERIES_PROBE_LIMIT = 4`，26 集的目录从第 11 集只能看到 12–15。现在从当前集号双向扫描
    （每方向 50 步、每方向连续 2 次未命中即停、总请求上限 80），结果按集号排序；实测 `CowboyBebopDB/11.mp4`
    返回 01–10 与 12–26 共 25 集（该目录 1–26 全部有效）。
    **触发**：探测不再随预览自动运行；入口为预览项右侧三点菜单「探测同剧集」。运行中显示「正在探测同剧集…
    已找到 N 集」，无结果显示「未找到同剧集」；换链接会取消在途探测，成功结果按剧集缓存、失败不缓存以便重试。
    **测试**：客户端 1014 项（新增 9：双向/边界/预算/中止/编号回退与菜单触发、空结果）；服务端 828 项、
    common 76 项未变动；无数据库迁移、无新增依赖。

-   **v1.4.7**：2026-10-17 全项目审查后的修复批次——安全边界、播放弃稳、弹幕匹配可见化与一批资源上限。
    审查全文见 [project-review-2026-10-17.zh-CN.md](archive/project-review-2026-10-17.zh-CN.md)（含对抗性测试记录与业内对照）。
    **房间输入**：WS 的设置通道改为复用 REST 的严格 schema（此前非法枚举、超长弹幕源可写进房间，永久房会因此
    每秒持久化失败直到重启）；REST 设置补丁在未携带 `grants` 时不再用默认权限覆盖自定义角色。撤销（undo）改为
    只重放服务端最近 20 条真实事件（伪造事件无法再注入任意 URL），过期/未知事件返回新的 `UndoEventUnavailable`。
    **房间密码**：限流改为**先原子扣点再校验**（第 11 次直接 429、20 并发只放行 10 次 argon2 校验），DB 读哈希
    失败 fail-closed；客户端 401 刷新只处理会话失效且携带当前 token——业务 401（密码错误）不再被重放、登录用户
    不再被静默降级为游客。
    **字幕**：队列字幕 URL 与服务端共用公共 HTTP(S) 守卫（私网/凭据/localhost 拒绝，REST 与 WS、含批量添加），
    清空改为显式 `null`（省略字段不再静默清除）；新增 `UnsupportedSubtitleUrl` 文案。JASSUB 改为动态 import 并
    移出启动 vendor，轨道加载失败会销毁半初始化实例并提示，不再"显示已开启却空白"。
    **权限**：`permissionsRevision` 落库——永久房空闲卸载后从 DB 冷加载不会再重新授予房主已收回的权限。
    数据库 1 条迁移（新增 `Rooms.permissionsRevision`）。
    **播放与同步**：切源时先上报旧源遥测再重置（rateWrites/deadlineSeeks/maxDrift 不再恒为 0）；随机排序会广播
    并持久化；DASH 接入共享恢复阶梯（下载类错误 1s/3s/6s 重试、能力类立即失败并显示真实消息、卡顿看门狗与微移/
    跳转阶梯）；半开连接连续两次探测无 pong（约 30–45s）判定断线重连；暂停态不再上报 buffering（错误重试除外），
    单人缓冲门超时后需观众先上报 ready 才再次暂停，消除"15s 停 / 30s 播"循环。
    **弹幕**：自动匹配在设置面板显示进行中与查询词（可直接看出在探测什么）；失败结果不再在会话内永久缓存（无需
    刷新即可重试新链接），成功结果仍按 URL 缓存；匹配/搜索/分集 8 秒超时，轨道缓存 10 秒超时与 64 条上限。
    **资源上限**：ffprobe 4 并发池 + 成功 10 分钟/失败 1 分钟结果缓存；用户缓存按 TTL 淘汰并限 2048 条；
    toast 队列限 30 条；会话级超分降档不再在后续设置写入时泄漏进 localStorage。
    **限流**：房间列表、单房读取、房间设置补丁、owned-rooms 与 girigiri 弹幕桥补上速率限制（桥另加 60 秒负缓存）。
    **文档**：handbook 与 architecture 快照刷新（迁移 27、server 50 文件/828 项、client 91 文件/1005 项、
    common 9 文件/76 项）。无新增依赖。

-   **v1.4.6**：四个实地反馈的修复——缓冲期间不再打断播放、未知时长源恢复进度条、聊天字号恢复正文、
    语音闪避不再残留。
    **同步（缓冲）**：元素正在缓冲时暂停漂移观察与速率写入——停住的播放器测不出有意义的漂移，为它写入
    的速率只会在恢复播放时原样带进追赶；缓冲后 8 秒内不硬跳（沿用缓冲冷却），恢复后按常规路径处理。
    显式的拖动与房间指令不受影响；`playback-sync` 机制文档同步更新。
    **未知时长**：片源元数据探测失败（防盗链、超时等）时服务端会给不出片长（有意按未知长度入队），
    此前进度条不可拖、总长显示 0:00。现在播放器在 `durationchange` 时把实测媒体时长提交到共享状态，
    进度条、时间显示、seek 范围、媒体会话与下集预取统一改用「服务端长度 ?? 本地实测」；纯本机兜底，
    不回写房间、不影响同步与队列。
    **聊天字号**：消息字号从紧凑化的 0.85em 恢复到正文字号（行距 1.3 与紧凑间距保留，手机仍 0.8em）。
    **语音**：修复闪避（本地说话时把媒体音量降至 40%，约 −8 dB）在退出语音后残留的两条路径——
    (1) 退出瞬间已入队的检测回调会在恢复之后把音量重新压低，且再无定时器恢复它；(2) 麦克风授权期间
    连点「加入语音」会捕获两路麦克风并留下一个无人清理的检测定时器：退出后仍会随环境音偶发
    「低一下」，麦克风也保持开启。现在授权在途时加入不可重入，退出会取消在途请求并关闭迟到的流。
    **测试**：客户端 996 项（新增 14）、服务端 808 项、common 65 项（后两者未变动）；无数据库迁移、
    无新增依赖。

-   **v1.4.5**：单人房间的缓冲暂停不再需要先开开关；房间列表给有密码的房间加锁标识；全屏提示计数可点开查看并逐条关闭；
    播放详情新增「页面帧率」读数，并附一份弹幕/画面卡顿的诊断记录（含线上发现的一次 HLS 硬跳问题）。
    **缓冲门**：房间只有一名观众时，唯一观众自己的缓冲始终暂停房间时钟，与「缓冲时一起暂停」开关无关——开关现在
    只决定多人房间的行为。理由：单人时没有第三方被挟持，而时钟继续前进会让同步引擎在缓冲恢复后按房间时间硬跳、
    静默吞掉卡住的一段。建立 / 释放 / 超时在服务端日志各留一行 info（此前完全静默，线上无法复核）。
    **房间密码**：`GET /api/room/list` 与 `/api/user/owned-rooms` 新增布尔 `hasPassword`（哈希仍不出存储层），
    公共列表的卡片显示「需要密码」锁标识，不必等到加入被拒。
    **全屏提示**：「另有 N 条新提示」改为按钮：点开列出全部待处理提示（含平时全屏过滤掉的进出等类型），
    列表可滚动、逐条关闭 / 全部关闭 /「收起提示」；展开期间新出现的卡片不自动消失，已显示的卡片仍按自己的
    计时结束；顺手修了 `REMOVE_TOAST` 在 id 不存在时误删最后一条的隐患。
    **诊断**：播放详情新增「页面帧率」（rAF 采样：弹幕这类画布覆盖层跟随的正是它），与媒体管线的「实测帧率」
    并排；新文档 [弹幕/画面卡顿诊断](archive/danmaku-stutter-2026-10-15.zh-CN.md) 记录本轮测量——弹幕每帧重绘文字
    的成本实测 0.2ms/帧（30 条描边弹幕、60Hz，位图缓存方案因此放弃），线上 7 天丢帧 0.05%、速率写入远低于
    "4Hz 重定时"；同时从遥测发现 HLS 的 15 次「截止回退」硬跳（6 个会话，待修）。
    **测试**：客户端 982 项（新增 6）、服务端 808 项（新增 5）、common 65 项；无数据库迁移、无新增依赖。

-   **v1.4.4**：连接与提示打磨——断线提示加 10 秒宽限（短暂掉线、从后台回来完全静默自动重连），
    回到前台立即重连；「操作失败，请稍后再试。」不再吞掉原因；超分自动降档校准（v1.4.2 引入的判据过灵）。
    **连接**：断线横幅（`RoomConnectionNotice`）只在中断持续 **10 秒**且仍未连上时显示，短暂掉线
    （后台标签页被挂起、休眠唤醒、切网）不提示，由自动重连消化；`visibilitychange` 回到前台且已知
    断线未连接时立即重连，不等退避计时器到期（与既有 `online` 处理对称，首次连接在途时不打扰）。
    顶部状态小字与「已断开连接」覆盖层（被踢、房间关闭）不变。
    **错误文案**：`util/server-error.ts` 在拿不到响应（离线、超时、请求被取消）时改报「网络请求失败，
    请检查网络后重试。」，不再落回泛化的「操作失败，请稍后再试。」；补齐 `TooManyRequests`
    （REST 429 与 WS 消息预算）、`Unauthorized`、`LengthOutOfRangeException`、`UsernameTaken`、
    `PasswordRequired`、`NoEmail`、`InvalidVerifyKey`、`UserNotFound`、`DiscordNotLinked`、
    `ImpossiblePromotionException`、`OdyseeUnavailableVideo`、`UpstreamInvidiousException`、
    `ServiceLinkParseException` 的 en/zh-CN 文案（其余语言回退英文）。服务端聊天 / 房间标题 / 描述
    超长从裸 `Error` 改为 `LengthOutOfRangeException`；聊天输入框加 300 字上限（与服务端一致），
    粘贴超长文本不再变成一次失败发送。
    **画质增强（自动降档）**：不再为与超分无关的卡顿降档。判定窗口遇到 `seeking`（房间同步硬跳
    ≥0.3s、其他观众的 seek、自己拖进度条都会写 `currentTime`）即重置并跳过随后一个窗口——此前跳转
    造成的媒体时钟跳变会被算成「缺帧」（6 秒窗口里一次 +30s 跳转 ≈ 83% 缺帧），一次跳转就降一档；
    后台标签页同样不判定。单个窗口不再直接降档：**连续两个** 6 秒窗口都判坏才降一级（单个坏窗口可能
    只是别的程序抢 GPU、重场景或 GC 停顿；被超配的设备每个窗口都不合格，仍会在约 12 秒内收敛）。
    缺帧阈值 5% → **8%**（留出窗口边缘丢帧与混帧率片源的噪声余量）；**18fps 绝对下限与管线丢帧 >8%
    两项保持不变**。降档只能治「档位太重」这一类卡顿：同步硬跳、解码或片源造成的卡顿与其无关，
    判断依据看视频详情里的「实测帧率 / 丢帧 / 速率写入 / 截止回退」。
    **测试**：客户端 976 项（较 v1.4.3 新增 12：断线提示 2、连接恢复 3、错误文案 3、超分降档 4）、
    服务端 803 项（新增 1：超长聊天具名错误）、common 65 项；无数据库迁移、无新增依赖。

-   **v1.4.3**：纯遥测版——把旧设备卡顿排查需要的计数器接入服务端聚合指标，**不改任何播放/同步行为**。
    每次会话的上报新增：**速率写入、截止回退、最大漂移**（同步诊断）与**丢帧/总帧数**（媒体管线），
    服务端按服务维度累计，新增指标 `ott_playback_rate_writes` / `ott_playback_deadline_seeks` /
    `ott_playback_max_drift_seconds`（直方图）/ `ott_playback_total_frames` / `ott_playback_dropped_frames`；
    报告 schema 对新字段取可选，缓存中的旧客户端继续通过校验。口径对齐业界收敛的 QoE 计数集
    （启动/重缓冲/丢帧/错误），刻意不做逐秒采样（P.1203 级）与设备分桶；读法与判读规则见
    [旧设备卡顿排查](archive/old-device-stutter-2026-10-07.zh-CN.md)。
    **弹幕观感**：文字粗度再降一档（字重 600→500、描边随字号的比例 0.07→0.06）；不透明度默认
    40%→60%（80%/30%/40% 三个历史默认值一次性迁移，自选值不动）。
    **权限编辑器**：权限名、分组标题与角色名在全部 8 种语言下完整（此前 de/es/fr/pirate/pt-br/ru
    各只翻了一条权限、其余回退英文，pirate 还缺整块编辑器文案与角色名）。
    **测试**：服务端 802 项（报告新字段与旧客户端兼容）、客户端 964 项（遥测增量、漂移峰值、
    不透明度迁移、权限本地化守卫等）；common 65 项；无数据库迁移、无新增依赖。

-   **v1.4.2**：弹幕体验一批修正（间歇清屏、关闭后残留、偏移控件与重复提示）、播放控制（方向键、
    跳转步长默认 7 秒、D 键开关弹幕）、超分（档位高亮、掉帧感知降档、源帧率读数）、单人缓冲暂停，
    外加一份旧设备"无超分也卡顿"的排查记录（记录为主，未改同步参数）。
    **弹幕**：打开后"间歇性清掉再出现"的根因是渲染层的外推时钟（最多领先 `video.currentTime` 250ms）
    被引擎当成倒退 seek 清屏，以及几何配置（宽高/字号）每次下发都无差别清空在屏评论。现在 ≤0.5s 的
    时钟回退按暂停冻结处理（只有真实回退才清屏），几何/字号变化改为就地重排在屏评论（全屏切换、改字号
    不再整屏消失）；关闭弹幕会连数据一起清掉，暂停、拖动进度条、改透明度都不会再把旧弹幕画回来。
    **时间偏移**：同一轨道只改偏移时走缓存快路径——不重取、不清屏、"已加载 N 条"不再重复弹、面板计数
    不闪回 0；"房间弹幕源已切换"也只在轨道真正变化时才提示。滑杆旁新增数字输入与一键归零；girigiri
    地址规则命中的默认轨道现在显示在"当前绑定"（`girigiri · /…/xx.xml`），并可直接调整偏移（首次调整
    在本地建立带 `url` 的绑定，不发布到房间）。
    **播放控制**：方向键"有时不动"的两个焦点来源——拖过进度条后 vue-slider 用 0.1s 微移拦截箭头
    （被同步死区丢弃），以及点过按钮后快捷键被整体忽略——现在进度条把箭头交还给房间快捷键（自身键盘
    关闭并加豁免标记），按钮/链接只保留 Space/Enter 的原生激活；连按以"待执行目标"累加（不再从过期
    房间位置重复计算），进度条在等待同步期间直接显示目标位置；按住 ←/J/L 每 150ms 才累计一步，避免
    打爆消息预算。新增 `D` 键开关弹幕，快捷键说明同步。
    **超分**：档位行改为固定六档，全设备可见——此前按 WebGPU 探测结果互斥显示"质量/极致"，探测翻转
    （如 Firefox 的视频上传探测失败）会让正在运行的档位失去对应按钮、无任何高亮；四个渲染器按 rVFC
    的 `mediaTime` 去重（同一媒体帧不重画，seeked+pause 与重复呈现的二次绘制也省掉），单帧绘制连续
    抛错三次才停下并写入"增强错误"（此前一次异常会永久冻结画面）；自动降档改用帧节奏判据——媒体时钟
    缺帧比例、绝对下限（<18fps）、以及媒体管线自身丢帧比例（>8%，均匀掉帧在旧判据下"看起来自洽"却一直
    卡）；视频详情新增「源帧率」行（23.976 片源在"实测帧率"上 23.5–24 的波动从此有对照）。本地实测：
    重档位下 1.4→18.4fps、掉帧 182/1134 时，阶梯按新判据自动从「AI 超分（质量）」降到了「AI 超分」。
    **缓冲**：单人房间也受"缓冲时一起暂停"保护（原来明确要求 ≥2 名有权限观众）；2 秒宽限、15 秒强制
    恢复、30 秒冷却不变。提示条单人时也会显示。
    **文档与诊断**：新增[《旧设备（未开超分）卡顿排查》](archive/old-device-stutter-2026-10-07.zh-CN.md)，
    按证据排序列出同步速率弯曲、截止兜底 seek 循环、4Hz tick、HLS 字节预算等候选与各自最小改点
    （同步/缓冲参数本版不改，等真机数据）；播放详情新增「速率写入」「截止回退」两行计数与
    会话级的「速率弯曲（诊断）」开关（切换/换源清零），把该文档的真机测量步骤变成面板上可直接
    执行的操作；player-interactions / buffer-gate / video-enhancement 同步更新。
    **测试**：服务端 801 项（缓冲门控单人 2 项）、客户端 945 项（新增帧节奏 11 项、同步诊断 2 项、
    弹幕引擎/层级/面板与快捷键等约 20 项）、common 65 项；无数据库迁移、无新增依赖。

-   **v1.4.1**：外挂字幕支持 ASS/SSA（字幕组特效样式），由浏览器内的 libass（JASSUB）渲染；另含
    静默卡顿恢复、弹幕默认与开关图标、房间密码设置区块的一批修正。
    **字幕**：自定义媒体清单的 `textTracks` 新增 `text/x-ssa` 内容类型；队列字幕链接（添加 / 修改 /
    立即播放）接受 `.ass` 与 `.ssa`，`.vtt` 行为不变，其余扩展名仍拒绝。DirectPlayer 把清单轨道
    与直链字幕统一成一份索引表：VTT 仍走原生 `<track>`，ASS/SSA 交给 JASSUB（WASM libass）在独立
    画布上渲染——首次使用时懒创建、实例复用不重建 worker、切换轨道按请求顺序排队；字体缺失时回退
    远程字体查询（CJK / 装饰字体），与画质增强画布、弹幕分层互不干扰；CORS 回退重建 `<video>` 时
    一并重建渲染实例。界面文案与清单文档同步更新（移植自上游 #2073）。
    **卡顿恢复**：静默卡顿（8 秒不前进、前方已无数据）的首个响应改为**等待**——HLS 路径不再调
    `hls.recoverMediaError()`（它实为 detach/attach 整个 MediaSource，会连音频 SourceBuffer 一起
    拆掉，慢机上每次重建都可能听到断音；且前方无数据时重建也只是用同样条件重取同一区段，hls.js
    官方用法同样要求只在错误态使用）。阶梯保留 +0.3s 微移与 +3s 跳转（跳转仍提示），MSE 重建只发生
    在错误路径（fatal 媒体错误与手动重试）；Safari 原生 HLS 回退（无 hls.js、无引擎级重试）经触发
    时求值的回调仍走重载，Direct 与 DASH 不变。
    **弹幕**：弹幕默认改为**关闭**（旧默认的「开」一次性迁移到关，之后手动开启的选择会被记住）；
    控制条开关图标关闭时的斜线移到「弹」字上部，并加粗、加长，更醒目。
    **房间密码**：房间设置里的密码区块重做——锁形图标 + 状态胶囊（已设置 / 未设置），「设置 / 修改
    密码」为主操作、「清除密码」为危险文本操作；设置弹窗加锁形标题与密码可见性开关（显示 / 隐藏
    密码）。顺带修掉一处全局问题：本分支 Vuetify 关闭了工具类（`vuetify-settings.scss` 里
    `$utilities: false`），原区块的 `d-flex` 行内布局从未生效，现改用组件内显式 CSS。
    **权限编辑**：权限分组默认全部收起（原先默认展开「播放」组，一张展开的表格会把其他分组全压到
    视野外）；便签增删权限 `configure-room.set-notes` 补上全部八种语言（en / zh-CN / de / es /
    fr / pirate / pt-br / ru）的翻译，权限行不再显示内部标识符。
    **工程**：dev 启动预打包全部 Vuetify 组件子路径，消除逐组件的依赖重优化与整页刷新；client 的
    ESLint 配置为 `*.js` 提升 `ecmaVersion`，修复 `vite.config.js`（使用 `import.meta`）导致的
    `lint-ci` 解析错误；首页「查看源码」改指本分支 GitHub 仓库（发布镜像不再用镜像内源码包覆盖该
    链接，镜像仍内置 `/source-code.tar.gz` 归档）。
    **测试**：服务端 800 项（新增 ASS 字幕 3 项）、客户端 915 项（新增 ASS 渲染 1 项、卡顿恢复
    2 项、弹幕默认迁移 1 项、房间密码弹窗 1 项）、common 65 项（新增格式判定 9 项）、edge 预览
    28 项；无数据库迁移；新增依赖 `jassub`。

-   **v1.4.0**：可选房间密码 + 安全整改（撤销事件校验、游客权限收紧）+ 房间名查询索引。
    **房间密码**：房主可在建房时或房间设置里给房间设一个**可选**密码（也可以随时清除）；设置后
    访客必须输入密码才能查看或加入房间，房主本人免密。密码只以 argon2 哈希存进 Postgres，
    不写 Redis、不同步给任何客户端；校验成功后给该浏览器的 token 发 24 小时通行证，改密即全部失效。
    加入流程：打开链接被拒时弹出密码框，输对自动重连进房；错误密码按「房间名 + IP」限流
    （10 次/分钟、超限封 5 分钟）。建议与「不公开」可见性搭配使用。
    **安全**：① 撤销（undo）事件此前直接信任客户端内容，现补全 zod 校验（服务类型白名单、id 长度、
    位置必须有限非负、请求类型白名单），伪造撤销不再能注入房间状态；② 收紧默认权限——
    `manage-queue.remove` 与 5 个 `configure-room` 设置位（标题/简介/可见性/队列模式/其他）改为
    注册用户默认拥有，游客仍可加队列、投票、聊天、改便签与弹幕源；通过抬高权限位 minRole 让老房间
    在装载时自动生效，无需数据回填；无权限的队列删除按钮同步禁用。
    **性能**：为 `lower(name)` 查询新增表达式索引 `rooms_lower_name`（仅 postgres 创建；sqlite 下
    Sequelize 的建表重建与表达式索引不兼容，迁移自动跳过）。
    **测试**：服务端 797 项（新增密码 13、撤销校验 5、权限收紧 4）、客户端 910 项、common 56 项、
    edge 预览 28 项全部通过，`yarn lint-ci` 恢复正常；数据库 2 条迁移（新增 `Rooms.passwordHash` 列、
    postgres 的 `lower(name)` 索引），无新增依赖。

-   **v1.3.11**：iOS 横屏全屏修复 + 弹幕 girigiri 搜索、房间级弹幕来源与设置重组。
    **全屏**：iPhone 既没有元素全屏也没有方向锁定 API，此前点全屏只得到一个竖屏的网页内全屏。
    现在回退全屏会把整个播放器（含控件）旋转 90°，点下按钮即刻是横向画面，设备真正转为横屏
    或退出全屏时自动转回；Android 等支持方向锁的浏览器仍走系统锁定，桌面不受影响。
    **弹幕**：设置面板新增折叠「更多设置」，收纳 danmu_api 地址、绑定状态与清除、danmu_api
    手动搜索、girigiri 搜索，以及绑定后的时间偏移；弹幕开关图标改为「弹」字形（关闭时加斜杠）。
    girigiri 搜索是服务端新增的桥（`/api/danmaku/girigiri/{search,episodes,track}`）：调用站点
    suggest 搜索、解析播放页推导弹幕文件并缓存一天，因此在别的片源上也能绑定 girigiri 弹幕，
    访客网络连不上 girigiri 时仍能通过本站取到；绑定优先于自动匹配，失败静默降级。
    **实测**：12 部番抽查（含电影、mp4 与 m3u8 片源）——7 部首线即有弹幕（未麻的部屋 19541 条、
    电锯人 29955 条、进击的巨人 29789 条等）；葬送的芙莉莲首线无文件、二线 7397 条（故 UI 保留
    线路选择）；史莱姆剧场版 2、孤独摇滚总集篇、胆大党 S2 属镜像侧暂无文件，静默无弹幕。
    **默认主题**：默认主题由深色改为青碧（`teal`，应用初始主题同步）；旧默认「深色」一次性迁移
    到青碧，手动选择过的其他主题保持不动，迁移后重新选择深色也不再被覆盖。青碧主题的强调色
    （链接、眉题、页脚）由金色改为青碧系，避免「导航/页脚不跟随主题」的观感；页脚只保留
    「上游项目」一行（源码入口仍在首页与抽屉菜单里）。
    **界面密度**：播放器设置菜单高度 420→360px、宽度 320→300px，手机底部弹层 62vh→52vh，
    独立弹幕菜单 300→280px，菜单列表项 48→34px。弹幕面板去掉「显示弹幕」开关（控制条上已有），
    改为「基础 / 弹幕源」两个**等高、固定高度（304px）**的页签（页内不滚动）：基础页维持原有
    两行式布局、速度档位单行等宽排布、行间留缝避免相邻选项组贴在一起；弹幕源页顶部是 girigiri
    搜索、下面是 danmu_api（地址 + 手动搜索），绑定行含已加载条数与时间偏移。搜索改为**页内
    下钻**（搜索结果 → 分集 → 绑定后返回），不再向下长出列表，列表内动漫名完整换行显示；弹幕
    加载完成时弹「已加载 N 条」提示（同一轨道只提示一次，拖时间偏移不会重复）。
    **房间弹幕源**：弹幕来源改为**房间级同步**——任意观众绑定或清除来源（含拖动时间偏移）都会自动写入
    房间，全房间（含之后加入的人）跟随同一条轨道，切换时弹一条「房间弹幕源已切换」提示；房间只保存
    结构化引用（视频地址 + 上游 + 线路/集号 + 名称 + 偏移），不保存弹幕文件地址，换片后旧来源自动失效。
    权限是独立的一位 `configure-room.set-danmaku-source`，**默认所有人可改**（权限编辑里可收紧，之后
    重新放开同样可以）；自动匹配的结果只写本机并带 `auto` 标记，优先级低于房间来源，不会被某台设备的
    旧匹配盖掉；无权限或请求失败时本机绑定仍然生效。开关弹幕、不透明度、字号、速度、密度、显示区域
    与屏蔽仍是本机偏好，不参与同步。
    **聊天与提示**：聊天气泡改为紧凑排版（桌面 0.85em、行距 1.3、上下边距 2px，手机保持 0.8em），
    同样的面板高度能看到更多条；「本机缓冲不足」顶部提示不再用固定的琥珀色底，改为跟随主题（表面玻璃
    -   主题强调下划线），进度圈与关闭按钮用主题主色。
        **实测**：客户端 908 项、服务端 782 项测试全部通过（弹幕相关新增：服务端房间权限/持久化 3 项、
        客户端优先级与来源转换 3 项）；数据库 2 条迁移（新增 `Rooms.danmakuSource` 列、历史房间权限位
        回填），无新增依赖。

-   **v1.3.10**：默认值收口——画质增强与音效在所有设备默认关闭，房间提醒走最短档位，通知
    堆叠加上限。
    **画质增强**：取消「手机首次访问自动开启清晰化」，四档统一默认 `off`，与桌面一致；音效
    （EQ）与音频增强此前即默认关闭，不再有例外。早期版本自动写入的「清晰化 + 0.4 强度」会
    一次性迁移回关闭（手动选过的档位与强度不受影响），首页功能文案与行为文档同步更新。
    **提醒时长**：新消息浮层默认 3 秒（原 5 秒）、用户进出与跳进度提醒默认 1 秒（原 3 秒），
    均为各自选项里的最短档；旧的 5/3/3 秒默认值一次性迁移，关闭或其他手动选择保留。
    **通知堆叠**：窗口布局最多同时显示 4 条（原为不限），全屏保持 2 条，多出的收进「另有
    N 条新提示」计数；连续加入/退出等事件不会再堆满屏幕角落。隐藏的卡片仍按各自时长过期。
    **测试**：客户端 894 项测试通过（新增画质迁移、通知默认值迁移与窗口堆叠上限用例，更新
    聊天浮层时长用例）；`parse.ts` 剔除非法 XML 字符的正则补上 eslint 显式豁免，
    `yarn lint-ci` 恢复全绿。无数据库迁移、无新增依赖。

-   **v1.3.9**：外挂弹幕新增第二条来源：自托管 **danmu_api**（兼容弹弹 play 规范的聚合服务），
    非 girigiri 片源也能自动匹配弹幕。
    **匹配**：设置里填「弹幕 API 地址」（形如 `https://你的站点/danmu-api/{token}`，留空即关闭）后，
    播放器会从视频地址合成查询（`.../SHIROBAKO/06.mp4` → `SHIROBAKO S01E06`）调用 `/match` 自动
    匹配；匹配不中时可在弹幕设置里手动搜索番剧与分集。匹配结果按视频地址存在本机，同一视频只匹配
    一次，失败也记住不重试；地址更换会清掉旧的失败缓存。girigiri 片源的弹幕文件缺失（404）时同样
    回落到该来源。加载沿用 `/comment?format=xml` 的 B 站格式，与 girigiri 共用同一解析与渲染。
    **实测**（本地 dev + 腾讯云自托管 danmu_api）：非 girigiri 命名的样片自动匹配到「后宫甄嬛传
    (2011)·youku 第 1 集」，15302 条弹幕正常渲染；animeko 源对新番与罗马音标题（SHIROBAKO）匹配良好，
    老番弹幕量取决于所配来源（B 站 SESSDATA / 弹弹 play 账号为可选增强）。
    **弹幕设置**：新增 API 地址输入、当前视频的匹配状态与清除、手动搜索对话框（中英文案齐全）。
    客户端 892 项测试通过（新增 17 项）。无数据库迁移、无新增依赖。

-   **v1.3.8**：修复外部弹幕在 Firefox 上整集无弹幕、在 Chromium 上只显示前一半的问题。
    **弹幕**：girigiri 的 B 站转存 XML 混有裸 U+0008（退格）等 XML 1.0 非法控制字符，解析器在第一个
    非法字符处中止整份文档——Firefox 直接得到 `parsererror`（一条弹幕都不渲染，Windows 端实测即
    此现象），Chromium 只保留非法字符之前的内容（白箱 EP06 实测 1403/2694 条、EP01 3170/4286 条，
    后段静默丢失）。现在解析前先剔除非法控制字符，真机浏览器实测：Firefox 157 由 0 条变为全量
    （EP06 2694、EP01 4286），Chrome 153 同样全量。新增单测锁定「非法字符之后的弹幕仍能解析」。
    无数据库迁移、无新增依赖。

-   **v1.3.7**：修复 v1.3.6 的全屏亮度/音量手势"动一下就失效"。真机（Android Chrome）实测事件序列
    显示：`pointerdown` → 一次 `pointermove` → **`pointercancel`** → 之后所有 `touchmove` 都不再产生
    pointer 事件。原因是手势层保留着 `touch-action: pan-y pinch-zoom`（窗口模式要能滚动页面），浏览器
    把纵向拖动判给了页面滚动/pull-to-refresh，于是撤销了指针序列——表现为"短暂变化一次，之后即使不
    松手也不再响应"。合成 PointerEvent 的测试绕过了这一层，所以 v1.3.6 的测试没能拦住它。
    修复：全屏时手势层改用 `touch-action: none`（全屏本来也没有可滚动的内容），并且纵向调节手势不再
    因为指针离开元素（`pointerleave`）或跑出元素矩形而被取消（横向滑动/拖动进度条仍然照旧取消）。
    新增测试：手势层断言 `pointerleave` 不会打断调节手势；Room 层断言全屏时手势层带 `level-gestures`
    类（`touch-action: none` 的挂点）。**用 CDP 真实触摸事件**验证：单次手势内下拉到下限（亮度 20%
    饱和）后折返上拉立即变亮（0.8 → 0.728 → … → 0.089，即 91%），全程无 `pointercancel`。
    无数据库迁移、无新增依赖。
-   **v1.3.6**：全屏亮度/音量手势改为**增量累加**。v1.3.4 引入的实现取一次基准值、按手指相对起点的
    位移映射数值：手指到达屏幕边缘就无法继续调节，而且拉到上下限之后再往回拉，要先把多拉的距离
    "还回来"数值才反向变化。现在手势按段上报位移、页面逐段累加并逐段夹取范围，中途停住再继续、
    反向拉回都立即生效；一次滑动覆盖满一屏高度仍正好走完整个取值范围。新增两条测试锁定行为：手势层
    断言第二次上报是相对上一次而非起点，Room 层在全屏下派发真实指针事件、断言「到下限后再上拉立刻
    变亮」。浏览器实测：左半屏上拉到 100% 后同一次手势内下拉立刻降到 24%，右半屏下拉音量 100 → 72。
    无数据库迁移、无新增依赖。
-   **v1.3.5**：修复 v1.3.4 的遮罩黑屏。v1.3.4 把模拟亮度从设置 store 挪到独立模块时，播放器遮罩
    仍在读已不存在的字段（`1 - undefined` 得到 NaN，浏览器丢弃无效的 opacity 后回退为完全不透明），
    结果是所有端画面全黑而声音正常。遮罩现在直接读亮度模块，并补上 `RoomInteraction` 断言（默认
    `opacity: 0`、跟随亮度模块）——这正是此前漏掉、导致问题上线的检查；部署后的验证流程也补上了
    「线上真实播放一段视频」这一步。同版把服务端 `permanent-rooms` 的「检查点失败」用例改为确定性
    （原实现依赖"下一次调用"的单次 mock，CI 负载下会被更早排队的后台保存消费而偶发失败）。
    无数据库迁移、无新增依赖。
-   **v1.3.4**：弹幕体验与手机手势补齐，另加可安装的 Web App、主题与首页更新。
    **弹幕**：滚动位置改按显示刷新率推进——媒体时钟 `currentTime` 只在视频出新帧时跳变（24fps 片源等于
    每秒 24 步），渲染层现在在两次锚点之间用墙钟外推（上限 250ms，卡顿/切后台时不会让弹幕继续滑走），
    24fps 片源在 60/120Hz 屏上不再"一顿一顿"。默认不透明度 30% → 40%（旧的 80% 与 30% 两个默认值都会
    一次性迁移，手动选过的不动）。新增两项设置：**显示区域**（全屏/上半屏/下半屏，轨道带随之减半）与
    **密度**（稀疏 3 条/秒、适中 8 条/秒、密集不限，默认保持原有"不限"行为）。
    **手机**：全屏时左半屏上下滑调整亮度、右半屏上下滑调整音量（向上为调高，中央显示数值；亮度是
    模拟面板亮度的遮罩，只作用于本机画面与弹幕，且只在本次会话生效，不会写进设置）；长按不再同时
    打开「视频详情」（安卓长按会触发 `contextmenu`，触摸来源现在被忽略，鼠标右键照旧）；竖屏的播放器
    设置改为底部弹层，调整设置时画面仍然可见。通知条在横屏（宽视口 + 粗指针）也保持紧凑，并修掉
    全屏变体里 344px 最小宽度与 320px 上限互相冲突的问题。
    **可安装 Web App**：新增 `manifest.webmanifest`、192/512/maskable 图标与 apple-touch-icon，
    并注册一个最小 service worker（只在生产环境注册；仅缓存带内容哈希的 `/assets/*`，导航、API、
    WebSocket 与媒体一律走网络，避免部署后拿到旧页面）。
    **主题**：新增紫罗兰、青碧、纯黑（OLED）、薄荷四套配色（共 10 套）；顶栏登录按钮旁新增全局主题
    切换（每行用自己的配色预览，浅色主题判断统一到 `LIGHT_THEMES`）。
    **首页**：文案改为突出本分支的能力（弹幕、画质增强、本地音效、同步与卡顿优化、中文化与国内网络、
    房间便签与语音），并新增「上游项目」区块链接上游仓库、本分支仓库与上游赞助。README 增加 girigiri
    的视频源致谢。无数据库迁移、无新增依赖。
-   **v1.3.3**：修复手机端（安卓 Chrome 等）播放画面全黑、只有打开「视频详情」才露出画面的问题；
    手机通知条紧凑化。
    **黑屏根因**：v1.3.2 给弹幕画布加了 `desynchronized: true`（低延迟 2D 上下文，当时作为省电配套
    写入）。Chromium 在部分安卓 GPU 上会把这种带 alpha 的低延迟画布**整块合成为不透明纯黑**
    （Chromium issue 450752884：`{alpha: true, desynchronized: true}` 时画布完全不渲染，设为 false
    即恢复）。画布压在视频之上，于是视频被整块盖住。真机二分与此完全对应：直链、桌面浏览器、VIA
    （WebView 忽略该提示）都正常；关掉弹幕无效（canvas 元素与那张黑表面仍在）；把画布 `display: none`
    或在播放器容器上加 `backdrop-filter` 都能恢复——后者把容器渲染进独立渲染面从而绕开黑表面，这也
    就是「打开视频详情（自带 backdrop-filter 的面板）就有画面、关掉又黑」的原因。修复：不再请求低延迟
    上下文，画布回到标准合成路径；单测锁定「弹幕画布不得带该提示」。诊断过程见
    [手机端黑屏诊断](archive/mobile-black-screen-2026-10-03.zh-CN.md)。
    **通知条**：手机（≤800px）紧凑化——取消 344px 最小宽度（在 360px 屏上等于整屏宽），内边距、字号、
    进度条与「全部关闭」按钮一并收窄，单条通知从约 48px× 整屏宽降到约 31px 高的小卡片，「全部关闭」
    从整行按钮变成右侧小胶囊。桌面端样式不变。
    **控制条**：手机竖屏的精简控制条直接显示弹幕开关（此前只在设置菜单里），一键开关弹幕；弹幕设置
    面板仍从设置菜单进入，桌面端布局不变。
    无数据库迁移、无新增依赖。
-   **v1.3.2**：播放器设置重排为「常用＋更多」两级；画质、字幕移到控制条；弹幕设置移入独立面板并
    提高信息密度；弹幕渲染改跟显示刷新率；修复音效/画面子菜单空白；Safari 下音频调节与增强自动
    停用；手机全屏直接横屏。无数据库迁移、无新增依赖。
    **设置菜单（v3）**：主菜单只留下画质增强、音效、画面与「更多设置」（手机竖屏还保留画质、字幕、
    弹幕入口）；桌面端画质与字幕改在控制条直接选——画质按钮显示当前档位（「1080p」）并在弹层里列
    出自动与各档位，字幕按钮在多轨道时列出轨道并可关闭字幕（YouTube 无轨道列表时仍是开关）。
    「更多设置」里放跳转步长、观看偏好、快捷键、视频详情；观看偏好五组时长全部由下拉框改成与
    「跳转步长」一致的胶囊档位（关/1/2/3/5/10/20 秒…）。菜单面板改实色加描边，叠加画面上时不再
    透出背景；修复「音效/画面」子菜单选项行为空的问题——选项列表产出 `title` 字段而模板读取 `text`，
    档位根本没有渲染出来（回归测试已补）。
    **弹幕**：设置面板重做为高密度行式布局（开关、不透明度滑杆、字号/速度/按类型屏蔽胶囊、防碰撞），
    控制条弹幕开关旁的设置按钮与手机菜单子页共用同一面板；默认不透明度改为 30%（本地存过 80% 旧
    默认值的一次性迁移，手动选过的不动）。渲染循环由 `requestVideoFrameCallback` 改为
    `requestAnimationFrame` + 媒体时钟：前者只在视频出新帧时触发，24fps 动漫只有约 24 次/秒的重绘，
    在 60/120Hz 屏幕上明显一顿一顿（实测重绘 24.2 次/秒，与视频帧一致）；现在重绘跟随显示刷新率，
    实测与 rAF 同频（189/189，与视频帧解耦）。省电配套：时钟未前进不重绘、暂停停循环并单次重绘、
    画布 DPR 上限 3→2、上下文 `desynchronized`。
    **Safari/WebKit**：把视频音频接入 Web Audio 后，Safari 会画面与声音一起持续卡顿，且切回原档位
    也不恢复（路由不可逆，只能重建元素）。现在 WebKit 系（Safari 与全部 iOS 浏览器）直接停用音效
    调节与音量增强，在对应位置给出说明，Chrome/Firefox 不受影响；熔断放在 Web Audio 图的入口，
    任何调用方都无法绕过。
    **手机全屏**：点全屏时尝试把屏幕方向锁到横屏（Screen Orientation API），退出全屏时解锁；iOS
    没有该 API，行为不变（用户自行旋转或原生播放器接管）。桌面宽屏不做任何方向锁定。
    **画质增强**：切换「铺满」不再重建 CNN 档管线（渲染目标保持 contain 尺寸、裁剪交给 CSS），
    避免真机上的秒级重建停顿；清晰化/影视档仍即时重算画布。
-   **v1.3.1**：播放器本机体验补齐：音效均衡、画面填充与镜像、画质档位标签。全部为本机设置
    （localStorage），不改同步协议；无数据库迁移、无新增依赖。
    **音效**：播放器设置新增「音效」子页——关闭（原声）/ 低音增强 / 人声清晰。实现为现有 Web Audio
    管线上一段固定的 10 段 peaking 均衡（32Hz–16kHz、Q=1，预设自带防削波前级），与音量增强叠加、
    只影响本机；新增不能以 CORS 读取的片源不接入 Web Audio 的前置检查（接入即静音且不可逆），此时
    子页给出提示、选择保留、换源自动生效——同时修复了此前「无 CORS 片源 + 音量增强 >100% 会静音」
    的隐患。
    **画面**：播放器设置新增「画面」子页——适应（保留黑边）/ 铺满（裁去边缘）与镜像。视频与画质增强
    画布同步切换，铺满时画布按铺满尺寸计算、弹幕按整个画面区重排；镜像只翻画面，弹幕文字保持正向。
    **画质**：档位改为「超清 · 1080p」式标签（≥1080 超清、≥720 高清、≥480 清晰、更低流畅），手动
    切换提示「正在切换至 …」；设置主菜单加分组标题，新增「音效」「画面」入口。
    **播放器加固**：Direct 播放器在「已接入 Web Audio 图」的源切换到不可跨域片源、或播放中回退 CORS
    时重建 `<video>` 元素，并同步重绑加载状态监听（`media-loading-state` 新增 `reattach()`）、停掉旧
    元素解码、按注册元素释放帧回调句柄（增强层监测与弹幕循环），避免换元素后缓冲/加载提示失联、弹幕
    循环冻结或旧回调在新元素上重复调度。
    **工程**：服务端覆盖率排除 `tsc` 输出目录（`ts-out`）——陈旧编译产物的 sourcemap 指向已删除源
    文件时，覆盖率转换会报 ENOENT 并以非零码退出；本机构建过服务端后再跑测试即会遇到（CI 全新检出
    无此问题）。
-   **v1.3.0**：新增外挂弹幕：girigiri 来源的片源（直链与 m3u8）自动加载并渲染第三方弹幕轨道。
    无数据库迁移、无新增依赖。
    **弹幕**：按实测规则推导弹幕地址（直链：`danmu` 域同路径换 `.xml`，CHT 资源目录取 CHS 兄弟目录；
    m3u8：同主机、集数目录名 `.xml`）；单 canvas 覆盖视频内容区，`requestVideoFrameCallback` 驱动，
    暂停冻结、拖动清屏重排、倍速与漂移修正下不脱轨；设置含开关、透明度、字号（小/中/大）、速度、
    按类型屏蔽（滚动/顶部/底部/彩色）与防碰撞，控制条有开关、播放器设置新增「弹幕」子页；
    无弹幕文件或网络失败时静默降级、开关置灰。
    **工程**：新增 `client/src/util/danmaku/`（provider 注册表、B 站 XML 解析、轨道调度引擎、加载缓存）与单测；
    新增弹幕来源只需加一个 provider 模块，失效来源删除条目即可。
-   **v1.2.7**：修复未知时长的视频被当成「已播完」而立即自动出队、导致「立即播放」看起来换不了片的问题。
    无数据库迁移、无新增依赖。
    **播放**：更换片源时，如果新视频没有已知时长（直播流，或探测失败后按未知元数据入队的直链），服务端每秒巡检会把
    「位置 0.05 > 时长 0」判成播放结束并立刻出队；而 `playNow` 刚把上一个视频连离开时的进度一起压回队首，于是房间
    瞬间弹回上一集。现在只有真正越过已知的有限时长才会自动出队。
    **工程**：balancer 的区域设置去掉已不需要的 `mut`。
-   **v1.2.6**：按独立审查（[代码审查与已知问题](archive/code-review-2026-09-30.zh-CN.md)）逐条核实并修复的可靠性与体验问题；
    核实过程、未修项与理由见[修复报告](archive/fix-report-2026-09-30.zh-CN.md)。无数据库迁移、无新增依赖。
    **服务端可靠性**：房间快照的防抖落盘此前若 Redis 写失败会变成未捕获 rejection（部署给 Redis 配的是 `noeviction`，
    内存写满时写命令直接报错，正好命中这条路径），现在该后台保存自行处理失败并记日志，进程另加未捕获拒绝的日志兜底；
    Redis 客户端补上连接超时 5s、命令超时 5s（node-redis v4 无全局选项，包装 `sendCommand` 实现）、关闭离线队列并限制队列长度，
    Redis 抖动时请求快速失败而不是堆叠。
    **服务端安全与限流**：登录爆破限流器此前只 `get()` 计数、从不 `consume()`，等于失效，现在失败时消费两个限流器、
    成功时清用户名维度计数；WebSocket 补每连接令牌桶（通用 40 突发 / 10 每秒，聊天 5 突发 / 0.5 每秒，超限回错误而不掉线），
    balancer 部署下客户端的延迟探测（`ping`）也会收到 `pong`；Discord 回调的开放重定向补上反斜杠与数组型参数处理；
    密码找回与登录一样轮换 token（会话固定），客户端改用新 token；b23.tv 短链真正可添加（此前 `canHandleURL` 接受、
    但 `getVideoId` 必抛 `InvalidVideoIdException`）；ffprobe 的 ondisk / stream 两条下载路径改为手动跟跳、每一跳过 SSRF 检查。
    **部署与运维**：compose 的 `ott` 服务补健康检查（容器内请求 `/api/status`）；房间巡检加单飞守卫与耗时/跳过指标，
    慢房间不再拖住整轮并可在监控里量化。
    **画质增强**：「质量」档在 WebGPU 上改渲染倍率此前不生效（管线在构建时固化尺寸），现在与快速档一样重建；
    播放详情的「渲染目标」此前被启动流程清空而永远为空，改为启动前清、卸载时清；auto 的 1.25× 下限只对三档 CNN
    （含 WebGL2 的「极致」）生效，清晰化与影视档不再白付像素；影视档的锐化滑块恢复可用（该档确实按 0.6 系数读它）；
    自动降档改为只影响本次会话，不再覆盖用户选的档位（新增 `settings/UPDATE_TRANSIENT`）。
    **播放与界面**：`J` 键恢复为后退（与快捷键说明一致），长按 `→` 的自动重复不再重复发送房间 seek；
    音量/静音持久化的 watcher 改为无组件归属，离开房间后仍然生效；HLS/DASH 播放结束会转发 `end`（结束抑制逻辑恢复）；
    统计面板窄屏断点与 800px 布局对齐；便签折叠按钮改用已有的 `player.*` 文案键；
    中文补 `room.tabs.queue-pending`，西语缓冲提示占位符 `{range}` 改为 `{ranges}`；倍率与「质量」档文案按 v1.2.5 的实际行为改写，
    帮助页去掉「AI 超分需要 WebGPU」的过时说法；首页「更多功能」链接指向本 fork 的 issue 列表；音效的 AudioContext 改为首次使用时创建。
    **工程**：删除悬空的 `harness_macros` 工作区依赖；补 `env/balancer.example.toml`；balancer 的全局配置改用 `OnceLock`
    （测试并发调用 `init_default` 的数据竞争），region 改为 `RwLock`，删掉返回 `&'static mut` 的 `get_mut`。
-   **v1.2.5**：把画质增强的开销压回它该在的位置——auto 不再无条件按 2× 渲染、重建不再重链着色器、降档不再把画面压到比原画更软、
    面板的帧率不再是 1 秒采样。无数据库迁移、无新增依赖。
    **画质增强（倍率）**：CNN 两档的 auto 目标此前写死 2×（1080p 源 = 3840×2160），而笔记本屏幕显示不到那么多像素：同一台
    M5 Air 上实测同一档位 1080p 画布 22.8 fps、4K 画布 15.3 fps（Safari）。现在 auto 跟随显示盒，只在显示盒小于 Anime4K
    放大段门槛（>1.2×）时才抬到 1.25×；显式倍率（1.5/2/3）仍可自行选择。窗口化时渲染像素约为原先的 40%。
    **画质增强（重建）**：切档位、改倍率、进出全屏都会重建渲染器，此前每次都是新 canvas → 新 GL 上下文 → 把整条链重新
    link 一遍（快速档 9 段、A+A 档 55 段），WebKit 上这段停顿最明显。现在 WebGL2 与 WebGPU 各保留一张画布，程序按上下文
    缓存（上下文丢失即作废），重建只重新分配本实例自己的 VAO 与纹理。
    **画质增强（降档）**：阶梯的倍率下界改为 min(1, 显示盒倍率)——低于原片分辨率又低于屏幕能显示的像素时，画面由着色器的
    单点过滤决定、比原画更软，所以阶梯在那里改为关闭增强，而不是继续缩到 0.75/0.5/0.25（这些值仍可在设置里手选）。重建后的
    第一个监测窗口也不再参与判定（它包含这次重建自己的开销），避免阶梯自己制造卡顿再对它反应。
    **播放详情**：帧率从「最近 1 秒」改为最近 4 个采样的平均，起播、缓冲与着色器编译造成的 1-3 fps 尖峰不再直接显示成读数。
    **测试**：新增程序缓存用例（同上下文复用、跨上下文隔离、上下文丢失后重编）；倍率与降档用例覆盖新策略。
-   **v1.2.4**：修复上一版视频上传探针的误判（Chrome 被划进「无 WebGPU」），并清掉 AI 超分每帧重建渲染目标的开销。
    无数据库迁移、无新增依赖。
    **画质增强（探针）**：v1.2.3 的探针把「视频上传不通过」的任何失败都当成「本机跑不了 WebGPU 档」——
    适配器暂时拿不到、片源没有 CORS、校验报错、GPU 忙都会算进去，于是 Chrome 也被划进「无 WebGPU」那组：
    档位列表切到 WebGL2 组，「质量」档还因此改跑更重的 A+A 链。它申请的 1×1 目标纹理也带错了 usage——
    `COPY_DST|TEXTURE_BINDING`，而 Chrome 要求外部拷贝目标同时带 `RenderAttachment`，在这一条上必然失败。
    现在只有「浏览器以 TypeError 拒绝视频作为外部来源」（Firefox 的行为，报错含 `could not be converted`）
    才判定为不支持，目标改用 `COPY_DST|RENDER_ATTACHMENT`；其余失败一律留作未判定、不缓存，交给驱动自己
    尝试并在失败时回退。
    **画质增强（性能）**：WebGL2 的 Anime4K 链此前在缓冲没人采样时立刻把渲染目标还给驱动，下一帧再把同样
    几张 4K 半浮点纹理分配一遍——每帧数百 MB 的分配抖动。现在渲染目标按尺寸池化复用，池上限取该尺寸在
    计划里最大的同时在用槽位（因此上限不会在播放期逼出一次新分配），新计划不用的尺寸整批丢弃；计划本身
    按（源尺寸，目标尺寸）缓存，不再每帧重建。池在 15 秒没有绘制后释放（暂停、播完、标签页隐藏），暂停
    画面仍在屏幕上；缓冲故意不作为释放条件，慢源恢复时不会付重新分配。实测（3840×2160、46 pass 链）：
    Chrome/ANGLE 18.8 → 110.7 fps，Firefox 33.2 → 101.3 fps——AI 档此前停在 16–21 fps、频繁触发自动
    降档，主要就是这笔开销。
    **测试**：新增渲染目标池用例（复用、按尺寸隔离、释放、超限回收、陈旧尺寸、按计划推导的上限）；
    探针用例补「只有拒绝视频来源才排除 WebGPU」「无关失败保留 WebGPU」。
-   **v1.2.3**：修复 Firefox 上两档「AI 超分」实际没有区别、档位行裁掉自己的标签、档位说明在触摸设备上点不开。
    无数据库迁移、无新增依赖。
    **画质增强**：Firefox 的 WebGPU 不能把视频帧上传为纹理（`copyExternalImageToTexture` 拒绝
    HTMLVideoElement 与 VideoFrame），两档 AI 因此都落到同一条 WebGL2 S 档链路，菜单却仍按「有 WebGPU」
    把它们并列。现在「质量」档在拿不到 WebGPU 时改跑与 WebGPU 质量档同款的 A+A (HQ) 链；探针把它拆成
    两项独立能力——存储纹理形态照旧，视频上传需要真实视频、单独探测并把结论发布给界面，档位列表随之
    重算：Firefox 上看到的是「快速」与「极致（A+A）」两档，与渲染层真正会做的事一致。
    **界面**：档位按钮行在 Vuetify compact 密度下被固定为 36px 且 `overflow-y: hidden`，而按钮
    `min-height: 40px`、中文标签会换行，标签因此被裁掉一截；现改为自适应行高。档位说明气泡此前悬停
    即开，触摸点按会先发出合成的 mouseenter（打开）、紧接着 click（关闭），看起来完全没反应；现在只在
    指针支持悬停时悬停打开，触摸改为点按切换。
    **测试**：组件用例覆盖 WebGPU 起不来时「质量」档改走 A+A 链；探针用例覆盖视频上传被拒、结论发布，
    以及「视频还没有帧时不判定、不缓存」。同日另有一个 prettier 格式化提交，修复 main 上 `lint` 作业
    因该文件超宽 import 变红的问题。
-   **v1.2.2**：修复 Firefox 上「AI 超分」变成一层模糊、半高的图层并透出原画的问题。无数据库迁移、无新增依赖。
    **画质增强**：WebGPU 起不来时回退用的那张 WebGL2 画布**没有经过尺寸计算**，一直是 300×150 的默认值；
    WebGL2 链路整套尺寸都由画布推导，于是它画出一张 2:1 的图，被浏览器按 `object-fit: contain` 缩到
    16:9 视频上——这就是"模糊、上下错位的一层，底下透出原画"，全屏时最明显。回退画布现在与它替换掉的
    那张同样尺寸。另外两处：WebGPU 驱动在半途失败时会泄漏设备（Firefox 拒绝把 `<video>` 作为
    `copyExternalImageToTexture` 的来源，抛出后设备、纹理与监听都没释放，切档/全屏各漏一个，直到
    "Not enough memory left"），现在任何失败都会销毁设备并摘掉监听；探针也多验一项——真的把一帧视频
    拷进 1×1 纹理，浏览器做不到就继续用已与 mpv 逐块对齐的 WebGL2 链（视频还没有帧时不判定、不缓存）。
-   **v1.2.1**：修复 Firefox 上「AI 超分」出来一层模糊、且与画面上下错位的问题。无数据库迁移、无新增依赖。
    **画质增强**：Windows 的 Firefox 会交出 WebGPU 适配器（详情面板因此显示"WebGPU 可用"），但它的设备
    跑不了 Anime4K 管线赖以成立的最小形态——compute 采样纹理、按整数坐标写入 `rgba16float` 存储纹理：
    库照常出帧，只是结果是糊的、错位的画面，而且**不报错**，所以既不会回退也看不出原因。现在探测阶段
    会真跑一遍这个形态（两个 texel 的采样/写入/读回顺序校验），跑不过就改走已与 mpv 逐块对齐的 WebGL2 链；
    详情面板与控制台会写明实际生效的驱动（`(WebGPU)` / `(WebGL2)`）。
-   **v1.2.0**：新增「AI 超分（极致）」档——没有 WebGPU 的设备也能跑 mpv 的 A+A (HQ) 同款链路。
    无数据库迁移、无新增依赖。
    **画质增强**：WebGL2 链路从写死的 S 档泛化为通用多 pass 驱动（按 mpv 的模型执行：`MAIN` 是
    此刻的画面、命名纹理跨文件存活、缓冲按名字的活跃期复用；每个放大文件按自己的 `//!WHEN` 逐段
    判断闸门）。转换器补齐 HQ 链所需语义（`HOOKED`→`MAIN`、画面仍是视频时读取要翻转、命名第二纹理、
    读写同名标记，并按 mpv 的 `PREKERNEL` 顺序把 `Clamp_Highlights` 拆成"统计在链首、clamp 在链尾"）。
    由此生成的极致档是 `Clamp_Highlights + Restore_CNN_VL + Upscale_CNN_x2_VL + Restore_CNN_M +
Upscale_CNN_x2_M`，模块里 **55 个 pass**（2× 目标下实际运行 46 个），独立懒加载模块（约 390KB），
    **只在拿不到 WebGPU 的设备上出现**（触屏不显示）；WebGPU 可用时「质量」档本身就是同一条链，
    因此不重复提供。降档阶梯为 极致 → AI 超分 → 影视 → 清晰化。
    **界面**：档位可见性改为按真实适配器探测（`util/upscale/webgpu-probe.ts`）而不是 `"gpu" in navigator`；
    极致档的说明文案中英同步。
    **实测**（macOS、Firefox 142 headless、1080p 源、同一帧 t=60s）：与 mpv 跑同一条链的参考帧逐块
    比对，1× 细节相关 0.975、2× 0.930；55 段着色器首次编译约 0.29s；1080p→2× 每帧 46 个 pass、
    12.3 fps（S 档同机 22 fps）。方法、逐段数据与四联拼图见
    《WebGL2 极致档与 mpv A+A (HQ) 的逐块对齐》（`docs/archive/upscale-webgl2-mpv-parity.zh-CN.md`）；
    4060 上的帧率门槛仍需在维护者的 Windows 机器上复测。
-   **v1.1.10**：没有 WebGPU 的浏览器打开「AI 超分」时不再白下 3.4MB。无数据库迁移、无新增依赖。
    **画质增强**：此前可用性只看 `"gpu" in navigator`，而 Firefox 在所有平台都有这个接口、除
    Windows 与 Nightly 外却拿不到适配器——这些用户点开 AI 超分时会**先下载 `anime4k-webgpu` 的
    3.4MB 分块、失败后才回退到 WebGL2**。现在先请求一次适配器（拿不到就不 import 驱动；失败
    不缓存，换档或换片仍会再试），直接走 WebGL2。新增探针单测与两条组件用例。
-   **v1.1.9**：修复画质增强的三处缺陷，并让「AI 超分」在没有 WebGPU 的浏览器上也能用。
    无数据库迁移、无新增依赖。
    **画质增强（修复）**：影视档的 clean 着色器把 `flat` 当作变量名，而它是 GLSL ES 3.00 的插值限定符，
    于是这一档在所有浏览器上都启动失败并静默回退到「清晰化」——新增的保留字扫描测试把它钉住；
    暂停/跳转后「变回原画质」与偶发闪帧是同一处：三个渲染器只在 `requestVideoFrameCallback` 里绘制，
    暂停时该回调不再触发，切档、改倍率、进全屏或尺寸稳定触发的重建就会留下一张没画过的空画布
    （Firefox 与 Windows Chrome 会因此透出底层视频）。现在启动、暂停、`seeked` 都显式重绘一次，
    WebGL2 上下文补上 `preserveDrawingBuffer`；渲染目标的半浮点探测同时接受 `EXT_color_buffer_float`
    （Firefox 只实现这一个），Firefox 上的中间精度从 8-bit 回到 16F。
    **画质增强（AI 超分）**：新增 WebGL2 版 Anime4K 链路，WebGPU 拿不到设备或管线创建失败时自动改用它，
    覆盖 Windows 之外的 Firefox、Safari 26 之前与被驱动黑名单挡住的机器；着色器由
    `scripts/anime4k-glsl-to-webgl2.mjs` 从官方 v4.0.1 GLSL 生成（S 档，权重逐字不变，只改写 mpv 的
    hook 宏）。Windows Firefox 156 真机实测：修复前 `requestAdapter()` 返回空设备，档位可见却永远
    不生效；现在自动落到 WebGL2 链路并出画，同一显示尺寸下的平均梯度 53.5 对原画 39.5。
    暂停、跳转与暂停中重建后画布仍持有增强帧（画布采样 72.1 保持不变）。
    **文档**：新增《画质增强诊断：影视档编译失败、暂停时露出原画、Firefox 超分路线》；更正
    《与 mpv + Anime4K 的差距》里「只用 M 档」的结论（ModeA/A+A 的第一段本就是 VL 档）。
    **测试**：新增着色器保留字扫描（含生成的 9 段）、WebGL2 链路编排、WebGPU 失败改用 WebGL2
    三组用例；客户端与服务端测试套件相对 v1.1.8 无新增失败。
-   **v1.1.8**：修复聊天输入行的两处显示问题。无数据库迁移、无新增依赖。
    **表情面板**：原生全屏元素只渲染自己的子树，而面板默认 teleport 到页面 body，全屏下因此点了没反应；
    现在全屏时挂到播放器容器（`.player-fullscreen`，与播放器设置菜单同一规则），非全屏仍挂 body。
    **输入行对齐**：输入框外层多出一个空的 details 区（实测 62px），图标按钮默认 48px，而行高只有
    40px，三者中心相差约 11px；现在输入框隐藏 details 区、表情与发送按钮统一 small（40px），整行与
    控件同高。
-   **v1.1.7**：新增真人影视增强档与手机端聊天发送，换片不再抢跑、缓存按「能多缓就多缓」重做。
    无数据库迁移、无新增依赖。
    **画质增强（影视档）**：新增第四档「影视（去噪去带）」——保边去噪清掉压缩块与蚊噪、按邻域跨度
    压平色带并加 LSB 抖动，再用 EASU 多抽头放大，最后以 0.6 倍锐化强度做 CAS（真人脸部不易出光晕）。
    只需 WebGL2，手机可用；中间目标优先半浮点（`EXT_color_buffer_half_float`），否则退回 8-bit。
    降档阶梯与启动失败回退都接入该档（影视 → 清晰化）。自动档在指针设备上改为至少 2× 源渲染，
    Anime4K 的放大阶段因此才真正生效（此前画布贴合显示框，最高档只剩修复阶段）。
    **播放**：出队换片（自动下一集、跳过）与「立即播放」不再立刻起表——先停在片头，由首帧准备握手
    在首位观众出画面后才启动房间时钟，解决「开播就跳掉开头十几秒」；外嵌与直播源保持立即开始。
    从数据库恢复的房间标记为无播放意图，进入房间不再自动出队播放（与「仅从数据库恢复的房间保持
    暂停」的说明一致）。
    **缓冲**：目标与上限解耦（上限 = 目标 × 4，网络允许时继续多缓）、字节预算 150MB（设备内存
    ≤ 4GB 时 60MB）、回退缓冲 90s、DASH 跟随同一设置；档位加 300 秒，默认 60 → 120 秒。
    **聊天（手机端）**：输入框右侧新增发送按钮，声明 `enterkeyhint="send"`，兼容只填 `keyCode` 的
    软键盘与输入法发送键（表单隐式提交兜底），失焦时清理输入法组合标记；触屏设备发送后面板保持
    展开、焦点留在输入框，电脑端仍是「发送后收起」。新增表情面板（指针设备，常用反应 + 六组，
    光标处插入且不夺焦点）。
    **其他**：播放详情改为一个半透明小面板；键盘与手势共用同一个 seek 间隔区间，长按 → 触发 2×
    快进；同一浏览器只申请一次访客身份（并发授权请求共享同一身份，不再一格两号），服务端回收停止
    应答的 socket。
    **文档**：新增《真人影视该用什么滤镜》与《与 mpv + Anime4K 的差距》两篇调查记录；播放器交互、
    缓冲闸门、缓冲策略研究与项目总览同步更新。
    **测试**：表情数据与光标插入、电影档链路与降档顺序、换片首帧保持与恢复房间暂停、CNN 放大目标
    等新增用例；客户端与服务端测试套件相对 v1.1.6 无新增失败。
-   **v1.1.6**：支持「只拦站外 Referer」的防盗链片源，修复一次就绪事件重复应用播放。无数据库迁移、
    无新增依赖。
    **防盗链**：添加视频时会额外探测第一个分片——先用本应用 origin 的 Referer（也就是浏览器实际
    会发的那个请求），被拒再试不带 Referer。只有实测「不带 Referer 可用」才给该视频记下
    `mediaAccess.referrerPolicy = "no-referrer"`，播放器据此改用 fetch 加载器并按请求设置
    `referrerPolicy`（Safari 原生 HLS 走元素属性），下一条目的预取同样遵守。只放行站内 Referer、
    需要 Cookie 或签名的源记为诊断，并在队列项与添加预览里提示，不再表现为「添加成功、播放报错」。
    探测只读状态行与响应头（`Range: bytes=0-0`，不读正文），服务器仍不中转媒体；网络异常一律不下
    结论，行为与之前完全一致。
    **播放链路**：`onPlayerReady` 与它触发的时钟刷新都会应用房间播放状态，一次就绪事件因此调用了
    两次 `play()`；现在 `timestampUpdate()` 会报告自己是否已经应用，就绪处理不再重复调用。
    **测试**：客户端测试脚本固定 `NODE_ENV=test`（production 构建下 `@vue/test-utils` 的
    `emitted()` 会静默失效，导致断言事件存在的用例全挂、断言不存在的用例假通过），并对齐了身份
    等待、重试退避与自动播放锁存相关的组件测试。
-   **v1.1.5**：新增 Bilibili 适配器，播放链路与安全加固，房间不再卡在「连接中」。
    无数据库迁移、无新增依赖。
    **Bilibili**：新增 `bilibili` 服务适配器，识别 BV/av 号与 b23.tv 短链（短链逐跳解析、每跳
    做 SSRF 校验），分 P 用 `BV…@pN` 表达；前端走官方 iframe 嵌入播放——嵌入页没有 JS API，
    换片/加入/跳转都以起播时间重载 iframe，帧内播放保持由观看者手动控制，限制见帮助页 FAQ。
    **播放链路**：空闲房间出队/立即播放时同时启动播放时钟与 `isPlaying`（此前房间里的第一个视频
    不会播放）；跳过与撤销重置同步锚点；出队/移除时清理投票并拒绝为非队列视频投票；房主密码
    材料不再进入 Redis 快照；设置与聊天文本在 WS 端设有长度上限；重连加入（`?reconnect=true`）
    跳过一次性的初始化握手。
    **连接体验**：`waitForToken` 在等待令牌期间持续重试、超时弹提示，不再永远停在「连接中」；
    房间组件在导航间强制重挂载、聊天历史设上限；播放结束后的图标显示真实状态，自动播放开关
    始终留有出口；生产构建剥离控制台噪音。
    **安全**：API key 改为常量时间比较；登录/注册/Discord 登录轮换令牌并限制授权速率；OAuth
    重定向收口；直链 manifest、HLS、DASH 与 CORS 探测统一走 SSRF 防护（拒私网地址、不跟随
    重定向）；ffprobe 改为真实流式管线（此前是假 `await`），修复临时目录泄漏并限制探测时长。
    **稳定性**：房间快照遍历与对象卸载修正、数据库保存失败回滚、Redis 损坏快照回退；
    sponsorblock 请求 5 秒超时；balancer 公告重新经负载均衡器路由（Rust 侧与上游同步，单机
    部署未使用）。
    **部署文件（沿用旧 compose 的部署需要同步）**：Redis 现在必须设置 `REDIS_PASSWORD`
    （`init.sh` 会自动生成）；应用端口默认只绑定 `127.0.0.1`，由 HTTPS 入口从本机回源；
    postgres/redis 容器加 `cap_drop: ALL` 与 `no-new-privileges`；备份脚本默认保留最新 14 份；
    新增裸 IP 证书自动续期的 systemd 单元示例（`deploy/ott-acme-renew.service` / `.timer`）。
    **裸 IP HTTPS**：docs/deployment.zh-CN.md 增加用 Let's Encrypt 直接为公网 IP 签发受信任证书的步骤
    （shortlived 档约 6 天，acme.sh 走 80 端口 HTTP-01 校验并自动续期），自签名方案保留为备用。

-   **v1.1.4**：修复全屏提示的实际失效，画质增强菜单改版，右键详情，AI 超分跟随显示尺寸。
    无数据库迁移、无新增依赖。
    **全屏提示（真 bug）**：`Room.vue` 用的是默认导出上不存在的 `toast.fullscreenNoticeHost`，
    赋值即抛 `TypeError`，于是 v1.1.1 引入的「toast 在全屏内呈现」从未生效；同一处异常还中断了
    `onMounted` 的后半段——播放质量订阅、`pagehide` 与 `visibilitychange` 上报都没装上。
    现改为具名导入 `fullscreenNoticeHost`，并补回被中断的三项订阅与上报。
    **画质增强菜单**：四个档位改为一行横向切换（关闭／清晰化／AI 超分／AI 超分质量），
    下面固定「进阶」（锐化强度、渲染倍率、自动降档），说明收进标题旁的 ⓘ（悬浮或点击弹出）。
    **右键详情**：右键画面打开放大版播放详情（宽 30rem、字号 0.84rem），再右键还原收起；
    播放器设置里的「视频详情」仍是紧凑版。
    **AI 超分尺寸跟随**：进入全屏或改变窗口尺寸后，Anime4K 档会按新的显示尺寸重建管线
    （等待 0.25 秒让尺寸稳定，避免拖动窗口反复重建）；此前画布停在旧分辨率被浏览器拉伸，
    全屏下白白损失了解析度。清晰化档照旧只改画布尺寸、不重建。
    **测试**：`playback-preparation` 改为「以 loading 状态为准」后的用例更新、
    HLS 配置期望补上 `capLevelToPlayerSize`；单测全绿。

-   **v1.1.3**：移除进度条预览帧。无数据库迁移、无新增依赖。
    **侧记**：v1.1.0 引入的服务端取帧（`/api/thumbnails/frame`）与进度条悬停预览不再提供，
    服务端不再为预览调用 `ffmpeg`、也不再按来源限流该路径；播放、同步与其它接口不受影响。
    移除原因是预览在真实使用中存在问题，修复成本高于收益。

-   **v1.1.2**：审查清单里的两处 UI 修正。无数据库迁移、无新增依赖。
    **控制条折行**：紧凑布局断点从 760px 提到 800px，与房间布局收窄同步，消除 761–785px
    区间控制条折成两行、孤立「切换全屏」按钮并多遮 54px 画面的问题。
    **队列语义**：队列页签徽标改为「待播 N」，空态文案说明当前播放的视频显示在播放器上方
    （此前徽标为 0 容易被读成「添加没生效」）。

-   **v1.1.1**：落实 2026-09-15 用户体验与播放链路审查的第一批条目。无数据库迁移、无新增依赖。
    **全屏提示**：toast 现在会 Teleport 进播放器容器，网络重连提示条与投票/恢复横幅也在全屏内
    呈现（此前原生全屏只渲染自己的子树，这些提示全部静默丢失）。新增提示分级：`critical`
    （跳过、跳进度、播放错误）与 `content`（他人播放/暂停、房间公告）在全屏内保留，
    `social`（进出、加片、链接已复制）只在窗口模式显示；全屏内最多同时堆叠 2 条并显示
    「另有 N 条新提示」，样式避让控制条。
    **播放详情浮层**：默认位置下移 44px 避开「正在播放」标题，手机（≤760px）改为贴近控制条上方。
    **设置菜单**：字幕/画质行的 `disabled`、`Auto (1080p)`、`unknown` 改走 i18n
    （新增 `player.settings.*` 四个键）。
    **主题变量**：补齐 `--surface` / `--text-secondary` / `--radius-md`（此前骨架屏渐变、
    升级提示条与边缘提示引用未定义变量而静默失效）。
    **缓存刷新**：修正 `cachedvideo` 的 TTL 判定方向（`dayjs().diff` 得到负数使「永久有效」
    恒真，标题/时长等字段一旦入库不再刷新），新增 4 条单元测试。
    旧客户端按既有版本检查自动刷新；已固定 `OTT_IMAGE` 的部署需要改标签后再 `pull`。

-   **v1.1.0**：播放链路加固与体验补齐。无数据库迁移、无新增依赖。
    **漂移纠偏**：播放中的硬跳阈值从 1 秒放宽到 3 秒，1 秒以上改用追赶速率（上限从 ±8%
    提升到 ±15%，3 秒处到顶），截止时间按追赶量动态计算（8–30 秒），未收敛才硬跳；暂停与
    不支持变速的播放器仍按 1 秒硬跳。
    **在途补偿**：新增应用层 `ping`/`pong` 探测往返（每 15 秒一次，服务器每秒最多回一次），
    取最近 8 个样本的最小值的一半作为单向延迟，同步锚点改为「收到时间 − 单向延迟」，
    高延迟观众不再系统性落后半个往返。
    **HLS 起播**：记住上次会话的带宽估计（localStorage）并在下次作为初始估值直接选档，
    同时开启 `capLevelToPlayerSize`；隐藏标签页把前瞻缓冲降到 30 秒。
    **DASH**：开启 `droppedFramesRule`，持续掉帧的设备自动降档。
    **锁屏控制**：接入 Media Session（标题、进度、播放/暂停/跳转），耳机键与系统媒体面板
    可直接控制房间播放。
    **质量计数**：客户端按片源统计起播耗时、卡顿次数与时长、播放时长、跳转与错误，
    `sendBeacon` 上报到 `POST /api/playback/quality`，只并入 Prometheus（`ott_playback_*`）
    计数/直方图，不记录按人数据与片源地址。
    **下一集预取**：片尾 30 秒预取队列下一条的清单（HLS/DASH）或首段 256KB（直链），
    只缓存不提前播放。
    **进度条预览**：悬停/拖动时显示该时间点的画面，服务端用 `ffmpeg` 输入侧定位只解一帧
    （stdout 返回 JPEG，不写磁盘），5 秒分桶 + 200 张进程内 LRU、单并发、20 秒硬超时、
    按来源限流；镜像需包含 `ffmpeg`，缺失时静默不显示预览。
    旧客户端按既有版本检查自动刷新；已固定 `OTT_IMAGE` 的部署需要改标签后再 `pull`。

-   **v1.0.0**：画质增强重做，新增播放详情与同剧集探测。无数据库迁移、无新增依赖。
    **画质增强**：自动倍率不再低于源分辨率（手机上 1080p 此前会渲染 0.4× 的画布，锐化反而
    把画面做得比原画更软），并以 4K 像素预算兜底超大源；清晰化档的放大换成 EASU（移植自
    AMD FidelityFX FSR 1.0，MIT，许可证随源码保留），放大时按「EASU → 锐化」两遍渲染，
    画布不大于源分辨率时仍是单遍，默认锐化强度从 0.75 提到 0.9；渲染倍率新增 2.5× 与 3×
    （上限从 2× 提到 3×）；AI 超分新增「质量」档（官方 A+A 预设
    `Restore → Upscale → Restore → Upscale`，感知质量最高，GPU 开销约为快速档两倍），
    自动降档顺序改为 质量 → 快速 → 清晰化 → 降倍率 → 关闭。设置菜单内新增可展开的
    「画质增强说明」。本地真实 GPU 上以 720p → 2K 对比真值（PSNR）：细节区 浏览器缩放
    24.81 dB / 旧管线 21.65 dB / 新管线 26.23 dB；AI 超分两档在真实 WebGPU 设备上均验证可出画。
    **WebGPU 失败可见化**：WebGPU 的校验失败、设备丢失与未捕获错误此前是静默的（Firefox
    等实现不完整时会留一块黑画布且不降档），现在会用错误作用域捕获、按档位回退，并把
    原因写进播放详情面板与控制台。
    **播放详情**：设置菜单「视频详情」或画面右键打开，悬浮在画面左上角（不暂停、不遮挡操作，
    仅关闭按钮可点），显示分辨率、进度 / 时长、片源类型与源主机、播放状态、倍速、缓冲前瞻、
    丢帧、实测帧率、与房间偏差、增强模式与渲染目标、上次增强错误、视口 / DPR、WebGPU 设备名等，
    仅在面板打开时采样。
    **添加页**：预览卡片按当前设置与显示尺寸显示「渲染后画质」；解析直链后会在后台静默探测
    相邻集数（递增最后一个、必要时倒数第二个数字，跳过年份与分辨率数字），找到后给出一键
    加入队列的「同剧集」提示，直链（MP4/HLS/DASH）的源分辨率由服务端从 ffprobe / 清单读取。
    **控件条**：暂停 / 音量 / 全屏那一排改为换行布局（此前是横向滚动容器，滚轮或触控板扫过会
    把整排控件横向拖走）。
    旧客户端按既有版本检查自动刷新；已固定 `OTT_IMAGE` 的部署需要改标签后再 `pull`。

-   **cn1–cn3**：中文化界面、可靠永久房与同步播放手势。从 cn3 起，首次加载会把本地保存的旧语言
    偏好一次性迁移为 `zh-CN`，保留其他本地设置，不删除账号或房间数据。均无新增数据库迁移。
-   **cn4**：选择性移植官方 master 提交 `4ea9029429a98561ba7c213c54c55ef0f0c56800` 的配色、字体、
    首页、导航与房间卡片，兼容保留 cn1–cn3 的功能；核心仍以 v0.15.0 为基线，没有整体切换到
    开发分支。无数据库迁移。
-   **cn5**：消息与控件隐藏时长设置、全屏鼠标隐藏、手机双击播放/暂停、连接超时重试；为 MP4/HLS
    增加有限的错误恢复和本机重新加载。无数据库迁移；HLS 预缓冲设置仅适用于 hls.js，MP4 和
    浏览器原生 HLS 仍由浏览器管理缓存。
-   **cn6**：Enter 打开聊天并自动聚焦、再次 Enter 发送；新消息提示音默认关闭，可在本机设置或
    播放器观看偏好中开启（首次应用新默认值，之后保留用户选择）；修复离房重进先加载旧片源、
    身份缓存重复等待、旧页面误清理新页面消息监听；首次房间同步完成后才启动当前视频。无数据库迁移。
-   **cn7**：本机视频准备、跳转、缓冲及等待画面提示（含已等待时间与连续缓冲秒数），长时间等待可
    仅重载自己的视频，支持时以实际视频帧确认画面就绪；临时房和永久房的空房时钟都暂停，重启后
    仅从 PostgreSQL 恢复的房间也保持暂停。临时房沿用空闲回收，缺省无人约 5 分钟卸载并清除
    Redis 快照，2 小时 Redis TTL 兜底，有人观看时续期。无生产数据库迁移。
-   **cn8**：移除遮挡画面的自动播放提示，改用原有播放按钮启动本机；修复刷新后的播放状态竞态，
    用实际出帧计数补充视频帧回调；跳转时立即暂停本机旧位置，目标位置有数据后恢复。手机竖屏
    精简控件、横屏或全屏展开；用户进出与跳转提醒可设为关闭或 1、2、3、5、10、20 秒，默认 3 秒。
    无服务端协议或数据库迁移。
-   **cn9**：降低原生视频启动要求，当前帧数据可用即可尝试播放；缓冲恢复和本机重载会及时取消
    恢复超时。`FFPROBE_STRATEGY` 默认与部署值改为 `run`，通过 HTTP Range 读取 MP4 尾部索引，
    避免旧 `stream` 顺序下载大文件后超时；添加面板增加 45 秒请求上限、慢响应提示和重试，
    详见 [MP4 解析与排查](media-parsing.zh-CN.md)。无生产数据库迁移；已有环境中显式设置的
    `stream` 需改为 `run`，重建应用容器后才生效。
-   **cn10**：发布与部署流程更新——镜像由 GitHub Actions 构建并发布到
    `ghcr.io/g1157/opentogethertube-cn`，部署改为 `docker compose pull && up -d`（服务器不再编译，
    也不需要 Node.js）；包含 cn9 之后的原生播放探测与队列修复。无数据库迁移。
-   **cn11**：画质增强新增「进阶」设置——锐化强度、渲染倍率、性能不足时自动降档（可关闭），
    主档位仍为 关闭/清晰化/AI 超分。修复手机开启增强后掉帧的根因：渲染目标此前被强制不低于
    原片分辨率（1080p 在手机上仍渲染 1920×1080，约 6 倍无效像素），现按显示尺寸计算并允许
    低于 1×。自动降档由「一跳到底」改为逐级下探，且只降渲染倍率和算法——锐化强度只改一个
    uniform，着色器仍每像素采样 5 次，降它不减轻负载，故保留为纯画质选项。手机首次使用默认
    落在较轻档位，不覆盖用户已显式选择的档位。同时修复三处渲染生命周期缺陷：切档位或换片源
    时复用同一 canvas 会取不到新上下文（一个 canvas 只认第一次取得的上下文类型，WebGL2 与
    WebGPU 互斥，且清晰化停止时会主动释放上下文），现每次启动都新建 canvas；初始化慢于下一
    次启动时会覆盖当前渲染器引用并使其失联泄漏，现改为校验代次后再安装；暂停、拖动和缓冲期间
    不出帧，恢复播放的首帧曾把整段静止时间算进掉帧窗口而误降档，现按帧间空档重新计时。另修复
    「清晰化」档画面上下颠倒，以及 3.4MB 的 anime4k-webgpu 被并入启动 vendor 块、导致每个
    页面（含首页）首开都要下载它的问题——现改为仅在选中 AI 超分时按需加载。无数据库迁移。
-   **cn12**：Direct / HLS / DASH 新增本机速率微调：300 ms 起调、150 ms 停止、幅度不超过房间
    速度的 ±8%，最多持续 8 秒，未收敛回退为硬跳；观察不再被硬跳节流挡住。暂停、准备握手、
    换源、拖动、恢复与临时 2× 期间取消微调，房间倍速变化后重新叠加；倍速菜单仍显示房间速度。
    **YouTube、PeerTube、Vimeo 不支持该微调**，继续沿用原有纠偏。参数是待真机标定的工程
    起点，测量方法与未完成项见 [同步与测量记录](playback-sync.zh-CN.md)。无数据库迁移。
-   **cn13**：新增默认关闭的“缓冲时一起暂停”：有播放权限的前台观众缓冲时一起等待，
    2 秒开播宽限、15 秒等待上限、30 秒超时冷却，手动暂停不会被自动恢复覆盖。修复播放
    状态遥测被 Vuex 订阅错误过滤的问题，并保留空房 / 重启后的继续播放意图。
    **新增数据库迁移** `20260912090000-add-buffer-gate-mode.js`，为 `Rooms.bufferGateMode`
    设置默认 `off`；现有房间不会自动开启。Cloudflare 预览暂不提供此服务端功能。
    增加最小安全响应头及限流、限大小、日志脱敏的 CSP 报告端点，业务页面不启用强制 CSP；
    初始 HTML、页面与房间标签页标题中文化，并跟随语言选择。设备与蓝牙测量仍待实测，
    语音本阶段不内置，弹幕列入 Phase 2。
-   **cn14**：修复 2026-09-13 用户体验审查中的全部问题，详见
    [用户体验与产品审查](archive/ux-review-2026-09-13.zh-CN.md)。要点：
    **服务端**——请求失败不再把发起者踢出房间（新增 `ServerMessageError` 消息与
    `FfprobeError`，客户端按错误名映射中文文案）；加入房间的位置同步改为只发给加入者，
    其他人不再被强制对齐而短暂卡顿；本机重新对齐增加 300 ms 漂移门槛与寻址原因日志。
    **播放**——没有 CORS 的直链自动去掉 `crossorigin` 重试并关闭画质增强（有提示），
    错误文案不再断言“格式不支持”；新增“房间正在播放 → 点击加入播放”遮罩，控制栏在
    本机未播时执行本机解锁而不是暂停全房间；缓冲时一起暂停与准备握手不受影响。
    **界面与文案**——房间事件提示全部中文化；导航“常见问题”改为站内帮助页 `/help`
    （保留上游文档外链）；永久房表单打开不再直接报“名称为必填项”；被踢提示可读并带
    “重新连接”，关闭码 4000 先有限重连；直链 `Full Link:` 描述本地化；服务端错误统一
    中文映射（不泄漏英文原文，原始信息留在控制台）；添加等待可取消；新版本改为提示条而
    非静默刷新；聊天空态；房间列表与房间首屏骨架屏；401 自动刷新令牌并提示重新登录；
    房间可见性兜底文案；SponsorBlock 分类与偏好设置选项本地化；邀请链接点击全选。
    无生产数据库迁移；Cloudflare 预览版不含其中依赖服务端的功能。
-   **cn15**：修复 cn14 线上走查发现的两处错误反馈问题。`/api/data/previewAdd` 现在把
    `FfprobeError`、`M3u8ParseError` 归入 400（此前落入 500，客户端只能显示"未知错误"）；
    客户端对任何带错误名的响应统一映射中文文案，并补充 `UnsupportedSubtitleType`、
    `InvalidVideoIdException` 文案。新增被踢覆盖层、服务端错误提示与房间列表骨架屏的组件
    测试，并实测验证加入播放遮罩、错误提示与房间卸载覆盖层。无数据库迁移。
-   **cn21**：直链播放失败的提示改为按证据说话，便签面板可折叠。
    **失败诊断**：`MediaError.code=4` 同时覆盖「源站不可达（被墙、DNS 异常、代理分流走错）」
    与「格式/防盗链放不了」，过去一律提示「未允许跨域访问（CORS）」会误导。现在失败时做一次
    `no-cors` 的可达性探测（任意 HTTP 响应即视为可达），分别提示「你这台设备连不上视频源」或
    「能连上但浏览器无法播放」；只有确认去掉 `crossorigin` 后确实能播，才提示已关闭画质增强。
    连接提示文案补充直连场景：本站经 Cloudflare 对外，部分网络到该线路的 WebSocket 会被限速或
    阻断，直连用户可换网络重试，代理用户检查绕过列表；帮助页同步新增该条。
    **便签折叠**：桌面端便签面板新增头部与折叠按钮，收起后视频恢复居中（不再占用右侧列宽），
    折叠状态记在本机设置里；窄屏仍用标签页。无数据库迁移。
    **运维配置（不影响镜像）**：为国内网络加了不经 Cloudflare 的裸 IP 直连入口——8082 明文
    （看视频够用，首页约 50 ms，对比经 Cloudflare 边缘 3 s 以上）、443/8443 走 Caddy + 自签名
    证书（语音需要安全上下文，浏览器首次会提示证书不受信任）。实测腾讯云只按 Host 头拦明文 HTTP
    （任意端口带域名都会 302 到 webblock 页），裸 IP 与 HTTPS 都不拦。详见
    [部署文档](deployment.zh-CN.md#可选裸-ip-直连入口国内网络不稳时的备用通道)。
-   **cn20**：便签的排版跟随实测反馈：桌面端便签面板与播放器之间留出 20px 间距，不再紧贴；
    每条便签改为「左上正文 + 右下署名」，作者与时间使用等宽小字、作者名斜体，与正文风格区分，
    删除按钮仍在署名行末尾。无数据库迁移。
    **运维配置（不影响镜像）**：线上语音的 STUN 从内置的 Google/Cloudflare 换成国内节点
    （小米 / B 站 / 芒果 TV，Cloudflare 兜底），配置写在服务器 `compose.override.yml` 的
    `VOICE_ICE_SERVERS`；`stun.qq.com` 已失效不再列入。仍是「仅直连」，未接 TURN、无费用。
    详见 [房间语音](voice.zh-CN.md#国内部署建议stun)。
-   **cn19**：cn18 上线后的实测修复与延续。语音栏在加入后新增「退出语音」按钮（此前加入后无法退出）；
    便签在桌面端从第四个标签页移到视频右侧同一高度、面板内部滚动，窄屏仍用标签页；昵称条数徽标不变。
    游客随机昵称按语言生成：zh 语言使用中文词库（「摸鱼的水獭」「戴墨镜的企鹅」），其他语言保留
    上游英文生成器；客户端在 `/api/auth/grant` 显式带上界面语言。
    **升级注意**：cn18 的权限回填只改了数据库，Redis 里已存在的房间快照仍带旧权限位，
    从 cn17 及更早升级后，若房间内添加便签报「你没有执行此操作的权限」，先用管理接口卸载该房间，
    再删除 `room:<房间名>` 快照让它从数据库重建。无新增数据库迁移。
-   **cn18**：新增房间便签与房间语音，详见 [房间便签](room-notes.zh-CN.md) 与
    [房间语音](voice.zh-CN.md)。
    **便签**（仅永久房）：房间标签页新增「便签」，追加式共享列表（作者 + 时间），可追加与
    删除、不可编辑；新增权限位 `configure-room.set-notes`（默认授予所有人，房主可收紧）；
    新表 `RoomNotes` 按房间名关联，上限单房 200 条 / 单条 1000 字；**新增数据库迁移**：建表
    与为现有房间回填权限位（不迁移的话现网除房主/管理员外都写不了）；便签走独立 `notes`
    消息并在加入时补发，不进 `sync` 热路径；正文纯文本插值渲染，不解析 Markdown。
    **语音**（P2P mesh，服务器只转发信令、不承载媒体）：`voice` 消息下发参与名单与 ICE
    服务器（TURN 凭据不进前端产物），`signal` 只在同房且在语音中的客户端之间定向转发；
    默认开启入口（`ENABLE_VOICE_CHAT`），未配置 `VOICE_TURN_ICE_SERVERS` 时为「仅直连」；
    成本刹车按估算中继字节计（默认软上限 500 GB，超限停发中继、直连继续，读数失败同样停发），
    `GET /api/status/voice` 用于与账单对账；说话时把本机播放器音量乘 0.4（不改用户音量设置）。
    服务端 711 项、客户端 544 项单测通过；两处迁移在 sqlite 上完成 up/down 往返验证。
-   **cn16**：修复权限编辑器里权限名显示为内部标识符（`playback.play-pause`、
    `manage-users.kick` 等）的问题。权限表现在按界面语言显示（如"播放 / 暂停"、"踢出用户"），
    新增权限若无翻译则回退为原标识符；英文界面同时获得更自然的表述。无数据库迁移。
