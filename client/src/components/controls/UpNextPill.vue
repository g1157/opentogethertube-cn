<template>
	<div
		v-if="visible"
		class="up-next-pill"
		role="status"
		aria-live="polite"
		data-cy="up-next-pill"
		@pointerdown.stop
		@click.stop
	>
		<div class="up-next-ring" aria-hidden="true">
			<svg width="38" height="38" viewBox="0 0 38 38">
				<circle class="ring-track" cx="19" cy="19" :r="RING_RADIUS" />
				<circle
					class="ring-progress"
					cx="19"
					cy="19"
					:r="RING_RADIUS"
					:stroke-dasharray="CIRCUMFERENCE"
					:stroke-dashoffset="dashOffset"
				/>
			</svg>
			<span class="up-next-count tabular-nums">{{ remainingSeconds }}</span>
		</div>
		<div class="up-next-copy">
			<span class="up-next-eyebrow label-mono">{{ $t("video.up-next.label") }}</span>
			<span class="up-next-title">{{ nextLabel }}</span>
		</div>
		<div class="up-next-actions">
			<button
				v-if="canSkip"
				type="button"
				class="up-next-play-btn"
				data-cy="up-next-play-now"
				@click="playNow"
			>
				{{ $t("video.up-next.play-now") }}
			</button>
			<button
				type="button"
				class="up-next-dismiss-btn"
				:aria-label="$t('common.close')"
				data-cy="up-next-dismiss"
				@click="dismiss"
			>
				<v-icon :icon="mdiClose" size="18" aria-hidden="true" />
			</button>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import type { QueueItem } from "ott-common/models/video";
import { computed, ref, watch } from "vue";
import { nowPlayingDetails } from "@/util/now-playing";

const WINDOW_SECONDS = 15;
const RING_RADIUS = 15;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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
	if (
		!props.currentSource ||
		props.currentSource.isLive ||
		!Number.isFinite(props.duration) ||
		props.duration <= 0 ||
		!Number.isFinite(props.currentTime)
	) {
		return Infinity;
	}
	return props.duration - props.currentTime;
});

const visible = computed(
	() =>
		props.isPlaying &&
		Boolean(props.nextItem) &&
		remaining.value > 0.5 &&
		remaining.value <= WINDOW_SECONDS &&
		dismissedForKey.value !== sourceKey.value,
);

const remainingSeconds = computed(() => Math.max(1, Math.ceil(remaining.value)));

const dashOffset = computed(() => {
	const ratio = Math.min(1, Math.max(0, remaining.value / WINDOW_SECONDS));
	return CIRCUMFERENCE * (1 - ratio);
});

const nextLabel = computed(() => {
	const details = nowPlayingDetails(props.nextItem);
	if (details.episode) {
		return [details.episode, details.title].filter(Boolean).join(" · ");
	}
	return details.title || props.nextItem?.id || "";
});

function playNow(): void {
	emit("play-next");
}

function dismiss(): void {
	dismissedForKey.value = sourceKey.value;
}
</script>

<style lang="scss" scoped>
.up-next-pill {
	position: absolute;
	right: 16px;
	bottom: 72px;
	z-index: 20;
	display: flex;
	align-items: center;
	gap: 12px;
	max-width: min(380px, calc(100% - 32px));
	padding: 10px 10px 10px 12px;
	border: 1px solid var(--glass-border);
	border-radius: var(--glass-radius);
	background: var(--glass-bg);
	backdrop-filter: var(--glass-blur);
	box-shadow: var(--glass-shadow);
	color: var(--popover-foreground);
}

.up-next-ring {
	position: relative;
	flex: 0 0 38px;
	width: 38px;
	height: 38px;
	display: grid;
	place-items: center;
}

.up-next-ring svg {
	width: 38px;
	height: 38px;
	transform: rotate(-90deg);
}

.ring-track,
.ring-progress {
	fill: none;
	stroke-width: 2.5;
}

.ring-track {
	stroke: var(--line-strong);
}

.ring-progress {
	stroke: var(--primary);
	stroke-linecap: round;
	transition: stroke-dashoffset 0.25s linear;
}

.up-next-count {
	position: absolute;
	font-size: 0.78rem;
	font-weight: 600;
	color: var(--popover-foreground);
}

.up-next-copy {
	min-width: 0;
	flex: 1;
	display: grid;
	gap: 1px;
}

.up-next-eyebrow {
	color: var(--muted-foreground);
	text-transform: uppercase;
}

.up-next-title {
	font-size: 0.9rem;
	font-weight: 550;
	color: var(--popover-foreground);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.up-next-actions {
	flex: 0 0 auto;
	display: flex;
	align-items: center;
	gap: 4px;
}

.up-next-play-btn {
	min-height: 32px;
	padding: 0 12px;
	border: none;
	border-radius: var(--r-pill);
	background: var(--primary);
	color: var(--primary-foreground);
	font: inherit;
	font-size: 0.82rem;
	font-weight: 600;
	cursor: pointer;
	white-space: nowrap;
}

.up-next-dismiss-btn {
	display: inline-grid;
	place-items: center;
	width: 32px;
	height: 32px;
	padding: 0;
	border: none;
	border-radius: 50%;
	background: transparent;
	color: var(--muted-foreground);
	cursor: pointer;
}

.up-next-dismiss-btn:hover {
	background: var(--line);
	color: var(--popover-foreground);
}

@media (max-width: 520px) {
	.up-next-pill {
		left: 12px;
		right: 12px;
		bottom: 72px;
		max-width: none;
	}
}

@media (pointer: coarse) {
	.up-next-play-btn {
		min-height: 40px;
	}

	.up-next-dismiss-btn {
		min-width: 40px;
		min-height: 40px;
	}
}

@media (prefers-reduced-motion: reduce) {
	.ring-progress {
		transition: none;
	}
}
</style>
