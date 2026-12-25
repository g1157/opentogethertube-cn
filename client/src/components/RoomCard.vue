<template>
	<router-link
		class="room-ticket"
		:to="'/room/' + encodeURIComponent(room.name)"
		data-cy="room-card"
		@mouseenter="preloadRoomView"
		@focus="preloadRoomView"
		@touchstart.passive="preloadRoomView"
	>
		<div class="room-cover">
			<UiImg
				v-if="hasThumbnail"
				class="room-thumbnail"
				:src="thumbnailSrc"
				:aspect-ratio="1.8"
				alt=""
				cover
				@error="thumbnailError = true"
			/>
			<div
				v-else
				class="room-poster-fallback"
				:style="{ 'background': poster.gradient, '--poster-accent': poster.accent }"
				aria-hidden="true"
			>
				<span class="poster-sprockets"></span>
				<span class="poster-monogram">{{ poster.monogram }}</span>
				<span v-if="room.isPlaying" class="poster-live-dot"></span>
			</div>
		</div>
		<div class="room-details">
			<div class="room-meta">
				<span class="room-type" :class="{ permanent: !room.isTemporary }">
					{{ room.isTemporary ? $t("room.title-temp") : $t("room-list.permanent-room") }}
				</span>
				<span class="room-flags">
					<span v-if="room.hasPassword" class="room-lock" data-cy="room-password-badge">
						<UiIcon :icon="mdiLockOutline" :size="14" aria-hidden="true" />
						{{ $t("room-list.password-protected") }}
					</span>
					<span v-if="room.isPlaying" class="room-playing" data-cy="room-playing-badge">
						<UiIcon :icon="mdiPlayCircleOutline" :size="14" aria-hidden="true" />
						{{ $t("room-list.playing") }}
					</span>
					<span class="room-viewers" data-cy="room-viewers">
						<UiIcon :icon="mdiAccountMultiple" :size="16" aria-hidden="true" />
						{{ $t("room-list.viewers", { count: room.users }) }}
					</span>
				</span>
			</div>
			<h2 class="room-title">
				{{ room.title?.trim() || (room.isTemporary ? $t("room.title-temp") : room.name) }}
			</h2>
			<p class="room-description">
				{{ room.description || $t("room-list.no-description") }}
			</p>
			<div v-if="room.owner" class="room-owner" data-cy="room-owner">
				<UserAvatar :name="room.owner.username" :src="room.owner.avatarUrl" size="sm" />
				<span class="room-owner-name">{{ room.owner.username }}</span>
			</div>
			<div class="room-video" :class="{ empty: !videoTitle }">
				<UiIcon :icon="mdiPlayCircleOutline" :size="18" aria-hidden="true" />
				<span :title="videoTitle" data-cy="room-video-title">
					{{ videoTitle || $t("room-list.nothing-playing") }}
				</span>
			</div>
		</div>
		<div class="ticket-entry">
			<span>{{ $t("room-list.enter") }}</span>
			<UiIcon :icon="mdiArrowRight" :size="18" aria-hidden="true" />
		</div>
	</router-link>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { mdiAccountMultiple, mdiArrowRight, mdiLockOutline, mdiPlayCircleOutline } from "@mdi/js";
import type { RoomListItem } from "ott-common/models/rest-api";
import UserAvatar from "@/components/UserAvatar.vue";
import { preloadRoomView } from "@/router";
import { nowPlayingDetails } from "@/util/now-playing";
import { roomPosterStyle } from "@/util/poster-palette";

const props = defineProps<{
	room: RoomListItem;
}>();

const videoTitle = computed(() => nowPlayingDetails(props.room.currentSource).title);
const thumbnailError = ref(false);
watch(
	() => props.room.currentSource?.thumbnail,
	() => {
		thumbnailError.value = false;
	},
);
const thumbnailSrc = computed(() => props.room.currentSource?.thumbnail ?? "");
const hasThumbnail = computed(() => Boolean(thumbnailSrc.value) && !thumbnailError.value);
const displayTitle = computed(
	() => props.room.title?.trim() || (props.room.isTemporary ? "" : props.room.name),
);
const poster = computed(() => roomPosterStyle(props.room.name, displayTitle.value));
</script>

<style scoped>
.room-ticket {
	display: flex;
	height: 100%;
	flex-direction: column;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	overflow: hidden;
	background: var(--card);
	box-shadow: var(--surface-highlight);
	color: var(--foreground);
	text-decoration: none;
	transition:
		border-color 180ms var(--ease-cinema),
		transform 180ms var(--ease-cinema),
		box-shadow 180ms var(--ease-cinema);
}
.room-ticket:hover,
.room-ticket:focus-visible {
	border-color: var(--line-strong);
	transform: translateY(-2px);
	box-shadow:
		var(--surface-highlight),
		0 14px 32px -16px rgb(0 0 0 / 0.55);
}
.room-ticket:focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 3px;
}
.room-cover {
	position: relative;
	aspect-ratio: 1.8;
	flex: none;
	border-bottom: 1px solid var(--line);
	overflow: hidden;
	background: var(--ink);
}
.room-thumbnail {
	width: 100%;
	height: 100%;
	background: var(--background);
}
.room-poster-fallback {
	position: relative;
	display: grid;
	place-items: center;
	width: 100%;
	height: 100%;
}
.room-poster-fallback::after {
	content: "";
	position: absolute;
	inset: 0;
	pointer-events: none;
	background: radial-gradient(circle at 50% 45%, transparent 32%, rgb(0 0 0 / 0.34) 100%);
}
.poster-sprockets {
	position: absolute;
	inset: 8px 10px auto;
	border-top: 2px dashed rgb(255 255 255 / 0.14);
}
.poster-live-dot {
	position: absolute;
	top: 10px;
	right: 12px;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: var(--poster-accent);
}
.poster-monogram {
	position: relative;
	z-index: 1;
	display: grid;
	place-items: center;
	width: 54px;
	height: 54px;
	border: 1px solid var(--poster-accent);
	border-radius: 14px;
	background: rgb(0 0 0 / 0.28);
	color: #f8fafc;
	font-size: 1.45rem;
	font-weight: 700;
}
.room-details {
	display: flex;
	flex: 1;
	flex-direction: column;
	gap: 0.7rem;
	padding: 1rem;
}
.room-meta {
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 0.5rem;
	font-size: 0.72rem;
}
.room-type {
	border: 1px solid var(--line-strong);
	border-radius: 0.25rem;
	padding: 0.2rem 0.45rem;
	color: var(--muted-foreground);
}
.room-type.permanent {
	color: var(--signal);
}
.room-flags {
	display: inline-flex;
	align-items: center;
	gap: 0.6rem;
}
.room-lock {
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	color: var(--signal);
	white-space: nowrap;
}
.room-playing {
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	color: var(--success);
	white-space: nowrap;
}
.room-viewers {
	display: inline-flex;
	align-items: center;
	gap: 0.35rem;
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
.room-title {
	display: -webkit-box;
	overflow: hidden;
	font-family: var(--font-display);
	font-size: 1.3rem;
	font-weight: 600;
	line-height: 1.35;
	overflow-wrap: anywhere;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;
}
.room-description {
	display: -webkit-box;
	min-height: 2.8em;
	overflow: hidden;
	color: var(--muted-foreground);
	font-size: 0.875rem;
	line-height: 1.4;
	overflow-wrap: anywhere;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
}
.room-owner {
	display: flex;
	align-items: center;
	gap: 0.45rem;
	min-width: 0;
	color: var(--muted-foreground);
	font-size: 0.78rem;
}
.room-owner :deep(.user-avatar) {
	--avatar-size: 1.35rem;
	font-size: 0.55rem;
}
.room-owner-name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.room-video {
	display: flex;
	align-items: center;
	gap: 0.5rem;
	margin-top: auto;
	padding-top: 0.35rem;
	color: var(--signal);
	font-size: 0.8rem;
}
.room-video > span {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.room-video.empty {
	color: var(--muted-foreground);
}
.ticket-entry {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	border-top: 1px solid var(--line);
	padding: 0.75rem 1rem;
	background: color-mix(in srgb, var(--surface-2) 55%, transparent);
	color: var(--primary);
	font-size: 0.8rem;
	font-weight: 600;
}
@media (max-width: 600px) {
	.room-ticket {
		flex-direction: row;
		align-items: stretch;
	}
	.room-cover {
		width: 112px;
		min-width: 112px;
		aspect-ratio: auto;
		border-right: 1px solid var(--line);
		border-bottom: 0;
	}
	.room-details {
		min-width: 0;
		gap: 0.35rem;
		padding: 0.65rem 0.75rem;
	}
	.room-meta {
		gap: 0.35rem;
		font-size: 0.7rem;
	}
	.room-title {
		font-size: 1rem;
		line-height: 1.3;
	}
	.room-description {
		min-height: 0;
		font-size: 0.8rem;
		-webkit-line-clamp: 1;
		line-clamp: 1;
	}
	.room-video {
		padding-top: 0.15rem;
		font-size: 0.75rem;
	}
	.ticket-entry {
		display: none;
	}
}
@media (prefers-reduced-motion: reduce) {
	.room-ticket {
		transition: none;
	}
}
</style>
