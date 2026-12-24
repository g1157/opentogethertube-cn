# 原生 App / TV / Cast 可行性评估（2026-12-24）

> **已归档（决策材料）**：本文只做路线评估，不包含任何 App 原型或业务代码改动。事实、政策与费用以 2026-12-24 查阅的源码和官方页面为准；商店政策、审核口径与费用会变化，正式立项前需再次核对。计划与背景见本地 `.local/functional-improvement-plan-2026-12-24.md`（未提交）。

## 0. 结论摘要

1. **短期继续投入 PWA**：现有 Web 应用、安装引导、分享卡片和移动端修复已能覆盖“加到主屏幕像 App 一样用”的主要场景，成本最低、更新最快，也不受应用商店审核与抽成约束。
2. **如果必须上架应用商店，先做 Android**：优先评估 **Trusted Web Activity（TWA）** 最小壳，复用现有站点与 Chrome 运行时；只有明确需要 iOS 商店分发时，再做 **Capacitor 最小 WebView 壳**，且必须补充真正有价值的原生能力，不能只提交一个“打包的网站”。
3. **不重写业务**：React Native / Flutter 重写会重复实现播放器、同步、聊天、弹幕、字幕、画质增强与主题等大量 Web 能力，成本高且没有对应收益；DRM 仍不在定位内。
4. **TV / Cast / AirPlay 单独立项**：tvOS 没有公开的 WebView，Android TV 的质量指南要求使用 `WebView` 而不是浏览器/TWA，Cast/AirPlay 又受 DRM 与片源能力限制；不能当作手机壳的自然延伸。
5. **上架前有两个明确缺口**：当前没有“删除账号”流程，而 Apple 5.1.1(v) 与 Google Play 对支持账号创建的应用有账号删除要求；另外需要决定 App 只连接官方实例，还是允许用户填写任意自托管服务器地址。

## 1. 当前实现与约束

| 方面       | 现状（源码依据）                                                                                                                                         | 对原生 App 的含义                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 前端       | Vue 3 + Pinia + Vuetify + Vite 8，SPA 路由；`client/src/` 为唯一客户端实现                                                                               | TWA / Capacitor 可复用构建产物；RN/Flutter 需重写整个 UI 与状态层                                                |
| 后端       | Express 4 + 原生 ws + Sequelize（PG/SQLite）+ Redis；服务端权威房间状态与同步                                                                            | 原生壳仍连接同一套服务端，不改变同步协议；需要处理安全存储、Cookie/Token 与深链                                  |
| 房间与同步 | 起播准备、缓冲门、漂移纠偏、聊天历史、禁言、房主转移、服务端搜房、队列容量与批量导入                                                                     | 这些能力已在 Web 端完整存在，原生壳不应复制业务逻辑                                                              |
| 媒体片源   | YouTube iframe、Vimeo、直链、HLS、DASH、Tubi、Reddit、Google Drive、PeerTube、Pluto、Invidious、Odysee、Bilibili；Emby 浏览器直连；自定义 JSON 清单      | YouTube 依赖嵌入网页上下文与 Referer；WebView/TWA 需逐平台实测；DRM 流媒体（Netflix/Disney+/Prime 等）不支持     |
| 语音       | WebRTC P2P mesh 音频；`getUserMedia` 采集，默认单房上限 6 人、可配置；无摄像头、无屏幕共享                                                               | 原生壳需麦克风权限说明与运行时授权；TWA 走 Chrome 权限模型；Capacitor 需桥接权限；锁屏/后台/来电中断仍需真机验证 |
| PWA        | `client/public/manifest.webmanifest`（`standalone`、192/512/可遮罩图标）；`sw.js` 只缓存带哈希的 `/assets/*`，页面/API/WS/媒体均走网络；安装引导与帮助页 | PWA 已是现有分发方案；Android TWA 可直接以该 PWA 为内容源                                                        |
| 通知       | Web Push（VAPID + Service Worker + `web-push`）；iOS 需 16.4+ 且从主屏幕启动                                                                             | 原生壳若接 APNs/FCM，需要新增订阅、发送与偏好同步，避免与 Web Push 重复推送                                      |
| 账号与治理 | 支持注册/登录、Discord OAuth、个人资料、举报与拉黑；**未找到删除账号端点/界面**                                                                          | 上架前必须补账号删除（含数据保留/删除说明）；Apple 4.7.1 还要求对用户生成内容提供过滤、举报、及时响应与拉黑能力  |
| 自托管     | 每套部署有独立域名、配置与数据；`base_url`、`hostname`、语音上限等由实例配置                                                                             | 一个上架 App 若连接任意自托管实例，审核、隐私、推送与内容治理都变复杂；需产品决定服务地址策略                    |

## 2. 候选路线对比

成本为**粗略量级**，用于排优先级，不是报价或工期承诺。

| 路线                                    | 现有代码复用                        | 可获得能力                                                                  | 成本量级                          | 主要风险 / 限制                                                                                                                                                             | 判断                                                        |
| --------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **PWA / 添加到主屏幕**                  | 100%                                | 独立窗口、离线壳、Web Share、Web Push（iOS 16.4+ 主屏幕）、现有全部房间功能 | 已投入，后续小                    | 商店不可发现；iOS 推送与后台音频/PiP 受限；部分系统权限与分享体验不如原生                                                                                                   | **短期首选**，继续补安装引导与真机修复                      |
| **Android TWA（Trusted Web Activity）** | 100%（直接打开现有 PWA）            | Play 商店分发、全屏 Chrome 运行时、随 Chrome 更新                           | 低（约 1–2 人周加审核）           | 仅 Android；需 Digital Asset Links（`/.well-known/assetlinks.json`）验证；宿主 App 不能直接访问网页 Cookie/localStorage；Play 新个人账号有测试门槛；TWA 不适用于 Android TV | **若必须上架，先做 Android TWA**                            |
| **Capacitor / Cordova WebView 壳**      | 高（打包现有 Web 构建，按需加插件） | iOS/Android 均可上架；可桥接原生分享、推送、深链、麦克风权限、后台音频/PiP  | 中高（约 4–8 人周起，含审核整改） | Apple 4.2 可能判定为“重新打包的网站”；4.7 对 HTML5/JS 内容有额外要求；2.5.6 要求使用 WebKit；插件维护、签名、CI、系统 WebView 版本与可访问性回归                            | **仅在 iOS 商店分发是硬需求时做最小壳**，并加入原生价值功能 |
| **React Native / Flutter 重写**         | 低（几乎全部重写）                  | 完全原生 UI 与系统集成                                                      | 很高（数月级）                    | 播放器/iframe、同步、弹幕、字幕、画质增强、主题、权限与桌面交互都要重做；仍不支持 DRM；与 Web 版双维护                                                                      | **不建议**                                                  |
| **桌面壳（Tauri / Electron）**          | 高                                  | 桌面独立窗口、系统集成、自动更新                                            | 低到中                            | 用户已可用 PWA 安装；Tauri 依赖系统 WebView 且需 Rust 工具链，Electron 体积大；桌面分发与签名另算                                                                           | 非首要；有明确桌面需求再评估 Tauri                          |
| **TV / Cast / AirPlay**                 | 低                                  | 大屏遥控器交互、投屏                                                        | 高（独立项目）                    | tvOS 无公开 WebView；Android TV 质量指南要求 TV 应用使用 `WebView` 而不是启动浏览器；Cast/AirPlay 受 DRM、媒体源与 YouTube iframe 限制                                      | **单独立项，不并入手机壳**                                  |

### 2.1 对 TWA 的补充

- TWA 由用户的 Chrome（Android 72+）渲染网页，内容与普通浏览器一致，只是全屏运行；浏览器独立更新，安装包体积小。
- 应用与站点需通过 Digital Asset Links 建立信任；如果站点有多域名或重定向，需为所有参与来源配置关联。
- 官方说明宿主 App 不能直接访问 TWA 中的 Cookie、`localStorage` 等 Web 状态；需要原生能力（如分享、通知、深链）时通常仍要配合 Intent/URL 与网页端协作。
- 新个人 Google Play 账号（2023-11-13 之后创建）需先进行封闭测试：至少 12 名测试者连续选择加入 14 天，再申请生产发布权限；Google 审核通常不超过 7 天，也可能更久。

### 2.2 对 Capacitor 的补充

- Capacitor 将现有 Web 构建同步到原生工程，通过插件访问原生 API；官方支持 Android、iOS 与 Web。
- 若壳只是加载远程 URL，审核时更容易被认定为 Web 包装；若打包静态资源，仍需遵守 2.5.2（不得下载改变功能的代码）、2.5.6（WebKit）与 4.2（超出重新打包网站）。
- 建议只在壳内实现能明确说明“为什么必须是 App”的能力：系统分享、推送、深链、麦克风权限与音频路由、后台音频/PiP（若平台允许）、离线壳；具体取舍需先做真机验证。
- 上架前必须补：账号删除、隐私政策与应用内入口、演示账号、内容举报/拉黑流程说明、年龄分级、iPad 适配、VoiceOver/TalkBack 走查。

## 3. 关键风险与政策核查

### 3.1 应用商店审核与费用

- **Apple App Store**：年费 99 美元；企业账号需 D-U-N-S 等主体资料。审核指南 4.2 要求 App 不只是重新打包的网站；4.7 允许 HTML5/JS 小程序/内容，但要求遵守隐私、内容过滤/举报/拉黑与年龄限制等规则；2.5.6 要求浏览网页的 App 使用 WebKit（欧盟/日本另有替代引擎 entitlement）；5.1.1(v) 要求支持账号创建的 App 在 App 内提供账号删除；2.1 要求提交前经过真机测试并提供演示账号。
- **Google Play**：一次性注册费 25 美元；新个人开发者账号需满足上述 12 人/14 天封闭测试；所有应用（含测试轨道，纯内部测试除外）都要填写 Data safety 表单并保持一致隐私政策；2026-08-31 起新应用与更新需以 Android 16（API 36）或更高为目标，现有应用需至少 API 35 才能对新用户可见（TV/XR 等有不同档位）。
- **TWA 特有**：Digital Asset Links 配置错误会导致地址栏/浏览器 UI 出现，无法获得全屏信任体验；Play 审核仍会检查应用内容与隐私合规。
- **内容治理**：本项目已有举报与拉黑能力，但商店可能要求更明确的社区规范、响应时限、封禁/申诉流程与联系人；需要在提交前准备可审核的说明与演示路径。

### 3.2 技术风险

| 风险             | 说明                                                                                                                                                 | 缓解                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 账号删除         | 当前无删除账号端点/界面，Apple 5.1.1(v) 与 Google Play 均有要求                                                                                      | 上架前实现删除账号（或匿名化保留必要数据）并写清保留周期；同步隐私政策                               |
| 自托管寻址       | 单 App 连接任意实例会引入配置、证书、推送与审核问题                                                                                                  | 产品先决定：只支持官方实例，或提供“服务器地址”设置并明确支持的实例范围                               |
| 麦克风/WebRTC    | WKWebView 与 Android WebView/Chrome 的权限提示、音频路由、切后台行为不同；来电/锁屏会中断采集                                                        | 真机矩阵测试；声明 `NSMicrophoneUsageDescription` 与 Android `RECORD_AUDIO`；保留现有不支持/失败提示 |
| 推送             | 原生壳接 APNs/FCM 需新后端通道与设备令牌管理，且与现有 VAPID Web Push 并存                                                                           | 先评估是否可继续使用 Web Push（iOS 16.4+ 主屏幕）；若必须原生推送，增加通道抽象、去重与偏好同步      |
| 后台音频 / PiP   | 浏览器与 WebView 对锁屏播放、画中画支持不一致；iOS 需要原生音频会话配置                                                                              | 先做目标平台验证，再决定是否值得为原生壳投入；不承诺未经验证的能力                                   |
| YouTube iframe   | 嵌入播放器需要网页上下文与 HTTP Referer；直接打开嵌入地址可能被拒绝（如 error 153）；WebView 的 Cookie/第三方存储与 ATS 也会影响登录、年龄限制与播放 | 在 TWA/Capacitor 真机测试 YouTube 播放、登录、全屏与广告；保留“打开外部浏览器”回退                   |
| 安全更新         | TWA 使用用户 Chrome（独立更新）；Capacitor 的 WKWebView 随 iOS 更新；Android WebView 也由系统更新                                                    | 设定最低系统版本与强制更新策略；避免长期支持过旧 OS；监控 WebView 兼容性                             |
| 签名与发布流水线 | iOS 证书/描述文件、Android keystore、Play App Signing、CI 密钥管理都是新增运维面                                                                     | 使用受控 CI 秘密存储与轮换；限制发布权限；保留可复现构建与回滚                                       |
| 可访问性与国际化 | Web 语义、键盘/读屏顺序、焦点管理、字幕与多语言在原生壳中需重新验证                                                                                  | VoiceOver/TalkBack 真机走查；保留中英文文案与 RTL 检查（若支持）                                     |
| 双维护           | 原生工程、插件版本、商店 SDK 要求与 Web 发布节奏不同                                                                                                 | 只在壳层做最小差异，业务逻辑继续留在 Web；建立壳的独立回归清单                                       |

## 4. 建议路线

1. **现在到下一阶段**：继续 PWA 主线。补齐安装引导、分享卡片、移动端真机修复与语音/推送验证；用安装量、分享转化与移动端留存判断是否需要商店分发。
2. **需要 Android 商店存在时**：做 TWA 最小壳，复用现有 PWA 与 Digital Asset Links；先在内部/封闭测试验证 Chrome 权限、WebRTC、推送、深链与 YouTube 嵌入，再走生产审核。
3. **需要 iOS 商店存在时**：做 Capacitor 最小壳，但先完成账号删除与原生价值功能验证（分享/推送/深链/音频路由/PiP 中选可验证项）；若无法通过 4.2/4.7 审核，不反复换皮提交，退回 PWA 或重新评估。
4. **不做的事**：不重写 React Native/Flutter；不做 DRM；不在没有 TV 交互设计的情况下直接套 WebView；不把 Cast/AirPlay 当作手机壳附赠功能。

## 5. 需要产品拍板的问题

1. 商店分发是否是明确目标？优先 Android 还是 iOS？主要面向哪些地区（Google Play 在部分地区的可用性、国内安卓渠道与 iOS 审核环境）？
2. 开发者账号由个人还是主体持有？是否接受 99 美元/年 + 25 美元注册费、审核周期、隐私政策、内容治理与客服责任？
3. App 只连接官方实例，还是允许用户填写自托管服务器地址？若是后者，如何界定支持范围、推送、隐私与内容治理？
4. 是否接受上架前补“删除账号”、演示账号与社区治理说明？这些工作的排期由谁承担？
5. 原生壳必须具备哪些“必须是 App”的能力（系统分享、推送、深链、后台音频/PiP、离线壳）？哪些可以接受 PWA 限制？
6. 最低支持的系统版本、更新策略（强制更新/最低版本提示）与安全更新责任人是谁？
7. TV / Cast 是否值得单独立项？若需要，先做 Android TV 还是先评估投屏协议？

## 6. 核查来源

以下官方页面在 2026-12-24 查阅；部分 Google 支持页在当前环境通过搜索索引摘要核对，正式提交前应以页面当前正文为准。

- Apple App Store Review Guidelines（4.2、4.7、2.1、2.5.1/2.5.2/2.5.6、5.1.1）：https://developer.apple.com/app-store/review/guidelines/
- Apple Developer Program 费用与包含内容：https://developer.apple.com/programs/whats-included/ 、https://developer.apple.com/help/account/membership/program-enrollment/
- Apple HIG — Web views（tvOS/watchOS 不支持）：https://developer.apple.com/design/human-interface-guidelines/web-views
- Apple WKWebView 文档：https://developer.apple.com/documentation/webkit/wkwebview
- Android Trusted Web Activities 概览：https://developer.android.com/develop/ui/views/layout/webapps/trusted-web-activities
- Android TV 应用质量指南：https://developer.android.com/develop/adaptive-apps/quality-guidelines/tv-app-quality
- Google Play Console 注册费：https://support.google.com/googleplay/android-developer/answer/6112435
- Google Play 新个人开发者账号测试要求：https://support.google.com/googleplay/android-developer/answer/14151465
- Google Play Target API level 要求：https://support.google.com/googleplay/android-developer/answer/11926878
- Google Play Data safety：https://support.google.com/googleplay/android-developer/answer/10787469
- Google Play User Data 政策：https://support.google.com/googleplay/android-developer/answer/10144311
- Capacitor 文档：https://capacitorjs.com/docs
- YouTube 嵌入视频与播放列表帮助：https://support.google.com/youtube/answer/171780
- YouTube 服务条款：https://www.youtube.com/t/terms
- WebKit — Web Push for Web Apps on iOS and iPadOS：https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- Tauri Updater 插件：https://tauri.app/plugin/updater/
- Electron 文档：https://www.electronjs.org/docs/latest
