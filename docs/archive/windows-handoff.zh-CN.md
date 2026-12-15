# 共看分支的 Windows 开发与验收

> **已归档（历史快照）**：本文的数字、行号与结论只代表写作时的版本，当前实现请以 [文档索引](../README.md) 与代码为准。

截至 2026-12-15，`feat/shared-cinema` 的本机工作已到**预览十三**，未发布。先核对远端是否已包含本地提交。改动见[版本记录](../version-notes.zh-CN.md)，复测条件见[视频丢帧对照](windows-preview13.zh-CN.md)、[弹幕逐帧对照](windows-preview12.zh-CN.md)与[预览十一综合验收](windows-preview11.zh-CN.md)。以下命令在仓库根目录的 PowerShell 中运行。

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
git log --oneline --left-right HEAD...origin/feat/shared-cinema
```

`<` 是本地独有的提交，`>` 是远端独有的提交。只有远端领先且工作区可安全更新时才执行：

```powershell
git pull --ff-only origin feat/shared-cinema
git rev-parse HEAD origin/feat/shared-cinema
```

快进成功后两行哈希应一致。本地领先不是拉取失败；若两边都有提交，先核对差异，不要硬重置。

## 初始化本地环境

使用 Node.js 24 和仓库内的 Yarn 4.1.0。首次安装或切换系统后重新装依赖，已有配置不要覆盖。

```powershell
node -v
node .yarn/releases/yarn-4.1.0.cjs -v
node .yarn/releases/yarn-4.1.0.cjs install --immutable
if (!(Test-Path env/development.toml)) {
    Copy-Item env/example.toml env/development.toml
}
```

-   首次配置时为顶层 `api_key` 和 `session_secret` 分别设置至少 40、80 个字符的随机值。使用本机凭据，配置文件留在本地。
-   启动开发用 Redis，默认端口 6379。已有实例可复用。安装 Docker 后也可以用 `docker run -d --name ott-dev-redis -p 127.0.0.1:6379:6379 redis:7-alpine` 新建。
-   Git 不会带走本地 `AGENTS.md`、配置、未跟踪资料、SQLite 和 Redis 数据。若需要保留开发房间，先停写、备份再安全迁移。仅使用新开发库可直接初始化。浏览器最近房间、画质增强和字幕偏好也要在新设备上单独确认。

## 迁移并启动

先核对 `env/base.toml`、环境对应的 TOML 以及 `DB_MODE` / `DATABASE_URL` / `REDIS_URL` 等覆盖项。以下以本机 SQLite 为例；不要拿生产连接跑迁移或测试。`20261214120000-add-room-note-moment.js` 为 `RoomNotes` 增加可空的 `moment` 列。开发库和测试库各有一份迁移记录。

已有数据先停写并备份。下面用 Node 24 自带的 SQLite 备份接口，只读取已存在的源库，检查备份后再继续。全新环境可略过。

```powershell
@'
const fs = require('node:fs');
const { DatabaseSync, backup } = require('node:sqlite');
(async () => {
    const dir = 'backups/pre-migrate-' + Date.now();
    fs.mkdirSync(dir, { recursive: true });
    for (const file of ['development.sqlite', 'test.sqlite']) {
        const src = 'server/db/' + file;
        if (!fs.existsSync(src)) continue;
        const db = new DatabaseSync(src, { readOnly: true });
        const dest = dir + '/' + file;
        try { await backup(db, dest); } finally { db.close(); }
        const copy = new DatabaseSync(dest, { readOnly: true });
        const result = copy.prepare('PRAGMA integrity_check').get().integrity_check;
        copy.close();
        if (result !== 'ok') throw Error(dest + ': ' + result);
        console.log(dest, result);
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
'@ | node
if ($LASTEXITCODE) { throw 'SQLite backup failed' }
```

备份留在未跟踪的 `backups/`，含房间数据，不要提交。需要恢复时停掉使用该库的所有进程，先另存现库及可能存在的 `-wal` / `-shm`，再用与代码版本匹配的完整备份还原到干净路径，不要混用旧 WAL。回退会丢失备份后的写入；不要为回退客户端直接撤销数据库列。

```powershell
$env:NODE_ENV = "development"
node .yarn/releases/yarn-4.1.0.cjs db:migrate
if ($LASTEXITCODE) { throw 'Development migration failed' }
node .yarn/releases/yarn-4.1.0.cjs dev-windows
```

`dev-windows` 与 `dev` 共用 Yarn 脚本，不用在 Yarn 命令里写 `SET NODE_ENV=...`。默认访问 `http://localhost:8080`，Vite 将 `/api` 和 WebSocket 转给 `http://localhost:3000`。若端口已占用，先核对进程，不要直接结束它。下面是**替代**启动方式：用两个新窗口分开看日志，并让 API 只监听本机。

```powershell
# 窗口一
$env:NODE_ENV = "development"
$env:OTT_BIND_HOST = "127.0.0.1"
$env:PORT = "3211"
node .yarn/releases/yarn-4.1.0.cjs workspace ott-server debug
```

```powershell
# 窗口二
$env:NODE_ENV = "development"
$env:DEV_API_TARGET = "http://127.0.0.1:3211"
node .yarn/releases/yarn-4.1.0.cjs workspace ott-client serve --host 127.0.0.1 --port 8211 --strictPort
```

此时访问 `http://127.0.0.1:8211`。`OTT_BIND_HOST` 是监听地址，不是对外域名 `OTT_HOSTNAME`；`DEV_API_TARGET` 只给 Vite 开发代理用。换端口不会隔离数据库或 Redis。浏览器的本地记录也按来源（含端口）隔离。

## 自动检查

另开窗口，先确认 `server/db/test.sqlite` 是可用于测试的库。资源紧张时限制 Vitest 并发。`lint-ci` 只检查；`lint` 会批量改写文件。

```powershell
node .yarn/releases/yarn-4.1.0.cjs build
if ($LASTEXITCODE) { throw 'Build failed' }
node .yarn/releases/yarn-4.1.0.cjs lint-ci
if ($LASTEXITCODE) { throw 'Lint failed' }
$env:NODE_ENV = "test"
$env:VITEST_MAX_WORKERS = "3"
node .yarn/releases/yarn-4.1.0.cjs db:migrate
if ($LASTEXITCODE) { throw 'Test migration failed' }
node .yarn/releases/yarn-4.1.0.cjs test
```

## 验收重点

1. 在 Chrome 和 Firefox 里打开同一个永久房。记下共同进度、约下次、刷新并核对两端，再试退出重进。
2. 用容易卡顿的 MP4、HLS 和 DASH 片段，固定清晰度与窗口大小，分别关闭和开启增强。记录显卡、实际模型、输出尺寸、媒体丢帧、累计等待与房间偏差。对照[缓冲复测](../playback-sync.zh-CN.md)和[增强测量](../video-enhancement.zh-CN.md)时注意设备差异。
3. 暂停后拖动，切换 WebVTT、普通 ASS 和含定位的 ASS。检查对白是否跟上、缓冲是否保留，复杂字幕应维持原排版。
4. 在手机横屏与全屏下打开字幕、详情和设置，确认进度条可点，转回竖屏后仍可操作。桌面缩放窗口只能预查布局。
5. 便签输入一半时切聊天、切回、缩窄窗口；发送后只在收到对应广播时清空。另开标签页移除最近房间，确认「我的房间」同步隐藏摘要，普通新便签不会恢复被移除的入口。
6. 视频流畅而滚动弹幕抽动时，先区分页面掉帧、弹幕位移不匀和房间跳转。固定窗口与弹幕速度，按[逐帧对照](windows-preview12.zh-CN.md)核对同一条弹幕，另测暂停、跳转、缓冲恢复和倍速。只看视频丢帧数或画布重绘次数可能漏掉重复位置。
7. 开弹幕后视频也不干净时，按[覆盖层对照](windows-preview13.zh-CN.md)交替开关弹幕，记录同一片段的页面帧率、实测帧率、丢帧增量、等待和缩放比例。再测固定弹幕、密集滚动、上下混排及缩放时的边缘和残影。浏览器截图不能验证显示器扫描时的撕裂。
