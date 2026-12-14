/// <reference types="@webgpu/types" />
/* global GPUCanvasContext, GPUDevice, GPUShaderStage, GPUTextureUsage, GPUTextureFormat */
// Stoppable Anime4K WebGPU driver, adapted from Anime4K-WebGPU (MIT, Anime4KWebBoost)
// so that tier switches and unmounts can cancel the render loop and free the device.
// Keep the upstream A and A+A presets and use smaller networks for smooth playback.
import { drainVideoUploads, frameErrorTracker, webGpuFrameQueue } from "./frame-queue";
import type { Anime4KPipeline, Anime4KPresetPipelineDescriptor } from "anime4k-webgpu";
import { ANIME4K_UPSCALE_THRESHOLD } from "./scale";
import { reportEnhancementError, reportEnhancementTarget } from "./status";
import {
	startVideoRenderLoop,
	waitForDecodedFrame,
	type VideoRenderLoop,
} from "./video-render-loop";
import type { UpscaleRenderer } from "./upscale-renderer";

export type { UpscaleRenderer } from "./upscale-renderer";

export type Anime4KVariant = "fast" | "quality" | "smooth";

type Anime4KLibrary = typeof import("anime4k-webgpu");
type PicturePipeline = Pick<Anime4KPipeline, "pass" | "getOutputTexture">;

/** Keep a single x2 stage at most. The presentation pass fits any remaining enlargement. */
export function buildSmoothPipeline(
	lib: Pick<Anime4KLibrary, "ClampHighlights" | "CNNM" | "CNNx2M" | "Downscale">,
	{
		device,
		inputTexture,
		nativeDimensions: source,
		targetDimensions: target,
	}: Anime4KPresetPipelineDescriptor,
): PicturePipeline {
	const clamp = new lib.ClampHighlights({ device, inputTexture });
	const restore = new lib.CNNM({ device, inputTexture: clamp.getOutputTexture() });
	const passes: PicturePipeline[] = [clamp, restore];
	let output = restore.getOutputTexture();
	if (
		target.width > ANIME4K_UPSCALE_THRESHOLD * source.width &&
		target.height > ANIME4K_UPSCALE_THRESHOLD * source.height
	) {
		const upscale = new lib.CNNx2M({ device, inputTexture: output });
		passes.push(upscale);
		output = upscale.getOutputTexture();
		if (target.width < 2 * source.width && target.height < 2 * source.height) {
			const downscale = new lib.Downscale({
				device,
				inputTexture: output,
				targetDimensions: target,
			});
			passes.push(downscale);
			output = downscale.getOutputTexture();
		}
	}
	return {
		getOutputTexture: () => output,
		pass: encoder => {
			for (const stage of passes) {
				stage.pass(encoder);
			}
		},
	};
}

// A replacement may configure the same canvas while its predecessor awaits validation.
const owners = new WeakMap<GPUCanvasContext, GPUDevice>();

export function configureVideoCanvas(
	context: GPUCanvasContext,
	device: GPUDevice,
	format: GPUTextureFormat,
) {
	context.configure({ device, format, alphaMode: "premultiplied" });
	owners.set(context, device);
	return () => {
		if (owners.get(context) === device) {
			owners.delete(context);
			context.unconfigure();
		}
	};
}

const fullscreenTexturedQuadWGSL = `
struct VertexOutput {
  @builtin(position) Position : vec4<f32>,
  @location(0) fragUV : vec2<f32>,
}

@vertex
fn vert_main(@builtin(vertex_index) VertexIndex : u32) -> VertexOutput {
  const pos = array(
    vec2( 1.0,  1.0),
    vec2( 1.0, -1.0),
    vec2(-1.0, -1.0),
    vec2( 1.0,  1.0),
    vec2(-1.0, -1.0),
    vec2(-1.0,  1.0),
  );

  const uv = array(
    vec2(1.0, 0.0),
    vec2(1.0, 1.0),
    vec2(0.0, 1.0),
    vec2(1.0, 0.0),
    vec2(0.0, 1.0),
    vec2(0.0, 0.0),
  );

  var output : VertexOutput;
  output.Position = vec4(pos[VertexIndex], 0.0, 1.0);
  output.fragUV = uv[VertexIndex];
  return output;
}
`;

const sampleExternalTextureWGSL = `
@group(0) @binding(1) var mySampler: sampler;
@group(0) @binding(2) var myTexture: texture_2d<f32>;

@fragment
fn main(@location(0) fragUV : vec2f) -> @location(0) vec4f {
  return textureSampleBaseClampToEdge(myTexture, mySampler, fragUV);
}
`;

export async function startAnime4KRenderer(
	video: HTMLVideoElement,
	canvas: HTMLCanvasElement,
	variant: Anime4KVariant = "fast",
	/** Called when WebGPU stops the tier on its own: a lost device or a failed setup. */
	onFatal?: (message: string) => void,
	signal?: AbortSignal,
): Promise<UpscaleRenderer> {
	await waitForDecodedFrame(video, signal);
	const library = await import("anime4k-webgpu");
	signal?.throwIfAborted();
	const width = video.videoWidth;
	const height = video.videoHeight;
	if (width <= 0 || height <= 0) {
		throw new Error("Video frame has no dimensions");
	}

	// Some implementations only hand out an adapter when performance is requested.
	const adapter =
		(await navigator.gpu.requestAdapter({ powerPreference: "high-performance" })) ??
		(await navigator.gpu.requestAdapter());
	if (!adapter) {
		throw new Error("WebGPU adapter unavailable");
	}
	signal?.throwIfAborted();
	const device = await adapter.requestDevice();
	let loop: VideoRenderLoop | undefined;
	let releaseCanvas: (() => void) | undefined;
	let stopped = false;
	let frames = 0;
	const queue = webGpuFrameQueue(device.queue);
	const model = variant === "smooth" ? "M" : variant === "quality" ? "A+A" : "A";
	try {
		signal?.throwIfAborted();
		// WebGPU reports most setup mistakes through error scopes instead of exceptions. A
		// browser with a partial implementation would otherwise keep "rendering" with
		// nothing on screen and never let the layer fall back to a tier that works.
		device.pushErrorScope("validation");
		// @webgpu/types supplies the WebGPU globals; the DOM lib has no overload for this context id.
		const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
		if (!context) {
			throw new Error("WebGPU canvas context unavailable");
		}
		const presentationFormat = navigator.gpu.getPreferredCanvasFormat();
		releaseCanvas = configureVideoCanvas(context, device, presentationFormat);

		const videoFrameTexture = device.createTexture({
			size: [width, height, 1],
			format: "rgba16float",
			usage:
				GPUTextureUsage.TEXTURE_BINDING |
				GPUTextureUsage.COPY_DST |
				GPUTextureUsage.RENDER_ATTACHMENT,
		});

		const options = {
			device,
			inputTexture: videoFrameTexture,
			nativeDimensions: { width, height },
			targetDimensions: { width: canvas.width, height: canvas.height },
		};
		const preset =
			variant === "smooth"
				? buildSmoothPipeline(library, options)
				: variant === "quality"
					? new library.ModeAA(options)
					: new library.ModeA(options);

		const renderBindGroupLayout = device.createBindGroupLayout({
			entries: [
				{ binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
				{ binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			],
		});
		const renderPipelineLayout = device.createPipelineLayout({
			bindGroupLayouts: [renderBindGroupLayout],
		});
		const renderPipeline = device.createRenderPipeline({
			layout: renderPipelineLayout,
			vertex: {
				module: device.createShaderModule({ code: fullscreenTexturedQuadWGSL }),
				entryPoint: "vert_main",
			},
			fragment: {
				module: device.createShaderModule({ code: sampleExternalTextureWGSL }),
				entryPoint: "main",
				targets: [{ format: presentationFormat }],
			},
			primitive: { topology: "triangle-list" },
		});
		const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
		const renderBindGroup = device.createBindGroup({
			layout: renderBindGroupLayout,
			entries: [
				{ binding: 1, resource: sampler },
				{ binding: 2, resource: preset.getOutputTexture().createView() },
			],
		});

		const validationError = await device.popErrorScope();
		signal?.throwIfAborted();
		if (validationError) {
			throw new Error(`WebGPU rejected the ${variant} pipeline: ${validationError.message}`);
		}

		void device.lost.then(info => {
			if (!stopped) {
				loop?.fail(
					`WebGPU device lost (${info.reason})${info.message ? `: ${info.message}` : ""}`,
				);
			}
		});
		const trackError = frameErrorTracker();
		device.onuncapturederror = event => {
			if (stopped) {
				return;
			}
			const severity = trackError(frames);
			if (severity === "duplicate") {
				return;
			}
			if (severity === "fatal") {
				loop?.fail(event.error.message);
				return;
			}
			console.warn("[video-enhancement] uncaptured WebGPU error:", event.error.message);
			reportEnhancementError(event.error.message);
		};

		/**
		 * Draws the frame the video currently holds. requestVideoFrameCallback is what normally
		 * drives the loop, and it only fires for newly presented frames: while the video is paused
		 * nothing would ever be drawn, so starting or rebuilding the tier while paused used to
		 * leave a canvas nobody had drawn into — which shows the raw video underneath instead of
		 * the enhanced picture. start(), pause and seeked therefore draw explicitly.
		 */
		const drawFrame = (redraw: boolean) => {
			if (stopped || video.readyState < video.HAVE_CURRENT_DATA) {
				return;
			}
			// ABR switches can shrink videoWidth/videoHeight before UpscaleLayer's debounced
			// rebuild fires; skip mismatched frames instead of throwing OperationError and
			// falsely triggering a fatal tier downgrade.
			if (video.videoWidth !== width || video.videoHeight !== height) {
				return;
			}
			if (!queue.allow(redraw)) {
				return;
			}
			device.queue.copyExternalImageToTexture(
				{ source: video },
				{ texture: videoFrameTexture },
				[width, height],
			);
			const commandEncoder = device.createCommandEncoder();
			preset.pass(commandEncoder);
			const passEncoder = commandEncoder.beginRenderPass({
				colorAttachments: [
					{
						view: context.getCurrentTexture().createView(),
						clearValue: { r: 0, g: 0, b: 0, a: 1 },
						loadOp: "clear",
						storeOp: "store",
					},
				],
			});
			passEncoder.setPipeline(renderPipeline);
			passEncoder.setBindGroup(0, renderBindGroup);
			passEncoder.draw(6);
			passEncoder.end();
			device.queue.submit([commandEncoder.finish()]);
			queue.submitted(redraw);
			if (frames === 0) {
				console.info(
					`[video-enhancement] Anime4K ${variant} (WebGPU) drawing ${canvas.width}×${canvas.height} from ${width}×${height}`,
				);
				reportEnhancementTarget(
					`Anime4K ${model} (WebGPU) · ${canvas.width}×${canvas.height}`,
				);
			}
			frames++;
		};

		loop = startVideoRenderLoop(
			video,
			canvas,
			drawFrame,
			() => {
				stopped = true;
				releaseCanvas?.();
				void drainVideoUploads(device.queue).then(() => device.destroy());
			},
			onFatal,
		);
	} catch (err) {
		if (!stopped) {
			stopped = true;
			releaseCanvas?.();
			void drainVideoUploads(device.queue).then(() => device.destroy());
		}
		throw err;
	}

	loop.skippedFrames = queue.skipped;
	loop.timing = queue.timing;
	return loop;
}
