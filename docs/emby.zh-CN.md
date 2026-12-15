# Emby 入口

房间的添加框里有一个 **Emby** 按钮：每位观众填写自己的 Emby 地址和账号，浏览器直接向 Emby
读媒体库、搜索并播放。OTT 主服务器不代理视频，也不保存 Emby 密码；它只收到最终加入队列的
播放地址、可选外挂字幕地址和展示用元数据（标题、时长、封面、分辨率、MIME）。

## 为什么是浏览器直连

家庭 Emby 通常在 NAT 或局域网里，服务器根本连不上；即使连得上，把整部电影经 OTT 服务器转发
也会把看片变成中继流量。因此这条路径刻意避开了主服务器的 `ffprobe`：

1. 浏览器用 `POST /Users/AuthenticateByName` 登录，拿到 `AccessToken` 和 `UserId`。
2. 浏览器用 `GET /Users/{UserId}/Views` 列出媒体库，用 `GET /Users/{UserId}/Items` 浏览或搜索
   `Movie,Series,Episode`（每页 60 条；点进剧集后按季/集排序）。
3. 选中片源后，浏览器用 `POST /Items/{Id}/PlaybackInfo` 取 `DirectStreamUrl`、`TranscodingUrl`
   与 `MediaStreams`，并按优先级选择播放方式：
    - **MP4 / WebM / OGG 直连**（全浏览器兼容）
    - **Emby 服务端 HLS / DASH 转码流**（如果该 Emby 开启了转码）
    - **未识别容器的直连尝试**（`.strm` 指针类片源：Emby 只给出 `stream.strm` 这种地址，
      `Container` 也是 `strm`，真实容器与编码未知。此时不再直接判死，而是把地址交给播放器
      尝试直连——`.strm` 指向 MP4/MKV 时浏览器能正常播放。界面标注「直连尝试」，说明这是猜测）
    - **MKV 浏览器直连兜底**（当第三方共享 Emby 关闭转码且只提供 MKV 时，桌面端与 Android 端
      Chrome / Edge 仍可直接拉流播放；Safari、Firefox 与 iOS WebKit 版 Chrome/Edge 会收到明确
      不支持提示）
    - **可选外挂转码网关（HLS）**：如果用户在前端自行填写了外部转码网关地址，可将 MKV / HEVC /
      DTS 等片源实时转封装或转码为全平台可播的 VOD HLS。

    浏览器无法解码的容器（`avi` / `flv` / `wmv` / `ts` / `iso` 等）仍然直接拒绝，避免把明确的
    提示换成一块黑屏。
4. 自动提取该片源公开地址上的 ASS / SSA / SRT / VTT 文本字幕（跳过 PGS / VobSub 图形字幕，
   中文界面优先预选中文字幕）；ASS 字幕由浏览器内 `JASSUB`（libass WASM）渲染并自带精简思源黑体
   兜底字库，解决手机与无中文字体设备显示方框的问题。
5. 浏览器把 `{service, id, subtitleUrl?, metadata}` 加入队列。主服务器只校验字段边界并保存，
   不中转视频流量。

`service` 由播放地址决定：`.m3u8` 用 `hls`，`.mpd` 用 `dash`，其余可播放容器（含直连 MKV）用 `direct`。

## 可选：用户自建外部 HLS 转码/转封装网关

对于关闭了服务端转码的共享 Emby，或希望 iPhone / iPad Safari、Firefox 与含 AC3 / DTS 音轨的
MKV 也能流畅一起看的用户，可在 Emby 弹窗工具栏点击 **「自建转码网关」** 填写自己的外部网关地址、
可选访问密钥与模式（`自动 / 极速转封装 / 全兼容转码`）：

-   主程序**不内置**任何第三方或个人转码地址，网关配置仅保存在用户浏览器 `localStorage`。
-   启用网关播放时，视频与字幕均由用户填写的网关服务器直出给房间成员，**不消耗 OTT 主服务器带宽**，
    且播放链接、字幕地址和封面元数据中都不会暴露 Emby 访问令牌。网关未成功代理字幕时不附带字幕，
    不会回退到带令牌的 Emby 字幕地址；网关模式也不共享带令牌的 Emby 封面（队列项暂无封面）。
-   多音轨片源（如日语原声 / 国语配音）可在 Emby 弹窗中选择音轨；选择非默认音轨会自动启用已配置的
    转码网关，创建会话时把音轨索引交给网关。
-   独立转码网关的部署方式、API 规范与反代说明见 [deploy/transcoder/README.md](../deploy/transcoder/README.md)。

## 凭据与隐私

-   密码只用于这一次登录，不写入任何存储，也不会发到 OTT 服务器。
-   Emby 服务器地址、用户名以及可选外部转码网关配置保存在浏览器 `localStorage`；Emby 访问令牌只在
    当前页面内存里。
-   **直连 Emby 加入队列的播放地址与字幕地址会包含本次 Emby 访问令牌**，房间成员都能看到并使用它。
    共享房间链接等于共享这个令牌；不再需要时，在 Emby 的「设备」里撤销该会话。（通过外部转码网关
    播放时，房间内只传播网关会话短链，不暴露 Emby 令牌。）
-   服务端会拒绝带用户名/密码的 URL、非 http(s) URL、超过 2048 字符的 URL 以及不受支持的 MIME
    （`video/x-matroska`、`application/x-mpegURL`、`application/vnd.apple.mpegurl` 等受支持类型除外）。

## 浏览器要求

-   当前页面必须能访问 Emby 地址（或用户填写的外部转码网关地址）。HTTPS 页面不能播放 HTTP 源
    （混合内容），HTTP 页面可以。
-   Emby 与外部转码网关均需允许跨域请求（`Access-Control-Allow-Origin`）。Emby 默认返回 CORS 头，
    自建反代若剥掉了 CORS 头会报网络错误。
-   未配置外部转码网关时：
    -   MP4 / M4V / WebM / OGG / MOV 可全浏览器直连；
    -   MKV 直连兜底仅兼容桌面端与 Android 端 Chrome / Edge；若默认音轨为 AC3 / EAC3 / DTS / TrueHD，
        界面会提前给出可能无声的兼容性提示；
    -   `.strm` 指针类片源会给「直连尝试」，能不能播取决于指针指向的真实文件与网络（Emby 只做
        302 跳转）；如果黑屏或无声，改用外部转码网关或换一个 MP4/WebM 片源。

## 已知限制

-   不支持 Emby 的收藏、继续观看、多版本手动切换；只取 PlaybackInfo 给出的主 MediaSource。
-   图形字幕（PGS / VobSub）无法在浏览器中直接渲染；局域网私有 IP 的 Emby 字幕链接不会附带为公网
    `subtitleUrl`。
-   Emby 4.9 的 `/Users/Me` 在部分服务器上会 500，所以只实现用户名 + 密码登录，不支持 API Key 登录。
-   队列保存的是当时拿到的播放地址；Emby 令牌过期或外部转码网关会话过期后，可在队列项的编辑界面
    修改视频链接（需要 `manage-queue.edit` 权限），保留队列位置、播放进度和已关联的共同书签；
    也可以重新从 Emby 选择后替换。
-   Cloudflare Edge 预览版使用同一份浏览器代码；它的 Durable Object 队列同样接受 `metadata` 与
    `video/x-matroska`，因此也可直连 Emby 或搭配外部转码网关使用。

## 排障

| 现象                           | 检查                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------ |
| 连接超时 / 网络错误            | 浏览器能否直接打开 `https://你的 Emby/System/Info/Public`；反代是否保留 CORS 头                  |
| 403                            | 站点防火墙或 Cloudflare 是否只放行浏览器 UA；换网络或关闭区域限制                                |
| 401                            | 用户名 / 密码；或检查外部转码网关的访问密钥是否与服务端 `TRANSCODER_TOKEN` 一致                  |
| 海报裂开                       | 混合内容（HTTPS 页面 + HTTP Emby）；或图片接口需要令牌                                           |
| 直连 MKV 无声或无画面          | 确认使用的是桌面 / Android Chrome / Edge，或改用外部转码网关转为 AAC / H.264 HLS                 |
| 「直连尝试」的 strm 片源黑屏   | 指针指向的链接失效、需要登录态或不是浏览器可解码的格式；换片源或改用外部转码网关                 |
| 走外部转码网关一直「准备视频」 | 对比源片原画码率与当前网络到网关的实测下载速度；高码率原画可改用「全兼容转码」或改善到网关的线路 |
