import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, onMounted } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerStatus } from "ott-common/models/types";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import type { MediaPlayer } from "@/components/composables/media-player";
import { mountComponent } from "./component-test-utils";

describe("player loading feedback", () => {
	let page: ReturnType<typeof mountComponent> | undefined;
	let api: MediaPlayer;
	let nativePlayer: ReturnType<typeof defineComponent>;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
		api = {
			play: vi.fn(),
			pause: vi.fn(),
			getPosition: vi.fn(() => 310),
			setPosition: vi.fn(),
			setVolume: vi.fn(),
			retry: vi.fn(),
			isCaptionsSupported: () => false,
			isQualitySupported: () => false,
			getAvailablePlaybackRates: () => [1],
		};
		nativePlayer = defineComponent({
			name: "DirectPlayer",
			emits: [
				"apiready",
				"ready",
				"playing",
				"paused",
				"buffering",
				"error",
				"loading-state",
			],
			setup(_, { emit, expose }) {
				expose(api);
				onMounted(() => emit("apiready"));
				return () => h("div", { "data-cy": "native-player-double" });
			},
		});
	});

	afterEach(() => {
		page?.wrapper.unmount();
		page = undefined;
		vi.useRealTimers();
	});

	async function mountPlayer() {
		page = mountComponent(OmniPlayer, {
			props: {
				source: {
					service: "direct",
					id: "https://media.example/current-episode.mp4",
					mime: "video/mp4",
					length: 1800,
				},
			},
			global: { stubs: { DirectPlayer: nativePlayer } },
		});
		await flushPromises();
		page.store.state.room.isPlaying = true;
		page.store.state.room.playbackPosition = 310;
		const native = page.wrapper.getComponent(nativePlayer);
		return { ...page, native };
	}

	it("keeps a joiner's loading notice after ready and playing until a video frame is available", async () => {
		const { wrapper, native, store } = await mountPlayer();
		native.vm.$emit("ready");
		native.vm.$emit("playing");
		native.vm.$emit("loading-state", {
			phase: "waiting-frame",
			currentTime: 310,
			bufferAhead: 2,
		});
		await vi.advanceTimersByTimeAsync(1000);
		expect(store.state.playerStatus).toBe(PlayerStatus.ready);
		expect(wrapper.get('[data-cy="media-loading-notice"]').text()).toContain("正在等待画面");
		expect(store.state.room.isPlaying).toBe(true);
		native.vm.$emit("loading-state", { phase: null, currentTime: 310, bufferAhead: 2 });
		await flushPromises();
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
	});

	it("gives autoplay blocking and a final error priority over a waiting animation", async () => {
		const { wrapper, native } = await mountPlayer();
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(true);
		await wrapper.setProps({ playbackBlocked: true });
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
		await wrapper.setProps({ playbackBlocked: false });
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(true);
		native.vm.$emit("error", { type: "network" });
		await flushPromises();
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
		expect(wrapper.find(".playback-error").exists()).toBe(true);
	});

	it("opens details from a single compact wait indicator and keeps the local retry clock", async () => {
		const { wrapper, native, store, connection } = await mountPlayer();
		const send = vi.spyOn(connection, "send");
		native.vm.$emit("buffering");
		native.vm.$emit("loading-state", { phase: "buffering", currentTime: 6, bufferAhead: 0.28 });
		await vi.advanceTimersByTimeAsync(1000);
		const card = wrapper.get(".media-loading-card.is-refilling");
		expect(card.text()).toContain("已缓存 0.2 秒");
		expect(wrapper.find(".buffer-warning").exists()).toBe(false);
		const button = card.get('[data-cy="loading-details"]');
		expect(button.attributes("aria-label")).toBe("视频详情");
		await button.trigger("click");
		expect(wrapper.emitted("show-stats")).toHaveLength(1);
		await wrapper.setProps({ detailsOpen: true });
		expect(wrapper.find('[data-cy="loading-details"]').exists()).toBe(false);
		await vi.advanceTimersByTimeAsync(14000);
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(true);
		expect(wrapper.text()).toContain("已等待 15 秒");
		expect(send).not.toHaveBeenCalled();
		expect(store.state.room.isPlaying).toBe(true);
	});

	it("keeps details available on a slow player without local retry", async () => {
		delete api.retry;
		const { wrapper, native } = await mountPlayer();
		native.vm.$emit("buffering");
		native.vm.$emit("loading-state", { phase: "buffering", currentTime: 6, bufferAhead: 0 });
		await vi.advanceTimersByTimeAsync(16000);
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(false);
		await wrapper.get('[data-cy="loading-details"]').trigger("click");
		expect(wrapper.emitted("show-stats")).toHaveLength(1);
	});

	it("offers retry after a long wait without sending any room command or changing room playback", async () => {
		const { wrapper, store, connection } = await mountPlayer();
		const send = vi.spyOn(connection, "send");
		await vi.advanceTimersByTimeAsync(15000);
		await wrapper.get('[data-cy="retry-loading-media"]').trigger("click");
		expect(api.retry).toHaveBeenCalledOnce();
		expect(wrapper.emitted("retry")).toHaveLength(1);
		expect(send).not.toHaveBeenCalled();
		expect(store.state.room.isPlaying).toBe(true);
		expect(store.state.room.playbackPosition).toBe(310);
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.text()).toContain("已等待 1 秒");
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(false);
	});

	it("never invents a wait on a subtitle change or restarts an actual stall timer", async () => {
		const { wrapper, native } = await mountPlayer();
		const source = {
			service: "direct",
			id: "https://media.example/current-episode.mp4",
			mime: "video/mp4",
			length: 1800,
		};
		native.vm.$emit("loading-state", { phase: null, currentTime: 2, bufferAhead: 40 });
		await wrapper.setProps({
			source: { ...source, subtitleUrl: "https://media.example/one.ass" },
		});
		await vi.advanceTimersByTimeAsync(1300);
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
		native.vm.$emit("loading-state", { phase: "buffering", currentTime: 40, bufferAhead: 0 });
		await flushPromises();
		await vi.advanceTimersByTimeAsync(14000);
		await wrapper.setProps({
			source: { ...source, subtitleUrl: "https://media.example/two.vtt" },
		});
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(true);
	});

	it("starts a new wait and clears stale buffer information when the video source changes", async () => {
		const { wrapper, native } = await mountPlayer();
		native.vm.$emit("loading-state", { phase: "buffering", currentTime: 310, bufferAhead: 8 });
		await vi.advanceTimersByTimeAsync(14000);
		await wrapper.setProps({
			source: {
				service: "direct",
				id: "https://media.example/another-episode.mp4",
				mime: "video/mp4",
				length: 1800,
			},
		});
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.text()).toContain("正在准备视频");
		expect(wrapper.text()).toContain("已等待 1 秒");
		expect(wrapper.text()).not.toContain("已缓存 8");
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(false);
	});

	it("shows server-confirmed group readiness, not a download percentage or a local retry", async () => {
		const { wrapper, native, store } = await mountPlayer();
		store.state.room.isPlaying = false;
		store.state.room.playbackPreparation = {
			id: "group",
			video: { service: "direct", id: "https://media.example/current-episode.mp4" },
			position: 310,
			clientId: "first",
			eligible: ["first", "second"],
			ready: [{ clientId: "second", firstFrame: true, bufferAhead: 4, at: Date.now() }],
		};
		await wrapper.setProps({ waitingForPreparedPlayback: true });
		native.vm.$emit("loading-state", { phase: null, currentTime: 310, bufferAhead: 4 });
		await vi.advanceTimersByTimeAsync(16000);
		expect(wrapper.text()).toContain("就绪 1 / 2 人");
		expect(wrapper.get('[role="progressbar"]').attributes("aria-valuenow")).toBe("1");
		expect(wrapper.get('[role="progressbar"]').attributes("aria-valuemax")).toBe("2");
		expect(wrapper.find('[data-cy="retry-loading-media"]').exists()).toBe(false);
		store.state.room.playbackPreparation.startAt = Date.now() + 500;
		await flushPromises();
		expect(wrapper.text()).toContain("即将同步播放");
		store.state.room.playbackPreparation = null;
		store.state.room.isPlaying = true;
		await wrapper.setProps({ waitingForPreparedPlayback: false });
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
	});

	it("keeps preparation feedback after a local frame until the first viewer is ready", async () => {
		const { wrapper, native, store } = await mountPlayer();
		store.state.room.isPlaying = false;
		await wrapper.setProps({ waitingForPreparedPlayback: true });
		const frame = { phase: null, currentTime: 310, bufferAhead: 4 };
		native.vm.$emit("loading-state", frame);
		await vi.advanceTimersByTimeAsync(1000);
		expect(wrapper.text()).toContain("等待首位观众准备好");
		expect(wrapper.emitted("loading-state")?.at(-1)).toEqual([frame]);
		await wrapper.setProps({ waitingForPreparedPlayback: false });
		expect(wrapper.find('[data-cy="media-loading-notice"]').exists()).toBe(false);
	});
});
