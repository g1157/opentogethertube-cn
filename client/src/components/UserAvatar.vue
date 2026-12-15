<template>
	<span
		class="user-avatar"
		:class="`size-${size}`"
		:style="{ '--avatar-hue': hue }"
		aria-hidden="true"
	>
		<img
			v-if="showImage"
			:src="src ?? undefined"
			alt=""
			loading="lazy"
			@error="imageFailed = true"
		/>
		<span v-else class="user-avatar-initials">{{ initials }}</span>
	</span>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { avatarHue } from "@/util/avatar";

const props = withDefaults(
	defineProps<{
		name: string;
		src?: string | null;
		size?: "sm" | "md" | "lg";
	}>(),
	{
		src: null,
		size: "md",
	},
);

const WHITESPACE = /\s+/;
const imageFailed = ref(false);
watch(
	() => props.src,
	() => {
		imageFailed.value = false;
	},
);

const showImage = computed(() => !!props.src && !imageFailed.value);

function firstCharacter(value: string): string {
	return Array.from(value.trim())[0] ?? "";
}

const initials = computed(() => {
	const parts = props.name.trim().split(WHITESPACE).filter(Boolean);
	if (parts.length === 0) {
		return "?";
	}
	if (parts.length > 1) {
		return `${firstCharacter(parts[0])}${firstCharacter(parts[1])}`.toUpperCase();
	}
	return firstCharacter(parts[0]).toUpperCase();
});

const hue = computed(() => avatarHue(props.name));
</script>

<style scoped>
.user-avatar {
	--avatar-size: 2.25rem;
	display: inline-flex;
	width: var(--avatar-size);
	height: var(--avatar-size);
	flex: 0 0 auto;
	align-items: center;
	justify-content: center;
	overflow: hidden;
	border-radius: 999px;
	background:
		radial-gradient(circle at 32% 26%, hsl(var(--avatar-hue) 72% 62% / 0.55), transparent 58%),
		linear-gradient(
			135deg,
			hsl(var(--avatar-hue) 54% 38%),
			hsl(calc(var(--avatar-hue) + 42) 56% 25%)
		);
	color: #fff;
	font-family: var(--font-mono);
	font-size: 0.76rem;
	font-weight: 700;
	line-height: 1;
	letter-spacing: 0.02em;
	text-shadow: 0 1px 2px rgb(0 0 0 / 0.35);
	box-shadow:
		inset 0 0 0 1px rgb(255 255 255 / 0.18),
		0 2px 8px rgb(0 0 0 / 0.2);
}

.user-avatar.size-sm {
	--avatar-size: 1.75rem;
	font-size: 0.64rem;
}

.user-avatar.size-md {
	--avatar-size: 2.25rem;
}

.user-avatar.size-lg {
	--avatar-size: 4.25rem;
	font-size: 1.15rem;
}

.user-avatar img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.user-avatar-initials {
	display: inline-flex;
	align-items: center;
	justify-content: center;
}
</style>
