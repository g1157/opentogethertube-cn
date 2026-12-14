/// <reference types="@webgpu/types" />
/* global GPUCanvasContext, GPUDevice, GPUTexture, GPUCommandEncoder */
import { describe, expect, it, vi } from "vitest";
import { buildSmoothPipeline, configureVideoCanvas } from "@/util/upscale/anime4k";

describe("WebGPU fast tier", () => {
	it.each([
		[1280, 720, ["clamp", "restore"]],
		[1600, 864, ["clamp", "restore"]],
		[1600, 900, ["clamp", "restore", "upscale", "downscale"]],
		[2560, 1440, ["clamp", "restore", "upscale"]],
		[3840, 2160, ["clamp", "restore", "upscale"]],
	] as const)(
		"feeds consecutive passes and respects the x2 gate at %i x %i",
		(width, height, expected) => {
			const drawn: string[] = [];
			const textures: unknown[] = [{}];
			const mockStage = (name: string) =>
				class {
					output = { name };
					constructor({ inputTexture }: { inputTexture: GPUTexture }) {
						expect(inputTexture).toBe(textures.at(-1));
						textures.push(this.output);
					}
					pass() {
						drawn.push(name);
					}
					getOutputTexture() {
						return this.output;
					}
				};
			const library = {
				ClampHighlights: mockStage("clamp"),
				CNNM: mockStage("restore"),
				CNNx2M: mockStage("upscale"),
				Downscale: mockStage("downscale"),
			} as unknown as Parameters<typeof buildSmoothPipeline>[0];
			const preset = buildSmoothPipeline(library, {
				inputTexture: textures[0] as GPUTexture,
				device: {} as GPUDevice,
				nativeDimensions: { width: 1280, height: 720 },
				targetDimensions: { width, height },
			});
			preset.pass({} as GPUCommandEncoder);
			expect(drawn).toEqual(expected);
			expect(preset.getOutputTexture()).toBe(textures.at(-1));
		},
	);

	it("never releases a replacement context when earlier validation resolves late", () => {
		const context = { configure: vi.fn(), unconfigure: vi.fn() } as unknown as GPUCanvasContext;
		const releaseOld = configureVideoCanvas(context, {} as GPUDevice, "bgra8unorm");
		const releaseNext = configureVideoCanvas(context, {} as GPUDevice, "bgra8unorm");
		releaseOld();
		expect(context.unconfigure).not.toHaveBeenCalled();
		releaseNext();
		releaseNext();
		expect(context.unconfigure).toHaveBeenCalledOnce();
	});
});
