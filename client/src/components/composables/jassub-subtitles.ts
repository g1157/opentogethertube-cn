import { ref, type Ref } from "vue";
// JASSUB itself is imported lazily (see loadJassub): it is a large main-thread bundle and
// only visitors who actually render an ASS/SSA track need it.
// ?url would copy jassub's worker verbatim, keeping its bare imports (abslink, …) that a
// browser worker cannot resolve; ?worker&url bundles the worker with its pthread companion.
import jassubWorkerUrl from "jassub/dist/worker/worker.js?worker&url";
import jassubWasmUrl from "jassub/dist/wasm/jassub-worker.wasm?url";
import jassubModernWasmUrl from "jassub/dist/wasm/jassub-worker-modern.wasm?url";
import jassubCjkFallbackFontUrl from "@/assets/fonts/vendor/noto-sans-sc-subtitles.woff2?url";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { i18n } from "@/i18n";

type JassubConstructor = typeof import("jassub")["default"];
let jassubConstructor: JassubConstructor | null = null;

/** Load the renderer on first use so pages without ASS tracks never download it. */
async function loadJassub(): Promise<JassubConstructor> {
	if (!jassubConstructor) {
		const module = await import("jassub");
		jassubConstructor = module.default;
	}
	return jassubConstructor;
}

export interface SubtitleTrackSelection {
	/** External ASS/SSA track URL to render via JASSUB, or null/undefined when off. */
	assUrl?: string | null;
	/** Native `<track>` index in `video.textTracks` to show when rendering VTT, or null. */
	vttTrackIndex?: number | null;
}

export interface UseJassubSubtitlesOptions {
	video: Readonly<Ref<HTMLVideoElement | undefined>>;
	canvasHost: Readonly<Ref<HTMLDivElement | undefined>>;
	logPrefix: string;
	onFailed?: () => void;
}

/**
 * Shared ASS/SSA + native VTT subtitle renderer for Direct, HLS, and DASH players.
 *
 * A JASSUB instance owns its transferred canvas for good, so instances are created lazily
 * on first ASS use and reused across track toggles. All switches are serialized on a single
 * queue and guarded by a generation counter so async loads never race unmount or newer picks.
 */
export function useJassubSubtitles(options: UseJassubSubtitlesOptions) {
	const assVisible = ref(false);
	let jassubInstance: InstanceType<JassubConstructor> | null = null;
	let generation = 0;
	let disposed = false;
	let queue: Promise<void> = Promise.resolve();

	function createSubtitleCanvas(): HTMLCanvasElement | undefined {
		const host = options.canvasHost.value;
		if (!host) {
			return undefined;
		}
		const canvas = document.createElement("canvas");
		canvas.className = "jassub-canvas";
		host.replaceChildren(canvas);
		return canvas;
	}

	function destroy() {
		generation++;
		const inst = jassubInstance;
		jassubInstance = null;
		assVisible.value = false;
		options.canvasHost.value?.replaceChildren();
		if (inst) {
			inst.destroy().catch(e => {
				console.error(`${options.logPrefix}: error destroying jassub:`, e);
			});
		}
	}

	function dispose() {
		disposed = true;
		destroy();
	}

	async function doApply(selection: SubtitleTrackSelection) {
		if (disposed) {
			return;
		}
		const myGen = ++generation;
		const video = options.video.value;

		if (video) {
			for (let i = 0; i < video.textTracks.length; i++) {
				video.textTracks[i].mode = "hidden";
			}
		}

		if (selection.assUrl) {
			if (!video) {
				return;
			}
			try {
				if (!jassubInstance) {
					const canvas = createSubtitleCanvas();
					if (!canvas) {
						return;
					}
					const JASSUB = await loadJassub();
					if (disposed || myGen !== generation || !options.video.value) {
						return;
					}
					// JASSUB's worker constructor always initializes libass via
					// `subContent ?? fetchtext(subUrl)`. Omitting both fetches `/assets/undefined`
					// (which returns SPA HTML and crashes libass with exit(4)).
					const created = new JASSUB({
						video: options.video.value,
						canvas,
						subUrl: selection.assUrl,
						workerUrl: jassubWorkerUrl,
						wasmUrl: jassubWasmUrl,
						modernWasmUrl: jassubModernWasmUrl,
						// JASSUB's built-in Liberation Sans default has no CJK glyphs, so Chinese
						// and Japanese ASS tracks render as tofu boxes whenever styled fonts are
						// missing on the device. Preload a compact Noto Sans SC fallback.
						defaultFont: "noto sans sc",
						fonts: [jassubCjkFallbackFontUrl],
						availableFonts: {
							"noto sans sc": jassubCjkFallbackFontUrl,
						},
						queryFonts: "localandremote",
					});
					jassubInstance = created;
					await created.ready;
					if (disposed || myGen !== generation || jassubInstance !== created) {
						created.destroy().catch(() => undefined);
						return;
					}
					if (!created.renderer) {
						throw new Error("JASSUB worker failed to initialize renderer");
					}
				} else {
					const inst = jassubInstance;
					await inst.ready;
					if (disposed || myGen !== generation || jassubInstance !== inst) {
						return;
					}
					if (!inst.renderer) {
						throw new Error("JASSUB worker failed to initialize renderer");
					}
					await inst.renderer.setTrackByUrl(selection.assUrl);
				}
			} catch (e) {
				if (disposed || myGen !== generation) {
					return;
				}
				// The worker can resolve ready after a failed fetch; drop half-working state
				// so the next attempt rebuilds, and tell the viewer instead of failing silently.
				destroy();
				options.onFailed?.();
				toast.add({
					style: ToastStyle.Error,
					content: i18n.global.t("player.subtitle-load-failed"),
					duration: 6000,
				});
				throw e;
			}
			if (!disposed && myGen === generation) {
				assVisible.value = true;
			}
			return;
		}

		assVisible.value = false;
		const existing = jassubInstance;
		if (existing) {
			await existing.ready;
			if (!disposed && jassubInstance === existing && existing.renderer) {
				existing.renderer.freeTrack();
			}
		}
		const currentVideo = options.video.value;
		if (selection.vttTrackIndex != null && selection.vttTrackIndex >= 0 && currentVideo) {
			const track = currentVideo.textTracks[selection.vttTrackIndex];
			if (track) {
				track.mode = "showing";
			}
		}
	}

	function apply(selection: SubtitleTrackSelection): Promise<void> {
		// Caught here (not left to the caller) so a failed switch doesn't reject the shared
		// chain and skip every switch queued after it.
		queue = queue
			.then(() => doApply(selection))
			.catch(e => {
				console.error(`${options.logPrefix}: failed to apply subtitle track:`, e);
			});
		return queue;
	}

	return {
		assVisible,
		apply,
		destroy,
		dispose,
	};
}
