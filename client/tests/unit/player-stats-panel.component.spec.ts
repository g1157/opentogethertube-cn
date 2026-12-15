import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";
import PlayerStatsPanel from "@/components/PlayerStatsPanel.vue";
import { mountComponent } from "./component-test-utils";

function fakeVideo(): HTMLVideoElement {
	const video = document.createElement("video");
	Object.defineProperties(video, {
		requestVideoFrameCallback: { value: () => 0, writable: true, configurable: true },
		cancelVideoFrameCallback: { value: () => undefined, writable: true, configurable: true },
		videoWidth: { value: 1280, configurable: true },
		videoHeight: { value: 720, configurable: true },
		duration: { value: 600, configurable: true },
		currentTime: { value: 10, configurable: true },
		paused: { value: false, configurable: true },
		readyState: { value: 4, configurable: true },
		playbackRate: { value: 1, configurable: true },
		buffered: { value: { length: 1, start: () => 0, end: () => 30 }, configurable: true },
	});
	video.getBoundingClientRect = () =>
		({
			width: 1280,
			height: 720,
			top: 0,
			left: 0,
			right: 1280,
			bottom: 720,
			x: 0,
			y: 0,
		}) as DOMRect;
	return video;
}

describe("playback details panel", () => {
	it("renders the live video data while it is open", async () => {
		const { wrapper } = mountComponent(PlayerStatsPanel, {
			props: { videoElement: fakeVideo() },
		});
		await Promise.resolve();

		const text = wrapper.text();
		expect(text).toContain("视频详情");
		expect(text).toContain("分辨率");
		expect(text).toContain("1280×720");
		expect(text).toContain("播放中");
	});

	it("says so when the current player has no video element", async () => {
		const { wrapper } = mountComponent(PlayerStatsPanel, { props: {} });
		await Promise.resolve();

		expect(wrapper.text()).toContain("嵌入播放器");
	});

	it("switches the persisted rate-bend preference", async () => {
		const { wrapper, store } = mountComponent(PlayerStatsPanel, {
			props: { videoElement: fakeVideo() },
		});
		await Promise.resolve();

		expect(store.state.settings.rateBendEnabled).toBe(true);
		await wrapper.find(".player-stats-bend-toggle").trigger("click");
		expect(store.state.settings.rateBendEnabled).toBe(false);
	});

	it("disables the rate-bend toggle on WebKit without overwriting the stored preference", async () => {
		vi.stubGlobal("navigator", {
			userAgent:
				"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
		});
		try {
			const { wrapper, store } = mountComponent(PlayerStatsPanel, {
				props: { videoElement: fakeVideo() },
			});
			await Promise.resolve();

			const button = wrapper.get(".player-stats-bend-toggle");
			expect(button.attributes("disabled")).toBeDefined();
			expect(button.text()).toContain("已停用（Safari）");
			await button.trigger("click");
			expect(store.state.settings.rateBendEnabled).toBe(true);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("focuses docked details, puts playback above metadata and returns keyboard focus", async () => {
		const opener = document.createElement("button");
		document.body.appendChild(opener);
		opener.focus();
		const open = ref(true);
		const videoElement = fakeVideo();
		const { wrapper } = mountComponent(
			defineComponent({
				setup: () => () =>
					open.value
						? h(PlayerStatsPanel, {
								videoElement,
								docked: true,
								onClose: () => {
									open.value = false;
								},
							})
						: null,
			}),
		);
		try {
			await Promise.resolve();
			const panel = wrapper.get(".player-stats-docked");
			expect(document.activeElement).toBe(panel.element);
			expect(wrapper.get(".player-stats-section-title").text()).toBe("播放");
			expect(wrapper.text().indexOf("与房间偏差")).toBeLessThan(
				wrapper.text().indexOf("分辨率"),
			);
			await panel.trigger("keydown", { key: "Escape" });
			expect(document.activeElement).toBe(opener);
		} finally {
			opener.remove();
		}
	});

	it("allows keyboard scrolling and dismissal without driving the player", async () => {
		const onClose = vi.fn();
		const { wrapper } = mountComponent(PlayerStatsPanel, {
			props: { videoElement: fakeVideo() },
			attrs: { onClose },
		});
		const panel = wrapper.get('[data-cy="player-stats-panel"]');
		expect(panel.attributes("tabindex")).toBe("0");
		expect(panel.attributes("data-player-shortcuts")).toBe("off");
		await panel.trigger("keydown", { key: "Escape" });
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("cancels the old video callback when the player changes even if the first handle is zero", async () => {
		const first = fakeVideo();
		vi.spyOn(first, "requestVideoFrameCallback").mockReturnValue(0);
		vi.spyOn(first, "cancelVideoFrameCallback");
		const next = fakeVideo();
		vi.spyOn(next, "requestVideoFrameCallback").mockReturnValue(3);
		vi.spyOn(next, "cancelVideoFrameCallback");
		const { wrapper } = mountComponent(PlayerStatsPanel, { props: { videoElement: first } });
		await wrapper.setProps({ videoElement: next });
		expect(first.cancelVideoFrameCallback).toHaveBeenCalledWith(0);
		expect(next.requestVideoFrameCallback).toHaveBeenCalledOnce();
		wrapper.unmount();
		expect(next.cancelVideoFrameCallback).toHaveBeenCalledWith(3);
	});

	it("counts presentations across callbacks and clears the sample on seek", async () => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		let now = 1000;
		const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
		try {
			const video = fakeVideo();
			let callback!: VideoFrameRequestCallback;
			vi.spyOn(video, "requestVideoFrameCallback").mockImplementation(fn => {
				callback = fn;
				return 0;
			});
			const { wrapper } = mountComponent(PlayerStatsPanel, {
				props: { videoElement: video },
			});
			for (const presentedFrames of [31, 32, 36, 36, 60]) {
				callback(now, {
					presentedFrames,
					mediaTime: presentedFrames / 30,
				} as VideoFrameCallbackMetadata);
			}
			now += 1000;
			await vi.advanceTimersByTimeAsync(1000);
			expect(wrapper.text()).toContain("30.0 fps");
			video.dispatchEvent(new Event("seeking"));
			now += 1000;
			await vi.advanceTimersByTimeAsync(1000);
			expect(wrapper.text()).not.toContain("30.0 fps");
			wrapper.unmount();
		} finally {
			clock.mockRestore();
			vi.useRealTimers();
		}
	});

	it("closes from its own button", async () => {
		const onClose = vi.fn();
		const { wrapper } = mountComponent(PlayerStatsPanel, {
			props: { videoElement: fakeVideo() },
			attrs: { onClose },
		});
		await Promise.resolve();

		expect(wrapper.find(".player-stats-close").exists()).toBe(true);
		await wrapper.find(".player-stats-close").trigger("click");
		expect(onClose).toHaveBeenCalled();
	});
});
