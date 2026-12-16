<template>
	<v-form data-cy="emby-connect-form" @submit.prevent="connect">
		<p class="emby-help">{{ t("emby-browser.help") }}</p>

		<p class="emby-section-label">{{ t("emby-browser.server") }}</p>
		<div class="emby-server-row">
			<v-select
				v-model="schemeInput"
				:items="schemeOptions"
				item-title="title"
				item-value="value"
				:label="t('emby-browser.server-scheme')"
				variant="outlined"
				density="comfortable"
				hide-details
				data-cy="emby-scheme"
			/>
			<v-text-field
				v-model="hostInput"
				:label="t('emby-browser.server-host')"
				:placeholder="t('emby-browser.server-host-placeholder')"
				autocomplete="url"
				inputmode="url"
				variant="outlined"
				density="comfortable"
				hide-details
				data-cy="emby-host"
				@update:model-value="absorbServerText"
			/>
			<v-text-field
				v-model="portInput"
				:label="t('emby-browser.server-port')"
				:placeholder="t('emby-browser.server-port-placeholder')"
				inputmode="numeric"
				variant="outlined"
				density="comfortable"
				hide-details
				data-cy="emby-port"
				@update:model-value="absorbPortText"
			/>
		</div>

		<v-text-field
			v-if="showPath"
			v-model="pathInput"
			:label="t('emby-browser.server-path')"
			:placeholder="t('emby-browser.server-path-placeholder')"
			variant="outlined"
			density="comfortable"
			hide-details
			class="mt-3"
			data-cy="emby-path"
		/>
		<v-btn
			v-else
			variant="text"
			size="small"
			class="emby-path-toggle"
			data-cy="emby-path-toggle"
			@click="showPath = true"
		>
			<v-icon :icon="mdiFolderOutline" start size="16" />
			{{ t("emby-browser.server-add-path") }}
		</v-btn>
		<v-btn
			v-if="showPath && pathInput === ''"
			variant="text"
			size="small"
			class="emby-path-toggle"
			@click="showPath = false"
		>
			{{ t("emby-browser.server-hide-path") }}
		</v-btn>

		<p v-if="hostInput !== ''" class="emby-endpoint" data-cy="emby-endpoint">
			<span class="emby-section-label">{{ t("emby-browser.server-preview") }}</span>
			<code>{{ serverUrl }}</code>
		</p>

		<p class="emby-section-label emby-section-gap">
			{{ t("emby-browser.account-section") }}
		</p>
		<div class="emby-credentials">
			<v-text-field
				v-model="usernameInput"
				:label="t('emby-browser.username')"
				autocomplete="username"
				variant="outlined"
				density="comfortable"
				hide-details
				data-cy="emby-username"
			/>
			<v-text-field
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
					<v-btn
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
						<v-icon :icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline" size="18" />
					</v-btn>
				</template>
			</v-text-field>
		</div>

		<div class="emby-connect-actions">
			<v-btn
				type="submit"
				color="primary"
				size="large"
				class="emby-connect-button"
				:loading="connecting"
				data-cy="emby-connect"
			>
				{{ connecting ? t("emby-browser.connecting") : t("emby-browser.connect") }}
			</v-btn>
		</div>
		<p class="emby-note">{{ t("emby-browser.privacy") }}</p>
	</v-form>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { mdiEyeOffOutline, mdiEyeOutline, mdiFolderOutline } from "@mdi/js";
import {
	EMBY_SERVER_STORAGE_KEY,
	EMBY_USERNAME_STORAGE_KEY,
	authenticateEmby,
	embyDeviceId,
	getEmbyServerName,
	getEmbyViews,
	normalizeEmbyServer,
	rememberEmbyServer,
	rememberEmbyUsername,
	type EmbyView,
} from "@/util/emby";
import {
	describeEmbyError,
	SERVER_SCHEME_PATTERN,
	splitEmbyServerInput,
	TRAILING_SLASHES,
} from "@/util/emby-browser";

export interface EmbyConnectPayload {
	server: string;
	serverName: string;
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

const serverInput = ref(storedValue(EMBY_SERVER_STORAGE_KEY));
const usernameInput = ref(storedValue(EMBY_USERNAME_STORAGE_KEY));
const passwordInput = ref("");
const showPassword = ref(false);

const initialServer = splitEmbyServerInput(serverInput.value);
const schemeInput = ref<"http" | "https">(initialServer.scheme);
const hostInput = ref(initialServer.host);
const portInput = ref(initialServer.port);
const pathInput = ref(initialServer.path);
const showPath = ref(initialServer.path !== "");
const connecting = ref(false);

const schemeOptions = computed(() => [
	{ value: "https", title: t("emby-browser.server-scheme-https") },
	{ value: "http", title: t("emby-browser.server-scheme-http") },
]);

const serverUrl = computed(() => {
	const host = hostInput.value.trim();
	const port = portInput.value.trim();
	const path = pathInput.value.trim().replace(TRAILING_SLASHES, "");
	const authority = port === "" ? host : `${host}:${port}`;
	return `${schemeInput.value}://${authority}${path}`;
});

/** A pasted URL in the host field would otherwise be treated as a hostname. */
function absorbServerText(value: string): void {
	if (!SERVER_SCHEME_PATTERN.test(value) && !value.includes("/")) {
		return;
	}
	const parts = splitEmbyServerInput(value);
	schemeInput.value = parts.scheme;
	hostInput.value = parts.host;
	portInput.value = parts.port;
	pathInput.value = parts.path;
	showPath.value = showPath.value || parts.path !== "";
}

function absorbPortText(value: string): void {
	const digits = value.replace(/[^\d]/g, "");
	if (digits !== value) {
		portInput.value = digits;
	}
}

async function connect(): Promise<void> {
	if (connecting.value) {
		return;
	}
	emit("started");
	connecting.value = true;
	try {
		const normalized = normalizeEmbyServer(serverUrl.value);
		const parsed = new URL(normalized);
		const loopback =
			parsed.hostname === "localhost" ||
			parsed.hostname === "127.0.0.1" ||
			parsed.hostname === "[::1]";
		if (window.location.protocol === "https:" && parsed.protocol === "http:" && !loopback) {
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
		const name = await getEmbyServerName(normalized);
		rememberEmbyServer(normalized);
		rememberEmbyUsername(usernameInput.value.trim());
		// Credentials stay in this component; only the server and user name are remembered.
		passwordInput.value = "";
		const views = await getEmbyViews(normalized, auth.token, auth.userId);
		emit("connected", {
			server: normalized,
			serverName: name,
			userName: auth.userName,
			token: auth.token,
			userId: auth.userId,
			views,
		});
	} catch (value) {
		console.error("Emby connection failed:", value);
		emit("failed", describeEmbyError(value, t));
	} finally {
		connecting.value = false;
	}
}
</script>

<style scoped>
.emby-help {
	margin-bottom: 16px;
	color: rgba(var(--v-theme-on-surface), 0.78);
	font-size: 0.92rem;
	line-height: 1.5;
}

.emby-section-label {
	margin: 0 0 6px;
	font-size: 0.8rem;
	font-weight: 600;
	letter-spacing: 0.05em;
	text-transform: uppercase;
	color: rgba(var(--v-theme-on-surface), 0.55);
}

.emby-section-gap {
	margin-top: 20px;
}

.emby-server-row {
	display: grid;
	grid-template-columns: 120px minmax(0, 1fr) 120px;
	gap: 12px;
}

.emby-credentials {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 12px;
}

.emby-path-toggle {
	margin-top: 6px;
	margin-left: -10px;
}

.emby-endpoint {
	display: flex;
	align-items: baseline;
	gap: 10px;
	margin: 12px 0 0;
	font-size: 0.88rem;
	color: rgba(var(--v-theme-on-surface), 0.75);
	word-break: break-all;
}

.emby-endpoint code {
	padding: 2px 8px;
	border-radius: 6px;
	background: rgba(var(--v-theme-on-surface), 0.08);
	font-size: 0.86rem;
}

.emby-connect-actions {
	display: flex;
	justify-content: flex-end;
	margin-top: 20px;
}

.emby-connect-button {
	min-width: 168px;
}

@media (max-width: 640px) {
	.emby-server-row,
	.emby-credentials {
		grid-template-columns: 1fr;
	}
}
</style>
