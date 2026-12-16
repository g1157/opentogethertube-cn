import { inject, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { calculateCurrentPosition } from "ott-common/timestamp";
import { mediaBufferWindow } from "@/util/media-buffer";
import { useSettingsStore, useRoomStore } from "@/store";
import type { UpscaleMode } from "@/stores/settings";
/** The live sync engine's counters, mirrored into a module ref by the room. */
import {
	PlaybackWaitsKey,
	type PlaybackWaits,
	syncMetrics,
} from "@/util/playback-sync-diagnostics";
import { medianFrameInterval } from "@/util/upscale/pacing";
import { probeAdapter, shortRendererName, type AdapterClass } from "@/util/upscale/adapter";
import { computeCanvasSize, MAX_DPR, MAX_SCALE, usesCnnSupersampling } from "@/util/upscale/scale";
import {
	enhancementBackend,
	enhancementTarget,
	lastEnhancementError,
	type EnhancementPacing,
	enhancementPacing,
} from "@/util/upscale/status";

export interface PlayerStatsRow {
	labelKey: string;
	/** Preformatted value; takes precedence over valueKey. */
	value?: string;
	/** i18n key for a localized value, plus its interpolation parameters. */
	valueKey?: string;
	params?: Record<string, unknown>;
}

export interface PlayerStatsSection {
	titleKey: string;
	rows: PlayerStatsRow[];
}

export interface PlayerStatsInput {
	video?: HTMLVideoElement;
	/** Presentation rate measured over the last sampling window, null while paused. */
	measuredFps: number | null;
	/** The source's nominal frame rate from the presented media times, null while unknown. */
	sourceFps: number | null;
	/** The page's own requestAnimationFrame rate: what overlay smoothness (danmaku) follows. */
	pageFps: number | null;
	/** Sync-engine counters for the slow-device diagnosis (rate writes, deadline seeks). */
	sync: { rateWrites: number; deadlineSeeks: number };
	waits?: PlaybackWaits;
	now: number;
	room: {
		isPlaying: boolean;
		playbackPosition: number;
		playbackStartTimeMs: number | null;
		playbackSpeed: number;
		sourceId?: string;
		sourceService?: string;
	};
	settings: {
		upscaleMode: UpscaleMode;
		upscaleScale: number | "auto";
		upscaleAutoDegrade: boolean;
		videoFillMode?: "cover" | "contain";
	};
	/** What the enhancement driver reports, for diagnosing a tier that cannot run. */
	enhancement: {
		pacing?: EnhancementPacing | null;
		target: string | null;
		error: string | null;
	};
	device: {
		dpr: number;
		viewportWidth: number;
		viewportHeight: number;
		webgpu: boolean;
		gpuName: string | null;
		/** What the browser is rendering on, whatever the WebGPU availability. */
		adapter: { class: AdapterClass; name: string | null };
	};
}

export function secondsToTimestamp(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) {
		return "—";
	}
	const total = Math.floor(seconds);
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	const mm = String(minutes).padStart(2, "0");
	const ss = String(secs).padStart(2, "0");
	return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

/** Only the range containing the playhead is continuous. Never count data beyond a hole. */
export function bufferWindow(video?: HTMLVideoElement) {
	const window = mediaBufferWindow(video);
	// No range at the playhead: keep the panel's dash for both ends of the range.
	return window.behind === null ? { ...window, ahead: null } : window;
}

export function bufferAhead(video: HTMLVideoElement): number | null {
	return bufferWindow(video).ahead;
}

function playStateKey(video: HTMLVideoElement | undefined): string {
	if (!video) {
		return "player.stats.state-unknown";
	}
	if (video.paused) {
		return "player.stats.state-paused";
	}
	return video.readyState < 3 || video.playbackRate === 0
		? "player.stats.state-buffering"
		: "player.stats.state-playing";
}

/** A row whose value is a number of seconds, formatted with the app's unit. */
function secondsRow(
	labelKey: string,
	seconds: number | null,
	format = (s: number) => s.toFixed(1),
): PlayerStatsRow {
	if (seconds === null) {
		return { labelKey, value: "—" };
	}
	return { labelKey, valueKey: "player.stats.value-seconds", params: { value: format(seconds) } };
}

/**
 * Everything the playback details panel shows, as label/value pairs. Deliberately
 * free of i18n and DOM wiring so a test can drive it with a fake element.
 */
export function collectPlayerStats(input: PlayerStatsInput): PlayerStatsSection[] {
	const video = input.video;
	const width = video?.videoWidth ?? 0;
	const height = video?.videoHeight ?? 0;

	let sourceHost: string | null = null;
	try {
		if (input.room.sourceId) {
			sourceHost = new URL(input.room.sourceId).host || null;
		}
	} catch {
		sourceHost = null;
	}

	const canvas =
		video && width > 0
			? computeCanvasSize({
					nativeWidth: width,
					nativeHeight: height,
					boxWidth: video.getBoundingClientRect().width,
					boxHeight: video.getBoundingClientRect().height,
					dpr: Math.min(input.device.dpr || 1, MAX_DPR),
					requestedScale: input.settings.upscaleScale,
					fillMode: input.settings.videoFillMode,
					cnnUpscale: usesCnnSupersampling(
						input.settings.upscaleMode,
						enhancementBackend.value,
					),
				})
			: null;
	const scale = canvas && width > 0 ? canvas.width / width : null;

	let quality: { droppedVideoFrames: number; totalVideoFrames: number } | null = null;
	try {
		quality = video?.getVideoPlaybackQuality?.() ?? null;
	} catch {
		quality = null;
	}

	let drift: number | null = null;
	if (video && input.room.isPlaying && input.room.playbackStartTimeMs !== null) {
		const roomPosition = calculateCurrentPosition(
			input.room.playbackStartTimeMs,
			input.now,
			input.room.playbackPosition,
			input.room.playbackSpeed,
		);
		drift = roomPosition - video.currentTime;
	}

	const videoRows: PlayerStatsRow[] = [
		{
			labelKey: "player.stats.resolution",
			value: width > 0 ? `${width}×${height}` : "—",
		},
		{
			labelKey: "player.stats.time",
			valueKey: "player.stats.value-time",
			params: {
				current: video ? secondsToTimestamp(video.currentTime) : "—",
				total:
					video && Number.isFinite(video.duration) && video.duration > 0
						? secondsToTimestamp(video.duration)
						: "—",
			},
		},
	];
	if (input.room.sourceService) {
		videoRows.push({ labelKey: "player.stats.source-type", value: input.room.sourceService });
	}
	if (sourceHost) {
		videoRows.push({ labelKey: "player.stats.source-host", value: sourceHost });
	}

	const { ahead, behind, gap } = bufferWindow(video);
	const playbackRows: PlayerStatsRow[] = [
		{ labelKey: "player.stats.state", valueKey: playStateKey(video) },
		{
			labelKey: "player.stats.rate",
			value: `${(video?.playbackRate ?? input.room.playbackSpeed ?? 1).toFixed(2)}×`,
		},
		...(input.waits
			? [
					{
						labelKey: "player.stats.waits",
						valueKey: "player.stats.wait-total",
						params: {
							count: input.waits.count,
							seconds: input.waits.seconds.toFixed(1),
						},
					},
				]
			: []),
		secondsRow("player.stats.buffer-ahead", ahead),
		secondsRow("player.stats.drift", drift, s => `${s >= 0 ? "+" : ""}${s.toFixed(2)}`),
		...(drift !== null && drift > 1 && ahead !== null
			? [secondsRow("player.stats.after-catchup", Math.max(0, ahead - drift))]
			: []),
		secondsRow("player.stats.buffer-behind", behind),
		...(gap !== null && gap > 0
			? [secondsRow("player.stats.buffer-gap", gap, s => s.toFixed(2))]
			: []),
		{
			labelKey: "player.stats.dropped",
			value: quality ? `${quality.droppedVideoFrames} / ${quality.totalVideoFrames}` : "—",
		},
		{
			labelKey: "player.stats.render-fps",
			value: input.measuredFps === null ? "—" : `${input.measuredFps.toFixed(1)} fps`,
		},
		{
			// The media pipeline can present every source frame while the page itself renders
			// slower — canvas overlays (danmaku) follow the page rate, not the media rate, so
			// the two readings together say whether an overlay's judder comes from load.
			labelKey: "player.stats.page-fps",
			value: input.pageFps === null ? "—" : `${input.pageFps.toFixed(1)} fps`,
		},
		{
			// The presentation count wobbles around a 23.976 fps source (23.5–24.25 over
			// one-second windows); the source rate from the media clock does not, and is the
			// number to read when judging "measured vs actual".
			labelKey: "player.stats.source-fps",
			value: input.sourceFps === null ? "—" : `${input.sourceFps.toFixed(2)} fps`,
		},
		{
			labelKey: "player.stats.rate-writes",
			valueKey: "player.stats.value-count",
			params: { value: input.sync.rateWrites },
		},
		{
			labelKey: "player.stats.deadline-seeks",
			valueKey: "player.stats.value-count",
			params: { value: input.sync.deadlineSeeks },
		},
	];

	const enhancementRows: PlayerStatsRow[] = [
		{
			labelKey: "player.stats.mode",
			valueKey: `room.upscale.${input.settings.upscaleMode}`,
		},
		{
			labelKey: "player.stats.render-target",
			value: canvas ? `${canvas.width}×${canvas.height}（${(scale ?? 1).toFixed(2)}×）` : "—",
		},
		{
			labelKey: "player.stats.auto-degrade",
			valueKey: input.settings.upscaleAutoDegrade ? "common.on" : "common.off",
		},
	];
	if (input.enhancement.target) {
		enhancementRows.push({
			labelKey: "player.stats.enhancement-target",
			value: input.enhancement.target,
		});
	}
	const pacing = input.enhancement.pacing;
	if (pacing && pacing.elapsedMs > 0 && video && !video.paused && !video.seeking) {
		enhancementRows.push(
			{
				labelKey: "player.stats.draw-requests",
				value: `${((pacing.attempts * 1000) / pacing.elapsedMs).toFixed(1)} fps`,
			},
			{ labelKey: "player.stats.gpu-skips", value: `${pacing.skipped} / ${pacing.attempts}` },
			{
				labelKey: "player.stats.frame-assist",
				valueKey: pacing.assisted ? "common.on" : "common.off",
			},
		);
	}
	if (pacing?.queueP95Ms !== undefined && video && !video.paused && !video.seeking) {
		enhancementRows.push({
			labelKey: "player.stats.queue-p95",
			value: `${pacing.queueP95Ms.toFixed(1)} ms`,
		});
	}
	if (input.enhancement.error) {
		enhancementRows.push({
			labelKey: "player.stats.enhancement-error",
			value: input.enhancement.error,
		});
	}

	const webgpuRow: PlayerStatsRow = input.device.gpuName
		? { labelKey: "player.stats.webgpu", value: input.device.gpuName }
		: {
				labelKey: "player.stats.webgpu",
				valueKey: input.device.webgpu
					? "player.stats.available"
					: "player.stats.unavailable",
			};

	// The adapter is reported independently of WebGPU: Firefox exposes no adapter, and a
	// browser on the integrated GPU is the usual reason a heavy tier crawls.
	const adapterName = input.device.adapter.name;
	const adapterClassKey =
		input.device.adapter.class === "discrete"
			? "player.stats.gpu-discrete"
			: input.device.adapter.class === "integrated"
				? "player.stats.gpu-integrated"
				: "player.stats.gpu-unknown";
	const adapterRow: PlayerStatsRow | null = adapterName
		? { labelKey: "player.stats.gpu-adapter", value: adapterName }
		: null;
	const adapterClassRow: PlayerStatsRow = {
		labelKey: "player.stats.gpu-adapter-class",
		valueKey: adapterClassKey,
	};

	const deviceRows: PlayerStatsRow[] = [
		{
			labelKey: "player.stats.viewport",
			value: `${input.device.viewportWidth}×${input.device.viewportHeight} · DPR ${input.device.dpr}`,
		},
		webgpuRow,
		...(adapterRow ? [adapterRow] : []),
		adapterClassRow,
		{ labelKey: "player.stats.max-scale", value: `${MAX_SCALE}×` },
	];

	return [
		{ titleKey: "player.stats.section-playback", rows: playbackRows },
		{ titleKey: "player.stats.section-video", rows: videoRows },
		{ titleKey: "player.stats.section-enhancement", rows: enhancementRows },
		{ titleKey: "player.stats.section-device", rows: deviceRows },
	];
}

let gpuNamePromise: Promise<string | null> | null = null;

/** The GPU name behind WebGPU, resolved once per page. */
function resolveGpuName(): Promise<string | null> {
	if (!gpuNamePromise) {
		gpuNamePromise = (async () => {
			try {
				const gpu = navigator.gpu;
				if (!gpu) {
					return null;
				}
				const adapter = await gpu.requestAdapter();
				const info = adapter?.info;
				if (!info) {
					return null;
				}
				const parts = [
					info.vendor,
					info.architecture,
					info.device,
					info.description,
				].filter(part => !!part);
				return parts.length > 0 ? parts.join(" ") : null;
			} catch {
				return null;
			}
		})();
	}
	return gpuNamePromise;
}

/**
 * Live playback statistics for the details panel. Sampling only runs while the panel
 * is open, so a closed panel costs nothing.
 */
export function usePlayerStats(
	getVideo: () => HTMLVideoElement | undefined,
	isActive: () => boolean,
): { sections: Ref<PlayerStatsSection[]> } {
	const settingsStore = useSettingsStore();
	const roomStore = useRoomStore();
	const sections = ref<PlayerStatsSection[]>([]);
	const getWaits = inject(PlaybackWaitsKey, undefined);

	let timer: ReturnType<typeof setInterval> | undefined;
	let fpsFrame: number | undefined;
	let fpsVideo: HTMLVideoElement | undefined;
	let lastPresented: number | undefined;
	let fpsCount = 0;
	let fpsStart = 0;
	// One second of frames is far too noisy to report as "the frame rate": a shader link, a seek
	// or a rebuffer turns that second into a 1-3 fps reading and the recovery into a 25-26 one.
	// The panel averages the last few seconds, which is closer to what a viewer perceives.
	const FPS_SAMPLES = 4;
	let fpsSamples: number[] = [];
	let measuredFps: number | null = null;
	/** Media times of the recent presentations, for the source's nominal rate. */
	const SOURCE_FPS_SAMPLES = 240;
	let fpsMediaTimes: number[] = [];
	let sourceFps: number | null = null;
	let pageFpsFrame: number | undefined;
	let pageFpsCount = 0;
	let pageFpsStart = 0;
	let pageFpsSamples: number[] = [];
	let pageFps: number | null = null;
	let gpuName: string | null = null;
	// Probed once per page, and cheap enough to read on every tick: the answer cannot change
	// while this document lives.
	const probed = probeAdapter();
	const adapterInfo = { class: probed.class, name: shortRendererName(probed.renderer) };

	const input = (): PlayerStatsInput => {
		const room = roomStore;
		return {
			video: getVideo(),
			waits: getWaits?.(),
			measuredFps,
			sourceFps,
			pageFps,
			sync: { rateWrites: syncMetrics.rateWrites, deadlineSeeks: syncMetrics.deadlineSeeks },
			now: Date.now(),
			room: {
				isPlaying: room.isPlaying,
				playbackPosition: room.playbackPosition,
				playbackStartTimeMs: room.playbackStartTime
					? room.playbackStartTime.valueOf()
					: null,
				playbackSpeed: room.playbackSpeed,
				sourceId: room.currentSource?.id,
				sourceService: room.currentSource?.service,
			},
			settings: {
				upscaleMode: settingsStore.upscaleMode,
				upscaleScale: settingsStore.upscaleScale,
				upscaleAutoDegrade: settingsStore.upscaleAutoDegrade,
				videoFillMode: settingsStore.videoFillMode,
			},
			enhancement: {
				pacing: enhancementPacing.value,
				target: enhancementTarget.value,
				error: lastEnhancementError.value,
			},
			device: {
				dpr: typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
				viewportWidth: typeof window !== "undefined" ? window.innerWidth : 0,
				viewportHeight: typeof window !== "undefined" ? window.innerHeight : 0,
				webgpu: typeof navigator !== "undefined" && "gpu" in navigator,
				gpuName,
				adapter: adapterInfo,
			},
		};
	};

	function clearPresentationSample() {
		lastPresented = undefined;
		fpsSamples = [];
		fpsMediaTimes = [];
		fpsCount = 0;
		fpsStart = performance.now();
		pageFpsSamples = [];
		pageFpsStart = fpsStart;
		pageFpsCount = 0;
	}
	const interruptions = ["seeking", "waiting", "pause", "emptied", "playing"];

	function stopFpsWindow() {
		for (const event of interruptions) {
			fpsVideo?.removeEventListener(event, clearPresentationSample);
		}
		if (fpsFrame !== undefined) {
			fpsVideo?.cancelVideoFrameCallback?.(fpsFrame);
		}
		fpsFrame = undefined;
		fpsVideo = undefined;
	}

	function startFpsWindow() {
		const video = getVideo();
		if (!video || typeof video.requestVideoFrameCallback !== "function") {
			measuredFps = null;
			return;
		}
		fpsCount = 0;
		fpsStart = performance.now();
		fpsVideo = video;
		for (const event of interruptions) {
			video.addEventListener(event, clearPresentationSample);
		}
		const tick = (_now: number, metadata: VideoFrameCallbackMetadata) => {
			if (fpsVideo !== video) {
				return;
			}
			// A callback may cover multiple compositor presentations.
			const presented = metadata?.presentedFrames;
			fpsCount +=
				Number.isFinite(presented) &&
				lastPresented !== undefined &&
				presented >= lastPresented
					? presented - lastPresented
					: 1;
			lastPresented = Number.isFinite(presented) ? presented : undefined;
			fpsMediaTimes.push(metadata?.mediaTime ?? video.currentTime);
			if (fpsMediaTimes.length > SOURCE_FPS_SAMPLES) {
				fpsMediaTimes.shift();
			}
			if (fpsFrame !== undefined) {
				fpsFrame = video.requestVideoFrameCallback(tick);
			}
		};
		fpsFrame = video.requestVideoFrameCallback(tick);
	}

	function stopPageFpsWindow() {
		if (pageFpsFrame !== undefined) {
			cancelAnimationFrame(pageFpsFrame);
		}
		pageFpsFrame = undefined;
	}

	function startPageFpsWindow() {
		if (typeof requestAnimationFrame !== "function") {
			pageFps = null;
			return;
		}
		pageFpsCount = 0;
		pageFpsStart = performance.now();
		const tick = () => {
			pageFpsCount++;
			if (pageFpsFrame !== undefined) {
				pageFpsFrame = requestAnimationFrame(tick);
			}
		};
		pageFpsFrame = requestAnimationFrame(tick);
	}

	function refresh() {
		const video = getVideo();
		if (
			!video ||
			video.paused ||
			video.seeking ||
			video.readyState < video.HAVE_FUTURE_DATA ||
			document.hidden
		) {
			// A paused video presents no frames, and a stale number would only mislead.
			clearPresentationSample();
		} else {
			if (fpsVideo) {
				const elapsed = performance.now() - fpsStart;
				// Discard partial windows immediately following an interruption.
				if (elapsed >= 500) {
					fpsSamples.push((fpsCount * 1000) / elapsed);
					if (fpsSamples.length > FPS_SAMPLES) {
						fpsSamples.shift();
					}
				}
			}
			if (pageFpsFrame !== undefined) {
				const elapsed = performance.now() - pageFpsStart;
				if (elapsed >= 500) {
					pageFpsSamples.push((pageFpsCount * 1000) / elapsed);
					if (pageFpsSamples.length > FPS_SAMPLES) {
						pageFpsSamples.shift();
					}
				}
			}
		}
		measuredFps = fpsSamples.length
			? fpsSamples.reduce((total, sample) => total + sample, 0) / fpsSamples.length
			: null;
		pageFps = pageFpsSamples.length
			? pageFpsSamples.reduce((total, sample) => total + sample, 0) / pageFpsSamples.length
			: null;
		const interval = medianFrameInterval(fpsMediaTimes);
		sourceFps = interval !== null && interval > 0 ? 1 / interval : null;
		sections.value = collectPlayerStats(input());
	}

	function stop() {
		if (timer !== undefined) {
			clearInterval(timer);
			timer = undefined;
		}
		document.removeEventListener("visibilitychange", clearPresentationSample);
		stopFpsWindow();
		stopPageFpsWindow();
		clearPresentationSample();
		measuredFps = null;
		sourceFps = null;
		pageFps = null;
	}

	function start() {
		stop();
		void resolveGpuName().then(name => {
			gpuName = name;
		});
		sections.value = collectPlayerStats(input());
		document.addEventListener("visibilitychange", clearPresentationSample);
		startFpsWindow();
		startPageFpsWindow();
		timer = setInterval(() => {
			refresh();
			// Maintain both subscriptions across sample boundaries.
			fpsStart = performance.now();
			pageFpsStart = fpsStart;
			fpsCount = 0;
			pageFpsCount = 0;
		}, 1000);
	}

	watch(
		[
			isActive,
			getVideo,
			() => roomStore.currentSource?.id,
			() => roomStore.currentSource?.service,
		],
		([active]) => (active ? start() : stop()),
		{ immediate: true },
	);
	onBeforeUnmount(stop);

	return { sections };
}
