# 共看分支的 Windows 开发与验收

截至 2026-12-15，十轮预览在 `feat/shared-cinema`。改动与本地测量见[版本记录](version-notes.zh-CN.md)。以下命令从 PowerShell 运行。

## 取回分支

新目录可直接克隆。

```powershell
git clone --branch feat/shared-cinema https://github.com/g1157/opentogethertube-cn.git
Set-Location opentogethertube-cn
```

已有仓库先用 `git status -sb` 检查并保留本地工作，再执行以下命令。首次切换时若有多个同名远端分支，用 `git switch --track origin/feat/shared-cinema` 明确来源。

```powershell
git fetch origin
git switch feat/shared-cinema
git pull --ff-only origin feat/shared-cinema
git rev-parse HEAD origin/feat/shared-cinema
```

两行哈希应一致。分支已分叉时先核对本地提交，保留本机改动。

## 初始化本地环境

使用 Node.js 24 和仓库内的 Yarn 4.1.0，在 Windows 上重新安装依赖。保留已有开发配置。

```powershell
node .yarn/releases/yarn-4.1.0.cjs install --immutable
if (!(Test-Path env/development.toml)) {
    Copy-Item env/example.toml env/development.toml
}
```

-   首次配置时为顶层 `api_key` 和 `session_secret` 分别设置至少 40、80 个字符的随机值。使用本机凭据，配置文件留在本地。
-   启动开发用 Redis，默认端口 6379。已有实例可复用。安装 Docker 后也可以用 `docker run -d --name ott-dev-redis -p 127.0.0.1:6379:6379 redis:7-alpine` 新建。
-   Git 不会带走本地 `AGENTS.md`、配置、未跟踪资料、SQLite 和 Redis 数据。若需要保留开发房间，先停写、备份再安全迁移。仅使用新开发库可直接初始化。浏览器最近房间、画质增强和字幕偏好也要在新设备上单独确认。

## 迁移并启动

确认连接的是本地开发库。第二轮的 `20261214120000-add-room-note-moment.js` 会为 `RoomNotes` 增加可空的 `moment` 列。默认 SQLite 文件在 `server/db/development.sqlite`，已有库先备份。

```powershell
$env:NODE_ENV = "development"
node .yarn/releases/yarn-4.1.0.cjs db:migrate
```

迁移成功后，从仓库根目录在两个 PowerShell 窗口分别运行后端和前端。这样能分开查看 API 和播放器日志。

```powershell
# 窗口一
$env:NODE_ENV = "development"
node .yarn/releases/yarn-4.1.0.cjs workspace ott-server debug
```

```powershell
# 窗口二
$env:NODE_ENV = "development"
node .yarn/releases/yarn-4.1.0.cjs workspace ott-client serve
```

打开 `http://localhost:8080`。前端把 API 和 WebSocket 代理到 3000 端口。

## 验收重点

1. 在 Chrome 和 Firefox 里打开同一个永久房。记下共同进度、约下次、刷新并核对两端，再试退出重进。
2. 用容易卡顿的 MP4、HLS 和 DASH 片段，固定清晰度与窗口大小，分别关闭和开启增强。记录显卡、实际模型、输出尺寸、媒体丢帧、累计等待与房间偏差。对照[缓冲复测](playback-sync.zh-CN.md)和[增强测量](video-enhancement.zh-CN.md)时注意设备差异。
3. 暂停后拖动，切换 WebVTT、普通 ASS 和含定位的 ASS。检查对白是否跟上、缓冲是否保留，复杂字幕应维持原排版。
4. 在手机横屏与全屏下打开字幕、详情和设置，确认进度条可点，转回竖屏后仍可操作。桌面缩放窗口只能预查布局。
