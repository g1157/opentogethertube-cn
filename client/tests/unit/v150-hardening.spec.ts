import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import {
	clearBindings,
	getBinding,
	normalizeBindingKey,
	rememberBinding,
} from "@/util/danmaku/danmu-api";
import { getAuthToken, setAuthToken } from "@/util/token";
import ProcessedText from "@/components/ProcessedText.vue";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (key: string) => (map.has(key) ? (map.get(key) ?? null) : null),
		key: (index: number) => [...map.keys()][index] ?? null,
		removeItem: (key: string) => {
			map.delete(key);
		},
		setItem: (key: string, value: string) => {
			map.set(key, String(value));
		},
	};
}

describe("v1.5.0 client hardening", () => {
	let storage: Storage;

	beforeEach(() => {
		storage = createMemoryStorage();
		vi.stubGlobal("localStorage", storage);
		clearBindings();
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("strips sensitive auth query parameters before persisting danmaku bindings and caps size", () => {
		const urlWithToken =
			"https://emby.example.com/Videos/123/stream.mp4?Static=true&api_key=secret-token&X-Emby-Token=also-secret";
		const expectedKey = "https://emby.example.com/Videos/123/stream.mp4?Static=true";
		expect(normalizeBindingKey(urlWithToken)).toBe(expectedKey);

		rememberBinding(urlWithToken, {
			provider: "danmu-api",
			episodeId: 1001,
			label: "EP01",
			offset: 0,
		});
		const rawStorage = storage.getItem("danmaku-bindings") ?? "";
		expect(rawStorage).not.toContain("secret-token");
		expect(rawStorage).not.toContain("also-secret");
		expect(
			getBinding(
				"https://emby.example.com/Videos/123/stream.mp4?Static=true&api_key=rotated",
			),
		)?.toMatchObject({ episodeId: 1001 });

		for (let i = 0; i < 270; i++) {
			rememberBinding(`https://example.com/v/${i}.mp4`, {
				provider: "danmu-api",
				episodeId: i,
				label: `EP${i}`,
				offset: 0,
			});
		}
		const stored = JSON.parse(storage.getItem("danmaku-bindings") ?? "{}") as Record<
			string,
			unknown
		>;
		expect(Object.keys(stored).length).toBeLessThanOrEqual(256);
	});

	it("keeps auth token in memory when localStorage throws", () => {
		const throwingStorage: Storage = {
			...createMemoryStorage(),
			getItem: () => {
				throw new DOMException("blocked", "SecurityError");
			},
			setItem: () => {
				throw new DOMException("blocked", "SecurityError");
			},
			removeItem: () => {
				throw new DOMException("blocked", "SecurityError");
			},
		};
		vi.stubGlobal("localStorage", throwingStorage);
		setAuthToken("mem-only-token");
		expect(getAuthToken()).toBe("mem-only-token");
		setAuthToken(null);
		expect(getAuthToken()).toBeNull();
	});

	it("ProcessedText preserves text between multiple URLs and reacts to prop updates", async () => {
		const wrapper = mount(ProcessedText, {
			props: {
				text: "watch https://a.example/1 then middle text https://b.example/2 end",
				showAddQueueTooltip: false,
			},
		});
		await nextTick();
		expect(wrapper.text()).toContain("then middle text");
		const links = wrapper.findAll("a");
		expect(links).toHaveLength(2);
		expect(links[0].attributes("rel")).toBe("noopener noreferrer");

		await wrapper.setProps({ text: "updated https://c.example/3 done" });
		await nextTick();
		expect(wrapper.text()).toContain("updated");
		expect(wrapper.text()).toContain("done");
		expect(wrapper.findAll("a")).toHaveLength(1);
	});
});
