<template>
	<section class="user-profile" :aria-busy="loading">
		<PageHeader
			:eyebrow="$t('profile.eyebrow')"
			:title="profile?.username || username"
			:description="profile?.bio || undefined"
		>
			<UiButton
				v-if="isSelf"
				color="primary"
				variant="tonal"
				:prepend-icon="mdiPencilOutline"
				to="/account"
				data-cy="profile-edit"
			>
				{{ $t("profile.edit") }}
			</UiButton>
			<UiButton variant="text" :prepend-icon="mdiArrowLeft" @click="goBack">
				{{ $t("profile.back") }}
			</UiButton>
			<UserModerationActions
				v-if="profile && !isSelf"
				:username="profile.username"
				@report="reportOpen = true"
			/>
		</PageHeader>

		<div v-if="loading" class="profile-state" role="status" data-cy="profile-loading">
			<UiSpinner indeterminate />
			<span>{{ $t("common.loading") }}</span>
		</div>
		<div
			v-else-if="notFound"
			class="profile-state"
			role="alert"
			:data-cy="isBlockedUser ? 'profile-blocked' : 'profile-not-found'"
		>
			<UiIcon :icon="mdiAccountOutline" :size="36" aria-hidden="true" />
			<p>{{ isBlockedUser ? $t("profile.blocked") : $t("profile.not-found") }}</p>
			<UiButton
				v-if="isBlockedUser"
				color="primary"
				variant="tonal"
				size="small"
				:loading="isUnblocking"
				:disabled="isUnblocking"
				data-cy="profile-unblock"
				@click="unblockUser"
			>
				{{ $t("moderation.unblock") }}
			</UiButton>
		</div>
		<div v-else-if="loadFailed" class="profile-state" role="alert" data-cy="profile-load-error">
			<UiIcon :icon="mdiAlertCircleOutline" :size="36" aria-hidden="true" />
			<p>{{ $t("profile.load-failed") }}</p>
			<UiButton
				color="primary"
				variant="outlined"
				:prepend-icon="mdiRefresh"
				@click="loadProfile"
			>
				{{ $t("common.retry") }}
			</UiButton>
		</div>

		<template v-else-if="profile">
			<UiCard class="profile-card" data-cy="profile-card">
				<div
					class="profile-banner"
					:style="{ '--profile-hue': hue }"
					aria-hidden="true"
				></div>
				<div class="profile-body">
					<div class="profile-avatar">
						<UserAvatar :name="profile.username" :src="profile.avatarUrl" size="lg" />
					</div>
					<div class="profile-meta">
						<h2 class="profile-name">{{ profile.username }}</h2>
						<p class="profile-bio" :class="{ empty: !profile.bio }">
							{{ profile.bio || $t("profile.no-bio") }}
						</p>
						<p v-if="memberSince" class="profile-since">
							{{ $t("profile.member-since", { date: memberSince }) }}
						</p>
						<span
							v-if="profile.profileHidden"
							class="profile-hidden"
							data-cy="profile-hidden"
						>
							{{ $t("profile.hidden-badge") }}
						</span>
					</div>
				</div>
			</UiCard>

			<section class="profile-rooms">
				<h2>{{ $t("profile.rooms") }}</h2>
				<div
					v-if="profile.ownedRooms.length === 0"
					class="profile-state"
					data-cy="profile-no-rooms"
				>
					<p>{{ $t("profile.no-rooms") }}</p>
				</div>
				<ul v-else class="room-grid" data-cy="profile-rooms">
					<li v-for="room in profile.ownedRooms" :key="room.name">
						<RoomCard :room="room" />
					</li>
				</ul>
			</section>
		</template>
		<ReportDialog
			v-model="reportOpen"
			target-type="user"
			:target-id="profile?.username || username"
			:target-label="profile?.username || username"
		/>
	</section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import {
	mdiAccountOutline,
	mdiAlertCircleOutline,
	mdiArrowLeft,
	mdiPencilOutline,
	mdiRefresh,
} from "@mdi/js";
import type { PublicUserProfile } from "ott-common/models/rest-api";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import RoomCard from "@/components/RoomCard.vue";
import UserAvatar from "@/components/UserAvatar.vue";
import UserModerationActions from "@/components/UserModerationActions.vue";
import ReportDialog from "@/components/ReportDialog.vue";
import { ToastStyle } from "@/models/toast";
import { useAppStore, useBlocksStore } from "@/store";
import { avatarHue } from "@/util/avatar";
import toast from "@/util/toast";

const route = useRoute();
const router = useRouter();
const appStore = useAppStore();
const blocksStore = useBlocksStore();
const { t, locale } = useI18n();

const loading = ref(false);
const notFound = ref(false);
const reportOpen = ref(false);
const loadFailed = ref(false);
const isUnblocking = ref(false);
const profile = ref<PublicUserProfile | null>(null);
let requestId = 0;
let controller: AbortController | undefined;
onBeforeUnmount(() => {
	requestId++;
	controller?.abort();
});

const username = computed(() => String(route.params.username ?? ""));
const isBlockedUser = computed(() => blocksStore.isBlocked(username.value.trim()));
const isSelf = computed(
	() =>
		!!appStore.user &&
		!!profile.value &&
		appStore.user.username?.toLowerCase() === profile.value.username.toLowerCase(),
);
const hue = computed(() => avatarHue(profile.value?.username ?? username.value));
const memberSince = computed(() => {
	const timestamp = profile.value?.memberSince;
	if (!timestamp) {
		return "";
	}
	return new Intl.DateTimeFormat(locale.value, {
		year: "numeric",
		month: "long",
	}).format(new Date(timestamp));
});

async function loadProfile() {
	const id = ++requestId;
	controller?.abort();
	profile.value = null;
	loading.value = false;
	const name = username.value.trim();
	if (!name) {
		notFound.value = true;
		return;
	}

	controller = new AbortController();
	loading.value = true;
	notFound.value = false;
	loadFailed.value = false;
	try {
		const resp = await API.get(`/user/profile/${encodeURIComponent(name)}`, {
			signal: controller.signal,
			timeout: 10000,
		});
		if (id !== requestId) {
			return;
		}
		if (!resp.data.success) {
			throw new Error("Failed to load profile");
		}
		profile.value = {
			username: resp.data.username,
			avatarUrl: resp.data.avatarUrl,
			bio: resp.data.bio,
			memberSince: resp.data.memberSince,
			profileHidden: resp.data.profileHidden,
			ownedRooms: resp.data.ownedRooms ?? [],
		};
	} catch (error) {
		if (id !== requestId) {
			return;
		}
		profile.value = null;
		const status = (error as { response?: { status?: number } })?.response?.status;
		if (status === 404) {
			notFound.value = true;
		} else {
			loadFailed.value = true;
		}
	} finally {
		if (id === requestId) {
			loading.value = false;
		}
	}
}

function goBack() {
	if (window.history.length > 1) {
		router.back();
	} else {
		void router.push("/");
	}
}

async function unblockUser() {
	const name = username.value.trim();
	if (!name || isUnblocking.value) {
		return;
	}
	isUnblocking.value = true;
	try {
		await blocksStore.unblockUser(name);
		toast.add({
			style: ToastStyle.Success,
			content: t("moderation.unblocked"),
			duration: 3000,
		});
		await loadProfile();
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: t("moderation.failed"),
			duration: 4000,
		});
	} finally {
		isUnblocking.value = false;
	}
}

watch(username, () => void loadProfile(), { immediate: true });
</script>

<style scoped>
.user-profile {
	width: min(100%, 76rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}
.profile-state {
	display: flex;
	min-height: 30vh;
	align-items: center;
	justify-content: center;
	flex-direction: column;
	gap: 1rem;
	padding: 2rem 1rem;
	border: 1px dashed var(--line-strong);
	border-radius: 0.75rem;
	color: var(--muted-foreground);
	text-align: center;
}
.profile-card {
	overflow: hidden;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow: var(--surface-highlight);
}
.profile-banner {
	height: 6rem;
	background:
		radial-gradient(circle at 18% 120%, hsl(var(--profile-hue) 70% 55% / 55%), transparent 56%),
		radial-gradient(
			circle at 88% -20%,
			hsl(calc(var(--profile-hue) + 55) 65% 50% / 40%),
			transparent 50%
		),
		linear-gradient(
			135deg,
			hsl(var(--profile-hue) 42% 24%),
			hsl(calc(var(--profile-hue) + 38) 36% 16%)
		);
}
.profile-body {
	display: flex;
	align-items: flex-end;
	gap: 1rem;
	padding: 0 1.25rem 1.25rem;
}
.profile-avatar {
	margin-top: -2.6rem;
	border-radius: 999px;
	padding: 4px;
	line-height: 0;
	background: var(--card);
	box-shadow: 0 6px 18px rgb(0 0 0 / 35%);
}
.profile-meta {
	display: flex;
	min-width: 0;
	flex: 1;
	flex-direction: column;
	gap: 0.35rem;
	padding-top: 0.75rem;
}
.profile-name {
	overflow-wrap: anywhere;
	font-family: var(--font-display);
	font-size: clamp(1.35rem, 3vw, 1.75rem);
	font-weight: 600;
	line-height: 1.25;
}
.profile-bio {
	color: var(--foreground);
	font-size: 0.9rem;
	line-height: 1.55;
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}
.profile-bio.empty {
	color: var(--muted-foreground);
	font-style: italic;
}
.profile-since {
	color: var(--muted-foreground);
	font-size: 0.8rem;
}
.profile-hidden {
	align-self: flex-start;
	border-radius: 999px;
	padding: 0.15rem 0.55rem;
	background: color-mix(in srgb, var(--signal) 16%, transparent);
	color: var(--signal);
	font-size: 0.72rem;
}
.profile-rooms {
	margin-top: 1.75rem;
}
.profile-rooms > h2 {
	margin-bottom: 1rem;
	font-family: var(--font-display);
	font-size: 1.25rem;
	font-weight: 600;
}
.room-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
	gap: 1.25rem;
	margin: 0;
	padding: 0;
	list-style: none;
}
.room-grid > li {
	min-width: 0;
}
@media (max-width: 600px) {
	.room-grid {
		grid-template-columns: minmax(0, 1fr);
		gap: 0.75rem;
	}
	.profile-body {
		align-items: flex-start;
		flex-direction: column;
		gap: 0.5rem;
	}
	.profile-avatar {
		margin-top: -2.2rem;
	}
	.profile-meta {
		padding-top: 0;
	}
}
</style>
