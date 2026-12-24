import { computed, onUnmounted, ref, watch } from "vue";
import type {
	ClientMessageSignal,
	ClientMessageVoice,
	RtcIceServer,
	ServerMessage,
	ServerMessageSignal,
	ServerMessageVoice,
	VoiceDeniedReason,
	VoiceSignalPayload,
} from "ott-common/models/messages";
import type { ClientId } from "ott-common/models/types";
import { useConnection } from "@/plugins/connection";
import { useBlocksStore, useUsersStore } from "@/store";
import { useVolume } from "@/components/composables";

/**
 * How much the shared media drops while the local microphone is picking up speech. -8 dB is the
 * value the Chinese music-app "listen together" feature settled on; it keeps dialogue audible.
 */
const DUCK_FACTOR = 0.4;
const SPEAKING_THRESHOLD = 0.02;
const SPEAKING_POLL_MS = 120;

/** Give ICE this long before reporting a failure instead of "connecting" forever. */
const CONNECT_TIMEOUT_MS = 10000;
const PATH_POLL_MS = 600;
const PATH_POLL_LIMIT = 8;
/** Bounded, deterministic re-offer schedule used by the smaller client id. */
const RECONNECT_DELAYS_MS = [1500, 4000, 8000];

export type VoicePeerState = "connecting" | "connected" | "direct" | "relay" | "failed";

/** Local problems reported before or while acquiring the microphone. */
export type VoiceLocalError =
	"mic-permission" | "mic-no-device" | "mic-busy" | "insecure" | "unsupported";

export type VoiceError = VoiceDeniedReason | VoiceLocalError;

export type MicrophonePreflightResult = { ok: true } | { ok: false; reason: VoiceError };

/**
 * Whether this browser exposes the capture API voice needs. Kept narrower than a full WebRTC
 * feature check so older mobile browsers that lack getUserMedia show an explicit fallback
 * instead of a button that can never work.
 */
export function isVoiceSupported(): boolean {
	return (
		typeof navigator !== "undefined" &&
		typeof navigator.mediaDevices?.getUserMedia === "function"
	);
}

export function classifyMicrophoneError(error: unknown): VoiceLocalError {
	const name =
		typeof error === "object" && error !== null && "name" in error
			? String((error as { name?: unknown }).name)
			: "";
	switch (name) {
		case "NotFoundError":
		case "DevicesNotFoundError":
		case "OverconstrainedError":
			return "mic-no-device";
		case "NotReadableError":
		case "TrackStartError":
		case "AbortError":
			return "mic-busy";
		case "TypeError":
		case "NotSupportedError":
			return "unsupported";
		default:
			return "mic-permission";
	}
}

/**
 * Checks the prerequisites for joining voice before asking for a microphone stream. A missing
 * audio input or an already-denied permission is reported without prompting again; a prompt
 * or granted state still proceeds to getUserMedia, which is where the browser asks the visitor.
 */
export async function preflightMicrophone(): Promise<MicrophonePreflightResult> {
	if (!isVoiceSupported()) {
		return { ok: false, reason: "unsupported" };
	}
	if (typeof window !== "undefined" && window.isSecureContext === false) {
		return { ok: false, reason: "insecure" };
	}
	const mediaDevices = navigator.mediaDevices;
	if (typeof mediaDevices.enumerateDevices === "function") {
		try {
			const devices = await mediaDevices.enumerateDevices();
			// Some browsers return an empty list before permission is granted; only report a
			// missing microphone when the browser listed devices at all.
			if (devices.length > 0 && !devices.some(device => device.kind === "audioinput")) {
				return { ok: false, reason: "mic-no-device" };
			}
		} catch {
			// Device enumeration is a best-effort check; getUserMedia remains authoritative.
		}
	}
	if (typeof navigator.permissions?.query === "function") {
		try {
			const status = await navigator.permissions.query({
				name: "microphone" as PermissionName,
			});
			if (status.state === "denied") {
				return { ok: false, reason: "mic-permission" };
			}
		} catch {
			// Safari and Firefox may reject the microphone permission name; keep going.
		}
	}
	return { ok: true };
}

export interface VoicePeerSummary {
	total: number;
	connecting: number;
	connected: number;
	direct: number;
	relay: number;
	failed: number;
}

export function summarizeVoicePeers(states: Record<string, VoicePeerState>): VoicePeerSummary {
	const summary: VoicePeerSummary = {
		total: 0,
		connecting: 0,
		connected: 0,
		direct: 0,
		relay: 0,
		failed: 0,
	};
	for (const state of Object.values(states)) {
		summary.total++;
		summary[state]++;
	}
	return summary;
}

/**
 * Reads the selected candidate pair from a WebRTC stats report. A pair is a relay only when one
 * of its candidates is a TURN candidate; server-reflexive and peer-reflexive addresses are still
 * direct media paths. Returns null while the pair is not available yet.
 */
export function getPeerPath(stats: RTCStatsReport): "direct" | "relay" | null {
	let selectedPairId: string | null = null;
	stats.forEach(report => {
		if (report.type === "transport" && typeof report.selectedCandidatePairId === "string") {
			selectedPairId = report.selectedCandidatePairId;
		} else if (report.type === "candidate-pair" && report.selected === true) {
			selectedPairId = report.id;
		}
	});
	if (!selectedPairId) {
		return null;
	}
	const pair = stats.get(selectedPairId);
	if (!pair) {
		return null;
	}
	const local = stats.get(pair.localCandidateId);
	const remote = stats.get(pair.remoteCandidateId);
	const localType = local?.candidateType;
	const remoteType = remote?.candidateType;
	if (!localType || !remoteType) {
		return null;
	}
	return localType === "relay" || remoteType === "relay" ? "relay" : "direct";
}

/**
 * Whether our absence from the participant list means "a reconnect gave us a new client id"
 * rather than "the server removed us". Exported so the decision is testable without a
 * WebRTC stack: getting it wrong is what made voice drop silently on every reconnect.
 */
export function voiceDroppedByReconnect(
	sessionSelfId: ClientId | null,
	currentSelfId: ClientId,
	denied: boolean,
	isParticipant: boolean,
): boolean {
	if (isParticipant || denied || sessionSelfId === null) {
		return false;
	}
	return sessionSelfId !== currentSelfId;
}

/** How long a voice failure stays visible before the pill returns to its idle state. */
const VOICE_ERROR_VISIBLE_MS = 6000;
const MAX_PENDING_CANDIDATES = 100;

export function useVoice() {
	const connection = useConnection();
	const usersStore = useUsersStore();
	const blocksStore = useBlocksStore();
	const volume = useVolume();

	const available = ref(false);
	const joined = ref(false);
	const muted = ref(false);
	const speaking = ref(false);
	/** False when the browser cannot capture a microphone; the bar shows a fallback hint. */
	const supported = ref(isVoiceSupported());
	/** False when the server withheld relay servers because the usage budget is spent. */
	const relay = ref(false);
	const participants = ref<ClientId[]>([]);
	/** Configured per-room cap; 0 means unlimited. */
	const maxParticipants = ref(0);
	const error = ref<VoiceError | null>(null);
	const peerStates = ref<Record<string, VoicePeerState>>({});

	let iceServers: RtcIceServer[] = [];
	let localStream: MediaStream | null = null;
	const peers = new Map<ClientId, RTCPeerConnection>();
	const pendingCandidates = new Map<ClientId, RTCIceCandidateInit[]>();
	const audioElements = new Map<ClientId, HTMLAudioElement>();
	const connectTimers = new Map<ClientId, ReturnType<typeof setTimeout>>();
	const pathTimers = new Map<ClientId, ReturnType<typeof setTimeout>>();
	const retryTimers = new Map<ClientId, ReturnType<typeof setTimeout>>();
	const reconnectAttempts = new Map<ClientId, number>();
	let audioContext: AudioContext | null = null;
	let speakingTimer: ReturnType<typeof setInterval> | null = null;
	let duckActive = false;
	let joining = false;
	/**
	 * Set when a reconnect lands while a join is still waiting on the microphone. That join
	 * is invalidated by the epoch bump, so it cannot deliver the session; it retries here
	 * once instead of dropping to "not joined" with nothing left to trigger another attempt.
	 */
	let rejoinAfterJoinSettles = false;
	let joinEpoch = 0;
	/**
	 * The client id this voice session was joined under. A reconnect mints a new server-side
	 * client id, so the participant list the server sends afterwards no longer contains the
	 * old one — that is not a refusal, and the viewer should be put back into voice.
	 */
	let sessionSelfId: ClientId | null = null;

	const summary = computed(() => summarizeVoicePeers(peerStates.value));

	function selfId(): ClientId {
		return usersStore.you.id;
	}

	function setPeerState(remoteId: ClientId, state: VoicePeerState) {
		if (peerStates.value[remoteId] === state) {
			return;
		}
		peerStates.value = { ...peerStates.value, [remoteId]: state };
	}

	function clearPeerState(remoteId: ClientId) {
		if (!(remoteId in peerStates.value)) {
			return;
		}
		const next = { ...peerStates.value };
		delete next[remoteId];
		peerStates.value = next;
	}

	function clearTimer(timers: Map<ClientId, ReturnType<typeof setTimeout>>, remoteId: ClientId) {
		const timer = timers.get(remoteId);
		if (timer !== undefined) {
			clearTimeout(timer);
			timers.delete(remoteId);
		}
	}

	function sendSignal(to: ClientId, signal: VoiceSignalPayload) {
		const msg: ClientMessageSignal = { action: "signal", to, signal };
		try {
			connection.send(msg);
		} catch {
			// A signal for a peer that vanished is harmless; the presence update will clean up.
		}
	}

	function sendPresence(joinedVoice: boolean) {
		const msg: ClientMessageVoice = { action: "voice", joined: joinedVoice };
		try {
			connection.send(msg);
		} catch {
			// The socket may already be closing; disconnect cleanup handles the server side.
		}
	}

	/** Without this the UI would keep saying "connecting" after ICE silently gave up. */
	function armConnectTimer(remoteId: ClientId, delayMs = CONNECT_TIMEOUT_MS) {
		clearTimer(connectTimers, remoteId);
		connectTimers.set(
			remoteId,
			setTimeout(() => {
				connectTimers.delete(remoteId);
				if (!joined.value || !participants.value.includes(remoteId)) {
					return;
				}
				const state = peerStates.value[remoteId];
				if (state === "direct" || state === "relay" || state === "connected") {
					return;
				}
				setPeerState(remoteId, "failed");
				const pc = peers.get(remoteId);
				if (pc) {
					handlePeerFailure(remoteId, pc);
				} else if (selfId() < remoteId) {
					scheduleReconnect(remoteId);
				}
			}, delayMs),
		);
	}

	function schedulePathPoll(remoteId: ClientId, pc: RTCPeerConnection, attempt = 0) {
		clearTimer(pathTimers, remoteId);
		pathTimers.set(
			remoteId,
			setTimeout(
				async () => {
					pathTimers.delete(remoteId);
					if (peers.get(remoteId) !== pc) {
						return;
					}
					let path: "direct" | "relay" | null = null;
					try {
						path = getPeerPath(await pc.getStats());
					} catch {
						path = null;
					}
					if (peers.get(remoteId) !== pc) {
						return;
					}
					if (path) {
						setPeerState(remoteId, path);
						reconnectAttempts.delete(remoteId);
						return;
					}
					if (attempt + 1 < PATH_POLL_LIMIT) {
						schedulePathPoll(remoteId, pc, attempt + 1);
					}
				},
				attempt === 0 ? 300 : PATH_POLL_MS,
			),
		);
	}

	/** Only the smaller id offers, so only it rebuilds a failed pair; the other side waits. */
	function scheduleReconnect(remoteId: ClientId) {
		if (!joined.value) {
			return;
		}
		const attempt = reconnectAttempts.get(remoteId) ?? 0;
		if (attempt >= RECONNECT_DELAYS_MS.length) {
			return;
		}
		clearTimer(retryTimers, remoteId);
		reconnectAttempts.set(remoteId, attempt + 1);
		retryTimers.set(
			remoteId,
			setTimeout(() => {
				retryTimers.delete(remoteId);
				if (!joined.value || !participants.value.includes(remoteId)) {
					return;
				}
				if (peers.has(remoteId)) {
					return;
				}
				setPeerState(remoteId, "connecting");
				armConnectTimer(remoteId);
				void startOffer(remoteId);
			}, RECONNECT_DELAYS_MS[attempt]),
		);
	}

	function handlePeerFailure(remoteId: ClientId, pc: RTCPeerConnection) {
		if (peers.get(remoteId) !== pc) {
			return;
		}
		closePeer(remoteId);
		setPeerState(remoteId, "failed");
		if (selfId() < remoteId) {
			scheduleReconnect(remoteId);
		}
	}

	function ensurePeer(remoteId: ClientId): RTCPeerConnection {
		const existing = peers.get(remoteId);
		if (existing) {
			return existing;
		}
		const pc = new RTCPeerConnection({ iceServers });
		peers.set(remoteId, pc);
		setPeerState(remoteId, "connecting");
		armConnectTimer(remoteId);
		if (localStream) {
			for (const track of localStream.getTracks()) {
				pc.addTrack(track, localStream);
			}
		}
		pc.onicecandidate = e => {
			if (!e.candidate) {
				return;
			}
			sendSignal(remoteId, {
				kind: "candidate",
				candidate: {
					candidate: e.candidate.candidate,
					sdpMid: e.candidate.sdpMid,
					sdpMLineIndex: e.candidate.sdpMLineIndex,
					usernameFragment: e.candidate.usernameFragment,
				},
			});
		};
		pc.ontrack = e => {
			const stream = e.streams[0];
			if (stream) {
				attachRemoteAudio(remoteId, stream);
			}
		};
		pc.onconnectionstatechange = () => {
			if (peers.get(remoteId) !== pc) {
				return;
			}
			switch (pc.connectionState) {
				case "connected":
					clearTimer(connectTimers, remoteId);
					reconnectAttempts.delete(remoteId);
					if (
						peerStates.value[remoteId] !== "direct" &&
						peerStates.value[remoteId] !== "relay"
					) {
						setPeerState(remoteId, "connected");
					}
					schedulePathPoll(remoteId, pc);
					break;
				case "disconnected":
					setPeerState(remoteId, "connecting");
					armConnectTimer(remoteId);
					break;
				case "failed":
					handlePeerFailure(remoteId, pc);
					break;
				case "closed":
					closePeer(remoteId);
					break;
			}
		};
		return pc;
	}

	function closePeer(remoteId: ClientId) {
		clearTimer(connectTimers, remoteId);
		clearTimer(pathTimers, remoteId);
		clearTimer(retryTimers, remoteId);
		const pc = peers.get(remoteId);
		if (pc) {
			pc.onicecandidate = null;
			pc.ontrack = null;
			pc.onconnectionstatechange = null;
			pc.close();
			peers.delete(remoteId);
		}
		pendingCandidates.delete(remoteId);
		const el = audioElements.get(remoteId);
		if (el) {
			el.srcObject = null;
			el.remove();
			audioElements.delete(remoteId);
		}
		clearPeerState(remoteId);
	}

	function applyBlockedAudioMute() {
		for (const [remoteId, el] of audioElements) {
			const user = usersStore.users.get(remoteId);
			el.muted = !!user?.isLoggedIn && blocksStore.isBlocked(user.name);
		}
	}

	watch(
		() => [
			blocksStore.usernames,
			Array.from(usersStore.users.values()).map(
				user => `${user.id}:${user.isLoggedIn ? 1 : 0}:${user.name}`,
			),
		],
		applyBlockedAudioMute,
		{ deep: true },
	);

	function attachRemoteAudio(remoteId: ClientId, stream: MediaStream) {
		let el = audioElements.get(remoteId);
		if (!el) {
			el = document.createElement("audio");
			el.autoplay = true;
			// Marks our own playback so voice ducking never lowers another participant's voice.
			el.dataset.ottVoice = "true";
			document.body.appendChild(el);
			audioElements.set(remoteId, el);
		}
		const user = usersStore.users.get(remoteId);
		el.muted = !!user?.isLoggedIn && blocksStore.isBlocked(user.name);
		el.srcObject = stream;
		void el.play().catch(() => {
			// Autoplay can stay blocked until the page has been interacted with; the join click
			// normally satisfies that, and unmuting restores playback otherwise.
		});
	}

	async function flushCandidates(remoteId: ClientId, pc: RTCPeerConnection) {
		const pending = pendingCandidates.get(remoteId);
		if (!pending) {
			return;
		}
		pendingCandidates.delete(remoteId);
		for (const candidate of pending) {
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
			try {
				await pc.addIceCandidate(candidate);
			} catch (e) {
				console.warn("voice: rejected a buffered candidate", e);
			}
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
		}
	}

	async function startOffer(remoteId: ClientId) {
		try {
			const pc = ensurePeer(remoteId);
			const offer = await pc.createOffer();
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
			await pc.setLocalDescription(offer);
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
			sendSignal(remoteId, { kind: "offer", sdp: offer.sdp ?? "" });
		} catch (e) {
			console.warn("voice: failed to create an offer", e);
		}
	}

	async function handleSignal(msg: ServerMessageSignal) {
		if (!joined.value) {
			return;
		}
		const remoteId = msg.from;
		if (remoteId === selfId()) {
			return;
		}
		const signal = msg.signal;
		if (signal.kind === "candidate") {
			const pc = peers.get(remoteId);
			if (!pc || !pc.remoteDescription) {
				// Candidates routinely arrive before the description they belong to.
				const queue = pendingCandidates.get(remoteId) ?? [];
				if (queue.length < MAX_PENDING_CANDIDATES) {
					queue.push(signal.candidate as RTCIceCandidateInit);
					pendingCandidates.set(remoteId, queue);
				}
				return;
			}
			try {
				await pc.addIceCandidate(signal.candidate as RTCIceCandidateInit);
				if (!joined.value || peers.get(remoteId) !== pc) {
					return;
				}
			} catch (e) {
				console.warn("voice: rejected a candidate", e);
			}
			return;
		}
		if (signal.kind === "offer") {
			try {
				const pc = ensurePeer(remoteId);
				await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
				if (!joined.value || peers.get(remoteId) !== pc) {
					return;
				}
				await flushCandidates(remoteId, pc);
				if (!joined.value || peers.get(remoteId) !== pc) {
					return;
				}
				const answer = await pc.createAnswer();
				if (!joined.value || peers.get(remoteId) !== pc) {
					return;
				}
				await pc.setLocalDescription(answer);
				if (!joined.value || peers.get(remoteId) !== pc) {
					return;
				}
				sendSignal(remoteId, { kind: "answer", sdp: answer.sdp ?? "" });
			} catch (e) {
				console.warn("voice: failed to answer an offer", e);
			}
			return;
		}
		const pc = peers.get(remoteId);
		if (!pc) {
			return;
		}
		try {
			await pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
			await flushCandidates(remoteId, pc);
			if (!joined.value || peers.get(remoteId) !== pc) {
				return;
			}
		} catch (e) {
			console.warn("voice: failed to apply an answer", e);
		}
	}

	async function handleVoice(msg: ServerMessageVoice) {
		available.value = true;
		supported.value = isVoiceSupported();
		iceServers = msg.iceServers ?? [];
		relay.value = msg.relay;
		participants.value = msg.participants;
		maxParticipants.value =
			typeof msg.maxParticipants === "number" && msg.maxParticipants > 0
				? msg.maxParticipants
				: 0;
		if (msg.denied) {
			error.value = msg.denied;
		}
		const me = selfId();
		const isParticipant = msg.participants.includes(me);
		if (joined.value && !isParticipant) {
			// A reconnect gives this socket a new client id, so our old id is gone from the
			// participant list even though nobody removed us. Tearing down here is what made
			// voice drop silently on every reconnect; rejoin under the new identity instead.
			const reconnected = voiceDroppedByReconnect(
				sessionSelfId,
				me,
				Boolean(msg.denied),
				isParticipant,
			);
			teardownLocal();
			if (reconnected) {
				// A join that is still waiting on the microphone will abort on the epoch bump
				// above and then find this flag, so it retries once it settles. Without that
				// hand-off a reconnect during a permission prompt ended in "not joined, and
				// nothing left to trigger a retry".
				if (joining) {
					rejoinAfterJoinSettles = true;
				} else {
					void join();
				}
			}
			return;
		}
		if (joined.value && isParticipant) {
			error.value = null;
		}
		const remote = msg.participants.filter(id => id !== me);
		for (const id of [...peers.keys()]) {
			if (!remote.includes(id)) {
				closePeer(id);
			}
		}
		if (!joined.value) {
			return;
		}
		for (const id of remote) {
			// Only the lexicographically smaller id offers, so both sides never offer at once.
			if (!peers.has(id) && me < id) {
				await startOffer(id);
			} else if (!peers.has(id) && !(id in peerStates.value)) {
				// The other side has not offered yet. Without a timer this would say "connecting"
				// forever when signaling itself is lost.
				setPeerState(id, "connecting");
				armConnectTimer(id);
			}
		}
	}

	/**
	 * Ducking multiplies the player volume instead of writing to media elements, so the volume
	 * slider keeps showing the user's own level and peer audio is never affected.
	 */
	function duck(active: boolean) {
		if (active === duckActive) {
			return;
		}
		duckActive = active;
		volume.duckFactor.value = active ? DUCK_FACTOR : 1;
	}

	function startSpeakingDetection() {
		if (!localStream) {
			return;
		}
		try {
			audioContext = new AudioContext();
			if (typeof audioContext.resume === "function") {
				void audioContext.resume().catch(() => {
					// A context created from the join click is normally running already.
				});
			}
			const source = audioContext.createMediaStreamSource(localStream);
			const analyser = audioContext.createAnalyser();
			analyser.fftSize = 512;
			source.connect(analyser);
			const buffer = new Float32Array(analyser.fftSize);
			speakingTimer = setInterval(() => {
				// A tick queued before teardown still runs once after clearInterval; without
				// this guard its duck(true) would land after the closing duck(false) and hold
				// the shared media at the ducking level until the next join.
				if (speakingTimer === null) {
					return;
				}
				analyser.getFloatTimeDomainData(buffer);
				let sum = 0;
				for (const sample of buffer) {
					sum += sample * sample;
				}
				const rms = Math.sqrt(sum / buffer.length);
				const active = !muted.value && rms > SPEAKING_THRESHOLD;
				speaking.value = active;
				duck(active);
			}, SPEAKING_POLL_MS);
		} catch (e) {
			console.warn("voice: speaking detection is unavailable", e);
		}
	}

	function teardownMedia() {
		if (speakingTimer !== null) {
			clearInterval(speakingTimer);
			speakingTimer = null;
		}
		duck(false);
		for (const track of localStream?.getTracks() ?? []) {
			track.stop();
		}
		localStream = null;
		if (audioContext) {
			void audioContext.close().catch(() => {
				// Closing an already-closed context is not actionable.
			});
			audioContext = null;
		}
	}

	async function join() {
		// The microphone request can take seconds (permission prompt) and the button stays live
		// during it. Without this guard a double click captured twice and left a second speaking
		// watch running after leave, which kept ducking the media intermittently.
		if (joined.value || joining) {
			return;
		}
		if (maxParticipants.value > 0 && participants.value.length >= maxParticipants.value) {
			error.value = "room-full";
			return;
		}
		if (!isVoiceSupported()) {
			supported.value = false;
			error.value = "unsupported";
			return;
		}
		joining = true;
		const epoch = ++joinEpoch;
		error.value = null;
		let stream: MediaStream | null = null;
		try {
			const preflight = await preflightMicrophone();
			if (!preflight.ok) {
				error.value = preflight.reason;
				// Do not queue a reconnect retry for a device or permission problem the visitor
				// has to resolve themselves.
				rejoinAfterJoinSettles = false;
				return;
			}
			stream = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
			});
		} catch (e) {
			console.warn("voice: microphone is unavailable", e);
			error.value = classifyMicrophoneError(e);
			if (error.value === "unsupported") {
				supported.value = false;
			}
			// A pending reconnect retry would only re-prompt for a permission the visitor has
			// just refused, so drop it rather than surfacing the same error again.
			rejoinAfterJoinSettles = false;
			return;
		} finally {
			joining = false;
		}
		if (epoch !== joinEpoch) {
			// Left (or the room unmounted) while the request was in flight: the late stream
			// must not stay open behind a joined state nobody tracks anymore.
			for (const track of stream?.getTracks() ?? []) {
				track.stop();
			}
			// A reconnect arrived during the permission prompt and asked for a retry; this is
			// the only place that knows the prompt has finished.
			if (rejoinAfterJoinSettles) {
				rejoinAfterJoinSettles = false;
				if (!joined.value) {
					void join();
				}
			}
			return;
		}
		if (stream === null) {
			return;
		}
		localStream = stream;
		joined.value = true;
		sessionSelfId = selfId();
		muted.value = false;
		startSpeakingDetection();
		sendPresence(true);
	}

	/** Drops everything local without telling the server, for when the server already decided. */
	function teardownLocal() {
		// Any join still waiting on the microphone must not land afterwards: its stream is
		// about to be stopped here, so accepting it would leave joined=true with no capture.
		// `leave()` increments this too, but a reconnect teardown reaches here directly.
		joinEpoch++;
		joined.value = false;
		sessionSelfId = null;
		muted.value = false;
		speaking.value = false;
		teardownMedia();
		for (const id of [...peers.keys()]) {
			closePeer(id);
		}
		pendingCandidates.clear();
		for (const timers of [connectTimers, pathTimers, retryTimers]) {
			for (const timer of timers.values()) {
				clearTimeout(timer);
			}
			timers.clear();
		}
		reconnectAttempts.clear();
		peerStates.value = {};
	}

	function leave() {
		// An in-flight join must not attach its microphone stream afterwards.
		joinEpoch++;
		// Leaving is a decision, not a reconnect: never queue a rejoin on the way out.
		rejoinAfterJoinSettles = false;
		if (joined.value) {
			sendPresence(false);
		}
		teardownLocal();
	}

	function toggleMute() {
		muted.value = !muted.value;
		for (const track of localStream?.getAudioTracks() ?? []) {
			track.enabled = !muted.value;
		}
		if (muted.value) {
			speaking.value = false;
			duck(false);
		}
	}

	const onVoiceMessage = (msg: ServerMessage) => {
		if (msg.action !== "voice") {
			return;
		}
		void handleVoice(msg);
	};
	const onSignalMessage = (msg: ServerMessage) => {
		if (msg.action !== "signal") {
			return;
		}
		void handleSignal(msg);
	};
	connection.addMessageHandler("voice", onVoiceMessage);
	connection.addMessageHandler("signal", onSignalMessage);

	// A voice failure is a transient hint, not a status the pill should wear forever: a browser
	// with an unusable microphone would otherwise keep "microphone unavailable" on screen.
	let errorClearTimer: ReturnType<typeof setTimeout> | null = null;
	watch(error, current => {
		if (errorClearTimer !== null) {
			clearTimeout(errorClearTimer);
			errorClearTimer = null;
		}
		if (current === null) {
			return;
		}
		errorClearTimer = setTimeout(() => {
			errorClearTimer = null;
			error.value = null;
		}, VOICE_ERROR_VISIBLE_MS);
	});

	onUnmounted(() => {
		leave();
		if (errorClearTimer !== null) {
			clearTimeout(errorClearTimer);
			errorClearTimer = null;
		}
		connection.removeMessageHandler("voice", onVoiceMessage);
		connection.removeMessageHandler("signal", onSignalMessage);
	});

	return {
		available,
		supported,
		joined,
		muted,
		speaking,
		relay,
		participants,
		maxParticipants,
		error,
		summary,
		join,
		leave,
		toggleMute,
	};
}
