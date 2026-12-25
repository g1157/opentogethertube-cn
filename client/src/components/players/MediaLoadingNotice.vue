<template>
	<div v-if="visible" class="media-loading-notice" data-cy="media-loading-notice">
		<div class="media-loading-card" :class="{ 'is-refilling': refilling }">
			<UiSpinner
				v-if="refilling"
				indeterminate
				aria-hidden="true"
				size="20"
				width="2"
				color="#92efe1"
			/>
			<strong role="status" aria-live="polite">
				{{ $t(`player.loading.${titleKey}`, round ?? {}) }}
			</strong>
			<UiProgressLinear
				v-if="!preparationFailed && !refilling"
				:indeterminate="!round || round.ready === 0"
				:model-value="round ? round.ready : 0"
				:max="round ? round.total : 100"
				color="primary"
				height="3"
				rounded
				:aria-label="round ? $t('player.loading.round-ready', round) : $t('common.loading')"
			/>
			<p class="loading-timing" aria-live="off">
				<span v-if="round && titleKey !== 'round-ready'">
					{{ $t("player.loading.round-ready", round) }} ·
				</span>
				{{ $t("player.loading.elapsed", { seconds: elapsedSeconds }) }}
				<span v-if="bufferedSeconds !== null">
					·
					{{
						$t(
							refilling
								? "player.loading.buffer-short"
								: "player.loading.buffer-ahead",
							{ seconds: bufferedSeconds },
						)
					}}
				</span>
			</p>
			<UiButton
				v-if="refilling && !(takingLonger && canRetry) && !detailsOpen"
				class="loading-details"
				data-cy="loading-details"
				:aria-label="$t('player.stats.title')"
				:title="$t('player.stats.title')"
				:icon="mdiChartLine"
				variant="text"
				size="44"
				@pointerdown.stop
				@pointerup.stop
				@click.stop="emit('show-stats')"
			/>
			<p v-if="!refilling" class="loading-hint">
				{{ $t(`player.loading.${hintKey}`) }}
			</p>
			<template v-if="takingLonger">
				<p v-if="!refilling" role="status" class="loading-slow">
					{{
						$t(
							preparationFailed
								? "player.loading.resume-failed"
								: "player.loading.slow",
						)
					}}
				</p>
				<UiButton
					v-if="canRetry"
					size="small"
					color="primary"
					class="retry-loading"
					:aria-label="$t('player.retry-local')"
					:title="$t('player.retry-local-hint')"
					data-cy="retry-loading-media"
					@pointerdown.stop
					@pointerup.stop
					@click.stop="emit('retry')"
				>
					{{ $t(refilling ? "player.loading.retry-short" : "player.retry-local") }}
				</UiButton>
			</template>
		</div>
	</div>
</template>

<script setup lang="ts">
import { mdiChartLine } from "@mdi/js";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { PlaybackPreparation } from "ott-common/models/messages";
import type { MediaLoadingState } from "@/util/media-loading-state";

const props = defineProps<{
	state: MediaLoadingState;
	roomPlaying: boolean;
	canRetry: boolean;
	detailsOpen?: boolean;
	preparation?: PlaybackPreparation | null;
	preparationFailed?: boolean;
	resuming?: boolean;
	waitingForViewer?: boolean;
}>();
const emit = defineEmits<{ "retry": []; "show-stats": [] }>();
const elapsedMs = ref(0);
const startedAt = performance.now();
let timer: ReturnType<typeof setInterval> | undefined;

// Do not flash the notice for a brief seek into data that is already available.
const visible = computed(() => elapsedMs.value >= 300);
const elapsedSeconds = computed(() => Math.ceil(elapsedMs.value / 1000));
const round = computed(() => {
	const eligible = props.preparation?.eligible;
	if (props.roomPlaying || props.preparationFailed || !eligible || eligible.length <= 1) {
		return null;
	}
	const ready = new Set(props.preparation?.ready?.map(report => report.clientId));
	return { ready: eligible.filter(id => ready.has(id)).length, total: eligible.length };
});
const waitingForGroup = computed(
	() => props.waitingForViewer && props.state.currentTime !== null && round.value !== null,
);
const takingLonger = computed(
	() => props.preparationFailed || (!waitingForGroup.value && elapsedMs.value >= 15000),
);
const refilling = computed(
	() =>
		props.roomPlaying &&
		!props.resuming &&
		!props.waitingForViewer &&
		props.state.phase === "buffering" &&
		props.state.currentTime !== null &&
		!props.preparationFailed,
);
const titleKey = computed(() => {
	if (refilling.value && takingLonger.value) {
		return "slow-short";
	}
	if (props.preparationFailed) {
		return "resume-retry";
	}
	if (waitingForGroup.value) {
		return props.preparation?.startAt != null ? "round-starting" : "round-ready";
	}
	return props.waitingForViewer && props.state.currentTime !== null
		? "waiting-viewer"
		: (props.state.phase ?? "preparing");
});
const hintKey = computed(() =>
	waitingForGroup.value
		? "wait-group"
		: props.waitingForViewer
			? "wait-together"
			: props.resuming
				? "resume-saved"
				: props.roomPlaying
					? "join-playing"
					: "join-paused",
);
const bufferedSeconds = computed(() => {
	const ahead = props.state.bufferAhead;
	return ahead !== null && Number.isFinite(ahead) && ahead >= 0
		? Math.floor(ahead * 10) / 10
		: null;
});

onMounted(() => {
	timer = setInterval(() => {
		elapsedMs.value = Math.max(0, performance.now() - startedAt);
	}, 250);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped lang="scss">
.media-loading-notice {
	position: absolute;
	inset: var(--details-top-clearance, 0px) 0 0 var(--details-clearance, 0px);
	container-type: size;
	z-index: 4;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 16px 16px max(16px, var(--player-controls-height, 0px));
	pointer-events: none;
}

.media-loading-card {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 10px;
	width: min(360px, 100%);
	padding: 18px;
	border: 1px solid var(--line-strong);
	border-radius: 12px;
	background: color-mix(in srgb, var(--ink) 92%, transparent);
	color: var(--foreground);
	text-align: center;
	font-size: 0.875rem;

	strong {
		font-size: 1rem;
	}

	p {
		margin: 0;
		line-height: 1.5;
	}

	.loading-timing {
		color: var(--text-dim);
		font-variant-numeric: tabular-nums;
	}

	.loading-slow {
		color: var(--warning);
	}

	.ott-btn {
		min-height: 44px;
		pointer-events: auto;
	}
}

@media (max-height: 480px) {
	.media-loading-card {
		gap: 6px;
		padding: 12px;
	}
}

/* On phones keep the notice within the space above the controls. */
@media (max-width: 600px) {
	.media-loading-notice {
		padding: 8px 8px max(8px, var(--player-controls-height, 0px));
	}

	.media-loading-card {
		gap: 5px;
		width: auto;
		max-width: min(260px, 100%);
		padding: 10px 12px;
		border-radius: 10px;
		font-size: 0.75rem;
	}

	.media-loading-card strong {
		font-size: 0.85rem;
	}

	/* The long explanation is useful on desktop but turns the phone overlay into a wall
	   of text. Keep the title, elapsed time, slow warning and retry action. */
	.media-loading-card p:not(.loading-timing):not(.loading-slow) {
		display: none;
	}

	.media-loading-card .loading-timing {
		font-size: 0.7rem;
	}

	.media-loading-card .ott-btn {
		font-size: 0.75rem;
	}
}
.media-loading-card.is-refilling {
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto;
	column-gap: 10px;
	row-gap: 0;
	width: fit-content;
	max-width: 100%;
	padding: 8px 6px 8px 14px;
	border-radius: 16px;
	border: 1px solid rgb(255 255 255 / 18%);
	background: rgb(6 13 21 / 73%);
	text-shadow: 0 1px 3px #000;
	color: white;
	text-align: left;

	.v-progress-circular {
		grid-row: 1 / 3;
	}
	strong {
		grid-column: 2;
		font-size: 0.875rem;
	}
	.loading-timing {
		grid-column: 2;
		color: #d9e7ee;
		font-size: 0.75rem;
	}
	.loading-details,
	.retry-loading {
		grid-row: 1 / 3;
		grid-column: 3;
	}
	.loading-details {
		color: #92efe1;
	}
	.retry-loading {
		padding-inline: 10px;
		min-width: 44px;
		font-size: 0.8rem;
	}
}

@container (max-height: 210px) {
	.media-loading-card:not(.is-refilling) {
		gap: 4px;
		padding: 8px 12px;
		font-size: 0.75rem;

		.loading-hint {
			display: none;
		}
	}
}
</style>
