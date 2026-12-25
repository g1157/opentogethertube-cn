<template>
	<div class="home" :lang="$i18n.locale">
		<section class="hero" aria-labelledby="home-title">
			<picture class="hero-art" aria-hidden="true">
				<source media="(max-width: 660px) and (orientation: portrait)" :srcset="smallArt" />
				<img :src="wideArt" width="1800" height="1060" alt="" fetchpriority="high" />
			</picture>
			<div class="inner">
				<div class="hero-copy">
					<h1 id="home-title">{{ $t("landing.hero.title") }}</h1>
					<p class="hero-description">{{ $t("landing.hero.description") }}</p>
					<form class="hero-quickstart" novalidate @submit.prevent="startWithLink">
						<div
							class="quickstart-field"
							data-cy="home-quickstart-url"
							:class="{ invalid }"
						>
							<UiIcon :icon="mdiLinkVariant" size="21" aria-hidden="true" />
							<input
								ref="entry"
								v-model="quickUrl"
								type="url"
								inputmode="url"
								autocomplete="off"
								autocapitalize="none"
								:spellcheck="false"
								:aria-label="$t('landing.quickstart.placeholder')"
								aria-describedby="quickstart-hint"
								:aria-invalid="invalid"
								:placeholder="$t('landing.quickstart.placeholder')"
								:disabled="busy"
								@input="invalid = false"
							/>
							<button
								v-if="quickUrl"
								type="button"
								:disabled="busy"
								:aria-label="$t('landing.quickstart.clear')"
								data-cy="home-quickstart-clear"
								@click="clear"
							>
								<UiIcon :icon="mdiClose" size="18" />
							</button>
						</div>
						<div class="hero-buttons">
							<UiButton
								v-if="quickUrl.trim()"
								color="primary"
								type="submit"
								:loading="busy"
								size="large"
								variant="flat"
								:prepend-icon="mdiPlay"
								data-cy="home-quickstart-start"
							>
								{{
									$t(
										joinRoom
											? "landing.quickstart.join"
											: "landing.quickstart.action",
									)
								}}
							</UiButton>
							<UiButton
								v-else
								type="button"
								color="primary"
								size="large"
								variant="flat"
								:loading="busy"
								:prepend-icon="mdiPlus"
								data-cy="home-create"
								@click="createTempRoom"
							>
								{{ $t("landing.hero.btns.create") }}
							</UiButton>
							<UiButton
								variant="text"
								size="large"
								to="/rooms"
								:append-icon="mdiArrowRight"
								>{{ $t("landing.hero.btns.browse") }}</UiButton
							>
						</div>
						<p id="quickstart-hint" aria-live="polite" :class="{ invalid }">
							<template v-if="invalid">{{
								$t("landing.quickstart.invalid")
							}}</template>
							<template v-else-if="joinRoom">{{
								$t("landing.quickstart.joining", { room: joinRoom })
							}}</template>
							<template v-else-if="!quickUrl.trim()">{{
								$t("landing.quickstart.hint")
							}}</template>
						</p>
					</form>
				</div>
			</div>
		</section>

		<div class="inner home-content">
			<section
				v-if="recentRooms.length || removed"
				class="recent-section"
				data-cy="recent-rooms"
			>
				<header>
					<h2>{{ $t("landing.recent.title") }}</h2>
					<div v-if="removed" class="undo" role="status">
						{{ $t("landing.recent.removed") }}
						<button type="button" @click="undo" data-cy="recent-undo">
							{{ $t("landing.recent.undo") }}
						</button>
					</div>
				</header>
				<ScreeningTicket
					v-if="upcomingScreening"
					class="home-screening-ticket"
					:title="roomName(upcomingScreening)"
					:starts-at="upcomingScreening.startsAt"
					:now="clock"
					:room-url="ticketRoomUrl"
				>
					<template #action>
						<UiButton
							size="small"
							color="primary"
							variant="flat"
							:to="{ name: 'room', params: { roomId: upcomingScreening.name } }"
						>
							{{ $t("room.ticket.enter-room") }}
						</UiButton>
					</template>
				</ScreeningTicket>
				<ul class="recent-list">
					<li
						v-for="{ room, points, seen } in recentRooms"
						:key="room.name"
						class="recent-item"
					>
						<router-link
							class="recent-link"
							:to="{ name: 'room', params: { roomId: room.name } }"
						>
							<UiIcon
								:icon="
									!points.length || room.position === undefined
										? mdiHistory
										: mdiBookmarkOutline
								"
								size="23"
							/>
							<span class="room-info">
								<strong :title="room.title || room.name">{{
									roomName(room)
								}}</strong>
								<span v-for="point in points" :key="point" class="recent-point">{{
									point
								}}</span>
								<span class="recent-meta">
									{{
										$t(
											room.permanent
												? "landing.recent.kept"
												: "landing.recent.temporary",
										)
									}}
									· {{ seen }}
								</span>
							</span>
						</router-link>
						<button
							class="recent-forget"
							type="button"
							:aria-label="$t('landing.recent.forget', { room: roomName(room) })"
							@click="forget(room)"
						>
							<UiIcon :icon="mdiClose" size="17" />
						</button>
					</li>
				</ul>
			</section>
			<section class="steps-section">
				<h2>{{ $t("landing.steps.title") }}</h2>
				<ol class="steps">
					<li v-for="(step, i) in steps" :key="step">
						<h3>
							<span aria-hidden="true">0{{ i + 1 }}</span
							>{{ $t(`landing.steps.items.${step}.title`) }}
						</h3>
						<p>{{ $t(`landing.steps.items.${step}.text`) }}</p>
					</li>
				</ol>
				<p class="sources">
					<strong>{{ $t("landing.sources.label") }}</strong>
					{{ supportedSources.join(" · ") }}
				</p>
			</section>
			<section class="features">
				<h2>{{ $t("landing.features.title") }}</h2>
				<div>
					<details v-for="feature in features" :key="feature">
						<summary>{{ $t(`landing.features.${feature}.title`) }}</summary>
						<p>{{ $t(`landing.features.${feature}.text`) }}</p>
					</details>
				</div>
			</section>

			<aside class="oss-strip" :aria-label="$t('landing.upstream.title')">
				<div class="oss-strip-copy">
					<UiIcon :icon="mdiSourceBranch" size="16" class="oss-icon" aria-hidden="true" />
					<span>{{ $t("landing.oss.summary") }}</span>
				</div>
				<div class="oss-strip-links">
					<a :href="sourceUrl" target="_blank" rel="noopener noreferrer">
						{{ $t("landing.hero.btns.source") }}
					</a>
					<a :href="upstreamUrl" target="_blank" rel="noopener noreferrer">
						{{ $t("landing.upstream.repo") }}
					</a>
					<a
						href="https://github.com/g1157/opentogethertube-cn/issues"
						target="_blank"
						rel="noopener noreferrer"
					>
						{{ $t("landing.oss.issues") }}
					</a>
					<a
						href="https://github.com/sponsors/dyc3"
						target="_blank"
						rel="noopener noreferrer"
					>
						{{ $t("landing.upstream.sponsor") }}
					</a>
				</div>
			</aside>

			<p class="home-disclaimer">{{ $t("footer.disclaimer") }}</p>
			<AppFooter />
		</div>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiArrowRight,
	mdiBookmarkOutline,
	mdiClose,
	mdiHistory,
	mdiLinkVariant,
	mdiPlay,
	mdiPlus,
	mdiSourceBranch,
} from "@mdi/js";
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from "vue";
import { useDocumentVisibility } from "@vueuse/core";
import type { RoomListItem } from "ott-common/models/rest-api";
import { Visibility } from "ott-common/models/types";
import { API } from "@/common-http";
import { useRouter } from "vue-router";
import wideArt from "@/assets/moonlight.webp";
import smallArt from "@/assets/moonlight-small.webp";
import { parseStartLink } from "@/util/room-invite";
import { useI18n } from "vue-i18n";
import AppFooter from "@/components/AppFooter.vue";
const ScreeningTicket = defineAsyncComponent(() => import("@/components/ScreeningTicket.vue"));
import { isEdgePreview } from "@/edge-preview";
import { useMiscStore, useAppStore } from "@/store";
import { createRoomHelper } from "@/util/roomcreator";
import { useRecentRooms } from "@/components/composables/recent-rooms";
import { forgetRoom, restoreRecentRoom, type RecentRoom } from "@/util/recent-rooms";

const miscStore = useMiscStore();
const appStore = useAppStore();
const { t } = useI18n();
const sourceUrl = import.meta.env.VITE_SOURCE_URL || "https://github.com/g1157/opentogethertube-cn";
const upstreamUrl = "https://github.com/dyc3/opentogethertube";

const supportedSources = computed(() =>
	isEdgePreview
		? [
				t("landing.sources.direct"),
				"HLS (.m3u8)",
				"DASH (.mpd)",
				t("landing.sources.manifest"),
				t("landing.sources.subtitles"),
			]
		: [
				t("landing.sources.direct"),
				"HLS (.m3u8)",
				"DASH (.mpd)",
				t("landing.sources.emby"),
				"Bilibili",
				"YouTube",
				"Vimeo",
				"PeerTube",
				t("landing.sources.subtitles"),
			],
);

const steps = ["create", "share", "watch"] as const;

const features = isEdgePreview
	? ["sync-tuning", "enhancement", "audio"]
	: ["room-extras", "sync-tuning", "danmaku", "enhancement", "cinema-control", "audio"];

const router = useRouter();
const entry = ref<HTMLInputElement>();
const invalid = ref(false);
const removed = ref<RecentRoom>();
let undoTimeout: ReturnType<typeof setTimeout> | undefined;
const quickUrl = ref("");
const quickBusy = ref(false);
const storageRevision = ref(0);
const { visits, refresh } = useRecentRooms(() => {
	storageRevision.value++;
	removed.value = undefined;
	clearTimeout(undoTimeout);
});

// Never upload the local visit list. Only show cached times for rooms we can
// still confirm through the public directory. Missing or offline means no hint.
const confirmed = ref(new Set<string>());
const recentRooms = computed(() =>
	visits.value.map(visit =>
		confirmed.value.has(visit.room.name) ? visit : { ...visit, points: [] },
	),
);
const visibility = useDocumentVisibility();
watch(visibility, state => {
	if (state === "visible") {
		refresh();
	}
});
watch(
	() =>
		visibility.value === "visible" && visits.value.some(visit => visit.points.length > 0)
			? storageRevision.value
			: null,
	async (revision, _, onCleanup) => {
		confirmed.value = new Set();
		if (revision === null) {
			return;
		}
		const controller = new AbortController();
		onCleanup(() => controller.abort());
		try {
			const remaining = new Set(
				visits.value.filter(v => v.points.length).map(v => v.room.name),
			);
			const open = new Set<string>();
			let offset = 0;
			const deadline = Date.now() + 8000;
			while (
				remaining.size &&
				offset < 2000 &&
				Date.now() < deadline &&
				!controller.signal.aborted
			) {
				const response = await API.get<
					{ names: string[]; nextOffset: number | null } | RoomListItem[]
				>("/room/list", {
					params: { view: "open-names", limit: 200, offset },
					signal: controller.signal,
					timeout: Math.max(1, deadline - Date.now()),
				});
				if (controller.signal.aborted) {
					return;
				}
				const page = response.data;
				// Older servers return a regular first page. Never infer visibility from missing fields.
				const names = Array.isArray(page)
					? page
							.filter(
								room =>
									room.visibility === Visibility.Public &&
									room.hasPassword === false &&
									room.isTemporary === false,
							)
							.map(room => room.name)
					: page.names;
				for (const name of names) {
					if (remaining.delete(name)) {
						open.add(name);
					}
				}
				if (Array.isArray(page) || page.nextOffset !== offset + 200) {
					break;
				}
				confirmed.value = new Set(open);
				offset = page.nextOffset;
			}
			if (!controller.signal.aborted) {
				confirmed.value = open;
			}
		} catch {
			// The room link and local visit date remain usable without the directory.
		}
	},
	{ immediate: true },
);

const busy = computed(() => quickBusy.value || miscStore.isLoadingCreateRoom);
const target = computed(() =>
	parseStartLink(quickUrl.value, window.location.origin, appStore.shortUrl),
);
const joinRoom = computed(() =>
	target.value && "room" in target.value ? target.value.room : undefined,
);

const clock = ref(Date.now());
const clockInterval = window.setInterval(() => {
	clock.value = Date.now();
}, 30_000);

const upcomingScreening = computed(() => {
	let soonest: (RecentRoom & { startsAt: number }) | null = null;
	for (const { room } of recentRooms.value) {
		if (
			typeof room.startsAt === "number" &&
			room.startsAt > clock.value &&
			(!soonest || room.startsAt < soonest.startsAt)
		) {
			soonest = { ...room, startsAt: room.startsAt };
		}
	}
	return soonest;
});

const ticketRoomUrl = computed(() =>
	upcomingScreening.value
		? `${window.location.origin}/room/${encodeURIComponent(upcomingScreening.value.name)}`
		: "",
);

onBeforeUnmount(() => {
	clearTimeout(undoTimeout);
	clearInterval(clockInterval);
});

function clear() {
	quickUrl.value = "";
	invalid.value = false;
	entry.value?.focus();
}

async function createTempRoom() {
	if (miscStore.isLoadingCreateRoom) {
		return;
	}
	try {
		await createRoomHelper();
	} catch {
		// The shared helper already displays the failure and clears the loading state.
	}
}

async function startWithLink() {
	if (!quickUrl.value.trim() || busy.value) {
		return;
	}
	const link = target.value;
	if (!link) {
		invalid.value = true;
		entry.value?.focus();
		return;
	}
	quickBusy.value = true;
	try {
		if ("room" in link) {
			await router.push({ name: "room", params: { roomId: link.room } });
		} else {
			await createRoomHelper(undefined, { firstVideoUrl: link.video });
		}
	} catch {
		if ("room" in link) {
			invalid.value = true;
		}
	} finally {
		quickBusy.value = false;
	}
}

function forget(room: RecentRoom) {
	if (!forgetRoom(room.name)) {
		return;
	}
	removed.value = room;
	refresh();
	clearTimeout(undoTimeout);
	undoTimeout = setTimeout(() => {
		removed.value = undefined;
	}, 8000);
}

function undo() {
	if (!removed.value) {
		return;
	}
	restoreRecentRoom(removed.value);
	removed.value = undefined;
	refresh();
	clearTimeout(undoTimeout);
}

const GENERATED_ROOM_NAME = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
function roomName(room: RecentRoom): string {
	if (room.title.trim() || !GENERATED_ROOM_NAME.test(room.name)) {
		return room.title.trim() || room.name;
	}
	return t("landing.recent.unnamed", { id: room.name.slice(0, 8) });
}
</script>

<style scoped>
.home {
	color: var(--foreground);
	background: var(--background);
	font-family: var(--font-body);
}
.inner {
	width: min(100%, 1360px);
	margin-inline: auto;
	padding-inline: clamp(1.25rem, 6vw, 5rem);
}
.hero {
	position: relative;
	isolation: isolate;
	display: grid;
	align-items: center;
	min-height: clamp(460px, 39vw, 640px);
	border-bottom: 1px solid var(--line);
}
.hero-art {
	position: absolute;
	inset: 0 0 0 auto;
	width: min(74%, 1280px);
	z-index: -1;
	mask-image: linear-gradient(to right, transparent 14%, rgb(0 0 0 / 10%) 26%, black 52%);
}
.hero-art img {
	width: 100%;
	height: 100%;
	display: block;
	object-fit: cover;
	object-position: 58% 50%;
}
.hero-copy {
	padding-block: 56px;
	width: min(49%, 540px);
}
h1,
h2,
h3 {
	font-family: var(--font-display);
	font-weight: 600;
}
h1 {
	margin: 0;
	font-size: clamp(2.2rem, 4.25vw, 3.95rem);
	letter-spacing: -0.03em;
	line-height: 1.16;
	text-wrap: balance;
}
.hero-description {
	font-size: clamp(1rem, 1.22vw, 1.125rem);
	line-height: 1.75;
	margin: 20px 0 28px;
	max-width: 27em;
}
.hero-description,
.steps p,
.sources,
.features p,
.oss-strip,
.home-disclaimer,
.recent-meta,
.recent-forget,
.undo,
#quickstart-hint {
	color: var(--muted-foreground);
}
.hero-quickstart {
	max-width: 29rem;
}
.quickstart-field {
	display: flex;
	align-items: center;
	gap: 12px;
	padding-inline: 16px 4px;
	border-radius: 12px;
	background: var(--card);
	border: 1px solid var(--line-strong);
	color: var(--muted-foreground);
	transition:
		border-color 160ms var(--ease-cinema),
		box-shadow 160ms var(--ease-cinema);
}
.quickstart-field input {
	min-width: 0;
	width: 100%;
	border: none;
	outline: none;
	color: var(--foreground);
	height: 54px;
	font: inherit;
}
.quickstart-field input::placeholder {
	color: var(--muted-foreground);
	opacity: 1;
}
.quickstart-field:focus-within {
	outline: 2px solid var(--primary);
	outline-offset: 3px;
}
.quickstart-field button,
.recent-forget {
	flex: 0 0 44px;
	height: 44px;
	border-radius: 50%;
}
.hero-buttons {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
	margin-top: 16px;
}
.hero-buttons .ott-btn {
	min-height: 46px;
	text-transform: none;
	letter-spacing: 0;
	border-radius: 10px;
	font-weight: 600;
}
#quickstart-hint {
	min-height: 1.5em;
	margin-top: 12px;
	font-size: 0.875rem;
	overflow-wrap: anywhere;
}
#quickstart-hint.invalid {
	color: var(--foreground);
}
.quickstart-field.invalid {
	border-color: rgb(var(--v-theme-error));
}
.home :is(a, button, summary):focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 3px;
}
.home-content section {
	padding-block: clamp(28px, 3.2vw, 54px);
	border-bottom: 1px solid var(--line);
}
h2 {
	font-size: clamp(1.35rem, 2vw, 1.75rem);
	line-height: 1.3;
	letter-spacing: -0.03em;
}
.recent-section header,
.undo,
.oss-strip,
.oss-strip-links {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px 18px;
}
.recent-section header,
.oss-strip {
	justify-content: space-between;
}
.home-screening-ticket {
	margin: 16px 0 14px;
}
.recent-list,
.steps {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 16px clamp(16px, 3vw, 40px);
	padding: 0;
	margin: 24px 0 0;
	list-style: none;
}
.recent-item {
	display: flex;
	align-items: center;
	gap: 4px;
	background: var(--card);
	border: 1px solid var(--line);
	border-radius: 12px;
	padding-inline: 0 6px;
	box-shadow: var(--surface-highlight);
	transition:
		border-color 160ms var(--ease-cinema),
		background-color 160ms var(--ease-cinema),
		transform 160ms var(--ease-cinema),
		box-shadow 160ms var(--ease-cinema);
}
.recent-item:focus-within,
.recent-item:hover {
	border-color: var(--line-strong);
	background: var(--surface-2);
	transform: translateY(-1px);
	box-shadow: var(--surface-highlight), var(--shadow-panel);
}
.recent-link {
	flex: 1;
	display: flex;
	align-items: center;
	gap: 14px;
	min-width: 0;
	padding: 15px 0 15px 16px;
	color: var(--foreground);
	text-decoration: none;
}
.recent-point,
.recent-link .ott-icon,
.undo button,
.oss-strip a:hover,
.steps h3 span {
	color: var(--primary);
}
.room-info {
	display: grid;
	gap: 3px;
	min-width: 0;
}
.room-info strong {
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.recent-point,
.recent-meta,
.undo {
	font-size: 0.84rem;
	font-variant-numeric: tabular-nums;
}
.undo button {
	min-height: 44px;
	padding: 0 8px;
}
.recent-forget:hover,
.quickstart-field button:hover {
	color: var(--foreground);
	background: var(--line);
}
.steps h3 {
	display: flex;
	align-items: center;
	gap: 14px;
	font-size: 1.125rem;
}
.steps h3 span {
	font: 500 0.95rem var(--font-mono);
}
.steps p,
.features p {
	margin: 10px 0 0;
	font-size: 0.95rem;
	line-height: 1.8;
}
.sources {
	margin: 30px 0 0;
	font-size: 0.85rem;
	line-height: 1.9;
}
.sources strong {
	color: var(--foreground);
	display: block;
	font-weight: 550;
}
.features {
	display: grid;
	gap: 28px;
	grid-template-columns: 1fr 2fr;
}
.features details + details {
	border-top: 1px solid var(--line);
}
.features summary {
	display: flex;
	align-items: center;
	justify-content: space-between;
	cursor: pointer;
	list-style: none;
	padding: 16px 0;
	font-weight: 550;
}
.features summary::-webkit-details-marker {
	display: none;
}
.features summary::after {
	content: "+";
	color: var(--primary);
	font-size: 1.2rem;
}
.features details[open] summary::after {
	content: "−";
}
.features p {
	margin: 0 2rem 20px 0;
}
.oss-strip {
	padding: 32px 0 16px;
	font-size: 0.875rem;
}
.oss-strip a {
	display: inline-flex;
	align-items: center;
	min-height: 44px;
	color: var(--foreground);
	text-decoration: none;
}
.home-disclaimer {
	font-size: 0.8rem;
	margin: 0 0 24px;
}
@media (max-width: 980px) {
	.recent-list {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.hero-copy {
		width: 51%;
		padding-block: 36px;
	}
	.hero-art {
		width: 68%;
		mask-image: linear-gradient(to right, transparent 23%, black 54%);
	}
	.hero-buttons .ott-btn {
		padding-inline: 14px;
		font-size: 0.94rem;
	}
	.inner {
		padding-inline: 4vw;
	}
}
@media (max-width: 740px) {
	.steps,
	.features {
		grid-template-columns: 1fr;
		gap: 18px;
	}
	.steps p {
		margin-top: 4px;
	}
}
@media (max-width: 660px) and (orientation: portrait), (max-width: 530px) {
	.hero {
		display: block;
		min-height: 0;
	}
	.hero-art {
		position: relative;
		display: block;
		width: 100%;
		height: clamp(210px, 63vw, 324px);
		mask-image: linear-gradient(black 81%, transparent);
	}
	.hero-art img {
		object-position: 50% 49%;
	}
	.hero-copy {
		width: 100%;
		padding: 12px 0 24px;
	}
	.inner {
		padding-inline: 18px;
	}
	h1 {
		font-size: clamp(1.76rem, 8.6vw, 2.4rem);
	}
	.hero-description {
		margin: 12px 0 18px;
		font-size: 0.96rem;
	}
	.hero-quickstart {
		max-width: none;
	}
	.quickstart-field input {
		height: 48px;
	}
	.quickstart-field {
		padding-inline-start: 12px;
		gap: 8px;
	}
	.hero-buttons {
		margin-top: 12px;
		gap: 4px;
	}
	.hero-buttons .ott-btn {
		padding-inline: 12px;
		font-size: 0.9rem;
		flex: 1 1 auto;
	}
	.recent-list {
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
		margin-top: 16px;
	}
}
@media (orientation: landscape) and (max-height: 540px) and (min-width: 531px) {
	.hero {
		min-height: calc(100svh - 50px);
	}
	.inner {
		padding-inline: 3.5vw;
	}
	.hero-copy {
		padding-block: 16px;
		width: 54%;
	}
	h1 {
		font-size: clamp(1.7rem, 4vw, 2.25rem);
	}
	.hero-description {
		margin: 10px 0 14px;
		font-size: 0.94rem;
		line-height: 1.5;
	}
	.quickstart-field input {
		height: 44px;
	}
	.hero-buttons {
		margin-top: 12px;
		gap: 6px;
	}
	.hero-buttons .ott-btn {
		padding-inline: 12px;
		font-size: 0.86rem;
	}
	#quickstart-hint {
		margin-top: 6px;
		font-size: 0.78rem;
	}
}
</style>
