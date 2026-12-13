<template>
	<div class="add-video-helper">
		<h2>{{ $t("add-preview.title") }}</h2>
		<h3>{{ $t("add-preview.single-videos") }}</h3>
		<ul>
			<li>
				<ProcessedText
					:text="
						$t('add-preview.platforms.youtube-videos', {
							url: 'https://youtube.com/watch?v=LP8GRjv6AIo',
						})
					"
					@link-click="setAddPreviewText"
				/>
			</li>
			<li>
				<ProcessedText
					:text="
						$t('add-preview.platforms.vimeo-videos', {
							url: 'https://vimeo.com/94338566',
						})
					"
					@link-click="setAddPreviewText"
				/>
			</li>
			<li>
				<ProcessedText
					:text="
						$t('add-preview.platforms.any-mp4-videos', {
							url: 'https://vjs.zencdn.net/v/oceans.mp4',
						})
					"
					@link-click="setAddPreviewText"
				/>
			</li>
		</ul>
		<h3>{{ $t("add-preview.playlists") }}</h3>
		<ul>
			<li>
				<ProcessedText
					:text="
						$t('add-preview.platforms.youtube-playlists', {
							url: 'https://youtube.com/playlist?list=PLv-kM7bcufALqOQvMsrVCQCEL1pIWScoQ',
						})
					"
					@link-click="setAddPreviewText"
				/>
			</li>
			<li>
				<ProcessedText
					:text="
						$t('add-preview.platforms.youtube-channels', {
							url: 'https://youtube.com/channel/UCI1XS_GkLGDOgf8YLaaXNRA',
						})
					"
					@link-click="setAddPreviewText"
				/>
			</li>
		</ul>
		<span>{{ $t(searchEnabled ? "add-preview.text" : "add-preview.text-no-search") }}</span>
	</div>
</template>

<script lang="ts" setup>
import ProcessedText from "./ProcessedText.vue";

withDefaults(defineProps<{ searchEnabled?: boolean }>(), { searchEnabled: true });

const emit = defineEmits<{
	"link-click": [url: string];
}>();

function setAddPreviewText(url: string) {
	emit("link-click", url);
}
</script>

<style lang="scss" scoped>
@use "../variables.scss";

.add-video-helper {
	width: min(100%, 460px);
	color: var(--muted-foreground);

	h2 {
		width: 100%;
		margin-bottom: 12px;
		font-size: 1.15rem;
		color: var(--foreground);
		text-align: center;
	}

	h3 {
		margin: 12px 0 6px;
		font-size: 0.9rem;
		color: var(--foreground);
	}

	ul {
		padding-left: 1.2rem;
		margin-bottom: 8px;
	}

	li {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		margin-bottom: 4px;
	}
}
</style>
