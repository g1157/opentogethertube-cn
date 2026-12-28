<template>
	<UiForm class="ms-connect" data-cy="emby-connect-form" @submit.prevent="connect">
		<div class="ms-connect-intro">
			<div class="ms-brand-badges">
				<span class="ms-brand-pill ms-brand-jellyfin">Jellyfin</span>
				<span class="ms-brand-pill ms-brand-emby">Emby</span>
				<span class="ms-brand-pill ms-brand-airtrove">Airtrove</span>
			</div>
			<p class="ms-connect-help">{{ t("emby-browser.help") }}</p>
		</div>

		<section
			v-if="savedServers.length > 0"
			class="ms-saved-section"
			data-cy="media-saved-servers"
		>
			<span class="ms-section-label">{{ t("emby-browser.saved-servers") }}</span>
			<div class="ms-saved-grid">
				<div
					v-for="profile in savedServers"
					:key="profile.id"
					role="button"
					tabindex="0"
					class="ms-saved-card"
					:class="{ 'ms-saved-card-active': isProfileSelected(profile) }"
					:data-cy="`media-saved-${profile.id}`"
					@click="applyProfile(profile)"
					@keydown.enter.prevent="applyProfile(profile)"
				>
					<div class="ms-saved-card-head">
						<span class="ms-kind-dot" :class="`ms-kind-${profile.serverKind}`"></span>
						<strong class="ms-saved-name">{{ profile.serverName }}</strong>
						<span v-if="profile.serverKind !== 'unknown'" class="ms-saved-kind">
							{{ mediaServerKindLabel(profile.serverKind) }}
						</span>
						<button
							type="button"
							class="ms-saved-remove"
							:aria-label="t('emby-browser.remove-saved-server')"
							@click.stop="removeProfile(profile.id)"
						>
							<UiIcon :icon="mdiClose" size="14" />
						</button>
					</div>
					<span class="ms-saved-meta">
						{{ profile.userName ? `${profile.userName} · ` : ""
						}}{{ shortHost(profile.server) }}
					</span>
				</div>
			</div>
		</section>

		<div class="ms-form-card">
			<div class="ms-field-group">
				<div class="ms-field-head">
					<span class="ms-section-label">{{ t("emby-browser.server") }}</span>
					<span
						v-if="detectedInfo"
						class="ms-detected-pill"
						:class="`ms-detected-${detectedInfo.kind}`"
						data-cy="media-detected-server"
					>
						<UiIcon :icon="mdiCheckCircleOutline" size="13" />
						{{ detectedLabel }}
					</span>
					<span v-else-if="probingServer" class="ms-detected-probing">
						<UiSpinner indeterminate size="12" width="2" />
						{{ t("emby-browser.probing-server") }}
					</span>
				</div>

				<UiInput
					v-model="serverInput"
					:label="t('emby-browser.server-url-label')"
					:placeholder="t('emby-browser.server-placeholder')"
					autocomplete="url"
					inputmode="url"
					variant="outlined"
					density="comfortable"
					hide-details
					data-cy="emby-host"
					@blur="probeServer()"
				>
					<template #prepend-inner>
						<UiIcon :icon="mdiServerNetwork" size="18" />
					</template>
				</UiInput>

				<p v-if="previewEndpoint" class="ms-endpoint-hint" data-cy="emby-endpoint">
					<span>{{ t("emby-browser.server-preview") }}</span>
					<code>{{ previewEndpoint }}</code>
				</p>
			</div>

			<div v-if="quickConnectCode" class="ms-qc-box" data-cy="media-quick-connect-box">
				<div class="ms-qc-head">
					<UiIcon :icon="mdiQrcode" size="18" />
					<strong>{{ t("emby-browser.quick-connect-title") }}</strong>
				</div>
				<div class="ms-qc-code">{{ quickConnectCode }}</div>
				<p class="ms-qc-desc">{{ t("emby-browser.quick-connect-hint") }}</p>
				<UiButton size="small" variant="text" @click="cancelQuickConnect">
					{{ t("common.cancel") }}
				</UiButton>
			</div>

			<div v-else class="ms-field-group">
				<span class="ms-section-label">{{ t("emby-browser.account-section") }}</span>
				<div class="ms-credentials">
					<UiInput
						v-model="usernameInput"
						:label="t('emby-browser.username')"
						autocomplete="username"
						variant="outlined"
						density="comfortable"
						hide-details
						data-cy="emby-username"
					/>
					<UiInput
						v-model="passwordInput"
						:label="t('emby-browser.password')"
						:type="showPassword ? 'text' : 'password'"
						autocomplete="current-password"
						variant="outlined"
						density="comfortable"
						hide-details
						data-cy="emby-password"
					>
						<template #append-inner>
							<UiButton
								icon
								variant="text"
								size="x-small"
								tabindex="-1"
								:aria-label="
									t(
										showPassword
											? 'emby-browser.hide-password'
											: 'emby-browser.show-password',
									)
								"
								@click="showPassword = !showPassword"
							>
								<UiIcon
									:icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline"
									size="18"
								/>
							</UiButton>
						</template>
					</UiInput>
				</div>
			</div>

			<div class="ms-connect-actions">
				<UiButton
					v-if="quickConnectAvailable && !quickConnectCode"
					type="button"
					variant="tonal"
					:prepend-icon="mdiQrcode"
					:disabled="connecting"
					data-cy="media-quick-connect-btn"
					@click="startQuickConnect"
				>
					{{ t("emby-browser.quick-connect-button") }}
				</UiButton>
				<UiSpacer />
				<UiButton
					v-if="!quickConnectCode"
					type="submit"
					color="primary"
					size="large"
					class="ms-connect-button"
					:loading="connecting"
					data-cy="emby-connect"
				>
					{{ connecting ? t("emby-browser.connecting") : t("emby-browser.connect") }}
				</UiButton>
			</div>
		</div>

		<p class="ms-note">{{ t("emby-browser.privacy") }}</p>
	</UiForm>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiCheckCircleOutline,
	mdiClose,
	mdiEyeOffOutline,
	mdiEyeOutline,
	mdiQrcode,
	mdiServerNetwork,
} from "@mdi/js";
import {
	EMBY_SERVER_STORAGE_KEY,
	EMBY_USERNAME_STORAGE_KEY,
	authenticateEmby,
	authenticateWithQuickConnect,
	embyDeviceId,
	getEmbyViews,
	getMediaServerPublicInfo,
	initiateQuickConnect,
	isQuickConnectEnabled,
	loadSavedMediaServers,
	mediaServerKindLabel,
	normalizeEmbyServer,
	pollQuickConnect,
	removeSavedMediaServer,
	upsertSavedMediaServer,
	type EmbyView,
	type MediaServerKind,
	type MediaServerPublicInfo,
	type SavedMediaServerProfile,
} from "@/util/emby";
import { describeEmbyError } from "@/util/emby-browser";

export interface EmbyConnectPayload {
	server: string;
	serverName: string;
	serverKind: MediaServerKind;
	userName: string;
	token: string;
	userId: string;
	views: EmbyView[];
}

const emit = defineEmits<{
	started: [];
	connected: [payload: EmbyConnectPayload];
	failed: [message: string];
}>();

const { t } = useI18n();

function storedValue(key: string): string {
	try {
		return localStorage.getItem(key) ?? "";
	} catch {
		return "";
	}
}

const savedServers = ref<SavedMediaServerProfile[]>(loadSavedMediaServers());
const serverInput = ref(savedServers.value[0]?.server ?? storedValue(EMBY_SERVER_STORAGE_KEY));
const usernameInput = ref(
	savedServers.value[0]?.userName ?? storedValue(EMBY_USERNAME_STORAGE_KEY),
);
const passwordInput = ref("");
const showPassword = ref(false);
const connecting = ref(false);

const probingServer = ref(false);
const detectedInfo = ref<MediaServerPublicInfo>();
const quickConnectAvailable = ref(false);
const quickConnectCode = ref("");
let quickConnectTimer: ReturnType<typeof setInterval> | undefined;
let probeGeneration = 0;

const previewEndpoint = computed(() => {
	const raw = serverInput.value.trim();
	if (!raw) {
		return "";
	}
	try {
		return normalizeEmbyServer(raw);
	} catch {
		return "";
	}
});

const detectedLabel = computed(() => {
	if (!detectedInfo.value) {
		return "";
	}
	const parts = [
		detectedInfo.value.kind !== "unknown" ? mediaServerKindLabel(detectedInfo.value.kind) : "",
		detectedInfo.value.serverName,
		detectedInfo.value.version ? `v${detectedInfo.value.version}` : "",
	].filter(Boolean);
	return parts.join(" · ");
});

function shortHost(raw: string): string {
	try {
		const url = new URL(raw);
		const path = url.pathname === "/" ? "" : url.pathname;
		return `${url.host}${path}`;
	} catch {
		return raw;
	}
}

function isProfileSelected(profile: SavedMediaServerProfile): boolean {
	return (
		previewEndpoint.value.toLowerCase() === profile.server.toLowerCase() &&
		usernameInput.value.trim().toLowerCase() === profile.userName.trim().toLowerCase()
	);
}

function applyProfile(profile: SavedMediaServerProfile): void {
	cancelQuickConnect();
	serverInput.value = profile.server;
	usernameInput.value = profile.userName;
	passwordInput.value = "";
	void probeServer();
}

function removeProfile(id: string): void {
	savedServers.value = removeSavedMediaServer(id);
}

function checkMixedContent(normalized: string): boolean {
	const parsed = new URL(normalized);
	const loopback =
		parsed.hostname === "localhost" ||
		parsed.hostname === "127.0.0.1" ||
		parsed.hostname === "[::1]";
	return window.location.protocol === "https:" && parsed.protocol === "http:" && !loopback;
}

async function probeServer(): Promise<void> {
	const normalized = previewEndpoint.value;
	if (!normalized || checkMixedContent(normalized)) {
		detectedInfo.value = undefined;
		quickConnectAvailable.value = false;
		return;
	}
	const gen = ++probeGeneration;
	probingServer.value = true;
	try {
		const [info, qc] = await Promise.all([
			getMediaServerPublicInfo(normalized),
			isQuickConnectEnabled(normalized),
		]);
		if (gen !== probeGeneration) {
			return;
		}
		if (info.productName || info.version || info.kind !== "unknown") {
			detectedInfo.value = info;
		} else {
			detectedInfo.value = undefined;
		}
		quickConnectAvailable.value = qc;
	} catch {
		if (gen === probeGeneration) {
			detectedInfo.value = undefined;
			quickConnectAvailable.value = false;
		}
	} finally {
		if (gen === probeGeneration) {
			probingServer.value = false;
		}
	}
}

function cancelQuickConnect(): void {
	if (quickConnectTimer !== undefined) {
		clearInterval(quickConnectTimer);
		quickConnectTimer = undefined;
	}
	quickConnectCode.value = "";
}

async function finishLogin(
	normalized: string,
	auth: { token: string; userId: string; userName: string },
): Promise<void> {
	const info = await getMediaServerPublicInfo(normalized);
	const views = await getEmbyViews(normalized, auth.token, auth.userId);
	savedServers.value = upsertSavedMediaServer({
		server: normalized,
		serverName: info.serverName,
		serverKind: info.kind,
		userName: auth.userName || usernameInput.value.trim(),
	});
	passwordInput.value = "";
	emit("connected", {
		server: normalized,
		serverName: info.serverName,
		serverKind: info.kind,
		userName: auth.userName,
		token: auth.token,
		userId: auth.userId,
		views,
	});
}

async function startQuickConnect(): Promise<void> {
	if (connecting.value) {
		return;
	}
	emit("started");
	try {
		const normalized = normalizeEmbyServer(serverInput.value);
		if (checkMixedContent(normalized)) {
			emit("failed", t("emby-browser.errors.mixed-content"));
			return;
		}
		const deviceId = embyDeviceId();
		const state = await initiateQuickConnect(normalized, deviceId);
		quickConnectCode.value = state.code;
		const secret = state.secret;

		quickConnectTimer = setInterval(() => {
			void (async () => {
				try {
					const approved = await pollQuickConnect(normalized, secret, deviceId);
					if (!approved) {
						return;
					}
					cancelQuickConnect();
					connecting.value = true;
					const auth = await authenticateWithQuickConnect(normalized, secret, deviceId);
					await finishLogin(normalized, auth);
				} catch (err) {
					cancelQuickConnect();
					emit("failed", describeEmbyError(err, t));
				} finally {
					connecting.value = false;
				}
			})();
		}, 2500);
	} catch (value) {
		cancelQuickConnect();
		emit("failed", describeEmbyError(value, t));
	}
}

async function connect(): Promise<void> {
	if (connecting.value) {
		return;
	}
	cancelQuickConnect();
	emit("started");
	connecting.value = true;
	try {
		const normalized = normalizeEmbyServer(serverInput.value);
		if (checkMixedContent(normalized)) {
			emit("failed", t("emby-browser.errors.mixed-content"));
			return;
		}
		const deviceId = embyDeviceId();
		const auth = await authenticateEmby(
			normalized,
			usernameInput.value.trim(),
			passwordInput.value,
			deviceId,
		);
		await finishLogin(normalized, auth);
	} catch (value) {
		console.error("Media server connection failed:", value);
		emit("failed", describeEmbyError(value, t));
	} finally {
		connecting.value = false;
	}
}

onBeforeUnmount(() => {
	cancelQuickConnect();
});
</script>

<style scoped>
.ms-connect {
	max-width: 680px;
	margin: 8px auto 0;
	display: flex;
	flex-direction: column;
	gap: 18px;
}

.ms-connect-intro {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-brand-badges {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
}

.ms-brand-pill {
	padding: 2px 10px;
	border-radius: 999px;
	font-size: 0.74rem;
	font-weight: 700;
	letter-spacing: 0.03em;
}

.ms-brand-jellyfin {
	background: rgba(170, 92, 195, 0.18);
	color: #c88ce0;
}

.ms-brand-emby {
	background: rgba(82, 181, 75, 0.18);
	color: #77d470;
}

.ms-brand-airtrove {
	background: rgba(243, 128, 32, 0.18);
	color: #f6a45b;
}

.ms-connect-help {
	margin: 0;
	font-size: 0.9rem;
	line-height: 1.55;
	color: rgba(var(--v-theme-on-surface), 0.74);
}

.ms-section-label {
	font-size: 0.74rem;
	font-weight: 700;
	letter-spacing: 0.06em;
	text-transform: uppercase;
	color: rgba(var(--v-theme-on-surface), 0.56);
}

.ms-saved-section {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-saved-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
	gap: 10px;
}

.ms-saved-card {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 10px 12px;
	border-radius: var(--r-md, 10px);
	border: 1px solid rgba(var(--v-border-color), 0.28);
	background: rgba(var(--v-theme-on-surface), 0.03);
	cursor: pointer;
	transition:
		border-color 140ms ease,
		background-color 140ms ease;
}

.ms-saved-card:hover {
	border-color: rgba(var(--v-theme-primary), 0.5);
	background: rgba(var(--v-theme-primary), 0.07);
}

.ms-saved-card-active {
	border-color: rgb(var(--v-theme-primary));
	background: rgba(var(--v-theme-primary), 0.11);
}

.ms-saved-card-head {
	display: flex;
	align-items: center;
	gap: 6px;
	min-width: 0;
}

.ms-kind-dot {
	width: 8px;
	height: 8px;
	border-radius: 50%;
	flex-shrink: 0;
	background: rgba(var(--v-theme-on-surface), 0.4);
}

.ms-kind-jellyfin {
	background: #aa5cc3;
}

.ms-kind-emby {
	background: #52b54b;
}

.ms-kind-airtrove {
	background: #f38020;
}

.ms-saved-name {
	font-size: 0.88rem;
	font-weight: 600;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	flex: 1 1 auto;
}

.ms-saved-kind {
	font-size: 0.7rem;
	font-weight: 600;
	color: rgba(var(--v-theme-on-surface), 0.58);
}

.ms-saved-remove {
	border: 0;
	background: transparent;
	color: rgba(var(--v-theme-on-surface), 0.45);
	padding: 2px;
	border-radius: 4px;
	cursor: pointer;
	display: inline-flex;
	align-items: center;
}

.ms-saved-remove:hover {
	color: rgb(var(--v-theme-error));
	background: rgba(var(--v-theme-error), 0.12);
}

.ms-saved-meta {
	font-size: 0.78rem;
	color: rgba(var(--v-theme-on-surface), 0.62);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-form-card {
	display: flex;
	flex-direction: column;
	gap: 16px;
	padding: 18px;
	border-radius: var(--r-lg, 14px);
	border: 1px solid rgba(var(--v-border-color), 0.26);
	background: rgba(var(--v-theme-on-surface), 0.025);
}

.ms-field-group {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-field-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	min-height: 20px;
}

.ms-detected-pill {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 8px;
	border-radius: 999px;
	font-size: 0.74rem;
	font-weight: 600;
	background: rgba(var(--v-theme-success), 0.14);
	color: rgb(var(--v-theme-success));
}

.ms-detected-probing {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 0.74rem;
	color: rgba(var(--v-theme-on-surface), 0.58);
}

.ms-endpoint-hint {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 0;
	font-size: 0.78rem;
	color: rgba(var(--v-theme-on-surface), 0.58);
}

.ms-endpoint-hint code {
	padding: 1px 7px;
	border-radius: 5px;
	background: rgba(var(--v-theme-on-surface), 0.07);
	font-family: var(--font-mono, monospace);
	font-size: 0.76rem;
	word-break: break-all;
}

.ms-credentials {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 12px;
}

.ms-qc-box {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 8px;
	padding: 16px;
	border-radius: var(--r-md, 10px);
	background: rgba(var(--v-theme-primary), 0.08);
	border: 1px solid rgba(var(--v-theme-primary), 0.25);
	text-align: center;
}

.ms-qc-head {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	font-size: 0.9rem;
}

.ms-qc-code {
	font-family: var(--font-mono, monospace);
	font-size: 2rem;
	font-weight: 700;
	letter-spacing: 0.24em;
	color: rgb(var(--v-theme-primary));
}

.ms-qc-desc {
	margin: 0;
	font-size: 0.82rem;
	color: rgba(var(--v-theme-on-surface), 0.72);
}

.ms-connect-actions {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-top: 2px;
}

.ms-connect-button {
	min-width: 156px;
}

.ms-note {
	margin: 0;
	font-size: 0.8rem;
	line-height: 1.5;
	color: rgba(var(--v-theme-on-surface), 0.55);
}

@media (max-width: 640px) {
	.ms-credentials {
		grid-template-columns: 1fr;
	}
}
</style>
