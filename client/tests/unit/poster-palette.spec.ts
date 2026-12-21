import { describe, expect, it } from "vitest";
import RoomCard from "@/components/RoomCard.vue";
import { roomPosterStyle } from "@/util/poster-palette";
import { mountComponent } from "./component-test-utils";

describe("procedural room posters", () => {
	it("derives a stable gradient, accent, and monogram from the room identity", () => {
		const first = roomPosterStyle("movie-night", "Movie Night");
		const second = roomPosterStyle("movie-night", "Movie Night");
		expect(first).toEqual(second);
		expect(first.gradient).toContain("linear-gradient");
		expect(first.gradient).toContain(first.accent);
		expect(first.monogram).toBe("M");
	});

	it("keeps non-latin titles readable and falls back to a letter for symbols", () => {
		expect(roomPosterStyle("room-1", "  星际穿越").monogram).toBe("星");
		expect(roomPosterStyle("room-2", "!!!").monogram).toBe("R");
		expect(roomPosterStyle("", "").monogram).toBe("R");
	});

	it("renders the fallback poster when a room has no thumbnail", () => {
		const { wrapper } = mountComponent(RoomCard, {
			props: {
				room: {
					name: "movie-night",
					title: "Movie Night",
					description: "",
					users: 2,
					isTemporary: false,
					hasPassword: false,
					isPlaying: true,
					owner: null,
					currentSource: null,
				},
			},
		});
		expect(wrapper.find(".room-poster-fallback").exists()).toBe(true);
		expect(wrapper.find(".poster-monogram").text()).toBe("M");
		expect(wrapper.find(".poster-live-dot").exists()).toBe(true);
		expect(wrapper.find(".room-thumbnail").exists()).toBe(false);
	});

	it("prefers a real thumbnail when the source provides one", () => {
		const { wrapper } = mountComponent(RoomCard, {
			props: {
				room: {
					name: "movie-night",
					title: "Movie Night",
					description: "",
					users: 2,
					isTemporary: false,
					hasPassword: false,
					isPlaying: false,
					owner: null,
					currentSource: {
						id: "src-1",
						thumbnail: "https://example.test/thumb.jpg",
					},
				},
			},
		});
		expect(wrapper.find(".room-thumbnail").exists()).toBe(true);
		expect(wrapper.find(".room-poster-fallback").exists()).toBe(false);
	});
});
