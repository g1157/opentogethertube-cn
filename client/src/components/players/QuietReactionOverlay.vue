<template>
	<div class="quiet-reaction-overlay" aria-hidden="true">
		<span
			v-for="item in particles"
			:key="item.id"
			class="quiet-reaction-particle"
			:data-reaction="item.reaction"
			:title="item.senderName || undefined"
			:style="{ '--drift-x': `${item.driftX}px` }"
		>
			<span class="quiet-reaction-glyph">{{ REACTION_GLYPHS[item.reaction] }}</span>
		</span>
	</div>
</template>

<script lang="ts" setup>
import type { QuietReactionKind } from "ott-common/models/messages";
import { onBeforeUnmount, ref } from "vue";

const REACTION_GLYPHS: Record<QuietReactionKind, string> = {
	heart: "❤️",
	laugh: "😂",
	wow: "😮",
	clap: "👏",
	popcorn: "🍿",
};

const MAX_PARTICLES = 6;
const PARTICLE_LIFETIME_MS = 1800;
const DRIFT_OFFSETS = [-10, 6, -4, 10, -8, 4] as const;

interface ReactionParticle {
	id: number;
	reaction: QuietReactionKind;
	senderName?: string;
	driftX: number;
	timer: ReturnType<typeof setTimeout>;
}

const particles = ref<ReactionParticle[]>([]);
const pendingTimers = new Set<ReturnType<typeof setTimeout>>();
let nextId = 1;

function removeParticle(id: number, timer: ReturnType<typeof setTimeout>) {
	pendingTimers.delete(timer);
	particles.value = particles.value.filter(item => item.id !== id);
}

function push(reaction: QuietReactionKind, senderName?: string) {
	if (particles.value.length >= MAX_PARTICLES) {
		const overflow = particles.value.length - MAX_PARTICLES + 1;
		const evicted = particles.value.slice(0, overflow);
		for (const item of evicted) {
			clearTimeout(item.timer);
			pendingTimers.delete(item.timer);
		}
		particles.value = particles.value.slice(overflow);
	}

	const id = nextId++;
	const driftX = DRIFT_OFFSETS[(id - 1) % DRIFT_OFFSETS.length];
	const timer = setTimeout(() => {
		removeParticle(id, timer);
	}, PARTICLE_LIFETIME_MS);
	pendingTimers.add(timer);

	particles.value = [
		...particles.value,
		{
			id,
			reaction,
			senderName,
			driftX,
			timer,
		},
	];
}

onBeforeUnmount(() => {
	for (const timer of pendingTimers) {
		clearTimeout(timer);
	}
	pendingTimers.clear();
	particles.value = [];
});

defineExpose({ push });
</script>

<style lang="scss" scoped>
.quiet-reaction-overlay {
	position: absolute;
	right: 12px;
	bottom: calc(var(--player-controls-height, 72px) + 12px);
	width: 72px;
	height: 180px;
	pointer-events: none;
	z-index: 4;
	overflow: hidden;
}

.quiet-reaction-particle {
	position: absolute;
	bottom: 8px;
	left: 50%;
	margin-left: -14px;
	width: 28px;
	height: 28px;
	display: flex;
	align-items: center;
	justify-content: center;
	opacity: 0;
	will-change: transform, opacity;
	animation: quiet-reaction-float 1800ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
}

.quiet-reaction-glyph {
	font-size: 20px;
	line-height: 1;
	user-select: none;
	filter: drop-shadow(0 1px 4px rgb(0 0 0 / 28%));
}

@keyframes quiet-reaction-float {
	0% {
		opacity: 0;
		transform: translate3d(0, 0, 0) scale(0.84);
	}
	14% {
		opacity: 0.88;
		transform: translate3d(calc(var(--drift-x, 0px) * 0.3), -16px, 0) scale(1);
	}
	72% {
		opacity: 0.88;
		transform: translate3d(var(--drift-x, 0px), -104px, 0) scale(1);
	}
	100% {
		opacity: 0;
		transform: translate3d(var(--drift-x, 0px), -136px, 0) scale(0.94);
	}
}

@keyframes quiet-reaction-fade {
	0% {
		opacity: 0;
	}
	15% {
		opacity: 0.88;
	}
	75% {
		opacity: 0.88;
	}
	100% {
		opacity: 0;
	}
}

@media (prefers-reduced-motion: reduce) {
	.quiet-reaction-particle {
		will-change: opacity;
		animation-name: quiet-reaction-fade;
		animation-timing-function: ease-out;
	}
}
</style>
