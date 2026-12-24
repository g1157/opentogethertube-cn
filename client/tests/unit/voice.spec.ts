import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent } from "vue";
import { mount } from "@vue/test-utils";
import { connectionInjectKey, OttRoomConnectionMock } from "@/plugins/connection";
import { useUsersStore } from "@/store";
import {
	classifyMicrophoneError,
	getPeerPath,
	isVoiceSupported,
	preflightMicrophone,
	summarizeVoicePeers,
	useVoice,
	voiceDroppedByReconnect,
	type VoicePeerState,
} from "@/util/voice";

function makeStats(reports: Array<Record<string, unknown>>): RTCStatsReport {
	const map = new Map<string, unknown>();
	for (const report of reports) {
		map.set(String(report.id), report);
	}
	return map as unknown as RTCStatsReport;
}

describe("voice peer path", () => {
	it("classifies a server-reflexive pair as a direct path", () => {
		const stats = makeStats([
			{ id: "transport", type: "transport", selectedCandidatePairId: "pair" },
			{
				id: "pair",
				type: "candidate-pair",
				localCandidateId: "local",
				remoteCandidateId: "remote",
			},
			{ id: "local", type: "local-candidate", candidateType: "srflx" },
			{ id: "remote", type: "remote-candidate", candidateType: "host" },
		]);
		expect(getPeerPath(stats)).toBe("direct");
	});

	it("classifies a pair with a TURN candidate as relayed", () => {
		const stats = makeStats([
			{ id: "transport", type: "transport", selectedCandidatePairId: "pair" },
			{
				id: "pair",
				type: "candidate-pair",
				localCandidateId: "local",
				remoteCandidateId: "remote",
			},
			{ id: "local", type: "local-candidate", candidateType: "host" },
			{ id: "remote", type: "remote-candidate", candidateType: "relay" },
		]);
		expect(getPeerPath(stats)).toBe("relay");
	});

	it("accepts the legacy selected flag when no transport report is present", () => {
		const stats = makeStats([
			{
				id: "pair",
				type: "candidate-pair",
				selected: true,
				localCandidateId: "local",
				remoteCandidateId: "remote",
			},
			{ id: "local", type: "local-candidate", candidateType: "prflx" },
			{ id: "remote", type: "remote-candidate", candidateType: "prflx" },
		]);
		expect(getPeerPath(stats)).toBe("direct");
	});

	it("stays unknown until a candidate pair is selected", () => {
		const stats = makeStats([
			{ id: "transport", type: "transport" },
			{
				id: "pair",
				type: "candidate-pair",
				localCandidateId: "local",
				remoteCandidateId: "remote",
			},
		]);
		expect(getPeerPath(stats)).toBeNull();
	});

	it("stays unknown when the selected candidates are missing", () => {
		const stats = makeStats([
			{
				id: "pair",
				type: "candidate-pair",
				selected: true,
				localCandidateId: "local",
				remoteCandidateId: "remote",
			},
		]);
		expect(getPeerPath(stats)).toBeNull();
	});
});

describe("voice peer summary", () => {
	it("counts every connection state", () => {
		const states: Record<string, VoicePeerState> = {
			a: "direct",
			b: "direct",
			c: "relay",
			d: "connected",
			e: "connecting",
			f: "failed",
		};
		expect(summarizeVoicePeers(states)).toEqual({
			total: 6,
			direct: 2,
			relay: 1,
			connected: 1,
			connecting: 1,
			failed: 1,
		});
	});

	it("returns zeroed counters without peers", () => {
		expect(summarizeVoicePeers({})).toEqual({
			total: 0,
			direct: 0,
			relay: 0,
			connected: 0,
			connecting: 0,
			failed: 0,
		});
	});
});

/**
 * A reconnect mints a new server-side client id, so the participant list no longer contains
 * the id the voice session joined under. Treating that as a refusal tore the session down
 * silently on every reconnect; it must rejoin instead.
 */
describe("voice reconnect detection", () => {
	it("rejoins when our id changed and we are absent", () => {
		expect(voiceDroppedByReconnect("old-id", "new-id", false, false)).toBe(true);
	});

	it("stays put while we are still listed", () => {
		expect(voiceDroppedByReconnect("id", "id", false, true)).toBe(false);
	});

	it("treats a server refusal as final, not as a reconnect", () => {
		expect(voiceDroppedByReconnect("old-id", "new-id", true, false)).toBe(false);
	});

	it("does not rejoin when there was no session to begin with", () => {
		expect(voiceDroppedByReconnect(null, "new-id", false, false)).toBe(false);
	});

	it("does not rejoin when the id is unchanged", () => {
		expect(voiceDroppedByReconnect("same-id", "same-id", false, false)).toBe(false);
	});
});

describe("voice microphone preflight", () => {
	let originalMediaDevices: PropertyDescriptor | undefined;
	let originalPermissions: PropertyDescriptor | undefined;
	let originalSecureContext: PropertyDescriptor | undefined;

	beforeEach(() => {
		originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
		originalPermissions = Object.getOwnPropertyDescriptor(navigator, "permissions");
		originalSecureContext = Object.getOwnPropertyDescriptor(window, "isSecureContext");
	});

	afterEach(() => {
		for (const [target, key, descriptor] of [
			[navigator, "mediaDevices", originalMediaDevices],
			[navigator, "permissions", originalPermissions],
			[window, "isSecureContext", originalSecureContext],
		] as const) {
			if (descriptor) {
				Object.defineProperty(target, key, descriptor);
			} else {
				Reflect.deleteProperty(target, key);
			}
		}
		vi.unstubAllGlobals();
	});

	function setMediaDevices(value: unknown) {
		Object.defineProperty(navigator, "mediaDevices", { configurable: true, value });
	}

	it("classifies browser microphone errors", () => {
		expect(classifyMicrophoneError({ name: "NotAllowedError" })).toBe("mic-permission");
		expect(classifyMicrophoneError({ name: "NotFoundError" })).toBe("mic-no-device");
		expect(classifyMicrophoneError({ name: "OverconstrainedError" })).toBe("mic-no-device");
		expect(classifyMicrophoneError({ name: "NotReadableError" })).toBe("mic-busy");
		expect(classifyMicrophoneError({ name: "AbortError" })).toBe("mic-busy");
		expect(classifyMicrophoneError({ name: "TypeError" })).toBe("unsupported");
		expect(classifyMicrophoneError(new Error("boom"))).toBe("mic-permission");
	});

	it("reports an unsupported browser without calling getUserMedia", async () => {
		setMediaDevices(undefined);
		expect(isVoiceSupported()).toBe(false);
		await expect(preflightMicrophone()).resolves.toEqual({
			ok: false,
			reason: "unsupported",
		});
	});

	it("reports an insecure context before prompting for a microphone", async () => {
		const getUserMedia = vi.fn();
		setMediaDevices({ getUserMedia });
		Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
		await expect(preflightMicrophone()).resolves.toEqual({ ok: false, reason: "insecure" });
		expect(getUserMedia).not.toHaveBeenCalled();
	});

	it("reports a missing audio input from enumerateDevices", async () => {
		setMediaDevices({
			getUserMedia: vi.fn(),
			enumerateDevices: vi.fn(async () => [{ kind: "videoinput", deviceId: "cam" }]),
		});
		await expect(preflightMicrophone()).resolves.toEqual({
			ok: false,
			reason: "mic-no-device",
		});
	});

	it("keeps going when enumerateDevices is empty before permission", async () => {
		setMediaDevices({
			getUserMedia: vi.fn(),
			enumerateDevices: vi.fn(async () => []),
		});
		await expect(preflightMicrophone()).resolves.toEqual({ ok: true });
	});

	it("reports a previously denied microphone permission without prompting", async () => {
		setMediaDevices({
			getUserMedia: vi.fn(),
			enumerateDevices: vi.fn(async () => [{ kind: "audioinput", deviceId: "mic" }]),
		});
		Object.defineProperty(navigator, "permissions", {
			configurable: true,
			value: { query: vi.fn(async () => ({ state: "denied" })) },
		});
		await expect(preflightMicrophone()).resolves.toEqual({
			ok: false,
			reason: "mic-permission",
		});
	});

	it("passes when a microphone exists and permission is not denied", async () => {
		setMediaDevices({
			getUserMedia: vi.fn(),
			enumerateDevices: vi.fn(async () => [{ kind: "audioinput", deviceId: "mic" }]),
		});
		Object.defineProperty(navigator, "permissions", {
			configurable: true,
			value: { query: vi.fn(async () => ({ state: "prompt" })) },
		});
		await expect(preflightMicrophone()).resolves.toEqual({ ok: true });
	});
});

describe("voice signaling gate and cleanup", () => {
	interface FakePc {
		remoteDescription: RTCSessionDescriptionInit | null;
		connectionState: RTCPeerConnectionState;
		onicecandidate: ((e: unknown) => void) | null;
		ontrack: ((e: unknown) => void) | null;
		onconnectionstatechange: (() => void) | null;
		addTrack: ReturnType<typeof vi.fn>;
		createOffer: ReturnType<typeof vi.fn>;
		createAnswer: ReturnType<typeof vi.fn>;
		setLocalDescription: ReturnType<typeof vi.fn>;
		setRemoteDescription: ReturnType<typeof vi.fn>;
		addIceCandidate: ReturnType<typeof vi.fn>;
		getStats: ReturnType<typeof vi.fn>;
		close: ReturnType<typeof vi.fn>;
	}

	let pcs: FakePc[];
	let originalMediaDevices: PropertyDescriptor | undefined;

	beforeEach(() => {
		pcs = [];
		vi.stubGlobal(
			"RTCPeerConnection",
			class {
				remoteDescription: RTCSessionDescriptionInit | null = null;
				connectionState: RTCPeerConnectionState = "new";
				onicecandidate = null;
				ontrack = null;
				onconnectionstatechange = null;
				addTrack = vi.fn();
				createOffer = vi.fn(async () => ({ type: "offer", sdp: "v=0 offer" }));
				createAnswer = vi.fn(async () => ({ type: "answer", sdp: "v=0 answer" }));
				setLocalDescription = vi.fn(async () => undefined);
				setRemoteDescription = vi.fn(async (desc: RTCSessionDescriptionInit) => {
					this.remoteDescription = desc;
				});
				addIceCandidate = vi.fn(async () => undefined);
				getStats = vi.fn(async () => new Map());
				close = vi.fn();
				constructor() {
					pcs.push(this as unknown as FakePc);
				}
			},
		);
		originalMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(async () => ({
					getTracks: () => [{ stop: vi.fn() }],
					getAudioTracks: () => [],
				})),
			},
		});
	});

	afterEach(() => {
		if (originalMediaDevices) {
			Object.defineProperty(navigator, "mediaDevices", originalMediaDevices);
		} else {
			Reflect.deleteProperty(navigator, "mediaDevices");
		}
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function mountVoice() {
		const pinia = createPinia();
		setActivePinia(pinia);
		const usersStore = useUsersStore();
		usersStore.you.id = "a-self";
		const connection = new OttRoomConnectionMock();
		let voice!: ReturnType<typeof useVoice>;
		const wrapper = mount(
			defineComponent({
				setup() {
					voice = useVoice();
					return () => null;
				},
			}),
			{
				global: {
					plugins: [pinia],
					provide: { [connectionInjectKey as symbol]: connection },
				},
			},
		);
		return { wrapper, connection, voice };
	}

	it("ignores incoming offers when not joined", async () => {
		const { wrapper, connection } = mountVoice();
		connection.mockReceive({
			action: "signal",
			from: "b-peer",
			signal: { kind: "offer", sdp: "v=0" },
		});
		await Promise.resolve();
		expect(pcs).toHaveLength(0);
		wrapper.unmount();
	});

	it("caps pending candidates at 100 per peer and clears them on leave", async () => {
		const { wrapper, connection, voice } = mountVoice();
		await voice.join();
		for (let i = 0; i < 120; i++) {
			connection.mockReceive({
				action: "signal",
				from: "b-peer",
				signal: { kind: "candidate", candidate: { candidate: `cand-${i}` } },
			});
		}
		// Leave clears pendingCandidates so rejoining starts with an empty buffer.
		voice.leave();
		await voice.join();
		connection.mockReceive({
			action: "signal",
			from: "b-peer",
			signal: { kind: "offer", sdp: "v=0" },
		});
		await vi.waitFor(() => expect(pcs).toHaveLength(1));
		await Promise.resolve();
		await Promise.resolve();
		expect(pcs[0].addIceCandidate).not.toHaveBeenCalled();

		// Buffer 120 candidates while joined before offer arrives: only 100 are flushed.
		for (let i = 0; i < 120; i++) {
			connection.mockReceive({
				action: "signal",
				from: "c-peer",
				signal: { kind: "candidate", candidate: { candidate: `cand-${i}` } },
			});
		}
		connection.mockReceive({
			action: "signal",
			from: "c-peer",
			signal: { kind: "offer", sdp: "v=0" },
		});
		await vi.waitFor(() => expect(pcs).toHaveLength(2));
		await vi.waitFor(() => expect(pcs[1].addIceCandidate).toHaveBeenCalledTimes(100));
		wrapper.unmount();
	});

	it("refuses to open the microphone when the room is already at its voice cap", async () => {
		const { wrapper, connection, voice } = mountVoice();
		const getUserMedia = vi.fn();
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: { getUserMedia },
		});
		connection.mockReceive({
			action: "voice",
			relay: false,
			iceServers: [],
			participants: ["a-self", "b-peer"],
			maxParticipants: 2,
		});
		await Promise.resolve();
		expect(voice.maxParticipants.value).toBe(2);
		await voice.join();
		expect(voice.error.value).toBe("room-full");
		expect(getUserMedia).not.toHaveBeenCalled();
		wrapper.unmount();
	});

	it("reports a busy microphone separately from a denied permission", async () => {
		const { wrapper, voice } = mountVoice();
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(async () => {
					throw Object.assign(new Error("busy"), { name: "NotReadableError" });
				}),
			},
		});
		await voice.join();
		expect(voice.error.value).toBe("mic-busy");
		expect(voice.joined.value).toBe(false);
		wrapper.unmount();
	});

	it("marks voice unsupported when the browser exposes no capture API", async () => {
		const { wrapper, connection, voice } = mountVoice();
		Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
		connection.mockReceive({
			action: "voice",
			relay: false,
			iceServers: [],
			participants: [],
			maxParticipants: 0,
		});
		await Promise.resolve();
		expect(voice.supported.value).toBe(false);
		await voice.join();
		expect(voice.error.value).toBe("unsupported");
		expect(voice.joined.value).toBe(false);
		wrapper.unmount();
	});

	it("bails out of startOffer after leave while createOffer is pending", async () => {
		const { wrapper, connection, voice } = mountVoice();
		await voice.join();
		let resolveOffer!: (desc: RTCSessionDescriptionInit) => void;
		const origPc = window.RTCPeerConnection;
		vi.stubGlobal(
			"RTCPeerConnection",
			class extends origPc {
				override createOffer = vi.fn(
					() =>
						new Promise<RTCSessionDescriptionInit>(resolve => {
							resolveOffer = resolve;
						}),
				) as unknown as RTCPeerConnection["createOffer"];
			},
		);
		connection.sent = [];
		connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			relay: false,
			iceServers: [],
			participants: ["a-self", "b-peer"],
		});
		await vi.waitFor(() => expect(pcs).toHaveLength(1));
		voice.leave();
		resolveOffer({ type: "offer", sdp: "stale-offer" });
		await Promise.resolve();
		await Promise.resolve();
		expect(connection.sent.filter(msg => msg.action === "signal")).toHaveLength(0);
		wrapper.unmount();
	});
});
