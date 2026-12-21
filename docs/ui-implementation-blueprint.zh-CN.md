# UI 落地代码蓝图（Quiet Cinema 2.0 + 缺陷修复 + 精选小组件）

本文档是 [UI 设计升级与五端操作审查](ui-design-and-client-audit.zh-CN.md) 的**代码级落地手册**，专为直接交接给其他开发者或 AI 工程师执行而编写。所有代码均已对齐当前仓库真实接口、Pinia Store、Vuetify 3 组件用法、`@mdi/js` 图标及 CSS 变量体系，可直接按阶段落地。

---

## 0. 接手前必读约束（避免踩坑）

1. **代码风格与门禁**
    - 缩进使用 **Tab**、双引号、分号、行宽 100、纯类型导入使用 `import type`。
    - 新建/修改 Vue 组件一律使用 `<script lang="ts" setup>`，不要回退到 Options API。
    - **i18n 对称门禁**：仓库存在自动化测试 [i18n-keys.spec.ts](../client/tests/unit/i18n-keys.spec.ts)，任何新增词条必须**同时**写入 [zh-CN.ts](../client/src/locales/zh-CN.ts) 与 [en.ts](../client/src/locales/en.ts) 且键结构 1:1 一致。
    - **11 主题对比度门禁**：切勿硬编码仅适用于黑底的纯白/纯黑文字颜色，所有新增组件必须使用语义变量（`--foreground`、`--muted-foreground`、`--card`、`--popover`、`--primary`、`--line`、`--line-strong`），确保 `yarn workspace ott-client run check:contrast` 全绿。
    - **低负载验证顺序**（PowerShell 语法）：

        ```powershell
        # 1. 静态检查（Biome + Prettier + 主题对比度 + TS + ESLint）
        yarn lint-ci
        # 2. 低并发前端定向测试（勿跑全核 --coverage）
        $env:NODE_ENV="test"; yarn workspace ott-client exec vitest run --maxWorkers=2 tests/unit/i18n-keys.spec.ts tests/unit/RoomInteraction.component.spec.ts
        # 3. 前端构建与 CSS 体积预算校验
        yarn workspace ott-client run build
        ```

---

## 1. 阶段 A：11 项实机缺陷精确代码补丁（`BUG-01` ~ `BUG-11`）

### 1.1 `BUG-01`：`GET` 请求携带 Bearer Token + 登录/注册写入顺序修复

**文件 1**：[client/src/common-http.ts](../client/src/common-http.ts#L10-L24)

把 Bearer 注入从 `transformRequest` 迁移到 `API.interceptors.request.use`，确保 `GET` / `HEAD` / `DELETE` 在非 HTTPS / 局域网 IP 场景下同样携带令牌：

```ts
export const API = axios.create({
	baseURL,
	headers: {
		"Content-Type": "application/json",
	},
});

API.interceptors.request.use(config => {
	const token = getAuthToken();
	if (token && !config.headers?.Authorization) {
		config.headers.set("Authorization", `Bearer ${token}`);
	}
	return config;
});
```

> 注意：保留响应拦截器中 `config._ottRetried` 的 401 自动刷新重试逻辑，并删除旧代码里的 `config.transformRequest = [data => data]` 副作用或仅在已有序列化 body 时保留。

**文件 2**：[client/src/components/LogInForm.vue](../client/src/components/LogInForm.vue#L375-L382)（登录分支）与 `#L431-L437`（注册分支）

先落盘新 Token，再更新 `appStore.user`，防止 [inbox.ts](../client/src/stores/inbox.ts#L183-L219) 的 `{ flush: "sync" }` 监听器用旧 Token 抢跑发 `GET /api/notifications?limit=20`：

```ts
if (resp.data.success) {
	// 必须先写入旋转后的新 Token，再触发 appStore.login，避免 sync watcher 用旧凭证请求通知接口。
	if (resp.data.token) {
		usersStore.setAuthToken(resp.data.token);
	}
	appStore.login(resp.data.user);
	connection.reauthenticate();
	void syncPushSubscriptionOnLogin();
	emit("shouldClose");
	emailOrUsername.value = "";
	password.value = "";
}
```

---

### 1.2 `BUG-02`：播放失败告警与“开始播放 / 加入播放”浮层互斥

**文件 1**：[client/src/components/players/OmniPlayer.vue](../client/src/components/players/OmniPlayer.vue)

当 `showPlaybackError` 变化时向父级同步（或在 `defineExpose` 中暴露只读计算属性，同时 `emit("playback-error-change", val)`）：

```ts
// 在 emit 定义中新增：
// "playback-error-change": [active: boolean];
watch(
	showPlaybackError,
	active => {
		emit("playback-error-change", active);
	},
	{ immediate: true },
);
```

**文件 2**：[client/src/views/Room.vue](../client/src/views/Room.vue#L130-L170)

在 `Room.vue` 维护 `const playerHasError = ref(false);`，监听 `@playback-error-change="playerHasError = $event"`，并在计算 `showStartRoundPrompt` 和 `shouldJoinPlayback` 时加入互斥条件：

```ts
const showStartRoundPrompt = computed(
	() => !playerHasError.value && /* 原有等待首帧确认判断 */,
);

const shouldJoinPlayback = computed(
	() => !playerHasError.value && /* 原有需要本地点击解锁判断 */,
);
```

> 优先级约定：同一时刻播放器内蒙层严格遵循 **报错提示 > 需手势解锁 > 等待首帧确认 > 加载中**，绝不同时渲染两层文字。

---

### 1.3 `BUG-03`：登录 / 注册弹窗单列精致布局（消除左半边塌陷与重复标题）

**文件 1**：[client/src/App.vue](../client/src/App.vue#L220-L232)

将登录弹窗桌面最大宽度从 `600` 收敛为更适合单列表单的 `440`：

```vue
<v-dialog
	v-model="showLogin"
	:fullscreen="$vuetify.display.xs"
	:max-width="$vuetify.display.xs ? undefined : 440"
	scrollable
	:aria-label="$t('nav.login')"
>
```

**文件 2**：[client/src/components/LogInForm.vue](../client/src/components/LogInForm.vue#L20-L118)

移除会触发 12 列换行的 `<v-row>` + `md="5"` / `md="7"` + 重复 `<v-card-title>`，改为单列流式表单：

```vue
<v-window-item>
	<v-card flat class="auth-card">
		<v-form
			ref="loginForm"
			v-model="loginValid"
			validate-on="blur lazy"
			@submit.prevent="login"
		>
			<v-card-text class="auth-body">
				<template v-if="discordEnabled">
					<v-btn
						size="large"
						block
						color="#4752C4"
						class="discord-login-btn"
						@click="goLoginDiscord"
					>
						{{ $t("login-form.login-discord") }}
					</v-btn>
					<div class="auth-divider" role="separator">
						<span>{{ $t("common.or") }}</span>
					</div>
				</template>

				<v-text-field
					v-model="emailOrUsername"
					:loading="isLoading"
					:label="$t('login-form.email-or-username')"
					variant="outlined"
					density="comfortable"
					autocomplete="username"
					required
					:rules="loginUserRules"
					data-cy="login-user"
				/>
				<v-text-field
					v-model="password"
					:loading="isLoading"
					:label="$t('login-form.password')"
					:type="showLoginPassword ? 'text' : 'password'"
					variant="outlined"
					density="comfortable"
					autocomplete="current-password"
					required
					:rules="loginPasswordRules"
					data-cy="login-password"
				>
					<template #append-inner>
						<v-btn
							type="button"
							:icon="showLoginPassword ? mdiEyeOffOutline : mdiEyeOutline"
							variant="text"
							size="small"
							:aria-label="
								$t(showLoginPassword ? 'room-password.hide' : 'room-password.show')
							"
							:aria-pressed="showLoginPassword"
							data-cy="login-password-toggle"
							@click="showLoginPassword = !showLoginPassword"
						/>
					</template>
				</v-text-field>

				<div class="auth-aux-row">
					<ForgotPassword @password-reset="$emit('shouldClose')" />
				</div>

				<v-alert
					v-if="logInFailureMessage"
					type="error"
					variant="tonal"
					density="compact"
					role="alert"
				>
					{{ logInFailureMessage }}
				</v-alert>
			</v-card-text>

			<v-card-actions class="auth-actions">
				<v-btn
					type="submit"
					color="primary"
					variant="flat"
					size="large"
					block
					:loading="isLoading"
					:disabled="!loginValid"
					data-cy="login-button"
				>
					{{ $t("login-form.login") }}
				</v-btn>
			</v-card-actions>
		</v-form>
	</v-card>
</v-window-item>
```

配套样式（`LogInForm.vue` `<style lang="scss" scoped>`）：

```scss
.auth-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 20px 24px 12px;
}

.auth-divider {
	display: flex;
	align-items: center;
	gap: 12px;
	margin: 4px 0;
	color: var(--muted-foreground);
	font-size: 0.78rem;

	&::before,
	&::after {
		content: "";
		flex: 1 1 auto;
		height: 1px;
		background: var(--line);
	}
}

.auth-aux-row {
	display: flex;
	justify-content: flex-end;
	margin-top: -6px;
}

.auth-actions {
	padding: 8px 24px 20px;
}
```

> 可选后端同步：若 `/api/status` 返回 `discordEnabled: boolean`，前端据此控制 `discordEnabled`；若暂不改后端，可先默认 `true` 但保持单列满宽，视觉已完全端正。注册 Tab 同步采用同一套 `.auth-body` / `.auth-actions`。

---

### 1.4 `BUG-04`：偏好设置下拉框高度异常拉伸

**文件**：[client/src/components/ClientSettingsDialog.vue](../client/src/components/ClientSettingsDialog.vue#L578-L590)

```scss
.prefs-panel {
	display: flex;
	flex-direction: column;
	gap: 18px;
	min-width: 0;
	min-height: 0;
	padding: 18px 20px;
	overflow-y: auto;
	overscroll-behavior: contain;

	> * {
		// Vuetify 3 的 .v-input 默认 flex: 1 1 auto，必须显式禁止 flex-grow。
		flex: 0 0 auto;
	}
}
```

---

### 1.5 `BUG-05`：浏览房间页搜索框图标压字

**文件**：[client/src/views/RoomList.vue](../client/src/views/RoomList.vue#L339-L355)

确保 `.room-controls .room-search-field input` 位于通用 `.room-controls input` 之后且特异性更高：

```scss
.room-controls input,
.room-controls select {
	width: 100%;
	min-height: 2.75rem;
	border: 1px solid var(--line-strong);
	border-radius: 0.5rem;
	padding: 0.6rem 0.75rem;
	background: var(--card);
	color: var(--foreground);
}

.room-controls .room-search-field input {
	padding-left: 2.5rem;
}
```

---

### 1.6 `BUG-06`：弹幕设置面板底部行裁断

**文件**：[client/src/components/controls/DanmakuSettingsPanel.vue](../client/src/components/controls/DanmakuSettingsPanel.vue#L254-L261)

```scss
.danmaku-panel {
	display: flex;
	flex-direction: column;
	gap: 0;
	padding: 8px 12px 10px;
	font-size: 0.85rem;

	.danmaku-page {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-height: 304px;
		max-height: min(392px, 64vh);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
}
```

---

### 1.7 `BUG-07` & `T1-3`：低干扰电影感微通知（Minimal Cinema Toast）

**文件 1**：[client/src/components/Notifier.vue](../client/src/components/Notifier.vue#L1-L95)

核心改动：

1. 观影态下收紧桌面上限为 `2` 条、手机横屏上限为 `1` 条；手机竖屏聊天抽屉开启（`document.documentElement.classList.contains("ott-portrait-chat-lock")` 或由 `miscStore` 同步布尔值）时自动将通知锚定至顶部安全区，绝不盖住输入框。
2. 将 `<v-btn block color="primary">` 替换为紧凑低调的胶囊文字按钮 `.toast-close-all`。

```vue
<template>
	<Teleport :to="teleportTarget" :disabled="teleportTarget === null">
		<transition-group
			appear
			name="toast-list"
			tag="div"
			class="toast-list"
			:class="{
				'toast-list--fullscreen': teleportTarget !== null,
				'toast-list--expanded': expanded,
				'toast-list--watching': isWatching,
				'toast-list--top-safe': avoidBottomComposer,
			}"
		>
			<div v-if="visibleToasts.length > 1" key="controls" class="toast-stack-bar">
				<button
					v-if="!expanded && hiddenCount > 0"
					type="button"
					class="toast-chip-btn"
					data-cy="toast-more-toggle"
					:aria-label="$t('common.show-notices', { count: hiddenCount })"
					@click="expanded = true"
				>
					{{ $t("common.more-notices", { count: hiddenCount }) }}
					<v-icon :icon="mdiChevronUp" :size="14" aria-hidden="true" />
				</button>
				<button
					v-else-if="expanded"
					type="button"
					class="toast-chip-btn"
					data-cy="toast-collapse"
					:aria-label="$t('common.collapse-notices')"
					@click="expanded = false"
				>
					{{ $t("common.collapse-notices") }}
					<v-icon :icon="mdiChevronDown" :size="14" aria-hidden="true" />
				</button>
				<button
					type="button"
					class="toast-chip-btn toast-close-all"
					data-cy="toast-close-all"
					@click="closeAll"
				>
					{{ $t("common.close-all") }}
				</button>
			</div>

			<div v-for="(t, index) in visibleToasts" :key="t.id" class="toast-item">
				<ToastNotification :toast="t" :number="index" :persistent="expanded" />
			</div>
		</transition-group>
	</Teleport>
</template>
```

配套样式（`Notifier.vue` `<style lang="scss" scoped>`）：

```scss
.toast-list {
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 6px;
	position: fixed;
	right: max(12px, env(safe-area-inset-right));
	bottom: max(12px, env(safe-area-inset-bottom));
	max-width: min(360px, calc(100vw - 24px));
	pointer-events: none;
	z-index: 1200;

	.toast,
	button {
		pointer-events: auto;
	}
}

.toast-stack-bar {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

.toast-chip-btn {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-height: 28px;
	padding: 4px 10px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--r-pill);
	background: var(--glass-bg, color-mix(in srgb, var(--popover) 88%, transparent));
	backdrop-filter: var(--glass-blur, blur(12px));
	color: var(--muted-foreground);
	font: inherit;
	font-size: 0.74rem;
	cursor: pointer;
	transition:
		color 150ms ease,
		border-color 150ms ease;

	&:hover,
	&:focus-visible {
		color: var(--foreground);
		border-color: var(--primary);
	}
}

.toast-list--top-safe {
	top: max(56px, calc(8px + env(safe-area-inset-top)));
	bottom: auto;
}

// 手机横屏观影：严格收敛为右上角单条微胶囊，不遮挡 1/4 画面。
@media (orientation: landscape) and (max-height: 540px) {
	.toast-list--watching:not(.toast-list--fullscreen) {
		top: max(56px, calc(6px + env(safe-area-inset-top)));
		bottom: auto;
		right: max(8px, env(safe-area-inset-right));
		max-width: min(300px, 42vw);
	}
}

@media (pointer: coarse) {
	.toast-chip-btn {
		min-height: 40px;
		padding: 6px 12px;
	}
}
```

> 同类事件合并建议（`client/src/stores/toast.ts`）：在 `addToast` 中，若新消息为非错误普通社交通知且存在 3 秒内的同类型旧通知（例如连续添加多部影片），可直接替换其 `content` 并重置计时器，避免刷屏堆叠。

**文件 2**：[client/src/components/ToastNotification.vue](../client/src/components/ToastNotification.vue)

将普通中性通知表面改为 Cinema Glass 胶囊（保留成功/错误/警告的左侧语义色条或柔和 tonal 底色，避免刺眼纯色大砖块），并确保触控端操作按钮热区 `≥ 40px`：

```scss
.toast {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
	max-width: 100%;
	padding: 8px 10px 8px 12px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--glass-radius, 12px);
	background: var(--glass-bg, color-mix(in srgb, var(--popover) 92%, transparent));
	backdrop-filter: var(--glass-blur, blur(14px));
	box-shadow: var(--glass-shadow);
	color: var(--popover-foreground, var(--foreground));
	font-size: 0.84rem;
}

@media (pointer: coarse) {
	.toast-actions :deep(.v-btn) {
		min-width: 40px;
		min-height: 40px;
	}
}
```

---

### 1.8 `BUG-08`：聊天表情面板 Cinema Glass 框体与锚点修复

**文件 1**：[client/src/components/Chat.vue](../client/src/components/Chat.vue#L101-L109)

```vue
<v-menu
	v-if="emojiMenuAvailable"
	location="top start"
	:offset="8"
	:close-on-content-click="false"
	:attach="emojiMenuAttach"
	content-class="cinema-glass-menu"
>
```

**文件 2**：[client/src/components/ChatEmojiPanel.vue](../client/src/components/ChatEmojiPanel.vue#L40-L50)

```scss
.emoji-panel {
	display: flex;
	flex-direction: column;
	gap: 10px;
	width: min(320px, calc(100vw - 24px));
	max-height: min(320px, 50vh);
	overflow-y: auto;
	overscroll-behavior: contain;
	padding: 12px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--glass-radius, 12px);
	background: var(--glass-bg, var(--popover));
	backdrop-filter: var(--glass-blur, blur(14px));
	box-shadow: var(--glass-shadow);
}
```

---

### 1.9 `BUG-09`：修改邮箱弹窗取消打开即标红

**文件**：[client/src/components/AccountEmailDialog.vue](../client/src/components/AccountEmailDialog.vue#L11-L40)

1. 给 `<v-form>` 与密码 `<v-text-field>` 增加 `validate-on="blur lazy"`。
2. 在监听 `props.modelValue` 打开弹窗的 `watch` 中补充：

```ts
watch(
	() => props.modelValue,
	async open => {
		if (!open) {
			return;
		}
		email.value = props.currentEmail ?? "";
		currentPassword.value = "";
		showCurrentPassword.value = false;
		await nextTick();
		emailForm.value?.resetValidation();
	},
);
```

---

### 1.10 `BUG-10`：移动端抽屉链接层级修正 & 已登录 `390px` 顶栏紧凑头像

**文件 1**：[client/src/App.vue](../client/src/App.vue)（`<style lang="scss" scoped>` 或 `.nav-drawer` 样式）

重置抽屉内路由链接继承的全局 `a { color: var(--signal) }`，让主导航项默认使用正文色、仅当前激活项高亮：

```scss
.nav-drawer {
	:deep(.v-list-item) {
		color: var(--foreground);
	}

	:deep(.v-list-item--active) {
		color: var(--primary);
	}
}
```

**文件 2**：[client/src/components/navbar/NavUser.vue](../client/src/components/navbar/NavUser.vue#L1-L73)

已登录用户在 `max-width: 520px` 窄屏顶栏展示圆形 [UserAvatar.vue](../client/src/components/UserAvatar.vue)（`size="sm"`），桌面端展示头像 + 用户名，彻底消除 `OpenTogether...` 与 `audit_g...` 双截断：

```vue
<template #activator="{ props }">
	<v-btn
		class="nav-user"
		variant="text"
		v-bind="props"
		:key="appStore.user.username"
		:aria-label="appStore.user.username"
		data-cy="user-logged-in"
	>
		<UserAvatar :name="appStore.user.username" size="sm" class="nav-user-avatar" />
		<span class="nav-user-name">{{ appStore.user.username }}</span>
	</v-btn>
</template>
```

```scss
.nav-user {
	max-width: 176px;
	min-height: 40px;
	padding-inline: 8px;
}

.nav-user :deep(.v-btn__content) {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.nav-user-name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

@media (max-width: 520px) {
	.nav-user {
		min-width: 40px;
		padding-inline: 6px;
	}

	.nav-user-name {
		display: none;
	}
}
```

---

### 1.11 `BUG-11`：触控端核心热区统一 `≥ 40px`

在以下组件的 `<style scoped>` 中补充 `@media (pointer: coarse)` 规则：

1. [RoomVoiceBar.vue](../client/src/components/RoomVoiceBar.vue)：

    ```scss
    @media (pointer: coarse) {
    	.voice-bar :deep(.v-btn) {
    		min-width: 40px;
    		min-height: 40px;
    	}
    }
    ```
2. [TimestampDisplay.vue](../client/src/components/controls/TimestampDisplay.vue)（可点击跳转时间戳）：

    ```scss
    @media (pointer: coarse) {
    	.editable {
    		display: inline-flex;
    		align-items: center;
    		min-height: 40px;
    		padding-inline: 6px;
    	}
    }
    ```
3. [Room.vue](../client/src/views/Room.vue)（播放标题栏铅笔编辑按钮、横屏右下角展开聊天按钮）与 [App.vue](../client/src/App.vue)（`.nav-brand` 增加 `min-height: 40px; display: inline-flex; align-items: center;`）。

---

## 2. 阶段 B：Quiet Cinema 2.0 整体风格系统代码

### 2.1 全局 Token、Cinema Glass 浮层、观影态自动减噪与熄灯模式 CSS

追加至 [client/src/styles/cinema.scss](../client/src/styles/cinema.scss)：

```scss
:root {
	/* Cinema Glass 统一浮层规范 */
	--glass-bg: color-mix(in srgb, var(--popover) 90%, transparent);
	--glass-border: var(--line-strong);
	--glass-radius: 12px;
	--glass-shadow: 0 18px 48px rgb(0 0 0 / 0.45),
	inset 0 1px 0 rgb(255 255 255 / 0.06);
	--glass-blur: blur(14px);
}

/* 浅色主题柔化投影，避免脏灰阴影 */
:root[data-theme="light"],
:root[data-theme="strawberry"],
:root[data-theme="mint"] {
	--glass-bg: color-mix(in srgb, var(--popover) 94%, transparent);
	--glass-shadow: 0 14px 36px rgb(0 0 0 / 0.14),
	inset 0 1px 0 rgb(255 255 255 / 0.85);
}

@supports not (backdrop-filter: blur(1px)) {
	:root {
		--glass-bg: var(--popover);
		--glass-blur: none;
	}
}

/* 观影态自动轻降噪：开播后周围细框退后半档，银幕成为唯一主角 */
.room.is-watching:not(.fullscreen) {
	.room-header .v-btn:not(.header-invite-btn),
	.under-video-tabs,
	.room-sidebar {
		--line: color-mix(in srgb, var(--border) 62%, transparent);
	}
}

/* T1-2 熄灯模式：柔和压暗非银幕 UI，鼠标悬停或键盘聚焦瞬间唤醒 */
.ott-app.is-cinema-dimmed {
	.ott-app-bar,
	.room-header,
	.under-video-grid,
	.room-footer {
		opacity: 0.22;
		transition: opacity 260ms var(--ease-cinema);
	}

	.ott-app-bar:hover,
	.ott-app-bar:focus-within,
	.room-header:hover,
	.room-header:focus-within,
	.under-video-grid:hover,
	.under-video-grid:focus-within {
		opacity: 1;
	}

	/* 聊天区保持轻度可读但不刺眼 */
	.room-sidebar {
		opacity: 0.52;
		transition: opacity 260ms var(--ease-cinema);

		&:hover,
		&:focus-within {
			opacity: 1;
		}
	}
}

@media (prefers-reduced-motion: reduce) {
	.ott-app.is-cinema-dimmed * {
		transition: none !important;
	}
}
```

---

### 2.2 程序化房间空封面胶片海报（替换 `RoomCard.vue` 黑底大 Logo）

**新建文件**：`client/src/util/poster-palette.ts`

```ts
export interface RoomPosterStyle {
	gradient: string;
	accent: string;
	monogram: string;
}

const POSTER_PALETTES: ReadonlyArray<readonly [string, string, string]> = [
	["#162a33", "#0c141c", "#38d9c5"],
	["#2b1e38", "#120d1a", "#b48bff"],
	["#332417", "#140f0b", "#f5b855"],
	["#182d24", "#0c1511", "#6ee7b7"],
	["#331a24", "#150b10", "#fb7185"],
	["#1b253b", "#0b101b", "#7dd3fc"],
	["#2e2719", "#13100a", "#fcd34d"],
	["#1e293b", "#0f172a", "#94a3b8"],
];

function hashString(input: string): number {
	let hash = 2166136261;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

export function roomPosterStyle(roomName: string, displayTitle?: string | null): RoomPosterStyle {
	const key = (roomName || "room").toLowerCase();
	const [from, to, accent] = POSTER_PALETTES[hashString(key) % POSTER_PALETTES.length];
	const label = (displayTitle?.trim() || roomName || "R").replace(/^[^\p{L}\p{N}]+/u, "");
	const monogram = Array.from(label)[0]?.toUpperCase() ?? "R";
	return {
		gradient: `radial-gradient(circle at 78% 22%, ${accent}33, transparent 52%), linear-gradient(145deg, ${from} 0%, ${to} 100%)`,
		accent,
		monogram,
	};
}
```

**修改文件**：[client/src/components/RoomCard.vue](../client/src/components/RoomCard.vue#L7-L16)

有视频缩略图且加载成功时展示 `<v-img>`，否则渲染程序化胶片海报：

```vue
<div class="room-cover">
	<v-img
		v-if="hasThumbnail"
		class="room-thumbnail"
		:src="room.currentSource!.thumbnail!"
		:aspect-ratio="1.8"
		alt=""
		cover
		@error="thumbnailError = true"
	/>
	<div
		v-else
		class="room-poster-fallback"
		:style="{ background: poster.gradient, '--poster-accent': poster.accent }"
		aria-hidden="true"
	>
		<span class="poster-sprockets" />
		<span class="poster-monogram">{{ poster.monogram }}</span>
		<span v-if="room.isPlaying" class="poster-live-dot" />
	</div>
</div>
```

```ts
const thumbnailError = ref(false);
const hasThumbnail = computed(
	() => Boolean(props.room.currentSource?.thumbnail) && !thumbnailError.value,
);
const displayTitle = computed(
	() => props.room.title?.trim() || (props.room.isTemporary ? "" : props.room.name),
);
const poster = computed(() => roomPosterStyle(props.room.name, displayTitle.value));
```

```scss
.room-cover {
	position: relative;
	aspect-ratio: 1.8;
	border-bottom: 1px solid var(--line);
	overflow: hidden;
	background: var(--ink);
}

.room-poster-fallback {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;

	&::after {
		content: "";
		position: absolute;
		inset: 0;
		background: radial-gradient(circle at 50% 45%, transparent 35%, rgb(0 0 0 / 0.42) 100%);
	}
}

.poster-sprockets {
	position: absolute;
	inset: 8px 10px auto;
	height: 5px;
	background-image: repeating-linear-gradient(
		to right,
		rgb(255 255 255 / 0.14) 0 10px,
		transparent 10px 22px
	);
	opacity: 0.55;
}

.poster-monogram {
	position: relative;
	z-index: 1;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 54px;
	height: 54px;
	border: 1px solid color-mix(in srgb, var(--poster-accent) 42%, transparent);
	border-radius: 14px;
	background: rgb(0 0 0 / 0.28);
	color: #f8fafc;
	font-size: 1.45rem;
	font-weight: 700;
	letter-spacing: -0.02em;
	backdrop-filter: blur(8px);
}
```

---

### 2.3 创建永久房弹窗一致性打磨（`CreateRoomForm.vue`）

修改 [client/src/components/CreateRoomForm.vue](../client/src/components/CreateRoomForm.vue)：

1. 头部增加右上角关闭图标按钮（`mdiClose`，`size="44"`，`@click="$emit('cancel')"`）。
2. 将“房间标题（展示用）”提到折叠区上方，输入标题时若用户未手动改动“网址短链”，可提示默认或由用户填写；底部按钮改为左侧“取消（`variant="text"`）”、右侧“创建房间（`variant="flat" color="primary"`）”，与登录/改邮箱弹窗完全一致。

---

## 3. 阶段 B / C：精选小组件完整 Vue 3 参考实现

### 3.1 `T1-1`：共看在场头像条与同步心跳胶囊（`RoomPresencePill.vue`）

完全复用既有 `useUsersStore().users`（`RoomUserInfo` 已包含 `id`、`name`、`avatarUrl`、`status: PlayerStatus`、`role`），**零后端改动**。

**新建文件**：`client/src/components/RoomPresencePill.vue`

```vue
<template>
	<v-menu
		v-if="viewers.length > 0"
		location="bottom start"
		:offset="8"
		:max-width="300"
		scroll-strategy="reposition"
	>
		<template #activator="{ props: activatorProps }">
			<button
				type="button"
				class="presence-pill"
				:class="`tone-${summaryTone}`"
				v-bind="activatorProps"
				:aria-label="summaryAriaLabel"
				data-cy="room-presence-pill"
			>
				<span class="presence-avatars" aria-hidden="true">
					<UserAvatar
						v-for="viewer in visibleAvatars"
						:key="viewer.id"
						:name="viewer.name"
						:src="viewer.avatarUrl"
						size="sm"
						class="presence-avatar"
					/>
					<span v-if="overflowCount > 0" class="presence-overflow">
						+{{ overflowCount }}
					</span>
				</span>
				<span class="presence-dot" aria-hidden="true" />
				<span class="presence-text">{{ summaryText }}</span>
			</button>
		</template>

		<div class="presence-popover" data-cy="room-presence-popover">
			<div class="presence-popover-head">
				<strong>{{ $t("room.presence.title", { count: viewers.length }) }}</strong>
				<span class="presence-popover-summary" :class="`tone-${summaryTone}`">
					{{ summaryText }}
				</span>
			</div>
			<ul class="presence-list">
				<li v-for="viewer in viewers" :key="viewer.id" class="presence-row">
					<UserAvatar :name="viewer.name" :src="viewer.avatarUrl" size="sm" />
					<span class="presence-name">
						{{ viewer.name }}
						<em v-if="viewer.id === selfId" class="presence-self">
							({{ $t("room.presence.you") }})
						</em>
					</span>
					<span class="presence-state" :class="`state-${viewer.status}`">
						{{ statusLabel(viewer.status) }}
					</span>
				</li>
			</ul>
		</div>
	</v-menu>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { PlayerStatus, type RoomUserInfo } from "ott-common/models/types";
import { useRoomStore, useUsersStore } from "@/store";
import UserAvatar from "@/components/UserAvatar.vue";

const MAX_AVATARS = 4;

const usersStore = useUsersStore();
const roomStore = useRoomStore();
const { t } = useI18n();

const selfId = computed(() => usersStore.you.id);
const viewers = computed<RoomUserInfo[]>(() => Array.from(usersStore.users.values()));
const visibleAvatars = computed(() => viewers.value.slice(0, MAX_AVATARS));
const overflowCount = computed(() => Math.max(0, viewers.value.length - MAX_AVATARS));

const hasSource = computed(() => Boolean(roomStore.currentSource?.id));
const bufferingCount = computed(
	() => viewers.value.filter(u => u.status === PlayerStatus.buffering).length,
);
const errorCount = computed(
	() => viewers.value.filter(u => u.status === PlayerStatus.error).length,
);

const summaryTone = computed<"ok" | "buffering" | "error" | "idle">(() => {
	if (!hasSource.value) {
		return "idle";
	}
	if (errorCount.value > 0) {
		return "error";
	}
	if (bufferingCount.value > 0) {
		return "buffering";
	}
	return "ok";
});

const summaryText = computed(() => {
	if (!hasSource.value) {
		return t("room.presence.online-count", { count: viewers.value.length });
	}
	if (errorCount.value > 0) {
		return t("room.presence.issue-count", { count: errorCount.value });
	}
	if (bufferingCount.value > 0) {
		return t("room.presence.buffering-count", { count: bufferingCount.value });
	}
	return t("room.presence.all-synced", { count: viewers.value.length });
});

const summaryAriaLabel = computed(() =>
	t("room.presence.aria", { count: viewers.value.length, status: summaryText.value }),
);

function statusLabel(status: PlayerStatus): string {
	switch (status) {
		case PlayerStatus.ready:
			return t("room.presence.status.ready");
		case PlayerStatus.buffering:
			return t("room.presence.status.buffering");
		case PlayerStatus.error:
			return t("room.presence.status.error");
		default:
			return t("room.presence.status.idle");
	}
}
</script>

<style lang="scss" scoped>
.presence-pill {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-height: 36px;
	padding: 4px 10px 4px 6px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: var(--card);
	color: var(--foreground);
	font: inherit;
	font-size: 0.78rem;
	cursor: pointer;
	transition: border-color 150ms ease;

	&:hover,
	&:focus-visible {
		border-color: var(--line-strong);
	}
}

.presence-avatars {
	display: inline-flex;
	align-items: center;
}

.presence-avatar {
	border: 2px solid var(--card);
	margin-inline-start: -6px;

	&:first-child {
		margin-inline-start: 0;
	}
}

.presence-overflow {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 22px;
	height: 22px;
	margin-inline-start: -4px;
	padding: 0 5px;
	border: 1px solid var(--line-strong);
	border-radius: var(--r-pill);
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-size: 0.68rem;
	font-variant-numeric: tabular-nums;
}

.presence-dot {
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: var(--muted-foreground);
}

.presence-pill.tone-ok .presence-dot {
	background: rgb(var(--v-theme-success));
}

.presence-pill.tone-buffering .presence-dot {
	background: rgb(var(--v-theme-warning));
	animation: presence-pulse 1.4s ease-in-out infinite;
}

.presence-pill.tone-error .presence-dot {
	background: rgb(var(--v-theme-error));
}

.presence-text {
	color: var(--muted-foreground);
	white-space: nowrap;
}

.presence-popover {
	width: min(296px, 88vw);
	padding: 12px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--glass-radius, 12px);
	background: var(--glass-bg, var(--popover));
	backdrop-filter: var(--glass-blur, blur(14px));
	box-shadow: var(--glass-shadow);
}

.presence-popover-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding-bottom: 8px;
	margin-bottom: 8px;
	border-bottom: 1px solid var(--line);
	font-size: 0.84rem;
}

.presence-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin: 0;
	padding: 0;
	list-style: none;
	max-height: 240px;
	overflow-y: auto;
}

.presence-row {
	display: flex;
	align-items: center;
	gap: 8px;
	font-size: 0.82rem;
}

.presence-name {
	flex: 1 1 auto;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.presence-self {
	font-style: normal;
	color: var(--muted-foreground);
}

.presence-state {
	flex: none;
	font-size: 0.72rem;
	color: var(--muted-foreground);

	&.state-ready {
		color: rgb(var(--v-theme-success));
	}

	&.state-buffering {
		color: rgb(var(--v-theme-warning));
	}

	&.state-error {
		color: rgb(var(--v-theme-error));
	}
}

@media (max-width: 719px) {
	.presence-avatars {
		display: none;
	}
}

@media (pointer: coarse) {
	.presence-pill {
		min-height: 40px;
	}
}

@keyframes presence-pulse {
	0%,
	100% {
		opacity: 1;
	}
	50% {
		opacity: 0.35;
	}
}

@media (prefers-reduced-motion: reduce) {
	.presence-pill.tone-buffering .presence-dot {
		animation: none;
	}
}
```

**接入位置**：在 [RoomHeader.vue](../client/src/components/RoomHeader.vue#L3-L10) 的 `.room-status` 旁插入 `<RoomPresencePill />`。

---

### 3.2 `T1-2`：观影氛围“熄灯模式”（`cinemaDimmer`）

1. **[client/src/stores/settings.ts](../client/src/stores/settings.ts)**：新增持久化布尔值 `cinemaDimmer: false`（加入默认状态、序列化/反序列化校验和 `update({ cinemaDimmer })`）。
2. **[client/src/App.vue](../client/src/App.vue#L2)**：将 `<v-app id="app" class="ott-app">` 动态绑定类：

    ```vue
    :class="{ 'is-cinema-dimmed': isCinemaDimmed }"
    ```

    其中 `isCinemaDimmed = computed(() => route.name === "room" && Boolean(roomStore.currentSource?.id) && !fullscreen.value && settingsStore.cinemaDimmer);`（仅在房间窗口观影态生效，离开房间或影片播完自动恢复明亮）。
3. **[client/src/components/RoomHeader.vue](../client/src/components/RoomHeader.vue)**：在 `.room-tools` 放一个低干扰图标按钮（`mdiLightbulbOffOutline` / `mdiLightbulbOnOutline`），仅在桌面/平板观影态展示，点击切换 `settingsStore.update({ cinemaDimmer: !settingsStore.cinemaDimmer })`。
4. **快捷键与命令面板**：在 `useRoomShortcuts` 绑定单键 `d`（避开输入框焦点与修饰键），并在 [RoomCommandPalette.vue](../client/src/components/RoomCommandPalette.vue) 注册 `"熄灯模式"` 命令。

---

### 3.3 `T2-1`：预约放映票券卡片（`ScreeningTicket.vue` + `.ics` 导出）

完全复用既有 [room-moments.ts](../client/src/util/room-moments.ts)（`nextScreening`、`screeningTime`）与 `cinema.scss` 的 `.ticket-notch`。

**新建文件 1**：`client/src/util/calendar-ics.ts`

```ts
export interface ScreeningCalendarEvent {
	title: string;
	roomUrl: string;
	startsAt: number;
	durationMinutes?: number;
	description?: string;
}

function formatIcsUtc(timestampMs: number): string {
	const d = new Date(timestampMs);
	const pad = (n: number) => String(n).padStart(2, "0");
	return (
		`${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
		`T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
	);
}

function escapeIcsText(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/\r?\n/g, "\\n")
		.replace(/,/g, "\\,")
		.replace(/;/g, "\\;");
}

export function buildScreeningIcs(event: ScreeningCalendarEvent): string {
	const durationMs = (event.durationMinutes ?? 120) * 60_000;
	const uid = `ott-${event.startsAt}-${Math.random().toString(36).slice(2, 10)}@opentogethertube`;
	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//OpenTogetherTube//Screening//EN",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`DTSTAMP:${formatIcsUtc(Date.now())}`,
		`DTSTART:${formatIcsUtc(event.startsAt)}`,
		`DTEND:${formatIcsUtc(event.startsAt + durationMs)}`,
		`SUMMARY:${escapeIcsText(event.title)}`,
		`LOCATION:${escapeIcsText(event.roomUrl)}`,
		`DESCRIPTION:${escapeIcsText(event.description ? `${event.description}\n${event.roomUrl}` : event.roomUrl)}`,
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return `${lines.join("\r\n")}\r\n`;
}

export function downloadScreeningIcs(event: ScreeningCalendarEvent, filename = "screening.ics") {
	const blob = new Blob([buildScreeningIcs(event)], { type: "text/calendar;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	anchor.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
```

**新建文件 2**：`client/src/components/ScreeningTicket.vue`

```vue
<template>
	<div
		v-if="startsAt > now"
		class="screening-ticket ticket-notch"
		:class="{ 'is-soon': isStartingSoon }"
		data-cy="screening-ticket"
	>
		<div class="ticket-main">
			<span class="ticket-eyebrow label-mono">
				{{ $t("room.ticket.eyebrow") }}
			</span>
			<strong class="ticket-title">{{ title }}</strong>
			<div class="ticket-meta tabular-nums">
				<span>{{ formattedTime }}</span>
				<span aria-hidden="true">·</span>
				<span class="ticket-countdown">{{ countdownText }}</span>
			</div>
		</div>
		<div class="ticket-actions">
			<v-btn
				variant="tonal"
				size="small"
				:prepend-icon="mdiCalendarPlus"
				data-cy="ticket-export-ics"
				@click="exportCalendar"
			>
				{{ $t("room.ticket.add-calendar") }}
			</v-btn>
			<slot name="action" />
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { mdiCalendarPlus } from "@mdi/js";
import { screeningTime } from "@/util/room-moments";
import { downloadScreeningIcs } from "@/util/calendar-ics";

const props = defineProps<{
	title: string;
	startsAt: number;
	now: number;
	roomUrl: string;
	noteText?: string;
}>();

const { t, locale } = useI18n();

const remainingMinutes = computed(() => Math.max(0, Math.ceil((props.startsAt - props.now) / 60_000)));
const isStartingSoon = computed(() => remainingMinutes.value <= 15);
const formattedTime = computed(() => screeningTime(props.startsAt, locale.value));

const countdownText = computed(() => {
	const mins = remainingMinutes.value;
	if (mins < 60) {
		return t("room.ticket.in-minutes", { count: mins });
	}
	const hours = Math.floor(mins / 60);
	const remMins = mins % 60;
	if (hours < 24) {
		return t("room.ticket.in-hours-minutes", { hours, minutes: remMins });
	}
	const days = Math.floor(hours / 24);
	return t("room.ticket.in-days", { count: days });
});

function exportCalendar() {
	downloadScreeningIcs({
		title: props.title,
		roomUrl: props.roomUrl,
		startsAt: props.startsAt,
		description: props.noteText,
	});
}
</script>

<style lang="scss" scoped>
.screening-ticket {
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 12px;
	padding: 12px 16px;
	border: 1px solid color-mix(in srgb, var(--primary) 26%, var(--line));
	background:
		linear-gradient(
			90deg,
			color-mix(in srgb, var(--primary) 10%, transparent) 0%,
			transparent 45%
		),
		var(--card);

	&.is-soon {
		border-color: var(--primary);
		box-shadow: var(--glow-primary);
	}
}

.ticket-main {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
}

.ticket-eyebrow {
	color: var(--primary);
}

.ticket-title {
	font-size: 0.95rem;
	color: var(--foreground);
}

.ticket-meta {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	color: var(--muted-foreground);
	font-size: 0.8rem;
}

.ticket-countdown {
	color: var(--foreground);
	font-weight: 500;
}

.ticket-actions {
	display: flex;
	align-items: center;
	gap: 8px;
}
```

---

### 3.4 `T2-3`：连看剧集下一集预告胶囊（`UpNextPill.vue`）

**新建文件**：`client/src/components/controls/UpNextPill.vue`

```vue
<template>
	<Transition name="cinema-fade">
		<div
			v-if="visible && nextItem"
			class="up-next-pill"
			role="status"
			data-cy="up-next-pill"
			@pointerdown.stop
			@click.stop
		>
			<div class="up-next-ring" aria-hidden="true">
				<svg viewBox="0 0 36 36" width="32" height="32">
					<circle class="ring-track" cx="18" cy="18" r="15" />
					<circle
						class="ring-progress"
						cx="18"
						cy="18"
						r="15"
						:stroke-dasharray="CIRCUMFERENCE"
						:stroke-dashoffset="dashOffset"
					/>
				</svg>
				<span class="ring-sec tabular-nums">{{ remainingSeconds }}</span>
			</div>
			<div class="up-next-copy">
				<span class="up-next-label">{{ $t("video.up-next.label") }}</span>
				<strong class="up-next-title" :title="nextDisplayTitle">
					{{ nextDisplayTitle }}
				</strong>
			</div>
			<div class="up-next-actions">
				<v-btn
					v-if="canSkip"
					size="small"
					color="primary"
					variant="flat"
					data-cy="up-next-play-now"
					@click="emit('play-next')"
				>
					{{ $t("video.up-next.play-now") }}
				</v-btn>
				<v-btn
					icon
					size="small"
					variant="text"
					:aria-label="$t('common.close')"
					data-cy="up-next-dismiss"
					@click="dismissedForKey = sourceKey"
				>
					<v-icon :icon="mdiClose" size="18" />
				</v-btn>
			</div>
		</div>
	</Transition>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { mdiClose } from "@mdi/js";
import type { QueueItem } from "ott-common/models/video";
import { nowPlayingDetails } from "@/util/now-playing";

const LEAD_SECONDS = 15;
const CIRCUMFERENCE = 2 * Math.PI * 15;

const props = defineProps<{
	currentSource: QueueItem | null;
	nextItem: QueueItem | null;
	currentTime: number;
	duration: number;
	isPlaying: boolean;
	canSkip: boolean;
}>();

const emit = defineEmits<{
	"play-next": [];
}>();

const dismissedForKey = ref<string | null>(null);
const sourceKey = computed(() =>
	props.currentSource ? `${props.currentSource.service}:${props.currentSource.id}` : "",
);

watch(sourceKey, () => {
	dismissedForKey.value = null;
});

const remaining = computed(() => {
	if (!props.duration || !Number.isFinite(props.duration) || props.currentSource?.isLive) {
		return Infinity;
	}
	return Math.max(0, props.duration - props.currentTime);
});

const remainingSeconds = computed(() => Math.ceil(remaining.value));

const visible = computed(
	() =>
		props.isPlaying &&
		Boolean(props.nextItem) &&
		remaining.value > 0.5 &&
		remaining.value <= LEAD_SECONDS &&
		dismissedForKey.value !== sourceKey.value,
);

const dashOffset = computed(() => {
	const ratio = Math.min(1, Math.max(0, remaining.value / LEAD_SECONDS));
	return CIRCUMFERENCE * (1 - ratio);
});

const nextDisplayTitle = computed(() => {
	if (!props.nextItem) {
		return "";
	}
	const info = nowPlayingDetails(props.nextItem);
	return info.episode ? `${info.episode} · ${info.title}` : info.title;
});
</script>

<style lang="scss" scoped>
.up-next-pill {
	position: absolute;
	right: 14px;
	bottom: calc(var(--player-controls-height, 90px) + 14px);
	z-index: 6;
	display: flex;
	align-items: center;
	gap: 10px;
	max-width: min(340px, calc(100% - 28px));
	padding: 8px 10px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--glass-radius, 12px);
	background: var(--glass-bg, rgb(14 16 22 / 0.88));
	backdrop-filter: var(--glass-blur, blur(14px));
	box-shadow: var(--glass-shadow);
	color: var(--popover-foreground, #f2f4f8);
}

.up-next-ring {
	position: relative;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 32px;
	height: 32px;
	flex: none;

	svg {
		transform: rotate(-90deg);
	}
}

.ring-track {
	fill: none;
	stroke: rgb(255 255 255 / 0.16);
	stroke-width: 2.5;
}

.ring-progress {
	fill: none;
	stroke: var(--primary);
	stroke-width: 2.5;
	stroke-linecap: round;
	transition: stroke-dashoffset 250ms linear;
}

.ring-sec {
	position: absolute;
	font-size: 0.7rem;
	font-weight: 600;
}

.up-next-copy {
	display: flex;
	flex-direction: column;
	min-width: 0;
	flex: 1 1 auto;
}

.up-next-label {
	font-size: 0.7rem;
	color: var(--primary);
}

.up-next-title {
	font-size: 0.82rem;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.up-next-actions {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	flex: none;
}

@media (max-width: 520px) {
	.up-next-pill {
		left: 10px;
		right: 10px;
		max-width: none;
	}
}
```

**接入位置**：放入 [Room.vue](../client/src/views/Room.vue) 的 `.video-subcontainer` 内，`@play-next="skipVideo"`，`can-skip="granted('playback.skip')"`。

---

### 3.5 `T2-2`：无声轻互动（Quiet Reactions）协议与前端骨架

1. **共享协议（瞬态消息，不落库）**：
    - `common/models/messages.ts`：定义白名单表情集合 `export const QUIET_REACTIONS = ["heart", "laugh", "wow", "clap", "popcorn"] as const;` 及客户端/服务端消息类型 `ClientMessageReaction` / `ServerMessageReaction`。
    - 服务端在 WebSocket 消息处理中按 `client.id` 做 `1 次 / 800ms` 节流后广播给同房间在线成员，不写入聊天记录、不写 Redis 持久化。
2. **前端轻量浮层（`client/src/components/players/QuietReactionOverlay.vue`）**：
    - 仅在右下角 `width: 72px; height: 180px; pointer-events: none;` 窄通道内轻浮淡出（同时最多展示 6 个粒子，1.8s 自动移除）。
    - `prefers-reduced-motion: reduce` 下改为静态淡入淡出（无位移动画）；客户端偏好设置增加 `quietReactionsEnabled: boolean`（默认 `true`，一键关闭）。

---

## 4. 新增 i18n 词条清单（`zh-CN.ts` 与 `en.ts` 严格对称）

落地时必须同时写入 [zh-CN.ts](../client/src/locales/zh-CN.ts) 与 [en.ts](../client/src/locales/en.ts)（并通过 `i18n-keys.spec.ts`）：

```ts
// client/src/locales/zh-CN.ts 增量片段
// common.or: "或",
// room.presence:
presence: {
	title: "在场观众（{count}）",
	you: "你",
	"online-count": "{count} 人在房",
	"all-synced": "{count} 人同步中",
	"buffering-count": "{count} 人缓冲中",
	"issue-count": "{count} 人播放异常",
	aria: "查看在场观众状态：{status}",
	status: {
		ready: "已同步",
		buffering: "缓冲中",
		error: "加载异常",
		idle: "待播放",
	},
},
// room.cinema-dimmer:
"cinema-dimmer": {
	enable: "开启熄灯模式",
	disable: "关闭熄灯模式",
},
// room.ticket:
ticket: {
	eyebrow: "下次放映",
	"add-calendar": "加入日历",
	"in-minutes": "{count} 分钟后开播",
	"in-hours-minutes": "{hours} 小时 {minutes} 分钟后开播",
	"in-days": "{count} 天后开播",
},
// video.up-next:
"up-next": {
	label: "即将连播下一集",
	"play-now": "立即播放",
},
```

```ts
// client/src/locales/en.ts 对应增量片段
// common.or: "or",
// room.presence:
presence: {
	title: "Viewers ({count})",
	you: "You",
	"online-count": "{count} in room",
	"all-synced": "{count} synced",
	"buffering-count": "{count} buffering",
	"issue-count": "{count} playback issue",
	aria: "Inspect room viewers: {status}",
	status: {
		ready: "Synced",
		buffering: "Buffering",
		error: "Error",
		idle: "Idle",
	},
},
// room.cinema-dimmer:
"cinema-dimmer": {
	enable: "Dim surrounding UI",
	disable: "Restore lighting",
},
// room.ticket:
ticket: {
	eyebrow: "NEXT SCREENING",
	"add-calendar": "Add to calendar",
	"in-minutes": "Starts in {count}m",
	"in-hours-minutes": "Starts in {hours}h {minutes}m",
	"in-days": "Starts in {count}d",
},
// video.up-next:
"up-next": {
	label: "Up next",
	"play-now": "Play now",
},
```

---

## 5. 交接给其他 AI 的推荐执行指令模板

后续切换其他 AI 时，可直接按阶段复制以下提示词发送，避免上下文丢失或跑偏：

- **执行阶段 A（先修 11 个实机 Bug）**：
  > 请阅读 `docs/ui-design-and-client-audit.zh-CN.md` 和 `docs/ui-implementation-blueprint.zh-CN.md`，严格按照第 1 节实施阶段 A 的全部 11 项修复（`BUG-01` ~ `BUG-11`）。完成后顺序低负载运行 `yarn lint-ci`、针对性 Vitest（加 `--maxWorkers=2`，不要跑 `--coverage`）以及 `yarn workspace ott-client run build` 验收；不要提交或推送代码，不要修改生成文件。

- **执行阶段 B（Quiet Cinema 2.0 质感 + T1 小组件）**：
  > 请阅读 `docs/ui-implementation-blueprint.zh-CN.md` 第 2、3.1、3.2、4 节，落地 Cinema Glass 统一浮层、观影态自动减噪、`RoomCard.vue` 程序化胶片海报、`RoomPresencePill.vue` 在场同步胶囊以及熄灯模式（`cinemaDimmer` + `D` 快捷键）。注意同步更新 `zh-CN.ts` 与 `en.ts` 通过 `i18n-keys.spec.ts`，并通过 `yarn lint-ci` 与 `yarn workspace ott-client run build`。

- **执行阶段 C（仪式感 T2 小组件）**：
  > 请阅读 `docs/ui-implementation-blueprint.zh-CN.md` 第 3.3、3.4、3.5、4 节，按顺序落地 `ScreeningTicket.vue`（含 `.ics` 导出）、`UpNextPill.vue`（片尾 15 秒连播预告）与无声轻互动 `QuietReactions`（瞬态 WS 不落库、带客户端关闭开关）。保持 11 主题 WCAG 对比度门禁全绿并通过低负载测试与构建。
