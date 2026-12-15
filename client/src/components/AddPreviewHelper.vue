<template>
	<div class="add-video-helper">
		<p>{{ $t(searchEnabled ? "add-preview.quick-help" : "add-preview.link-help") }}</p>
		<div class="samples" role="group" :aria-label="$t('add-preview.choose-sample')">
			<span>{{ $t("add-preview.examples") }}</span>
			<button
				v-for="sample in samples"
				:key="sample.url"
				type="button"
				@click="emit('link-click', sample.url)"
				:title="sample.url"
			>
				{{ $t(sample.label) }}
			</button>
		</div>
	</div>
</template>

<script lang="ts" setup>
withDefaults(defineProps<{ searchEnabled?: boolean }>(), { searchEnabled: true });
const emit = defineEmits<{
	"link-click": [url: string];
}>();
const samples = [
	{
		label: "add-preview.platforms.youtube-videos",
		url: "https://youtube.com/watch?v=LP8GRjv6AIo",
	},
	{ label: "add-preview.platforms.vimeo-videos", url: "https://vimeo.com/94338566" },
	{ label: "add-preview.platforms.any-mp4-videos", url: "https://vjs.zencdn.net/v/oceans.mp4" },
	{
		label: "add-preview.platforms.youtube-playlists",
		url: "https://youtube.com/playlist?list=PLv-kM7bcufALqOQvMsrVCQCEL1pIWScoQ",
	},
	{
		label: "add-preview.platforms.youtube-channels",
		url: "https://youtube.com/channel/UCI1XS_GkLGDOgf8YLaaXNRA",
	},
] as const;
</script>

<style scoped lang="scss">
.add-video-helper {
	font-size: 0.8125rem;
	color: var(--muted-foreground);
}
.samples {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	column-gap: 4px;
	margin-top: 14px;
	padding-block: 8px;
	border-top: 1px solid var(--line);
	span {
		margin-inline-end: 8px;
	}
	button {
		min-height: 44px;
		min-width: 44px;
		padding-inline: 10px;
		border-radius: 6px;
		color: var(--foreground);
		font-weight: 500;
		&:hover,
		&:focus-visible {
			background: var(--surface-2);
			color: var(--primary);
		}
		&:focus-visible {
			outline: 2px solid var(--ring);
			outline-offset: -2px;
		}
	}
}
</style>
