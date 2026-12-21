import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import YoutubePlayer from "@/components/players/YoutubePlayer.vue";
import VimeoPlayer from "@/components/players/VimeoPlayer.vue";
import { flush, mountComponent } from "./component-test-utils";

const ytSdkMock = vi.hoisted(() => ({
	getSdk: vi.fn(),
	playerCtor: vi.fn(),
}));

vi.mock("@/util/playerHelper.js", () => ({
	getSdk: ytSdkMock.getSdk,
}));

const vimeoMock = vi.hoisted(() => ({
	instances: [] as Array<{
		listeners: Map<string, () => void>;
		destroy: ReturnType<typeof vi.fn>;
	}>,
}));

vi.mock("@vimeo/player", () => ({
	default: class {
		listeners = new Map<string, () => void>();
		destroy = vi.fn();
		constructor() {
			vimeoMock.instances.push(this);
		}
		on(event: string, cb: () => void) {
			this.listeners.set(event, cb);
		}
		loadVideo = vi.fn();
	},
}));

describe("embedded players lifecycle hardening", () => {
	const originalResizeObserver = window.ResizeObserver;

	beforeEach(() => {
		ytSdkMock.getSdk.mockReset();
		ytSdkMock.playerCtor.mockReset();
		vimeoMock.instances.length = 0;
		window.ResizeObserver = class {
			observe = vi.fn();
			disconnect = vi.fn();
			unobserve = vi.fn();
		} as unknown as typeof ResizeObserver;
	});

	afterEach(() => {
		window.ResizeObserver = originalResizeObserver;
		document.body.innerHTML = "";
	});

	it("does not construct YT.Player if unmounted while loading the YouTube SDK", async () => {
		let resolveSdk!: (sdk: unknown) => void;
		ytSdkMock.getSdk.mockReturnValueOnce(
			new Promise(resolve => {
				resolveSdk = resolve;
			}),
		);

		const { wrapper } = mountComponent(YoutubePlayer, {
			props: { videoId: "dQw4w9WgXcQ" },
		});
		wrapper.unmount();

		resolveSdk({ Player: ytSdkMock.playerCtor });
		await flush();

		expect(ytSdkMock.playerCtor).not.toHaveBeenCalled();
	});

	it("scopes VimeoPlayer iframe resizing to its own container", async () => {
		const foreignIframe = document.createElement("iframe");
		foreignIframe.width = "111";
		foreignIframe.height = "222";
		document.body.appendChild(foreignIframe);

		const { wrapper } = mountComponent(VimeoPlayer, {
			props: { videoId: "12345" },
			attachTo: document.body,
		});
		await flush();

		const container = wrapper.element as HTMLElement;
		Object.defineProperty(container, "clientWidth", { value: 800, configurable: true });
		Object.defineProperty(container, "clientHeight", { value: 450, configurable: true });
		const ownIframe = document.createElement("iframe");
		container.appendChild(ownIframe);

		vimeoMock.instances[0].listeners.get("loaded")?.();

		expect(foreignIframe.width).toBe("111");
		expect(foreignIframe.height).toBe("222");
		expect(ownIframe.width).toBe("800");
		expect(ownIframe.height).toBe("450");
		wrapper.unmount();
	});
});
