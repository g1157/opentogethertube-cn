import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomRequestType } from "ott-common/models/messages";
import EmbyBrowser from "@/components/EmbyBrowser.vue";
import { clearEmbySession } from "@/util/emby";
import { flush, mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/common-http", () => ({ API }));

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		clear: () => values.clear(),
		getItem: (key: string) => values.get(key) ?? null,
		key: (index: number) => [...values.keys()][index] ?? null,
		removeItem: (key: string) => {
			values.delete(key);
		},
		setItem: (key: string, value: string) => {
			values.set(key, String(value));
		},
	};
}

const ITEM = {
	Id: "item-1",
	Name: "The Film",
	Type: "Movie",
	ProductionYear: 2024,
	RunTimeTicks: 72_000_000_000,
	ImageTags: { Primary: "tag-1" },
};

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function installFetch(
	playbackSource: Record<string, unknown>,
	itemsFor?: (url: string) => { Items: unknown[]; TotalRecordCount: number },
) {
	const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith("/Users/AuthenticateByName")) {
			return jsonResponse({
				AccessToken: "token-1",
				User: { Id: "user-1", Name: "Alice" },
			});
		}
		if (url.endsWith("/System/Info/Public")) {
			return jsonResponse({ ServerName: "Home" });
		}
		if (url.endsWith("/Users/user-1/Views")) {
			return jsonResponse({ Items: [{ Id: "view-1", Name: "Movies" }] });
		}
		if (url.includes("/Users/user-1/Items/Resume")) {
			return jsonResponse({ Items: [] });
		}
		if (url.includes("/Users/user-1/Items/Latest")) {
			return jsonResponse([]);
		}
		if (url.includes("/Users/user-1/Items")) {
			if (itemsFor) {
				return jsonResponse(itemsFor(url));
			}
			return jsonResponse({ Items: [ITEM], TotalRecordCount: 1 });
		}
		if (url.includes("/Items/item-1/PlaybackInfo")) {
			return jsonResponse({ MediaSources: [playbackSource] });
		}
		if (url === "https://gw.example.com/api/sessions") {
			return jsonResponse({
				ok: true,
				sessionId: "sess-1",
				hlsUrl: "https://gw.example.com/hls/sess-1.m3u8",
				duration: 7200,
				mode: "remux",
			});
		}
		throw new Error("Unexpected Emby request: " + url);
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function input(selector: string): HTMLInputElement {
	return document.querySelector<HTMLInputElement>(`${selector} input`)!;
}

async function connect() {
	input('[data-cy="emby-host"]').value = "emby.example.com";
	input('[data-cy="emby-host"]').dispatchEvent(new Event("input"));
	input('[data-cy="emby-username"]').value = "alice";
	input('[data-cy="emby-username"]').dispatchEvent(new Event("input"));
	await flush();
	document.querySelector<HTMLElement>('[data-cy="emby-connect"]')!.click();
	await flush();
}

describe("EmbyBrowser component", () => {
	beforeEach(() => {
		vi.stubGlobal("localStorage", memoryStorage());
		vi.stubGlobal("sessionStorage", memoryStorage());
		clearEmbySession();
		vi.clearAllMocks();
		API.post.mockResolvedValue({ data: { success: true } });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("connects, lists the library and adds a direct source", async () => {
		installFetch({
			Container: "mp4",
			DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
			RunTimeTicks: 72_000_000_000,
			MediaStreams: [{ Type: "Video", Width: 1920, Height: 1080 }],
		});
		const { wrapper, roomStore, toastStore } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);
		document.querySelector<HTMLElement>('[data-cy="emby-add"]')!.click();
		await flush();
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		const [url, payload] = API.post.mock.calls[0];
		expect(url).toBe("/room/test-room/queue");
		expect(payload).toMatchObject({
			service: "direct",
			id: "https://emby.example.com/videos/1/original.mp4?api_key=token-1",
			metadata: {
				title: "The Film",
				description: "Emby · Home",
				mime: "video/mp4",
				length: 7200,
				cors: true,
			},
		});
		expect(wrapper.emitted("added")).toBeTruthy();
		expect(toastStore.notifications.at(-1)?.content).toBe("已加入队列");
	});

	it("disables adding when the only source is an unsupported container", async () => {
		installFetch({
			Container: "avi",
			DirectStreamUrl: "/videos/1/original.avi?api_key=token-1",
		});
		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(document.querySelector('[data-cy="emby-unsupported"]')).not.toBeNull();
			},
			{ timeout: 5000 },
		);

		const button = document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')!;
		expect(button.disabled).toBe(true);
		expect(
			document.querySelector<HTMLButtonElement>('[data-cy="emby-play-now"]')!.disabled,
		).toBe(true);
		expect(document.body.textContent).toContain("avi");
	});

	it("allows direct-only MKV playback with audio warnings and attaches the default ASS subtitle", async () => {
		installFetch({
			Id: "ms-1",
			Container: "mkv",
			DirectStreamUrl: "/videos/1/original.mkv?api_key=token-1",
			RunTimeTicks: 72_000_000_000,
			MediaStreams: [
				{ Type: "Video", Codec: "hevc", Width: 1920, Height: 1080, Index: 0 },
				{ Type: "Audio", Codec: "dts", IsDefault: true, Index: 1 },
				{
					Type: "Subtitle",
					Codec: "ass",
					Index: 2,
					Language: "chi",
					DisplayTitle: "简体中文",
					IsDefault: true,
					DeliveryUrl: "/Videos/item-1/ms-1/Subtitles/2/0/Stream.ass?api_key=token-1",
				},
			],
		});
		const { roomStore } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);

		expect(document.querySelector('[data-cy="emby-audio-warning"]')?.textContent).toContain(
			"DTS",
		);
		expect(document.querySelector('[data-cy="emby-subtitle-select"]')).not.toBeNull();

		document.querySelector<HTMLElement>('[data-cy="emby-add"]')!.click();
		await flush();
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		const [, payload] = API.post.mock.calls[0];
		expect(payload).toMatchObject({
			service: "direct",
			id: "https://emby.example.com/videos/1/original.mkv?api_key=token-1",
			subtitleUrl:
				"https://emby.example.com/Videos/item-1/ms-1/Subtitles/2/0/Stream.ass?api_key=token-1",
			metadata: {
				mime: "video/x-matroska",
				width: 1920,
				height: 1080,
			},
		});
	});

	it("attempts a .strm pointer from a shared Emby that offers no transcode stream", async () => {
		installFetch({
			Id: "ms-1",
			Container: "strm",
			SupportsDirectPlay: true,
			DirectStreamUrl: "/Videos/item-1/stream.strm?Static=true&api_key=token-1",
			RunTimeTicks: 72_000_000_000,
		});
		const { roomStore } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);

		// The pointer is unknown, not refused: the panel says it will try, and never claims
		// the browser can play it.
		expect(document.querySelector('[data-cy="emby-unsupported"]')).toBeNull();
		expect(document.body.textContent).toContain("直连尝试");

		document.querySelector<HTMLElement>('[data-cy="emby-add"]')!.click();
		await flush();
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		const [url, payload] = API.post.mock.calls[0];
		expect(url).toBe("/room/test-room/queue");
		expect(payload).toMatchObject({
			service: "direct",
			id: "https://emby.example.com/Videos/item-1/stream.strm?Static=true&api_key=token-1",
			metadata: { title: "The Film", mime: "video/x-unknown", length: 7200, cors: true },
		});
	});

	it("plays an MKV through Emby's HLS transcode stream", async () => {
		installFetch({
			Container: "mkv",
			DirectStreamUrl: "/videos/1/original.mkv?api_key=token-1",
			TranscodingUrl: "/videos/1/master.m3u8?api_key=token-1",
			TranscodingSubProtocol: "hls",
			MediaStreams: [
				{ Type: "Video", Codec: "hevc", Width: 1920, Height: 1080 },
				{ Type: "Audio", Codec: "dts" },
			],
		});
		const { roomStore } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);

		document.querySelector<HTMLElement>('[data-cy="emby-add"]')!.click();
		await flush();
		await flush();

		const [, payload] = API.post.mock.calls[0];
		expect(payload).toMatchObject({
			service: "hls",
			id: "https://emby.example.com/videos/1/master.m3u8?api_key=token-1",
			metadata: { mime: "application/x-mpegURL", width: 1920, height: 1080 },
		});
	});

	it("shows clean poster cards and reveals verified playability status in the inspector", async () => {
		installFetch(
			{
				Container: "mkv",
				DirectStreamUrl: "/videos/1/original.mkv?api_key=token-1",
				TranscodingUrl: "/videos/1/master.m3u8?api_key=token-1",
				TranscodingSubProtocol: "hls",
				MediaStreams: [
					{ Type: "Video", Codec: "hevc", Width: 1920, Height: 1080 },
					{ Type: "Audio", Codec: "dts" },
				],
			},
			() => ({
				Items: [
					{
						...ITEM,
						Id: "item-1",
						Name: "Clean Film",
						CommunityRating: 8.6,
						MediaSources: [{ Container: "mkv" }],
					},
				],
				TotalRecordCount: 1,
			}),
		);
		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.querySelector('[data-cy="emby-item-item-1"]')).not.toBeNull();
			},
			{ timeout: 5000 },
		);

		const card = document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!;
		expect(card.textContent).toContain("8.6");
		card.click();
		await vi.waitFor(
			() => {
				expect(document.querySelector('[data-cy="emby-selected"]')?.textContent).toContain(
					"服务端转码 HLS",
				);
			},
			{ timeout: 5000 },
		);
	});

	it("normalizes pasted web UI URLs into the API endpoint and connects seamlessly", async () => {
		const fetchMock = installFetch({
			Container: "mp4",
			DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
		});
		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();

		// Pasting a full web UI URL with port must strip /web/index.html automatically.
		input('[data-cy="emby-host"]').value = "http://192.168.1.10:8096/web/index.html";
		input('[data-cy="emby-host"]').dispatchEvent(new Event("input"));
		await flush();
		expect(document.querySelector('[data-cy="emby-endpoint"]')?.textContent).toContain(
			"http://192.168.1.10:8096",
		);

		input('[data-cy="emby-username"]').value = "alice";
		input('[data-cy="emby-username"]').dispatchEvent(new Event("input"));
		await flush();
		document.querySelector<HTMLElement>('[data-cy="emby-connect"]')!.click();
		await flush();

		expect(fetchMock).toHaveBeenCalledWith(
			"http://192.168.1.10:8096/Users/AuthenticateByName",
			expect.anything(),
		);
	});

	it("labels an episode with its series and season", async () => {
		installFetch(
			{
				Container: "mp4",
				DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
			},
			() => ({
				Items: [
					{
						Id: "ep-1",
						Name: "试播集",
						Type: "Episode",
						SeriesName: "无耻之徒",
						ParentIndexNumber: 1,
						IndexNumber: 2,
						ProductionYear: 2011,
					},
				],
				TotalRecordCount: 1,
			}),
		);
		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("无耻之徒");
			},
			{ timeout: 5000 },
		);
		expect(document.body.textContent).toContain("S01E02");
	});

	it("opens a series and lists only its episodes", async () => {
		const fetchMock = installFetch(
			{
				Container: "mp4",
				DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
			},
			url =>
				url.includes("ParentId=series-1")
					? {
							Items: [
								{
									Id: "ep-9",
									Name: "重逢",
									Type: "Episode",
									SeriesName: "无耻之徒",
									ParentIndexNumber: 2,
									IndexNumber: 5,
								},
							],
							TotalRecordCount: 1,
						}
					: {
							Items: [{ Id: "series-1", Name: "无耻之徒", Type: "Series" }],
							TotalRecordCount: 1,
						},
		);
		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.querySelector('[data-cy="emby-item-series-1"]')).not.toBeNull();
			},
			{ timeout: 5000 },
		);
		document.querySelector<HTMLElement>('[data-cy="emby-item-series-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("S02E05");
			},
			{ timeout: 5000 },
		);

		const itemsCall = fetchMock.mock.calls
			.map(call => String(call[0]))
			.find(url => url.includes("ParentId=series-1"))!;
		expect(itemsCall).toContain("IncludeItemTypes=Episode");
		// Title sort puts S10E12 before S1E1; browse order must be season, then episode.
		expect(itemsCall).toContain("SortBy=ParentIndexNumber%2CIndexNumber");
		expect(document.querySelector('[data-cy="emby-series-back"]')).not.toBeNull();
	});

	it("keeps Emby tokens out of gateway metadata and subtitles and selects audio tracks", async () => {
		localStorage.setItem("ott.transcoder.url", "https://gw.example.com");
		const fetchMock = installFetch({
			Id: "ms-1",
			Container: "mp4",
			DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
			RunTimeTicks: 72_000_000_000,
			MediaStreams: [
				{ Type: "Video", Codec: "h264", Width: 1920, Height: 1080, Index: 0 },
				{
					Type: "Audio",
					Codec: "aac",
					Index: 1,
					IsDefault: true,
					DisplayTitle: "Japanese",
				},
				{ Type: "Audio", Codec: "ac3", Index: 3, DisplayTitle: "国语" },
				{
					Type: "Subtitle",
					Codec: "ass",
					Index: 4,
					DisplayTitle: "简体中文",
					IsDefault: true,
					DeliveryUrl: "/Videos/item-1/ms-1/Subtitles/4/0/Stream.ass?api_key=token-1",
				},
			],
		});
		const { roomStore } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);
		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-add"]')?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);
		expect(document.querySelector('[data-cy="emby-audio-select"]')).not.toBeNull();
		document.querySelector<HTMLInputElement>('[data-cy="emby-use-transcoder"] input')!.click();
		await flush();
		document.querySelector<HTMLElement>('[data-cy="emby-add"]')!.click();
		await vi.waitFor(() => {
			expect(API.post).toHaveBeenCalled();
		});

		const [, payload] = API.post.mock.calls[0];
		expect(payload).toMatchObject({
			service: "hls",
			id: "https://gw.example.com/hls/sess-1.m3u8",
		});
		expect(payload.subtitleUrl).toBeUndefined();
		expect(payload.metadata?.thumbnail).toBeUndefined();
		expect(JSON.stringify(payload)).not.toContain("token-1");
		const sessionCall = fetchMock.mock.calls.find(
			call => String(call[0]) === "https://gw.example.com/api/sessions",
		);
		expect(sessionCall).toBeTruthy();
		const sessionBody = JSON.parse(String((sessionCall![1] as RequestInit).body));
		expect(sessionBody.audioStreamIndex).toBe(1);
	});

	it("plays now through the room socket", async () => {
		installFetch({
			Container: "mp4",
			DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
		});
		const { roomStore, connection } = mountComponent(EmbyBrowser, {
			props: { modelValue: true },
		});
		roomStore.name = "test-room";
		await flush();

		await connect();
		await vi.waitFor(
			() => {
				expect(document.body.textContent).toContain("The Film");
			},
			{ timeout: 5000 },
		);
		document.querySelector<HTMLElement>('[data-cy="emby-item-item-1"]')!.click();
		await vi.waitFor(
			() => {
				expect(
					document.querySelector<HTMLButtonElement>('[data-cy="emby-play-now"]')
						?.disabled,
				).toBe(false);
			},
			{ timeout: 5000 },
		);
		document.querySelector<HTMLElement>('[data-cy="emby-play-now"]')!.click();
		await flush();

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.PlayNowRequest,
					video: expect.objectContaining({
						service: "direct",
						metadata: expect.objectContaining({ title: "The Film" }),
					}),
				},
			},
		]);
	});

	it("handles clearing search and drops stale series context when switching libraries", async () => {
		const fetchMock = vi.fn(async (input: string | URL | Request) => {
			const url = String(input);
			if (url.endsWith("/Users/AuthenticateByName")) {
				return jsonResponse({
					AccessToken: "token-1",
					User: { Id: "user-1", Name: "Alice" },
				});
			}
			if (url.endsWith("/System/Info/Public")) {
				return jsonResponse({ ServerName: "Home" });
			}
			if (url.endsWith("/Users/user-1/Views")) {
				return jsonResponse({
					Items: [
						{ Id: "view-1", Name: "Shows" },
						{ Id: "view-2", Name: "Movies" },
					],
				});
			}
			if (url.includes("/Users/user-1/Items")) {
				if (url.includes("ParentId=series-1")) {
					return jsonResponse({
						Items: [
							{
								Id: "ep-1",
								Name: "Ep 1",
								Type: "Episode",
								SeriesName: "Show A",
								ParentIndexNumber: 1,
								IndexNumber: 1,
							},
						],
						TotalRecordCount: 1,
					});
				}
				return jsonResponse({
					Items: [{ Id: "series-1", Name: "Show A", Type: "Series" }],
					TotalRecordCount: 1,
				});
			}
			throw new Error("Unexpected Emby request: " + url);
		});
		vi.stubGlobal("fetch", fetchMock);

		mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();
		await connect();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="emby-item-series-1"]')).not.toBeNull();
		});

		// Enter a series so seriesContext is set.
		document.querySelector<HTMLElement>('[data-cy="emby-item-series-1"]')!.click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="emby-series-bar"]')).not.toBeNull();
		});

		// Trigger clearable search icon; must not throw when Vuetify clears model to null.
		input('[data-cy="emby-search"]').value = "foo";
		input('[data-cy="emby-search"]').dispatchEvent(new Event("input"));
		await flush();
		const clearIcon = document.querySelector<HTMLElement>(
			'[data-cy="emby-search"] button[aria-label="Clear"]',
		);
		clearIcon?.click();
		await flush();
		expect(document.querySelector('[data-cy="emby-clear-search"]')).toBeNull();

		// Switch library via the horizontal library pill tab and verify seriesContext clears.
		document.querySelector<HTMLElement>('[data-cy="media-tab-view-2"]')!.click();
		await flush();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="emby-series-bar"]')).toBeNull();
		});
		const lastItemsCall = fetchMock.mock.calls
			.map(call => String(call[0]))
			.filter(url => url.includes("/Users/user-1/Items"))
			.at(-1)!;
		expect(lastItemsCall).toContain("ParentId=view-2");
		expect(lastItemsCall).not.toContain("ParentId=series-1");
	});

	it("connects to a Jellyfin 12.4 server, shows seasons, and batch-queues a season", async () => {
		const fetchMock = vi.fn(async (input: string | URL | Request) => {
			const url = String(input);
			if (url.endsWith("/Users/AuthenticateByName")) {
				return jsonResponse({
					AccessToken: "jf-tok",
					User: { Id: "u-jf", Name: "Bob" },
				});
			}
			if (url.endsWith("/System/Info/Public")) {
				// Jellyfin 12.4 returns camelCase fields!
				return jsonResponse({
					serverName: "Oracle JF",
					productName: "Jellyfin Server",
					version: "12.4.0",
				});
			}
			if (url.endsWith("/Users/u-jf/Views")) {
				return jsonResponse({ Items: [{ Id: "lib-anime", Name: "Anime" }] });
			}
			if (url.includes("/Items/Resume")) {
				return jsonResponse({ Items: [] });
			}
			if (url.includes("/Items/Latest")) {
				return jsonResponse([{ Id: "ser-1", Name: "Frieren", Type: "Series" }]);
			}
			if (url.includes("/Shows/ser-1/Seasons")) {
				return jsonResponse({
					Items: [{ Id: "sea-1", Name: "Season 1", IndexNumber: 1, ChildCount: 2 }],
				});
			}
			if (url.includes("/Shows/ser-1/Episodes")) {
				return jsonResponse({
					Items: [
						{
							Id: "ep-1",
							Name: "The Journey's End",
							Type: "Episode",
							SeriesName: "Frieren",
							ParentIndexNumber: 1,
							IndexNumber: 1,
						},
						{
							Id: "ep-2",
							Name: "It Didn't Have to Be Magic",
							Type: "Episode",
							SeriesName: "Frieren",
							ParentIndexNumber: 1,
							IndexNumber: 2,
						},
					],
				});
			}
			if (url.includes("/PlaybackInfo")) {
				return jsonResponse({
					MediaSources: [
						{
							Id: "ms-mp4",
							Container: "mp4",
							SupportsDirectPlay: true,
							TranscodingUrl: "/videos/ep/master.m3u8",
							TranscodingSubProtocol: "hls",
						},
					],
				});
			}
			throw new Error("Unexpected Jellyfin request: " + url);
		});
		vi.stubGlobal("fetch", fetchMock);

		const { roomStore } = mountComponent(EmbyBrowser, { props: { modelValue: true } });
		roomStore.name = "anime-room";
		await flush();

		await connect();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="emby-account-chip"]')?.textContent).toContain(
				"Jellyfin · Oracle JF",
			);
			expect(document.querySelector('[data-cy="emby-item-ser-1"]')).not.toBeNull();
		});

		document.querySelector<HTMLElement>('[data-cy="emby-item-ser-1"]')!.click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="media-season-sea-1"]')).not.toBeNull();
			expect(document.querySelector('[data-cy="media-queue-season"]')).not.toBeNull();
		});

		document.querySelector<HTMLElement>('[data-cy="media-queue-season"]')!.click();
		await vi.waitFor(() => {
			expect(API.post).toHaveBeenCalledTimes(2);
		});
		const [, firstQueued] = API.post.mock.calls[0];
		expect(firstQueued).toMatchObject({
			service: "direct",
			id: "https://emby.example.com/Videos/ep-1/stream.mp4?Static=true&mediaSourceId=ms-mp4&api_key=jf-tok",
			metadata: {
				title: "Frieren S01E01 The Journey's End",
				description: "Jellyfin · Oracle JF",
			},
		});
	});

	it("restores an active Emby session on remount without reconnecting and clears on disconnect", async () => {
		const fetchMock = installFetch({
			Container: "mp4",
			DirectStreamUrl: "/videos/1/original.mp4?api_key=token-1",
		});
		const first = mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();
		await connect();
		await vi.waitFor(() => {
			expect(document.body.textContent).toContain("The Film");
		});
		const callsAfterLogin = fetchMock.mock.calls.length;
		first.wrapper.unmount();

		// Remounting (e.g. closing/reopening or switching tabs) reuses the cached session
		// with zero additional authentication requests.
		const second = mountComponent(EmbyBrowser, { props: { modelValue: true } });
		await flush();
		expect(document.querySelector('[data-cy="emby-connect-form"]')).toBeNull();
		expect(document.body.textContent).toContain("The Film");
		expect(fetchMock.mock.calls.length).toBe(callsAfterLogin);

		// Explicit disconnect clears the session and returns to the connect form.
		document.querySelector<HTMLElement>('[data-cy="emby-disconnect"]')!.click();
		await flush();
		expect(document.querySelector('[data-cy="emby-connect-form"]')).not.toBeNull();
		second.wrapper.unmount();
	});
});
