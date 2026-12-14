import { nextTick, ref, type Ref, watch } from "vue";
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
import { assDialogueVtt, mountDialogueTrack } from "@/util/ass-dialogue";
import { useStore } from "@/store";
import { useCaptions } from "./media-player";
import { i18n } from "@/i18n";

type JassubConstructor = typeof import("jassub")["default"];
let jassubConstructor: JassubConstructor | null = null;
// A silent network request or renderer must not leave the subtitle control loading forever.
const SUBTITLE_STAGE_TIMEOUT_MS = 15_000;

/** Load the renderer on first use so pages without ASS tracks never download it. */
async function loadJassub(): Promise<JassubConstructor> {
	if (!jassubConstructor) {
		const module = await import("jassub");
		jassubConstructor = module.default;
	}
	return jassubConstructor;
}

async function loadSubtitleText(url: string, signal: AbortSignal): Promise<string> {
	const response = await fetch(url, { signal });
	if (!response.ok) {
		throw new Error(`Subtitle response HTTP ${response.status}`);
	}
	return response.text();
}

export interface SubtitleTrackSelection {
	/** External ASS/SSA track URL to render via JASSUB, or null/undefined when off. */
	assUrl?: string | null;
	/** Index among the external `<track>` elements to show when rendering VTT, or null. */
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
	const store = useStore();
	const { canStyleAss, canSimplifyAss, assPresentation } = useCaptions();
	let dialogue: { source: string; vtt: string } | undefined;
	let previewTimer: ReturnType<typeof setTimeout> | undefined;
	let deadline: ReturnType<typeof setTimeout> | undefined;
	let removeDialogue: (() => void) | undefined;
	let jassubInstance: InstanceType<JassubConstructor> | null = null;
	let generation = 0;
	let disposed = false;
	let owner: HTMLVideoElement | undefined;
	let requestedUrl: string | null = null;
	let request: AbortController | undefined;
	let unbind: (() => void) | undefined;
	let failureNotice: symbol | undefined;
	const failed = ref(false);
	const vttIndex = ref<number | null>(null);

	function clearDeadline() {
		clearTimeout(deadline);
		deadline = undefined;
	}

	function startDeadline(video: HTMLVideoElement, token: number, onTimeout: () => void) {
		clearDeadline();
		deadline = setTimeout(() => {
			if (token === generation && options.video.value === video) {
				onTimeout();
			}
		}, SUBTITLE_STAGE_TIMEOUT_MS);
	}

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

	function stopDialogue() {
		clearTimeout(previewTimer);
		previewTimer = undefined;
		removeDialogue?.();
		removeDialogue = undefined;
	}

	function stopTracking() {
		stopDialogue();
		dialogue = undefined;
		canSimplifyAss.value = false;
		assPresentation.value = null;
		request?.abort();
		request = undefined;
		unbindRenderer();
	}

	function unbindRenderer() {
		clearDeadline();
		unbind?.();
		unbind = undefined;
		canStyleAss.value = false;
	}

	function destroy() {
		generation++;
		stopTracking();
		requestedUrl = null;
		vttIndex.value = null;
		owner = undefined;
		releaseRenderer();
	}

	function releaseRenderer() {
		const inst = jassubInstance;
		jassubInstance = null;
		assVisible.value = false;
		options.canvasHost.value?.replaceChildren();
		if (inst) {
			// Free the track before terminating an initialized worker. destroy() also stops
			// JASSUB's video-frame loop; freeTrack() alone leaves that loop running.
			if (inst.renderer) {
				void Promise.resolve(inst.renderer.freeTrack()).catch(() => undefined);
			}
			// JASSUB 2.5 awaits ready and a worker RPC before terminate(). A hung worker
			// can never acknowledge either. Only force-stop the retired instance.
			const forceStop = setTimeout(() => inst._worker?.terminate(), 1000);
			void inst
				.destroy()
				.catch(e => {
					console.error(`${options.logPrefix}: error destroying jassub:`, e);
				})
				.finally(() => clearTimeout(forceStop));
		}
	}

	function dismissFailure() {
		if (failureNotice) {
			store.commit("toast/REMOVE_TOAST", failureNotice);
			failureNotice = undefined;
		}
	}

	function dispose() {
		disposed = true;
		dismissFailure();
		destroy();
	}

	function fail() {
		destroy();
		failed.value = true;
		options.onFailed?.();
		const previous = store.state.toast.notifications.at(-1)?.id;
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Error,
			level: "content",
			content: i18n.global.t("player.subtitle-load-failed"),
			duration: 6000,
		});
		// Duplicate errors may be coalesced. Only dismiss a notice we actually inserted.
		const added = store.state.toast.notifications.at(-1)?.id;
		if (added !== previous) {
			failureNotice = added;
		}
	}

	function showDialogue(mode: "preview" | "simple" | "fallback") {
		if (!dialogue || !owner || !canSimplifyAss.value) {
			return false;
		}
		const selection = dialogue;
		const onError = () => {
			if (dialogue !== selection || !owner || options.video.value !== owner) {
				return;
			}
			const current = assPresentation.value;
			stopDialogue();
			canSimplifyAss.value = false;
			dialogue = undefined;
			assPresentation.value = "loading";
			if (current === "simple") {
				// A blocked blob URL must not take down a working original renderer.
				void renderAss(owner, selection.source, ++generation);
			} else if (current !== "preview") {
				fail();
			}
		};
		try {
			removeDialogue ??= mountDialogueTrack(owner, dialogue.vtt, onError);
		} catch {
			canSimplifyAss.value = false;
			return false;
		}
		assPresentation.value = mode;
		return true;
	}

	function useFallback() {
		// Even a module import that resolves after the timeout must not create a new worker.
		generation++;
		clearTimeout(previewTimer);
		if (!showDialogue("fallback")) {
			fail();
			return;
		}
		unbindRenderer();
		releaseRenderer();
	}

	function observeVtt(element: HTMLTrackElement, video: HTMLVideoElement, token: number) {
		const onError = () => {
			if (token !== generation || options.video.value !== video || !video.contains(element)) {
				return;
			}
			if (element.track) {
				element.track.mode = "disabled";
			}
			fail();
		};
		element.addEventListener("error", onError);
		element.addEventListener("load", clearDeadline);
		unbind = () => {
			element.removeEventListener("error", onError);
			element.removeEventListener("load", clearDeadline);
		};
		if (element.track) {
			element.track.mode = "showing";
		}
		// An engine can announce its tracks again after the browser has already fired load.
		if (element.readyState === HTMLTrackElement.ERROR) {
			onError();
		} else if (element.readyState !== HTMLTrackElement.LOADED) {
			startDeadline(video, token, onError);
		}
	}

	function observeFrames(
		video: HTMLVideoElement,
		instance: InstanceType<JassubConstructor>,
		token: number,
	) {
		const canvas = options.canvasHost.value?.querySelector("canvas");
		if (!canvas) {
			return;
		}
		let paint = 0;
		let awaitingFrame = false;
		const hide = () => {
			// A media seek or an unready video is not a slow subtitle renderer.
			clearDeadline();
			awaitingFrame = true;
			paint++;
			canvas.style.visibility = "hidden";
		};
		const refresh = async () => {
			// A still frame receives no further video-frame callbacks. Redraw once on
			// track readiness and at seek boundaries, leaving playback to JASSUB.
			if (video.seeking || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
				hide();
				return;
			}
			awaitingFrame = false;
			const serial = ++paint;
			startDeadline(video, token, useFallback);
			try {
				await instance.manualRender(
					{
						width: video.videoWidth,
						height: video.videoHeight,
						mediaTime: video.currentTime,
						expectedDisplayTime: performance.now(),
					},
					true,
				);
				if (token === generation && serial === paint && instance === jassubInstance) {
					clearDeadline();
					stopDialogue();
					assPresentation.value = "original";
					canvas.style.visibility = "";
				}
			} catch {
				if (token === generation && serial === paint && instance === jassubInstance) {
					useFallback();
				}
			}
		};
		const resume = () => {
			if (awaitingFrame) {
				void refresh();
			}
		};
		let stopStyleWatch: (() => void) | undefined;
		// Work from immutable per-track originals. ASS alignment 2 is bottom-center,
		// leaving top signs, side labels and other positioned styles untouched.
		async function bindStyles() {
			const styles = await instance.renderer.getStyles();
			const dialogue = styles
				.map((style, index) => ({ style, index }))
				.filter(({ style }) => style.Alignment === 2);
			if (token !== generation || instance !== jassubInstance || !dialogue.length) {
				return;
			}
			canStyleAss.value = true;
			let revision = 0;
			stopStyleWatch = watch(
				[
					() => store.state.settings.largeCaptions,
					() => store.state.settings.boxedCaptions,
				],
				async ([large, boxed]) => {
					if (token !== generation || (!revision && !large && !boxed)) {
						return;
					}
					const current = ++revision;
					try {
						await Promise.all(
							dialogue.map(({ style, index }) =>
								instance.renderer.setStyle(
									{
										...style,
										FontSize: large ? style.FontSize * 1.4 : style.FontSize,
										// libass uses RRGGBBAA with an inverted alpha channel.
										...(boxed && {
											BorderStyle: 3,
											OutlineColour: 0x00000032,
											Outline: Math.max(style.Outline, style.FontSize * 0.12),
											Shadow: 0,
										}),
									},
									index,
								),
							),
						);
						if (
							token === generation &&
							current === revision &&
							instance === jassubInstance
						) {
							await refresh();
						}
					} catch {
						if (token === generation && instance === jassubInstance) {
							canStyleAss.value = false;
							stopStyleWatch?.();
						}
					}
				},
				{ immediate: true },
			);
		}
		void bindStyles().catch(() => {
			// Keep the original ASS render available if the worker cannot expose styles.
		});
		video.addEventListener("seeking", hide);
		video.addEventListener("emptied", hide);
		video.addEventListener("loadeddata", resume);
		video.addEventListener("canplay", resume);
		video.addEventListener("playing", resume);
		video.addEventListener("seeked", refresh);
		unbind = () => {
			stopStyleWatch?.();
			video.removeEventListener("seeking", hide);
			video.removeEventListener("emptied", hide);
			video.removeEventListener("loadeddata", resume);
			video.removeEventListener("canplay", resume);
			video.removeEventListener("playing", resume);
			video.removeEventListener("seeked", refresh);
		};
		hide();
		void refresh();
	}

	watch(
		() => store.state.settings.simpleCaptions,
		simple => {
			if (!owner || !dialogue || !canSimplifyAss.value || options.video.value !== owner) {
				return;
			}
			if (simple) {
				if (showDialogue("simple")) {
					generation++;
					clearTimeout(previewTimer);
					unbindRenderer();
					releaseRenderer();
				}
			} else if (assPresentation.value === "simple") {
				// Keep the existing track and its clock until the original can take over.
				assPresentation.value = "preview";
				void renderAss(owner, dialogue.source, ++generation);
			}
		},
	);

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
		} else {
			stopTracking();
		}
		if (selection.assUrl || selection.vttTrackIndex != null) {
			dismissFailure();
			failed.value = false;
		}
		const myGen = ++generation;
		if (!selection.assUrl) {
			// Blink can reselect a newly inserted subtitle after mode was set to disabled.
			// Mount only the chosen external track. Embedded and metadata tracks stay owned
			// by the stream, and retrying an errored track creates a fresh element.
			vttIndex.value = selection.vttTrackIndex ?? null;
			if (vttIndex.value !== null) {
				await nextTick();
				if (myGen !== generation || options.video.value !== video) {
					return;
				}
				const element = video.querySelector<HTMLTrackElement>(
					"track[data-external-caption]",
				);
				if (element) {
					observeVtt(element, video, myGen);
				}
			}
			return;
		}
		assVisible.value = false;
		owner = video;
		requestedUrl = selection.assUrl;
		assPresentation.value = "loading";
		const controller = new AbortController();
		request = controller;
		startDeadline(video, myGen, fail);
		try {
			// Let eligible dialogue appear even if the module, WASM or font is slow.
			// A viewer who prefers plain text need not download the worker at all.
			const renderer = store.state.settings.simpleCaptions
				? null
				: loadJassub().catch(() => null);
			const subContent = await loadSubtitleText(selection.assUrl, controller.signal);
			if (myGen !== generation || options.video.value !== video) {
				return;
			}
			clearDeadline();
			request = undefined;
			const vtt =
				typeof URL.createObjectURL === "function" ? assDialogueVtt(subContent) : null;
			if (vtt) {
				dialogue = { source: subContent, vtt };
				canSimplifyAss.value = true;
				if (store.state.settings.simpleCaptions && showDialogue("simple")) {
					releaseRenderer();
					return;
				}
				previewTimer = setTimeout(() => {
					if (
						myGen === generation &&
						options.video.value === video &&
						assPresentation.value === "loading"
					) {
						showDialogue("preview");
					}
				}, 180);
			}
			await renderAss(video, subContent, myGen, renderer);
		} catch (error) {
			if (myGen === generation && options.video.value === video) {
				fail();
				console.error(options.logPrefix, "Failed to fetch subtitles", error);
			}
		}
	}

	async function renderAss(
		video: HTMLVideoElement,
		subContent: string,
		myGen: number,
		renderer?: Promise<JassubConstructor | null> | null,
	) {
		startDeadline(video, myGen, useFallback);
		try {
			const JASSUB = await (renderer ?? loadJassub());
			if (myGen !== generation || options.video.value !== video) {
				return;
			}
			if (!JASSUB) {
				throw new Error("Unable to load the ASS renderer");
			}
			if (!jassubInstance) {
				const canvas = createSubtitleCanvas();
				if (!canvas) {
					useFallback();
					return;
				}
				const created = new JASSUB({
					video,
					// Keep glyph paths sharp without rasterizing a full 4K texture on a
					// high-DPR phone. The canvas CSS still follows the whole video.
					maxRenderHeight: 1080,
					canvas,
					subContent,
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
				await inst.renderer.setTrack(subContent);
			}
		} catch (e) {
			if (disposed || myGen !== generation || options.video.value !== video) {
				return;
			}
			useFallback();
			console.error(`${options.logPrefix}: failed to apply subtitle track`, e);
			return;
		}
		if (myGen === generation && jassubInstance && options.video.value === video) {
			clearDeadline();
			observeFrames(video, jassubInstance, myGen);
			assVisible.value = true;
		}
	}

	return {
		assVisible,
		failed,
		vttIndex,
		apply,
		destroy,
		dispose,
	};
}
