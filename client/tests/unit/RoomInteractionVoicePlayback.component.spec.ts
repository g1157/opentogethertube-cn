import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import VideoSettings from "@/components/controls/VideoSettings.vue";
import VideoProgressSlider from "@/components/controls/VideoProgressSlider.vue";
import { usePlaybackRate, useVolume } from "@/components/composables";
import { RoomRequestType } from "ott-common/models/messages";
import { PlayerStatus, Role } from "ott-common/models/types";
import { flush } from "./component-test-utils";
import { useRoomInteractionHarness } from "./room-interaction-helpers";

describe("room player voice and playback interactions", () => {
	const h = useRoomInteractionHarness();

	it("joins voice and can leave again", async () => {
		// A joined voice call must be reversible: joining used to be a one-way action.
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return { fftSize: 0, getFloatTimeDomainData: () => undefined };
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		await h.page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(0);

		expect(h.page.connection.sent).toContainEqual({ action: "voice", joined: true });
		expect(h.page.wrapper.find('[data-cy="voice-mute"]').exists()).toBe(true);

		await h.page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();

		expect(h.page.connection.sent).toContainEqual({ action: "voice", joined: false });
		expect(h.page.wrapper.find('[data-cy="voice-leave"]').exists()).toBe(false);
		expect(h.page.wrapper.find('[data-cy="voice-join"]').exists()).toBe(true);
		expect(track.stop).toHaveBeenCalled();
	});

	it("ducks the shared media while the local microphone speaks and restores it on leave", async () => {
		// A detection tick queued right before teardown must not duck the media again after
		// leaving: the volume would stay low with no watch left to restore it.
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const duckFactor = useVolume().duckFactor;
		await h.page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(120);
		expect(duckFactor.value).toBeCloseTo(0.4, 6);

		await h.page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();
		expect(duckFactor.value).toBe(1);

		// The speaking watch is gone: later ticks cannot lower the volume again.
		await vi.advanceTimersByTimeAsync(600);
		expect(duckFactor.value).toBe(1);
	});

	it("restores the media volume as soon as voice is muted", async () => {
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const duckFactor = useVolume().duckFactor;
		await h.page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(120);
		expect(duckFactor.value).toBeCloseTo(0.4, 6);

		await h.page.wrapper.get('[data-cy="voice-mute"]').trigger("click");
		await nextTick();
		expect(duckFactor.value).toBe(1);

		await vi.advanceTimersByTimeAsync(240);
		expect(duckFactor.value).toBe(1);
	});

	it("ignores a second join while the microphone request is still in flight", async () => {
		const track = { enabled: true, stop: vi.fn() };
		let resolveStream!: (stream: unknown) => void;
		const getUserMedia = vi.fn(
			() =>
				new Promise(resolve => {
					resolveStream = resolve;
				}),
		);
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: { getUserMedia },
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const joinButton = h.page.wrapper.get('[data-cy="voice-join"]');
		const firstClick = joinButton.trigger("click");
		const secondClick = joinButton.trigger("click");
		await Promise.resolve();
		await Promise.resolve();
		resolveStream({ getTracks: () => [track], getAudioTracks: () => [track] });
		await Promise.all([firstClick, secondClick]);
		await flush();
		await nextTick();

		// The second click must not capture a second microphone stream: it used to leave a
		// stray speaking watch that kept ducking the media after leaving voice.
		expect(getUserMedia).toHaveBeenCalledTimes(1);
		expect(h.page.connection.sent).toContainEqual({ action: "voice", joined: true });

		await h.page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();
		expect(track.stop).toHaveBeenCalled();
	});

	it("collapses and expands the voice bar", async () => {
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn(async () => ({
					getAudioTracks: () => [track],
					getTracks: () => [track],
				})),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();
		await h.page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await flush();
		await nextTick();
		h.page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [h.page.usersStore.you.id],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		// A pointer-only desktop starts expanded once joined; the chevron folds it down to one pill.
		expect(h.page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(true);
		await h.page.wrapper.get('[data-cy="voice-collapse"]').trigger("click");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="voice-expand"]').exists()).toBe(true);
		expect(h.page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(false);

		await h.page.wrapper.get('[data-cy="voice-expand"]').trigger("click");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(true);
		expect(h.page.wrapper.find('[data-cy="voice-expand"]').exists()).toBe(false);
	});

	it("shows voice capacity and disables joining a full room", async () => {
		h.page.connection.mockReceive({
			action: "voice",
			participants: ["alice", "bob"],
			iceServers: [],
			relay: true,
			maxParticipants: 2,
		});
		await nextTick();

		expect(h.page.wrapper.get('[data-cy="voice-count"]').text()).toContain("2/2 人在语音");
		expect(h.page.wrapper.get('[data-cy="voice-full"]').text()).toContain(
			"语音已满（最多 2 人）",
		);
		expect(
			h.page.wrapper.get('[data-cy="voice-join"]').attributes("disabled"),
		).not.toBeUndefined();
	});

	it("shows a fallback hint when the browser cannot capture voice", async () => {
		vi.stubGlobal("navigator", { ...navigator, mediaDevices: undefined });
		h.page.connection.mockReceive({
			action: "voice",
			participants: [],
			iceServers: [],
			relay: true,
			maxParticipants: 6,
		});
		await nextTick();

		expect(h.page.wrapper.get('[data-cy="voice-unsupported"]').text()).toContain(
			"当前浏览器不支持语音",
		);
		expect(
			h.page.wrapper.get('[data-cy="voice-join"]').attributes("disabled"),
		).not.toBeUndefined();
	});

	it("shows an actionable message when microphone permission is denied", async () => {
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi
					.fn()
					.mockRejectedValue(
						Object.assign(new Error("denied"), { name: "NotAllowedError" }),
					),
			},
		});
		h.page.connection.mockReceive({
			action: "voice",
			participants: [],
			iceServers: [],
			relay: true,
			maxParticipants: 6,
		});
		await nextTick();
		await h.page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await flush();

		expect(h.page.wrapper.get('[data-cy="voice-error"]').text()).toContain("麦克风权限被拒绝");
		expect(h.page.connection.sent).not.toContainEqual({ action: "voice", joined: true });
	});

	it("bends the actual player without changing the speed displayed in the controls", async () => {
		const media = h.installPlayer(true, true);
		const roomRate = usePlaybackRate().playbackRate;
		roomRate.value = 1;
		media.getPosition.mockImplementation(() => h.page.wrapper.vm.truePosition - 0.4);
		await vi.advanceTimersByTimeAsync(500);
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(expect.closeTo(1.08, 6));
		expect(roomRate.value).toBe(1);
		expect(h.page.wrapper.get('[data-cy="playback-rate-toggle"]').text()).toBe("1x");

		h.page.roomStore.applySync({ playbackSpeed: 1.5 });
		// OmniPlayer's room-rate watcher is stubbed in this suite; emulate its baseline write.
		media.setPlaybackRate(1.5);
		roomRate.value = 1.5;
		await nextTick();
		await vi.advanceTimersByTimeAsync(250);
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(expect.closeTo(1.62, 6));
		expect(roomRate.value).toBe(1.5);
		expect(h.page.wrapper.get('[data-cy="playback-rate-toggle"]').text()).toBe("1.5x");

		h.page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(1.5);
	});

	it("does not infer arbitrary-rate support from an iframe player's speed menu", async () => {
		const media = h.installPlayer();
		media.getAvailablePlaybackRates = () => [0.25, 0.5, 1, 1.5, 2];
		media.getPosition.mockImplementation(() => h.page.wrapper.vm.truePosition - 0.4);
		await vi.advanceTimersByTimeAsync(2500);
		expect(media.setPlaybackRate).not.toHaveBeenCalled();
	});

	it("offers an edit entry for the current source only when the viewer can edit", async () => {
		expect(h.page.wrapper.find('[data-cy="edit-current-source"]').exists()).toBe(false);
		h.page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback",
			"manage-queue.edit",
		]);
		await nextTick();
		const edit = h.page.wrapper.get('[data-cy="edit-current-source"]');
		await edit.trigger("click");
		await vi.dynamicImportSettled();
		await flush();
		await nextTick();
		expect(document.querySelector('[data-cy="edit-preview-dialog"]')).not.toBeNull();
	});

	it("mounts the current source edit dialog inside the fullscreen player container", async () => {
		h.page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback",
			"manage-queue.edit",
		]);
		h.page.appStore.setFullscreen(true);
		await nextTick();
		const container = h.page.wrapper.get(".video-subcontainer").element as HTMLElement;
		await h.page.wrapper.get('[data-cy="edit-current-source"]').trigger("click");
		await vi.dynamicImportSettled();
		await flush();
		await nextTick();
		expect(container.querySelector('[data-cy="edit-preview-dialog"]')).not.toBeNull();
	});

	it("toggles the stats overlay with the I shortcut", async () => {
		const container = h.page.wrapper.get(".video-subcontainer");
		h.key("KeyI");
		await nextTick();
		expect(container.classes()).toContain("with-details");
		h.key("KeyI");
		await nextTick();
		expect(container.classes()).not.toContain("with-details");
	});

	it("shows the episode and toggles controls without pausing playback", async () => {
		expect(h.page.wrapper.get('[data-cy="now-playing"]').text()).toContain("第 3 集");
		await h.tap();
		expect(h.page.wrapper.get(".video-controls").attributes("inert")).toBeDefined();
		expect(h.page.wrapper.find('[data-cy="now-playing"]').exists()).toBe(false);
		await h.tap();
		expect(h.page.wrapper.get(".video-controls").attributes("inert")).toBeUndefined();
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.roomStore.isPlaying).toBe(true);
	});

	it("double-taps pause and resume the room once without triggering mobile fullscreen", async () => {
		await h.doubleTap();
		await h.page.wrapper.get('[data-cy="player-gesture-surface"]').trigger("dblclick");
		await vi.advanceTimersByTimeAsync(300);
		expect(h.page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
		]);
		expect(h.page.appStore.fullscreen).toBe(false);
		h.page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		await h.doubleTap();
		await vi.advanceTimersByTimeAsync(300);
		expect(h.page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: true } },
		]);
		expect(h.page.appStore.fullscreen).toBe(false);
	});

	it("enforces play/pause permission for a mobile double-tap", async () => {
		h.page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await nextTick();
		await h.doubleTap();
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.wrapper.get(".player-gesture-hint").text()).toContain("权限");
		expect(h.page.roomStore.isPlaying).toBe(true);
	});

	it("does not send mobile playback requests while disconnected", async () => {
		h.page.connection.connected.value = false;
		await nextTick();
		await h.doubleTap();
		expect(h.page.connection.sent).toEqual([]);
	});

	it.each(["direct", "hls", "vimeo"] as const)(
		"restores %s readiness to the room's paused or playing state",
		async service => {
			const media = h.installPlayer();
			h.page.roomStore.applySync({
				currentSource: { service, id: "https://example.test/source", length: 600 },
				isPlaying: false,
			});
			await nextTick();
			h.playerEvent("ready");
			await vi.advanceTimersByTimeAsync(0);
			expect(media.pause).toHaveBeenCalledOnce();
			expect(media.play).not.toHaveBeenCalled();
			h.page.roomStore.applySync({ isPlaying: true });
			h.playerEvent("ready");
			// The room re-applies playback while the device has not started, so a player that
			// reports playback - as a real one does - ends the retrying.
			h.playerEvent("playing");
			await vi.advanceTimersByTimeAsync(0);
			// One readiness event applies the room state once, even though the clock refresh it
			// triggers carries a self-heal path of its own.
			expect(media.play).toHaveBeenCalledOnce();
			expect(media.pause).toHaveBeenCalledOnce();
			expect(h.page.connection.sent).toEqual([]);
		},
	);

	it("applies the latest room state when the player becomes ready after an earlier play request", async () => {
		const media = h.installPlayer(false);
		h.page.connection.mockReceive({ action: "sync", isPlaying: true });
		h.page.roomStore.applySync({ isPlaying: false });
		h.page.connection.mockReceive({ action: "sync", isPlaying: false });
		expect(media.play).not.toHaveBeenCalled();
		expect(media.pause).not.toHaveBeenCalled();
		h.playbackApi!.markApiReady();
		h.playerEvent("apiready");
		await vi.advanceTimersByTimeAsync(0);
		expect(media.pause).toHaveBeenCalledOnce();
		expect(media.play).not.toHaveBeenCalled();
	});

	it("applies server seek commands immediately during the automatic correction cooldown", async () => {
		const media = h.installPlayer();
		h.playerEvent("apiready");
		await vi.advanceTimersByTimeAsync(0);
		media.setPosition.mockClear();
		h.page.roomStore.applySync({ playbackPosition: 350 });
		h.page.connection.mockReceive({ action: "sync", playbackPosition: 350 });
		expect(media.setPosition).toHaveBeenCalledOnce();
		expect(media.setPosition).toHaveBeenCalledWith(350);
		await vi.advanceTimersByTimeAsync(1750);
		expect(media.setPosition).toHaveBeenCalledOnce();
	});

	it("unlocks with the normal play button even if ready fires while the click is pending", async () => {
		const media = h.installPlayer();
		// Until a user gesture, a browser rejects every automatic attempt, not just the first.
		media.play.mockRejectedValue(new DOMException("Interaction required", "NotAllowedError"));
		h.playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(h.page.wrapper.vm.mediaPlaybackBlocked).toBe(true);
		expect(h.page.wrapper.find(".playback-blocked-prompt").exists()).toBe(false);
		// Local playback remains available even to a viewer without room playback permission.
		h.page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		h.playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		// The automatic attempts themselves are not what this test is about; the click must
		// add exactly one unblocking play() on top of whatever they were.
		const automaticAttempts = media.play.mock.calls.length;
		let finish!: () => void;
		media.play.mockReturnValueOnce(new Promise<void>(resolve => (finish = resolve)));
		media.setPosition.mockClear();
		await h.page.wrapper.get('[data-cy="playback-toggle"]').trigger("click");
		expect(media.play).toHaveBeenLastCalledWith(true);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		expect(media.setPosition).not.toHaveBeenCalled();
		h.playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		h.playerEvent("playing");
		finish();
		await vi.advanceTimersByTimeAsync(0);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		expect(h.page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.roomStore.isPlaying).toBe(true);
	});

	it("offers to join playback when the room plays but this device does not", async () => {
		const media = h.installPlayer();
		// A native player reports readiness through OmniPlayer; the stub commits nothing.
		h.page.appStore.setPlaybackStatus(PlayerStatus.ready);
		await vi.advanceTimersByTimeAsync(0);
		// The room is playing and this device is not: show an explicit join action instead of
		// leaving a frozen picture whose play button would pause everyone.
		expect(h.page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(true);
		const playCalls = media.play.mock.calls.length;
		h.page.connection.sent.length = 0;
		await h.page.wrapper.get('[data-cy="join-playback-btn"]').trigger("click");
		expect(media.play.mock.calls.length).toBeGreaterThan(playCalls);
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.roomStore.isPlaying).toBe(true);
	});

	it("stops offering to join a video that already ended", async () => {
		h.installPlayer();
		h.page.appStore.setPlaybackStatus(PlayerStatus.ready);
		await vi.advanceTimersByTimeAsync(0);
		expect(h.page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(true);

		// The room keeps saying "playing" when the server never learned the video's length
		// (a failed probe, anti-hotlink hosts). Asking the viewer to join it would only
		// replay the last frame over and over.
		h.page.wrapper.findComponent({ name: "OmniPlayer" }).vm.$emit("end");
		await nextTick();
		await vi.advanceTimersByTimeAsync(3000);
		expect(h.page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(false);
	});

	it("clears a blocked state on actual playback and ignores a later rejection", async () => {
		const media = h.installPlayer();
		// Every automatic attempt is rejected until a gesture, exactly like a browser.
		media.play.mockRejectedValue(new DOMException("Blocked", "NotAllowedError"));
		h.playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(h.page.wrapper.vm.mediaPlaybackBlocked).toBe(true);
		h.playerEvent("playing");
		await nextTick();
		expect(h.page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
		let reject!: (error: Error) => void;
		media.play.mockReturnValueOnce(new Promise<void>((_, fail) => (reject = fail)));
		h.playerEvent("ready");
		h.playerEvent("playing");
		reject(new DOMException("Old rejection", "NotAllowedError"));
		await vi.advanceTimersByTimeAsync(0);
		expect(h.page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
	});

	it("pauses locally as soon as the slider submits a seek, before the server replies", async () => {
		const media = h.installPlayer();
		h.playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		media.pause.mockClear();
		media.play.mockClear();
		(
			h.page.wrapper.findComponent(VideoProgressSlider).vm as unknown as {
				commitSeek: (value: number) => void;
			}
		).commitSeek(350);
		expect(media.pause).toHaveBeenCalledOnce();
		expect(h.page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.SeekRequest, value: 350 } },
		]);
		h.playerEvent("paused");
		await vi.advanceTimersByTimeAsync(500);
		expect(media.play).not.toHaveBeenCalled();
		expect(h.page.roomStore.isPlaying).toBe(true);
		h.page.roomStore.applySync({ playbackPosition: 350 });
		h.page.connection.mockReceive({ action: "sync", playbackPosition: 350 });
		await vi.advanceTimersByTimeAsync(0);
		expect(media.setPosition).toHaveBeenLastCalledWith(350);
		expect(h.page.wrapper.vm.pendingLocalSeek).toBe(false);
	});

	it("ignores a stale autoplay rejection after changing the video", async () => {
		const media = h.installPlayer();
		let reject!: (error: Error) => void;
		media.play.mockReturnValueOnce(new Promise<void>((_, fail) => (reject = fail)));
		h.playerEvent("ready");
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/next.mp4", length: 600 },
		});
		await nextTick();
		reject(new DOMException("Old playback attempt", "NotAllowedError"));
		await vi.advanceTimersByTimeAsync(0);
		expect(h.page.wrapper.find(".playback-blocked-prompt").exists()).toBe(false);
	});
});
