<template>
	<div>
		<UiContainer>
			<h1>Themes</h1>
		</UiContainer>
		<div v-for="theme in Theme" :key="theme">
			<UiThemeProvider :theme="theme">
				<UiApp class="theme-app" style="height: fit-content">
					<UiContainer>
						<h3>{{ theme }}</h3>

						<span>Video Controls (outside video)</span>
						<VideoControls
							mode="outside-video"
							:controls-visible="true"
							:slider-position="5"
							:true-position="5"
							:player="null"
						/>

						<span>Video Controls (in video)</span>

						<div class="dummy-video"></div>
						<VideoControls
							mode="in-video"
							:controls-visible="true"
							:slider-position="5"
							:true-position="5"
							:player="null"
						/>

						<UiCard>
							<UiCardTitle>Card</UiCardTitle>
							<UiCardActions>
								<UiButton color="primary">Primary</UiButton>
								<UiButton>Default</UiButton>
							</UiCardActions>
						</UiCard>

						<span>Buttons</span>
						<div>
							<UiButton color="primary">Primary</UiButton>
							<UiButton color="secondary">Secondary</UiButton>
							<UiButton color="warning">Warning</UiButton>
							<UiButton>Default</UiButton>
						</div>

						<span>Toasts</span>
						<div>
							<ToastNotification
								v-for="toast in dummyToasts"
								:key="toast.content"
								:toast="toast"
							/>
						</div>
					</UiContainer>
				</UiApp>
			</UiThemeProvider>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { onMounted } from "vue";
import { Theme } from "@/stores/settings";
import VideoControls from "@/components/controls/VideoControls.vue";
import { useRoomStore, useAppStore } from "@/store";
import ToastNotification from "@/components/ToastNotification.vue";
import { type Toast, ToastStyle } from "@/models/toast";
import { enumKeys } from "@/util/misc";

const roomStore = useRoomStore();
const appStore = useAppStore();
// TODO: set type to ServerMessageSync
const dummyRoomSync = {
	action: "sync",
	name: "foo",
	playbackPosition: 5,
	playbackSpeed: 1,
	currentSource: {
		service: "youtube",
		id: "dQw4w9WgXcQ",
		length: 20,
	},
	videoSegments: [
		{
			UUID: "foo",
			startTime: 0.5,
			endTime: 1,
			category: "intro",
			videoDuration: 20,
		},
		{
			UUID: "bar",
			startTime: 2,
			endTime: 3,
			category: "sponsor",
			videoDuration: 20,
		},
	],
};

class DummyTimeRanges implements TimeRanges {
	ranges = [
		{
			start: 0,
			end: 6,
		},
		{
			start: 13,
			end: 16,
		},
	];

	get length(): number {
		return this.ranges.length;
	}

	start(index: number): number {
		if (index >= this.ranges.length || index < 0) {
			return 0;
		}
		return this.ranges[index].start;
	}

	end(index: number): number {
		if (index >= this.ranges.length || index < 0) {
			return 0;
		}
		return this.ranges[index].end;
	}
}
const dummyBufferSpans = new DummyTimeRanges();

const dummyToasts: Toast[] = enumKeys(ToastStyle).map(style => ({
	id: Symbol("toast"),
	style: ToastStyle[style],
	content: `${style} toast`,
}));

onMounted(() => {
	roomStore.sync(dummyRoomSync);
	appStore.setPlaybackBufferSpans(dummyBufferSpans);
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
.theme-app > * {
	min-height: inherit;
}

.dummy-video {
	width: 100%;
	height: 120px;
	background-color: #000;
}
</style>
