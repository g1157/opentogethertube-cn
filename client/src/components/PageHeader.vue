<template>
	<header class="page-header">
		<div class="page-heading">
			<p v-if="eyebrow" class="page-eyebrow">{{ eyebrow }}</p>
			<h1 class="page-title">{{ title }}</h1>
			<p v-if="description" class="page-description">{{ description }}</p>
		</div>
		<div v-if="$slots.default" class="page-actions">
			<slot></slot>
		</div>
	</header>
</template>

<script setup lang="ts">
defineProps<{
	eyebrow?: string;
	title: string;
	description?: string;
}>();
</script>

<style scoped>
.page-header {
	display: flex;
	align-items: flex-end;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 1.25rem;
	margin-bottom: 2rem;
}

.page-heading {
	min-width: 0;
}

.page-eyebrow {
	margin: 0 0 0.5rem;
	color: var(--primary);
	font-family: var(--font-mono);
	font-size: 0.72rem;
	font-weight: 600;
	letter-spacing: 0.08em;
	line-height: 1.5;
	text-transform: uppercase;
}

.page-title {
	position: relative;
	margin: 0;
	padding-left: 0.9rem;
	color: var(--foreground);
	font-family: var(--font-display);
	font-size: clamp(1.55rem, 3.2vw, 2.15rem);
	font-weight: 700;
	line-height: 1.25;
	letter-spacing: -0.02em;
	overflow-wrap: anywhere;
}

.page-title::before {
	content: "";
	position: absolute;
	left: 0;
	top: 0.14em;
	bottom: 0.14em;
	width: 3px;
	border-radius: 999px;
	background: var(--primary);
}

.page-description {
	max-width: 42rem;
	margin: 0.75rem 0 0;
	color: var(--muted-foreground);
	font-size: 0.94rem;
	line-height: 1.65;
}

.page-actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 0.75rem;
}
</style>
