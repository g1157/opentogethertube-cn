import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { nextTick, watch } from "vue";
import { PlayerStatus } from "ott-common/models/types";
import { createPlayerStateWriter, useCaptions, usePlaybackRate } from "@/components/composables";
import { createTestPinia, useAppStore } from "@/store";

describe("player state boundaries", () => {
	const captions = useCaptions();
	const playbackRate = usePlaybackRate();
	let unbind: (() => void) | null = null;

	beforeEach(() => {
		captions.resetForSource();
		playbackRate.setRoomRate(1);
		playbackRate.resetRates();
	});

	afterEach(() => {
		unbind?.();
		unbind = null;
	});

	it("keeps player-reported caption updates from echoing back into command handlers or guarded watchers", async () => {
		const setEnabled = vi.fn();
		const setTrack = vi.fn();
		const legacyWatcherCalls: boolean[] = [];

		unbind = captions.bindCommands({ setEnabled, setTrack });
		const stopWatch = watch(
			captions.isCaptionsEnabled,
			value => {
				if (captions.isReportingState()) {
					return;
				}
				legacyWatcherCalls.push(value);
			},
			{ flush: "sync" },
		);

		try {
			captions.reportState({
				supported: true,
				tracks: [
					{ kind: "subtitles", label: "Chinese", format: "ass" },
					{ kind: "subtitles", label: "English", format: "vtt" },
				],
				currentTrack: 0,
				enabled: true,
			});
			await nextTick();

			expect(captions.isCaptionsSupported.value).toBe(true);
			expect(captions.isCaptionsEnabled.value).toBe(true);
			expect(captions.currentTrack.value).toBe(0);
			expect(captions.captionsTracks.value).toHaveLength(2);
			expect(setEnabled).not.toHaveBeenCalled();
			expect(setTrack).not.toHaveBeenCalled();
			expect(legacyWatcherCalls).toEqual([]);

			captions.resetForSource();
			await nextTick();

			expect(captions.isCaptionsSupported.value).toBe(false);
			expect(captions.isCaptionsEnabled.value).toBe(false);
			expect(captions.currentTrack.value).toBeNull();
			expect(captions.captionsTracks.value).toEqual([]);
			expect(setEnabled).not.toHaveBeenCalled();
			expect(setTrack).not.toHaveBeenCalled();
			expect(legacyWatcherCalls).toEqual([]);
		} finally {
			stopWatch();
		}
	});

	it("routes UI caption track selection directly to setTrack once without double-enabling", async () => {
		const setEnabled = vi.fn();
		const setTrack = vi.fn();
		const legacyEnabledCalls: boolean[] = [];
		const legacyTrackCalls: (number | null)[] = [];

		unbind = captions.bindCommands({ setEnabled, setTrack });
		const stopEnabled = watch(
			captions.isCaptionsEnabled,
			value => {
				if (!captions.isReportingState()) {
					legacyEnabledCalls.push(value);
				}
			},
			{ flush: "sync" },
		);
		const stopTrack = watch(
			captions.currentTrack,
			value => {
				if (!captions.isReportingState()) {
					legacyTrackCalls.push(value);
				}
			},
			{ flush: "sync" },
		);

		try {
			captions.requestTrack(1);
			await nextTick();

			expect(captions.currentTrack.value).toBe(1);
			expect(captions.isCaptionsEnabled.value).toBe(true);
			expect(setTrack).toHaveBeenCalledTimes(1);
			expect(setTrack).toHaveBeenCalledWith(1);
			expect(setEnabled).not.toHaveBeenCalled();
			expect(legacyEnabledCalls).toEqual([]);
			expect(legacyTrackCalls).toEqual([]);

			captions.toggleEnabled();
			await nextTick();

			expect(captions.isCaptionsEnabled.value).toBe(false);
			expect(setEnabled).toHaveBeenCalledTimes(1);
			expect(setEnabled).toHaveBeenCalledWith(false);

			captions.requestEnabled(true);
			await nextTick();

			expect(captions.isCaptionsEnabled.value).toBe(true);
			expect(setEnabled).toHaveBeenCalledTimes(2);
			expect(setEnabled).toHaveBeenLastCalledWith(true);
		} finally {
			stopEnabled();
			stopTrack();
		}
	});

	it("still lets legacy direct ref mutations reach guarded sync watchers", () => {
		const observed: boolean[] = [];
		const stopWatch = watch(
			captions.isCaptionsEnabled,
			value => {
				if (!captions.isReportingState()) {
					observed.push(value);
				}
			},
			{ flush: "sync" },
		);

		try {
			captions.isCaptionsEnabled.value = true;
			expect(observed).toEqual([true]);
		} finally {
			stopWatch();
		}
	});

	it("updates playback rate availability and room speed via explicit writers", () => {
		expect(playbackRate.isPlaybackRateSupported.value).toBe(false);
		playbackRate.reportAvailableRates([0.5, 1, 1.5, 2]);
		expect(playbackRate.isPlaybackRateSupported.value).toBe(true);
		playbackRate.setRoomRate(1.5);
		expect(playbackRate.playbackRate.value).toBe(1.5);
		playbackRate.resetRates();
		expect(playbackRate.availablePlaybackRates.value).toEqual([1]);
		expect(playbackRate.isPlaybackRateSupported.value).toBe(false);
	});

	it("centralizes playback status, buffer, and duration store writes", () => {
		createTestPinia();
		const appStore = useAppStore();
		const writer = createPlayerStateWriter();

		writer.setStatus(PlayerStatus.buffering);
		expect(appStore.playerStatus).toBe(PlayerStatus.buffering);

		writer.clearErrorStatus();
		expect(appStore.playerStatus).toBe(PlayerStatus.buffering);

		writer.setStatus(PlayerStatus.error);
		writer.clearErrorStatus();
		expect(appStore.playerStatus).toBe(PlayerStatus.none);

		writer.setDuration(180);
		writer.setBufferProgress(45);
		expect(appStore.playerDuration).toBe(180);
		expect(appStore.playerBufferPercent).toBe(45);

		writer.resetBuffer();
		expect(appStore.playerBufferPercent).toBeNull();
		expect(appStore.playerBufferSpans).toBeNull();
		expect(appStore.playerDuration).toBeNull();
	});
});
