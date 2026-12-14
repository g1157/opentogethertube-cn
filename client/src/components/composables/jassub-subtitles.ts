import { ref, type Ref } from "vue";
// JASSUB itself is imported lazily (see loadJassub): it is a large main-thread bundle and
// only visitors who actually render an ASS/SSA track need it.
// ?url would copy jassub's worker verbatim, keeping its bare imports (abslink, …) that a
// browser worker cannot resolve; ?worker&url bundles the worker with its pthread companion.
import jassubWorkerUrl from "jassub/dist/worker/worker.js?worker&url";
// Resolve the loader scripts through Vite as well. A prebundled JASSUB module's
// import.meta.url points at the dependency cache, not the original package directory.
import jassubWasmWorkerUrl from "jassub/dist/wasm/jassub-worker.js?url";
import jassubModernWasmWorkerUrl from "jassub/dist/wasm/jassub-worker-modern.js?url";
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
 * A settled renderer can switch ASS files. Leaving ASS, replacing the video, or superseding
 * a pending request retires its worker, including the per-frame subscription it owns.
 */
export function useJassubSubtitles(options: UseJassubSubtitlesOptions) {
	const assVisible = ref(false);
	let jassubInstance: InstanceType<JassubConstructor> | null = null;
	let generation = 0;
	let disposed = false;
	let owner: HTMLVideoElement | undefined;
	let requestedUrl: string | null = null;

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
		requestedUrl = null;
		owner = undefined;
		assVisible.value = false;
		options.canvasHost.value?.replaceChildren();
		if (inst) {
			// Free the track before terminating an initialized worker. destroy() also stops
			// JASSUB's video-frame loop; freeTrack() alone leaves that loop running.
			if (inst.renderer) {
				void Promise.resolve(inst.renderer.freeTrack()).catch(() => undefined);
			}
			inst.destroy().catch(e => {
				console.error(`${options.logPrefix}: error destroying jassub:`, e);
			});
		}
	}

	function dispose() {
		disposed = true;
		destroy();
	}

	async function apply(selection: SubtitleTrackSelection) {
		if (disposed) {
			return;
		}
		const video = options.video.value;
		if (!video) {
			destroy();
			return;
		}
		// Never let a slow fetch block "off", VTT, or a newer ASS selection.
		if (selection.assUrl && video === owner && requestedUrl === selection.assUrl) {
			return;
		}
		if (!selection.assUrl || video !== owner || !assVisible.value) {
			destroy();
		}
		const myGen = ++generation;
		// Select among external tracks only. Streaming engines can also own metadata,
		// chapters, and in-band captions in textTracks and rely on their modes.
		const tracks = video.querySelectorAll("track");
		tracks.forEach((element, index) => {
			if (element.track) {
				element.track.mode = index === selection.vttTrackIndex ? "showing" : "disabled";
			}
		});
		if (!selection.assUrl) {
			return;
		}
		assVisible.value = false;
		owner = video;
		requestedUrl = selection.assUrl;
		try {
			if (!jassubInstance) {
				const JASSUB = await loadJassub();
				if (disposed || myGen !== generation || options.video.value !== video) {
					return;
				}
				const canvas = createSubtitleCanvas();
				if (!canvas) {
					destroy();
					return;
				}
				// JASSUB's worker constructor always initializes libass via
				// `subContent ?? fetchtext(subUrl)`. Omitting both fetches `/assets/undefined`
				// (which returns SPA HTML and crashes libass with exit(4)).
				const created = new JASSUB({
					video,
					// Keep glyph paths sharp without rasterizing a full 4K texture on a
					// high-DPR phone. The canvas CSS still follows the whole video.
					maxRenderHeight: 1080,
					canvas,
					subUrl: selection.assUrl,
					workerUrl: jassubWorkerUrl,
					wasmWorkerUrl: new URL(jassubWasmWorkerUrl, document.baseURI).href,
					modernWasmWorkerUrl: new URL(jassubModernWasmWorkerUrl, document.baseURI).href,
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
			console.error(`${options.logPrefix}: failed to apply subtitle track:`, e);
			return;
		}
		if (!disposed && myGen === generation) {
			assVisible.value = true;
		}
	}

	return {
		assVisible,
		apply,
		destroy,
		dispose,
	};
}
