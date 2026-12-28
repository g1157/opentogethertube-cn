# 简体中文分支部署（Docker / Node.js）

> Cloudflare 版部署见 [deployment-cloudflare.zh-CN.md](deployment-cloudflare.zh-CN.md)，架构与限制见
> [packages/ott-edge/README.md](../packages/ott-edge/README.md)；本文只适用于 Docker / Node.js 实例。

本分支基于官方 `v0.15.0`（工作区 `package.json` 保留上游的 `0.14.1`），采用单一生产环境部署：
应用镜像由 GitHub Actions 在打标签时自动构建并发布到 GHCR（见
[.github/workflows/publish-image.yml](../.github/workflows/publish-image.yml)），**服务器只需拉取
镜像，不需要安装 Node.js，也不需要编译源码**。升级时原地重建应用容器，保留 `.env`、
项目名称、Cookie 名称与数据卷。示例中的 `YOUR_HOST`、仓库地址需要替换为自己的值。

仓库按单版本发布：`main` 只含最新版本；历史版本见 Git 标签（`v0.14.1`、`v0.15.0-cn2` 起）
和 `archive/history` 分支，各版本改动与迁移记录见 [版本记录](version-notes.zh-CN.md)。

## 运行环境

需要 Docker Engine、Compose v2 和 Git（只用来取部署文件）。发布镜像原生提供 **linux/amd64** 与
**linux/arm64** 双架构版本，适配常见 x86 云服务器、ARM 云主机（如 Oracle Cloud Ampere）、树莓派 4/5
及支持 Docker 的 x86/ARM NAS；`docker compose pull` 从公开的 `ghcr.io/g1157/opentogethertube-cn`
拉取，不需要登录（部分网络访问 ghcr.io 可能缓慢或超时；可配置可用代理、使用国内镜像，或在其他机器
`docker save` 后传输导入）。

国内服务器常见的问题是 **只在 blob 阶段卡住**：`ghcr.io` 的 API 与 manifest 正常，层却走
`pkg-containers.githubusercontent.com` —— 2026-11-22 在腾讯云实测直连该 CDN 只有 13.8 KB/s
（302 MB 的镜像约需 6 小时，所以 `docker pull` 看起来像不动）。中途中断还会在本地留下损坏的层，
下次拉同一个镜像会报 `unexpected commit digest ... failed precondition`；先
`sudo docker system prune -f` 清掉，再改用国内镜像：

```bash
sudo docker pull ghcr.nju.edu.cn/g1157/opentogethertube-cn:v1.4.37
sudo docker tag  ghcr.nju.edu.cn/g1157/opentogethertube-cn:v1.4.37 \
                  ghcr.io/g1157/opentogethertube-cn:v1.4.37
sudo docker compose up -d
```

拉完核对提交，标签里的 revision 必须等于 `git rev-parse v1.4.37`：

```bash
sudo docker image inspect ghcr.io/g1157/opentogethertube-cn:v1.4.37 \
  --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

反向隧道借本机代理（`ssh -R 10808:127.0.0.1:10808` + `skopeo copy`）也可行，但速度受本地上行
限制（实测 640 KB/s），国内镜像通常快一个数量级。
从 `v1.4.20` 起，镜像采用独立多阶段构建：按本仓 `yarn.lock` 和 Yarn 补丁执行
`workspaces focus ott-server --production`，再从干净的 Node 官方层只复制本仓运行产物。
固定的系统基础镜像是：

```text
node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
```

运行镜像使用非 root 的 `node` 用户，不携带本仓单元测试、测试夹具或上游旧前端资源。
系统层通过 Debian 签名索引只安装 CA 证书、curl 与 `fonts-wqy-microhei`；直链媒体探测与分享卡
栅格化已迁移至 Rust `ott-native.node`，主镜像不再依赖 `ffmpeg` 或 `fontconfig`，中文分享图
字体仍由该中文字体文件提供。裸机部署同样需要安装中文字体（例如 `apt install fonts-wqy-microhei`），
否则动态分享图会回退到静态兜底图。镜像同时打包 stripped 的 `ott-native.node`、
`/app/bin/ott-balancer-bin` 与容器入口脚本 `/app/bin/docker-entrypoint.sh`。
发布前执行 `scripts/check-runtime-dependencies.mjs --image`，检查安装版本与锁文件一致、
限流补丁实际生效、旧 DASH parser 不存在、原生扩展可加载、`ott-balancer-bin --help` 可运行
以及应用目录边界。锁文件更新会进入新的生产安装树，
但不代表所有依赖通告都已消除；剩余项见 [审查完善清单](archive/project-review-2026-11-17.zh-CN.md#6-完善清单剩余事项成本与验收)。
需要自行修改代码时见 [从源码构建镜像](#从源码构建镜像可选)。

## 新机器部署

```sh
git clone https://github.com/g1157/opentogethertube-cn.git source
bash source/deploy/init.sh   # 生成 compose.yml、backup.sh 和 .env（随机密钥；已有 .env 时拒绝覆盖）
# 编辑 .env：把 OTT_PUBLIC_HOSTNAME 设为 YOUR_HOST:8080（不带协议和路径）
sudo docker compose up -d    # 自动拉取缺失镜像、等待数据库、执行迁移、启动应用
curl --fail http://127.0.0.1:8080/api/status
```

`init.sh` 只负责一次性配置，之后所有操作都通过 `docker compose`。默认
`OTT_PUBLIC_PORT=8080` 为宿主机端口，容器内部始终使用 8080。数据库迁移由 `migrate` 服务在
应用启动前自动执行（幂等；迁移失败时应用不会启动），首次部署和升级都不需要手动迁移。

## 升级

```sh
./backup.sh
sudo docker compose pull      # 拉取新镜像
sudo docker compose up -d     # 先自动迁移，再重建应用容器
curl --fail http://127.0.0.1:8080/api/status
```

`.env` 的 `OTT_IMAGE` 默认指向 `ghcr.io/g1157/opentogethertube-cn:latest`；想固定版本就改成
具体的发布标签（如 `...:v0.15.0-cn10`）或镜像摘要（`@sha256:…`）。升级前仍建议看一眼
[版本记录](version-notes.zh-CN.md) 确认迁移与行为变化。不要使用 `down -v`，它会删除
数据卷。升级后检查健康接口、双客户端同步和手机全屏手势是否正常。

### 服务器拉不动 GHCR 时的镜像中转

国内机房直连 `ghcr.io` 经常长时间没有进度（2026-12 腾讯云实测：`docker compose pull`
15 分钟零下载，`docker system df` 的 Images 总量完全不变）。判断方法就是看这个总量是否
增长——不增长就不要继续等，改为在能正常访问 GHCR 的机器上导出 docker-archive 再上传。

仓库自带脚本把整套流程（导出 → 校验架构 → 上传 → `docker load` → 固定 `.env` 标签 →
`up -d --no-build` → 健康检查 → 清理）做完了，直接：

```sh
bash deploy/relay-image.sh \
  --image ghcr.io/g1157/opentogethertube-cn:v1.5.2 \
  --host tencent
```

本地没有 Docker 时会自动改用静态的 [crane](https://github.com/google/go-containerregistry)；
目标机 sudo 需要密码时加 `--sudo-pass-file <文件>`，不需要就要求免密 `sudo -n`。
`--dry-run` 先看步骤、`--keep-tar` 保留中转包、`--platform` 手工指定架构（默认按目标机
`uname -m` 推断，架构不匹配会直接报错而不是 load 完才发现）。

手动做法（便于排查脚本卡在哪一步）：

```sh
# 1) 在能连 ghcr.io 的机器上导出（架构必须与目标机一致）
crane pull --platform linux/amd64 \
  ghcr.io/g1157/opentogethertube-cn:v1.5.2 ott-v152-amd64.tar

# 2) 上传并载入
scp ott-v152-amd64.tar server:/home/ubuntu/
ssh server 'sudo docker load -i /home/ubuntu/ott-v152-amd64.tar'

# 3) 镜像已在本地，编排重建时不要再 pull
ssh server 'cd ott-next && sudo docker compose up -d --no-build'

# 4) 校验版本
curl --fail https://<域名>/api/status && curl -s https://<域名>/api/status/version
```

三个容易踩的点：`--platform` 要匹配目标机架构（`uname -m`，arm 机器用 `linux/arm64`）；
导出 tar 里的 `RepoTags` 必须仍是 `ghcr.io/g1157/opentogethertube-cn:<标签>`，否则 compose
认为镜像缺失会重新联网拉取；`up -d` 不要带 `pull` 参数，否则又回到慢速通道。

> **从 cn17 及更早升级到 cn18+ 时注意**：便签的权限回填只更新数据库；Redis 里已存在的
> 房间快照仍带旧权限位，会让房间内除房主/管理员外的成员无法添加便签。受影响时先通过
> 管理接口卸载该房间（`curl -X DELETE -H "apikey: $ADMIN_API_KEY" …/api/room/<房间名>`），
> 再删除 `room:<房间名>` 键，让它从数据库重新加载。

## 回退

把 `.env` 的 `OTT_IMAGE` 改回上一版的发布标签或镜像 ID（`sudo docker images` 查看），再只重建
应用容器：

```sh
sudo docker compose up -d --no-deps --no-build ott
```

`--no-deps` 会跳过 `migrate` 服务——回退时不应自动执行迁移，请确认旧版本与当前数据库结构兼容。

## 从源码构建镜像（可选）

需要在自己的提交上部署时，可在有 **Node.js 24** 的机器上本地构建。先提交代码与版本记录，
通过 lint 和受影响测试；发布流水线还会复用完整 CI 与 Rust 门禁。运行依赖由 Docker 构建
按锁文件独立安装，不复制开发机的 `node_modules`：

```sh
cd source
node .yarn/releases/yarn-4.1.0.cjs install --immutable
node .yarn/releases/yarn-4.1.0.cjs workspace ott-common build
node .yarn/releases/yarn-4.1.0.cjs workspace ott-server build
GIT_COMMIT=$(git rev-parse HEAD) node .yarn/releases/yarn-4.1.0.cjs workspace ott-client build
node scripts/check-client-revision.mjs "$(git rev-parse HEAD)"
git archive --format=tar.gz -o client/dist/source-code.tar.gz HEAD
docker build --platform linux/amd64 -f deploy/next.Dockerfile \
  --build-arg SOURCE_COMMIT=$(git rev-parse HEAD) \
  --build-arg OTT_VERSION=local \
  -t ghcr.io/g1157/opentogethertube-cn:local .
docker run --rm --platform linux/amd64 --network none --read-only --entrypoint node \
  ghcr.io/g1157/opentogethertube-cn:local /app/scripts/check-runtime-dependencies.mjs --image
cd ..
```

首页“查看源码”默认指向本分支的 GitHub 仓库；需要指向镜像内的源码包时，再给前端构建设置
`VITE_SOURCE_URL`（源码包必须在前端编译之后生成，编译会清空 `client/dist`，且只包含已提交的
文件）。把 `.env` 的 `OTT_IMAGE` 指向 `:local` 标签即可；
`--platform` 按目标部署机架构指定（`linux/amd64` 或 `linux/arm64`；例如在 Apple 芯片机器上为 x86 服务器构建时需显式加 `--platform linux/amd64`）。

## 备份

`./backup.sh` 用 `pg_dump` 将账号、永久房及其保存状态写入 `backups/`（默认仅部署用户可读），
需要部署用户可以执行 `sudo -n docker`；它不包含 Redis 中的临时房和会话。完整恢复还需要
`.env`、镜像/源码和必要的 Redis 数据。应定期把备份复制到服务器之外、设置保留策略，并在
独立测试库验证恢复。仓库附 `deploy/ott-next-backup.service` / `.timer` 示例，按实际部署修改
`User`、`WorkingDirectory`、`ExecStart` 后自行安装启用。

## 账号与 HTTPS

项目没有默认的全站管理员；`ADMIN_API_KEY` 是独立的运维 API 密钥，不是网页登录密码，
只保存在服务器私有配置中。

Compose 默认启用安全 Cookie（`FORCE_INSECURE_COOKIES=false`）且 `TRUST_PROXY=0`：
在 HTTPS 反代/Tunnel 部署下会话与登录 Cookie 自动携带 `Secure`；只有纯本地或局域网明文
HTTP 调试时才需在 `.env` 中显式设置 `FORCE_INSECURE_COOKIES=true`。
`TRUST_PROXY` 的代码默认值同样是 `0`：在没有可信代理时，Express 就不会采用访客自带的
`X-Forwarded-For`，按 IP 的限流与 `/api/status/metrics` 的本机判断才不能被伪造。
只有确实部署在反向代理之后时，才按真实代理层数显式设置该值：

| 入口                                  | `TRUST_PROXY` 示例 | 说明                                   |
| ------------------------------------- | ------------------ | -------------------------------------- |
| Cloudflare Tunnel（cloudflared 单层） | `1`                | 客户端 IP 来自 `X-Forwarded-For`       |
| Nginx 单层反代                        | `1`                | Nginx 追加客户端地址，后端只信任这一层 |
| Caddy 单层反代                        | `1`                | 与 Nginx 相同                          |
| CDN + Nginx / Cloudflare 代理 + Nginx | 实际层数（如 `2`） | 逐层核对 `X-Forwarded-For`，不要多信任 |
| 无反向代理（仅本机/局域网）           | `0`                | 保持默认                               |

若 `TRUST_PROXY=0` 时仍收到 `X-Forwarded-For` 或 `X-Real-IP`，应用会打印一次告警（不含请求内容），
提示限流和客户端 IP 判断会把所有访客看成代理地址。长期公开部署应配置域名、TLS 和支持 WebSocket
的反向代理，保持 `FORCE_INSECURE_COOKIES=false`、按实际代理层数设置 `TRUST_PROXY`，并限制外部直接
访问后端端口，避免绕过代理。参考 [上游 HTTPS 配置](how-to-deploy.md#reverse-proxy)。

启用 `OTT_RUST_GATEWAY=true` 时，上表的 `TRUST_PROXY` 仍填**外部反向代理层数**：入口脚本会自动
为 Node 增加 `1` 层以信任本机 Rust 网关（`0 → 1`、`1 → 2`），不要手动预加网关这一跳。

### 健康检查与依赖探测

`GET /api/status` 会探测 Redis（`PING`）和数据库（PostgreSQL `authenticate()`），单项超时 1 秒，
结果缓存约 3 秒。任一依赖不可用时返回 HTTP 503，响应只包含粗粒度的
`dependencies.redis` / `dependencies.database` 状态（`ok` / `down` / `skipped`），不返回连接串、
主机名或原始错误；详细错误仅写服务端日志。SQLite 部署跳过数据库探测，未初始化 Redis 时标记为
`skipped`。`deploy/next-compose.yml` 的 `ott` 健康检查通过
`curl -fsS --max-time 4 http://127.0.0.1:8080/api/status` 探测，返回非 2xx（如 503）时自动
判为不健康。健康检查不会退出进程，只供编排器摘流或重启；短时抖动由缓存与超时控制。

### 可选：Rust 混合网关（单容器，默认关闭）

`deploy/next.Dockerfile` 自 `v1.7.0` 起包含 `/app/bin/ott-balancer-bin` 与入口脚本
`/app/bin/docker-entrypoint.sh`。在 `.env` 中设置 `OTT_RUST_GATEWAY=true` 并重建 `ott` 即可
在同一容器内启用混合网关；保持默认 `false` 时入口脚本直接 `exec` Node 监听 `:8080`，行为与
旧版本一致，可随时回滚。

开启后的进程布局：

| 进程 / 端口                     | 作用                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `ott-balancer-bin` `:8080`      | 唯一对外监听端口：静态资源、HTTP 反向代理、WebSocket 边缘校验/限流与延迟探针 |
| Node `127.0.0.1:8081`           | 原 Express/ws 应用与权威房间状态，启用 `BALANCING_ENABLED=true`              |
| Node balancing `127.0.0.1:3002` | monolith ↔ balancer 控制 WebSocket（`B2M`/`M2B`）                            |

入口脚本从容器环境生成 `/tmp/ott-balancer.toml`（`port=8080`、`api_key`、
`hostname`（来自 `OTT_PUBLIC_HOSTNAME`）、`static_dir=/app/client/dist`、monolith
`127.0.0.1:3002`），并强制 Node 使用 `OTT_BIND_HOST=127.0.0.1`、`PORT=8081`、
`BALANCING_PORT=3002`、`BALANCING_ENABLED=true`。任一子进程退出时脚本会停止另一个并以非零
状态退出，交由 Docker `restart: unless-stopped` 拉起。启用前请确认 `ADMIN_API_KEY` 非空
（compose 已必填）且 `OTT_PUBLIC_HOSTNAME` 是访客实际访问的域名（WebSocket `Origin` 校验
依赖它和请求 `Host`）。

- **路由行为**：`/api/balancer/health` 是网关自身探活；`/api/status`、`/api/status/metrics`、
  `/api/status/voice`、`/api/balancing`、`/api/balancing/metrics` 的鉴权与转发规则见
  [架构文档 §9](architecture.zh-CN.md#9-rust-层混合网关与原生模块)。`/api/room/list` 完整
  代理到 monolith，保留搜索、分页与未加载永久房。`client/dist` 由 Rust 直接托管（哈希资源
  `immutable`、`.br`/`.gz` 协商、未知导航路径 SPA fallback 到 `index.html`）；`/api*` 与
  `/room/:name`、`/rooms/:name`、`/r/:name` 分享卡导航页继续交给 Node 注入 OG 元数据。
- **`TRUST_PROXY`**：网关会把真实对端 IP 追加到 `X-Forwarded-For` 并设置
  `X-Forwarded-Proto`；入口脚本自动将 Node 的 `TRUST_PROXY` 设为 `外部配置值 + 1`，使 Express
  能解析到真实访客 IP。网关先在边缘校验敏感端点的 `apikey` 或 `Authorization: Bearer`，再
  向上游注入 API key。
- **验收**：开启后检查 `curl -fsS http://127.0.0.1:8080/api/balancer/health`、
  `curl -fsS http://127.0.0.1:8080/api/status`、带 `apikey` 的 `/api/status/metrics`（应包含
  Node 的 `ott_playback_*` 指标）与 `/api/balancing/metrics`（应包含 `balancer_clients`、
  `balancer_connected_monoliths` 等网关指标）、`/api/room/list?q=` 与
  WebSocket `?reconnect=true`。异常时将 `.env` 的 `OTT_RUST_GATEWAY` 改回 `false`，执行
  `sudo docker compose up -d --no-deps --no-build ott` 即回到 Node 直启 `:8080`，无需改数据库。

### 永久房创建与认领

- 登录用户创建永久房时直接成为房主，不需要额外凭证。
- 匿名用户能否创建永久房由 `room.allow_anonymous_permanent_rooms`
  （环境变量 `ROOM_ALLOW_ANONYMOUS_PERMANENT_ROOMS`）控制。为兼容旧部署，默认是 `true`，启动时会
  打印告警；公开部署建议设为 `false`，要求登录后才能创建永久房（临时房仍可匿名创建）。
- 匿名创建的无主永久房会在创建响应中返回一次性 `claimSecret`，服务端只保存其 SHA-256 哈希
  （`claimSecretHash` 列）。请创建者立即保存该凭证，之后登录并通过房间设置或
  `PATCH /api/room/<房间名>` 提交 `{ "claim": true, "claimSecret": "<凭证>" }` 认领；认领成功后哈希
  立即清除，凭证不能再次使用。凭证不会出现在房间同步、Redis 快照、列表或日志中。
- 升级前已存在的无主永久房没有哈希，过渡期仍允许任意登录用户认领；如不放心，可在升级后用
  管理员接口或数据库为它们设置房主。
- 一次性凭证没有过期时间；如果担心泄露，可在认领前删除该无主房，或按需改用更严格的
  `ROOM_ALLOW_ANONYMOUS_PERMANENT_ROOMS=false` 部署策略。

### 安全边界

-   **Private 房**：通过 API 新建的 Private 房必须同时设置房间密码；把已有房间改为 Private
    也要求先设置密码。旧的无密码 Private 房保持原行为，重建或改设置时会被拦住。Private
    的语义不是“不可见即可加入”，而是“不在列表 + 密码访问”。
-   **WebSocket Origin**：浏览器连接必须与请求的 `Host` 或 `OTT_PUBLIC_HOSTNAME` 同源；
    反向代理应保留原始 `Host`，否则请确认 `OTT_PUBLIC_HOSTNAME` 是访客实际访问的域名。
    非浏览器客户端（无 `Origin`）不受此限制，仍由 Bearer token 鉴权。
-   **出站请求**：应用会校验用户 URL 的协议、解析地址和逐跳重定向，但 ffprobe 与后续连接
    仍会重新解析 DNS。公开部署建议在主机或云安全组限制出站：只放行公网 80/443，拒绝
    `10/8`、`127/8`、`169.254/16`、`172.16/12`、`192.168/16`、`100.64/10` 以及 IPv6
    本地/ULA 段；有条件时使用固定出口代理。

### 可选：Cloudflare Tunnel 入口（适合没有开放 80/443 的服务器）

本仓库的线上示例使用这种方式：应用只监听 8080，`cloudflared` 以出站连接接入 Cloudflare，
由 Cloudflare 把域名转发到 `http://localhost:8080`，不需要开放入站端口或本地 TLS 证书。

1. Cloudflare 控制台 → Zero Trust → Networks → Tunnels 创建 Tunnel（连接器选 cloudflared），
   在 Public Hostname 里把域名指向 `http://localhost:8080`，并复制 Tunnel token。
2. 在服务器安装 cloudflared 后执行 `sudo cloudflared service install <token>` 注册为系统服务
   （也可像线上示例一样手写 systemd 单元并用 `--token-file` 启动）。
3. **Public Hostname 不会自动创建 DNS 记录**，要在同一 zone 里补一条指向
   `<tunnel-id>.cfargotunnel.com` 的代理 CNAME（TTL Auto）。漏了这一步的表现很有欺骗性：
   tunnel 状态 `healthy`、`cloudflared` 日志正常、回源 `curl -H 'Host: <域名>' http://127.0.0.1:8080/api/status`
   也返回 200，但公网域名是 NODATA，直接打不开。核对命令：

    ```sh
    dig +short <域名>                     # 必须返回 Cloudflare 的 104.x/172.67.x
    curl -s "https://api.cloudflare.com/client/v4/zones/<zone-id>/dns_records?name=<域名>" \
      -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"   # result 为空就是记录丢了
    ```

4. `.env` 的 `OTT_PUBLIC_HOSTNAME` 改为该域名；`TRUST_PROXY` 设为 `1`，让限流按访客 IP 生效
   （经 Tunnel 时客户端 IP 由 `X-Forwarded-For` 提供；若前面还有别的代理层，按实际层数调整）。
   `FORCE_INSECURE_COOKIES` 要设为 `false`。`Secure` 属性约束的是浏览器到 Cloudflare 那一段，
   而浏览器看到的始终是 HTTPS，与 cloudflared 用什么协议回源无关；保持 `true` 只会让登录
   凭据在明文端口上同样可用。

### 可选：裸 IP 直连入口（国内网络不稳时的备用通道）

Cloudflare 免费版在国内经常被限速：实测同一台服务器（2026-09-20），裸 IP 取首页约 50 ms，经
Cloudflare 边缘要 0.6–1.5 s；房间的 WebSocket 往返从 30 ms 涨到约 0.5 s、建立同步要 4–7 s，
隧道一抖动就表现为页面能打开但一直「连接中」。线上示例因此同时发布了裸 IP 的直连端口，作为
Cloudflare 之外的第二条通道。

1. 在 `compose.override.yml` 里给 `ott` 追加明文端口，并加一个只做 TLS 终结的 Caddy
   （不必改动仓库自带的 `compose.yml`，它保持只绑 `127.0.0.1` 的安全默认值）：

    ```yaml
    services:
        ott:
            ports:
                - "8082:8080"
        caddy:
            image: caddy:2-alpine
            restart: unless-stopped
            ports:
                - "443:443"
                - "8443:443"
            volumes:
                - ./caddy/Caddyfile:/etc/caddy/Caddyfile:ro
                - ./caddy/ip.crt:/certs/ip.crt:ro
                - ./caddy/ip.key:/certs/ip.key:ro
            depends_on:
                - ott
    ```

    ```caddyfile
    {
    	admin off
    }

    :443, :8443 {
    	tls /certs/ip.crt /certs/ip.key
    	encode zstd gzip
    	reverse_proxy ott:8080
    }
    ```

2. 给裸 IP 配一张受信任证书（不需要域名，因此不涉及备案）。Let's Encrypt 自 2026-01 起为公网 IP
   签发证书，只能使用 `shortlived` 配置档（约 6 天有效期），所以必须自动续期。签发用 `acme.sh`，
   校验走 HTTP-01：由 80 端口上的服务把 `/.well-known/acme-challenge/` 映射到某个 webroot 目录
   （线上示例的独立解析小服务已内置该分支，可用环境变量 `ACME_WEBROOT` 指定目录）：

    ```sh
    curl https://get.acme.sh | sh
    install -d ~/acme-webroot
    ~/.acme.sh/acme.sh --issue --server letsencrypt_test \
      --cert-profile shortlived --days 3 -d <服务器 IP> --webroot ~/acme-webroot
    ~/.acme.sh/acme.sh --issue --server letsencrypt --cert-profile shortlived \
      --days 3 -d <服务器 IP> --webroot ~/acme-webroot --force
    ~/.acme.sh/acme.sh --install-cert --ecc -d <服务器 IP> \
      --key-file ~/ott-next/caddy/ip.key \
      --fullchain-file ~/ott-next/caddy/ip.crt \
      --reloadcmd "sudo -n docker restart ott-next-caddy-1"
    ```

    续期交给 systemd 定时器（示例见 `deploy/ott-acme-renew.service` / `.timer`，每天检查两次；
    `--days 3` 表示剩余 3 天时续期，续期成功后自动执行上面保存的 `--reloadcmd`）。IP 证书只有 6 天
    有效期，请确认 `systemctl is-active ott-acme-renew.timer` 为 `active`，并偶尔查看
    `journalctl -u ott-acme-renew`。不想自动续期时可以退回自签名证书（浏览器首次提示「继续前往」
    即可）：

    ```sh
    openssl req -x509 -newkey rsa:2048 -nodes -days 1095 \
      -keyout caddy/ip.key -out caddy/ip.crt \
      -subj "/CN=<服务器 IP>" -addext "subjectAltName=IP:<服务器 IP>"
    ```

3. `sudo docker compose up -d` 后，访客用 `http://<服务器 IP>:8082` 看视频，用
   `https://<服务器 IP>`（备用 `:8443`）拿安全上下文以启用语音。记得在云厂商安全组放行这些端口，
   并确认没有其他进程占用；将来换成别的证书，替换 `caddy/` 下两个文件后重启 Caddy 即可。

实测结论与限制（2026-09-13，腾讯云大陆机型，端口探测 + 抓包验证）：

-   **明文 HTTP 按 Host 头做备案拦截，裸 IP 不受影响**：带域名的 HTTP 请求（任意端口）都会被改写成
    `302 → https://dnspod.qcloud.com/static/webblock.html?d=<域名>`；`Host` 为裸 IP 时正常返回
    应用内容。所以明文入口要用 IP，不要用域名。
-   **HTTPS（443 + SNI）不被拦截**：用域名的 SNI 握手得到的是服务器自己的证书和响应，说明拦截只
    针对明文 HTTP；裸 IP 的 HTTPS 同样不受影响。Let's Encrypt 自 2026-01 起可直接为公网 IP 签发
    证书（见上一步），HTTP-01 校验走裸 IP 的明文 80 端口，不会撞上备案拦截，所以不必再停留在自
    签名证书上。用未备案域名 + TLS-ALPN-01 签证书在技术上可行，但那属于绕开备案要求，本仓库线上
    示例不走这条路：不碰域名，只用裸 IP。
-   明文 HTTP（`http://<服务器 IP>:8082`）不是安全上下文，`navigator.mediaDevices` 不可用，语音
    会提示无法使用麦克风；而且房间的鉴权 token 与控制消息在 `ws://` 上是明文，同网络可以窃听和
    篡改。语音和隐私都要求 `https://<服务器 IP>`（备用 `:8443`）：受信任的 IP 证书没有首次告警，
    自签名证书实测也能拿到安全上下文（`isSecureContext` 为真、`navigator.mediaDevices` 可用），
    只是浏览器首次会提示证书不受信任。
-   直连端口与 Cloudflare 入口是同一个应用实例，登录态、房间、便签、播放列表完全共享。

HTML、源码包和 `/api/status/version` 使用 `Cache-Control: no-store`，前端每 2 分钟及网络恢复、
重新可见时检查服务器 revision 并自动重载；反向代理 / CDN 必须保留这些缓存规则，不能将 HTML
或版本接口改为长期缓存。公开房间分享图端点 `/api/room/{房间名}/og-image.png` 与 `.svg` 返回
`Cache-Control: public, max-age=60, stale-while-revalidate=300`，反向代理可保留该缓存头；
HTML 页面本身仍应按上面的 `no-store` 处理。本次不包含外部解析器部署；媒体链接本身必须仍然有效。

## 可选：线上监控（Gatus）

`deploy/gatus/` 是一份可直接用的 Gatus 模板，线上放在 `/opt/gatus`：

```sh
mkdir -p /opt/gatus && cd /opt/gatus
cp <仓库>/deploy/gatus/compose.yml .
cp <仓库>/deploy/gatus/config.example.yaml config.yaml   # 填好 telegram token / chat id
docker compose up -d
curl -s 127.0.0.1:18080/api/v1/endpoints/statuses | head -c 400
```

四条探针各有分工，少一条就会在故障时看不出「到底哪一层坏了」：

| 探针                | 覆盖                               | 单独失败说明                         |
| ------------------- | ---------------------------------- | ------------------------------------ |
| `ott-cn-dns`        | 公网域名的 A 记录                  | 域名记录丢了                         |
| `ott-cn-app-direct` | 容器网络内直连应用                 | 应用 / 数据库 / Redis 挂了           |
| `ott-cn-public`     | Cloudflare → tunnel → Caddy → 应用 | 隧道、Caddy 或 Cloudflare 那一段坏了 |
| `ott-oracle-public` | 第二台机器的公网入口               | 备用节点不可用                       |

两个容易做错的地方：

- 域名探针只写 `[DNS_RCODE] == NOERROR` 查不出「记录被删」：NODATA 时 RCODE 仍是 `NOERROR`，
  必须同时要求 `len([BODY]) > 0`。可以临时加一条指向不存在域名的探针，确认它确实会判失败。
- 应用直连探针要接进 `ott-next_default` 网络、按服务名 `http://ott:8080` 访问；宿主只绑
  `127.0.0.1:8090`，bridge 网关和 `host.docker.internal` 都够不到那个端口。

告警默认「连续 3 次失败才发、连续 2 次恢复才报解除」，一分钟一次探测，即故障约 3 分钟后通知。

## 资源配置与容量

运行需要自有服务器或兼容的持续运行容器平台，腾讯云不是唯一选择。域名/CDN/Tunnel 只作为入口，
把 Node.js 站点放到 Cloudflare Tunnel 后面仍然需要服务器；与本文不同的纯 Cloudflare 运行方式见
[两版对照](deployment-options.zh-CN.md)。

- **入门可运行**：**1 vCPU / 1 GiB 内存 + 1–2 GiB Swap**（小规模自用 / 朋友看片可用，切勿在服务器本地编译源码，直接拉取预构建镜像）。
- **推荐起步**：**2 vCPU / 2 GiB 内存**（为操作系统、Docker、HTTPS 入口、迁移短时峰值与监控留出充分余量）。
- **适用机型**：任意能跑 Docker Compose 的 Linux x86_64 或 ARM64 机器——国内外轻量云 / VPS、Oracle Cloud 免费 ARM（Ampere）、树莓派 4/5（2G+）、以及群晖 / 飞牛 fnOS / 绿联等 NAS 均可。

以上不是并发保证，构建前端也可能需要比稳定运行更多的内存，可在开发机或 CI 构建后上传产物。

| 服务           | Compose 配置上限                             | 低负载实测采样                                                    | 额外说明                                                               |
| -------------- | -------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 应用容器 `ott` | 512 MiB、1 CPU，Node heap 上限 384 MiB       | 纯 Node：约 `64 MiB`；开启 Rust 混合网关（`v1.7.8`）：约 `95 MiB` | 原生扩展 `ott-native`、可选 `ott-balancer-bin` 与缓冲区均计入容器内存  |
| PostgreSQL 15  | 384 MiB，shared_buffers 64 MB，连接数最多 50 | 约 `30–51 MiB`                                                    | 数据卷随账号、永久房及索引增长；未单独设置 CPU 上限                    |
| Redis 7        | 容器 192 MiB，数据 maxmemory 128 MB          | 约 `7–15 MiB`                                                     | AOF 每秒刷盘、noeviction；达到数据限制会拒绝新写入，不能依靠自动淘汰   |
| 合计           | 内存上限 1,088 MiB（1.0625 GiB）             | 约 `120–170 MiB`                                                  | 不含宿主机、Docker、Caddy/Tunnel（各约 20–50 MiB）、迁移短时峰值及备份 |

开启 Rust 混合网关（`OTT_RUST_GATEWAY=true`）后，`ott` 容器内同时运行 Node 与 `ott-balancer-bin`
两个进程，仍共享 `512 MiB / 1 CPU / 128 pids` 的容器上限；`v1.7.8` 线上低负载实测合计约
`94.6 MiB`，上线前仍建议按实际并发观察内存与进程数余量。

如额外独立部署转码网关（[deploy/transcoder](../deploy/transcoder/README.md)）：仅用 `remux` 转封装约需
额外 `150–300 MiB` 内存与数 GB 磁盘缓存，主要受限于出口带宽；开启软件 `transcode`（x264）时每路
活跃并发需预留 `2–4 核 CPU` 与 `500 MiB–1.5 GiB` 内存（或启用硬件加速）。

采样机器为 4 核、约 3.64 GiB 可见内存，只观察三个应用容器的一次低负载快照。
`docker stats` 的 CPU 百分比按 Docker 口径，不应误解为整台多核主机的固定比例。
媒体通常由浏览器从原片源加载，应用带宽主要用于页面、控制消息和元信息探测；平台解析、ffprobe、
代理配置及外部服务可能改变 CPU/网络消耗，应按实际启用能力测量。
`run` 在源站支持时使用 Range 跳读；它没有固定下载字节上限，不能当作所有片源恒定只读几 KiB。
启动前 DNS 检查上限为约 5 秒；单次网络读取超时约 12 秒，探测子进程总上限 20 秒，
超时后终止子进程并清理资源。这些是分阶段预算，不是整个 HTTP 请求统一 20 秒。
HLS / DASH / 自定义 JSON 清单响应另有 2 MiB 大小与 5 秒主动取消边界；DASH 元数据解析有
深度 / 元素预算并分块让出事件循环。

默认每个服务的 Docker 日志为 10 MB × 3 文件，三个服务约 90 MB 的日志轮转预算；它不限制数据库、
Redis AOF、镜像、源码包或备份占用。按实际数据和保留周期规划磁盘与备份，不要把容器内存上限当成磁盘上限。

```sh
sudo docker stats --no-stream
sudo docker system df
df -h
```

结合 PostgreSQL/Redis 数据量、连接数、应用响应时间以及双客户端同步延迟评估容量。
容器上限是保护宿主机的配置，达到上限可能出现 OOM、数据库写入失败或卡顿；公开开放前需要按目标负载验收。
Cloudflare 的日请求/数据库免费额度与此处的服务器 CPU、内存费用是不同的成本模型，见
[Cloudflare 容量评估](cloudflare-quotas.zh-CN.md)。

## 可选：独立媒体转码 / 转封装网关

主站服务器通常带宽有限（如 3–5 Mbps），不适合中转或转码视频。如果希望把不提供转码的 Emby MKV /
HEVC / DTS 片源转为全浏览器（含 iOS Safari / Firefox）可播的 HLS，可在另一台大带宽服务器上部署
[deploy/transcoder](../deploy/transcoder/README.md) 中的独立网关，再由用户在 Emby 弹窗中手动填写自己的网关地址与访问密钥；主程序不内置任何转码地址，主站也不经手视频流量。

仓库同时包含 Rust 版转码网关 `crates/ott-transcoder`。`Publish Transcoder Image` 工作流在推送
`transcoder-v*` 标签或手动触发时，为 `linux/amd64` 与 `linux/arm64` 构建并发布
`ghcr.io/g1157/opentogethertube-cn-transcoder:<tag>`（手动触发默认 `preview`）。该镜像内置
`ott-transcoder` 与 `ffmpeg`，支持 `TRANSCODER_TOKEN`、`PUBLIC_BASE_URL`、`MAX_WORKERS`、
`MAX_SESSIONS`、`MAX_PROBES`、`CACHE_DIR` 等环境变量；部署发布镜像时无需配置主站转码地址。
若从源码自行构建，需在仓库根目录执行 `docker build -f deploy/transcoder/Dockerfile -t ott-transcoder .`
（构建上下文必须包含 `Cargo.toml` 与 `crates/`）。
