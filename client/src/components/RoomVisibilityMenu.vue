<template>
	<v-menu
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:close-on-content-click="false"
		scroll-strategy="reposition"
	>
		<template #activator="{ props: menuProps }">
			<v-btn
				v-bind="menuProps"
				class="room-visibility-badge"
				data-cy="room-visibility"
				variant="tonal"
				size="small"
				:prepend-icon="currentIcon"
				:append-icon="mdiChevronDown"
				:aria-label="`${$t('room.visibility-badge-label')}: ${currentLabel}`"
			>
				<span>{{ currentLabel }}</span>
				<v-icon
					v-if="hasPassword"
					:icon="mdiLockOutline"
					size="13"
					class="vis-lock-dot"
					aria-hidden="true"
				/>
			</v-btn>
		</template>

		<div class="vis-popover" data-cy="room-visibility-menu" role="menu">
			<div class="vis-popover-head">
				<span class="vis-popover-title">{{ $t("room.visibility-badge-label") }}</span>
				<span v-if="hasPassword" class="vis-password-tag">
					<v-icon :icon="mdiLockOutline" size="12" aria-hidden="true" />
					{{ $t("room-password.set") }}
				</span>
			</div>

			<div
				class="vis-options"
				role="radiogroup"
				:aria-label="$t('room.visibility-badge-label')"
			>
				<button
					v-for="opt in options"
					:key="opt.value"
					type="button"
					role="menuitemradio"
					class="vis-option"
					:class="{
						'is-active': currentVisibility === opt.value,
						'is-readonly': !canChangeVisibility,
					}"
					:aria-checked="currentVisibility === opt.value"
					:disabled="!canChangeVisibility || savingValue !== null"
					:data-cy="`visibility-option-${opt.value}`"
					@click="selectVisibility(opt.value)"
				>
					<span class="vis-option-icon" aria-hidden="true">
						<v-progress-circular
							v-if="savingValue === opt.value"
							indeterminate
							size="16"
							width="2"
						/>
						<v-icon v-else :icon="opt.icon" size="18" />
					</span>
					<span class="vis-option-body">
						<span class="vis-option-label">{{ opt.label }}</span>
						<span class="vis-option-desc">{{ opt.desc }}</span>
					</span>
					<v-icon
						v-if="currentVisibility === opt.value"
						:icon="mdiCheck"
						size="16"
						class="vis-option-check"
						aria-hidden="true"
					/>
				</button>
			</div>

			<p
				v-if="!canChangeVisibility"
				class="vis-readonly-note"
				data-cy="visibility-readonly-note"
			>
				{{ $t("room.visibility-menu.readonly") }}
			</p>

			<div class="vis-popover-foot">
				<button
					type="button"
					class="vis-settings-link"
					data-cy="visibility-open-settings"
					@click="openRoomSettings"
				>
					<v-icon :icon="mdiTuneVariant" size="15" aria-hidden="true" />
					<span>{{ $t("room.visibility-menu.more-settings") }}</span>
				</button>
			</div>
		</div>
	</v-menu>
</template>

<script lang="ts" setup>
import {
	mdiCheck,
	mdiChevronDown,
	mdiEarth,
	mdiEyeOff,
	mdiLock,
	mdiLockOutline,
	mdiTuneVariant,
} from "@mdi/js";
import axios from "axios";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { Visibility } from "ott-common/models/types";
import { API } from "@/common-http";
import { useGrants } from "@/components/composables/grants";
import { ToastStyle } from "@/models/toast";
import { useStore } from "@/store";
import { serverErrorMessage } from "@/util/server-error";
import toast from "@/util/toast";

const emit = defineEmits<{
	(e: "open-settings"): void;
}>();

const store = useStore();
const route = useRoute();
const { t } = useI18n();
const granted = useGrants();

const menuOpen = ref(false);
const savingValue = ref<Visibility | null>(null);

const currentVisibility = computed(() => store.state.room.visibility);
const hasPassword = computed(() => store.state.room.hasPassword === true);
const canChangeVisibility = computed(() => granted("configure-room.set-visibility"));

const currentIcon = computed(() => {
	switch (currentVisibility.value) {
		case Visibility.Public:
			return mdiEarth;
		case Visibility.Unlisted:
			return mdiEyeOff;
		case Visibility.Private:
			return mdiLock;
		default:
			return mdiEyeOff;
	}
});

const currentLabel = computed(() => {
	switch (currentVisibility.value) {
		case Visibility.Public:
			return t("room-settings.public");
		case Visibility.Unlisted:
			return t("room-settings.unlisted");
		case Visibility.Private:
			return t("room-settings.private");
		default:
			return t("room.visibility-unknown");
	}
});

const options = computed(() => {
	const list = [
		{
			value: Visibility.Public,
			icon: mdiEarth,
			label: t("room-settings.public"),
			desc: t("room.visibility-menu.public-desc"),
		},
		{
			value: Visibility.Unlisted,
			icon: mdiEyeOff,
			label: t("room-settings.unlisted"),
			desc: t("room.visibility-menu.unlisted-desc"),
		},
	];
	if (hasPassword.value || currentVisibility.value === Visibility.Private) {
		list.push({
			value: Visibility.Private,
			icon: mdiLock,
			label: t("room-settings.private"),
			desc: t("room.visibility-menu.private-desc"),
		});
	}
	return list;
});

async function selectVisibility(nextVisibility: Visibility) {
	if (!canChangeVisibility.value || savingValue.value !== null) {
		return;
	}
	if (nextVisibility === currentVisibility.value) {
		menuOpen.value = false;
		return;
	}
	savingValue.value = nextVisibility;
	try {
		const roomId = route.params.roomId ?? store.state.room.name;
		await API.patch(`/room/${roomId}`, { visibility: nextVisibility });
		store.commit("room/SYNC", { visibility: nextVisibility });
		const label =
			nextVisibility === Visibility.Public
				? t("room-settings.public")
				: nextVisibility === Visibility.Unlisted
					? t("room-settings.unlisted")
					: t("room-settings.private");
		toast.add({
			style: ToastStyle.Success,
			content: t("room.visibility-menu.updated", { visibility: label }),
			duration: 3000,
		});
		menuOpen.value = false;
	} catch (err) {
		console.error("Failed to update room visibility", err);
		toast.add({
			style: ToastStyle.Error,
			content: axios.isAxiosError(err)
				? serverErrorMessage(err.response?.data?.error)
				: t("errors.network"),
			duration: 5000,
		});
	} finally {
		savingValue.value = null;
	}
}

function openRoomSettings() {
	menuOpen.value = false;
	emit("open-settings");
}
</script>

<style scoped>
.room-visibility-badge {
	border: 1px solid var(--line);
	border-radius: 999px;
	font-weight: 500;
	letter-spacing: 0.01em;
}

.vis-lock-dot {
	margin-left: 4px;
	color: var(--primary);
}

.vis-popover {
	width: min(312px, calc(100vw - 24px));
	padding: 8px;
	border: 1px solid var(--line-strong);
	border-radius: 12px;
	background: var(--card);
	color: var(--foreground);
	box-shadow: var(--shadow-panel);
}

.vis-popover-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 4px 8px 8px;
}

.vis-popover-title {
	font-size: 0.75rem;
	font-weight: 600;
	letter-spacing: 0.04em;
	color: var(--muted-foreground);
}

.vis-password-tag {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 7px;
	border: 1px solid color-mix(in srgb, var(--primary) 35%, var(--line));
	border-radius: 999px;
	background: color-mix(in srgb, var(--primary) 12%, transparent);
	color: var(--primary);
	font-size: 0.7rem;
	font-weight: 500;
}

.vis-options {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.vis-option {
	display: flex;
	align-items: flex-start;
	gap: 10px;
	width: 100%;
	padding: 9px 10px;
	border: 1px solid transparent;
	border-radius: 9px;
	background: transparent;
	color: var(--foreground);
	text-align: left;
	cursor: pointer;
	transition:
		background 0.14s ease,
		border-color 0.14s ease;
}

.vis-option:hover:not(:disabled) {
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
}

.vis-option:focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 1px;
}

.vis-option.is-active {
	border-color: color-mix(in srgb, var(--primary) 42%, transparent);
	background: color-mix(in srgb, var(--primary) 12%, transparent);
}

.vis-option.is-readonly {
	cursor: default;
	opacity: 0.82;
}

.vis-option-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 24px;
	height: 24px;
	margin-top: 1px;
	border-radius: 7px;
	background: color-mix(in srgb, var(--foreground) 7%, transparent);
	color: var(--muted-foreground);
	flex-shrink: 0;
}

.vis-option.is-active .vis-option-icon {
	background: color-mix(in srgb, var(--primary) 18%, transparent);
	color: var(--primary);
}

.vis-option-body {
	display: flex;
	flex-direction: column;
	gap: 2px;
	min-width: 0;
	flex: 1;
}

.vis-option-label {
	font-size: 0.875rem;
	font-weight: 600;
	line-height: 1.3;
}

.vis-option-desc {
	font-size: 0.75rem;
	line-height: 1.4;
	color: var(--muted-foreground);
}

.vis-option-check {
	margin-top: 3px;
	color: var(--primary);
	flex-shrink: 0;
}

.vis-readonly-note {
	margin: 6px 8px 2px;
	font-size: 0.74rem;
	line-height: 1.45;
	color: var(--muted-foreground);
}

.vis-popover-foot {
	margin-top: 8px;
	padding-top: 6px;
	border-top: 1px solid var(--line);
}

.vis-settings-link {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 7px 10px;
	border: 0;
	border-radius: 8px;
	background: transparent;
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	font-weight: 500;
	cursor: pointer;
	transition:
		background 0.14s ease,
		color 0.14s ease;
}

.vis-settings-link:hover {
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
	color: var(--foreground);
}
</style>
