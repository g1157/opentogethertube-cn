import { describe, expect, it, vi } from "vitest";
import {
	CustomMediaManifestSchema,
	OttApiRequestRoomCreateSchema,
} from "ott-common/models/zod-schemas.js";
import { Grants } from "ott-common/permissions.js";
import { Role } from "ott-common/models/types.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import { videoFromClientMetadata } from "../../client-media-metadata.js";
import { isPrivateAddress } from "../../ffprobe.js";
import { isRateLimited } from "../../api/playback.js";
import { Room, RoomUser } from "../../room.js";
import { ImpossiblePromotionException } from "../../exceptions.js";
import storage from "../../storage.js";
import type { AuthToken } from "ott-common/models/types.js";

describe("v1.5.0 server & common security hardening", () => {
	it("rejects reserved room names regardless of casing", () => {
		for (const name of ["List", "CREATE", "GeNeRaTe"]) {
			expect(OttApiRequestRoomCreateSchema.safeParse({ name }).success).toBe(false);
		}
		expect(OttApiRequestRoomCreateSchema.safeParse({ name: "MyAnimeRoom" }).success).toBe(true);
	});

	it("restricts custom media manifest URLs to http and https", () => {
		const badSource = CustomMediaManifestSchema.safeParse({
			title: "Test",
			duration: 60,
			sources: [{ url: "javascript:alert(1)", contentType: "video/mp4", quality: 1080 }],
		});
		expect(badSource.success).toBe(false);

		const badTrack = CustomMediaManifestSchema.safeParse({
			title: "Test",
			duration: 60,
			sources: [
				{ url: "https://example.com/a.mp4", contentType: "video/mp4", quality: 1080 },
			],
			textTracks: [{ url: "file:///etc/passwd", contentType: "text/vtt", srclang: "en" }],
		});
		expect(badTrack.success).toBe(false);

		const good = CustomMediaManifestSchema.safeParse({
			title: "Test",
			duration: 60,
			thumbnail: "https://example.com/poster.jpg",
			sources: [
				{ url: "https://example.com/a.mp4", contentType: "video/mp4", quality: 1080 },
			],
		});
		expect(good.success).toBe(true);
	});

	it("fails closed on unknown permission names in Grants.granted", () => {
		const grants = new Grants();
		expect(grants.granted(Role.Owner, "nonexistent.permission" as never)).toBe(false);
		expect(grants.granted(Role.UnregisteredUser, "" as never)).toBe(false);
	});

	it("rejects non-string array payloads in videoFromClientMetadata", () => {
		expect(() =>
			videoFromClientMetadata({
				service: "direct",
				id: "https://example.com/v.mp4",
				metadata: {
					title: "Valid",
					mime: "video/mp4",
					description: ["a".repeat(50_000)] as unknown as string,
				},
			}),
		).toThrow();

		expect(() =>
			videoFromClientMetadata({
				service: "direct",
				id: "https://example.com/v.mp4",
				metadata: {
					title: "Valid",
					mime: "video/mp4",
					thumbnail: [`https://example.com/${"a".repeat(50_000)}`] as unknown as string,
				},
			}),
		).toThrow();
	});

	it("blocks special and non-canonical IPv6 ranges in isPrivateAddress", () => {
		for (const ip of [
			"::1",
			"0:0:0:0:0:0:0:1",
			"::7f00:1",
			"::ffff:127.0.0.1",
			"64:ff9b::127.0.0.1",
			"100::1",
			"2001::1",
			"2001:db8::1",
			"2002:7f00:1::1",
			"fe80::1",
			"fec0::1",
			"192.0.2.1",
		]) {
			expect(isPrivateAddress(ip), ip).toBe(true);
		}
		expect(isPrivateAddress("2001:4860:4860::8888")).toBe(false);
		expect(isPrivateAddress("8.8.8.8")).toBe(false);
	});

	it("keeps playback quality rate limiter bounded under high unique-key churn", () => {
		const now = Date.now() + 1_000_000;
		for (let i = 0; i < 2000; i++) {
			expect(isRateLimited(`churn-ip-${i}`, now)).toBe(false);
		}
		expect(isRateLimited("churn-ip-1999", now + 100)).toBe(true);
	});

	it("blocks no-op guest promoteUser calls and preserves prevQueue on legitimate updates", async () => {
		const room = new Room({ name: "PromoteGuardRoom", isTemporary: false });
		const member = new RoomUser("member-1", "tok-member" as AuthToken);
		member.user_id = 42;
		room.realusers.push(member);

		const updateSpy = vi.spyOn(storage, "updateRoom").mockResolvedValue(true);
		try {
			await expect(
				room.promoteUser(
					{
						type: RoomRequestType.PromoteRequest,
						targetClientId: "member-1",
						role: Role.RegisteredUser,
					},
					{
						username: "guest",
						role: Role.UnregisteredUser,
						clientId: "guest-1",
						auth: { token: "tok-guest" as AuthToken, clientId: "guest-1" },
					},
				),
			).rejects.toThrow(ImpossiblePromotionException);
			expect(updateSpy).not.toHaveBeenCalled();

			await room.promoteUser(
				{
					type: RoomRequestType.PromoteRequest,
					targetClientId: "member-1",
					role: Role.TrustedUser,
				},
				{
					username: "owner",
					role: Role.Owner,
					clientId: "owner-1",
					auth: { token: "tok-owner" as AuthToken, clientId: "owner-1" },
				},
			);
			expect(updateSpy).toHaveBeenCalledTimes(1);
			const persistedArg = updateSpy.mock.calls[0][0] as Record<string, unknown>;
			expect("prevQueue" in persistedArg).toBe(false);
			expect(persistedArg.name).toBe("PromoteGuardRoom");
		} finally {
			updateSpy.mockRestore();
			room.cancelPendingPersistence();
		}
	});

	it("undo of AddRequest clears currentSource only when it matches the added video", async () => {
		const room = new Room({ name: "UndoGuardRoom", isTemporary: true });
		const playing = {
			service: "direct" as const,
			id: "https://example.com/other.mp4",
			title: "Other",
		};
		const added = {
			service: "direct" as const,
			id: "https://example.com/added.mp4",
			title: "Added",
		};
		room.currentSource = playing;
		const event = {
			action: "event" as const,
			request: { type: RoomRequestType.AddRequest as const, video: added },
			user: { name: "owner", isLoggedIn: true },
			additional: { video: added },
		};
		(room as unknown as { recentEvents: unknown[] }).recentEvents.push(event);

		try {
			await room.undo(
				{ type: RoomRequestType.UndoRequest, event },
				{
					username: "owner",
					role: Role.Owner,
					clientId: "owner-1",
					auth: { token: "tok-owner" as AuthToken, clientId: "owner-1" },
				},
			);
			// `added` was already gone from the queue; unrelated `playing` must stay untouched.
			expect(room.currentSource).toEqual(playing);

			// Now undo an AddRequest whose video IS currently playing.
			room.currentSource = added;
			(room as unknown as { recentEvents: unknown[] }).recentEvents.push(event);
			await room.undo(
				{ type: RoomRequestType.UndoRequest, event },
				{
					username: "owner",
					role: Role.Owner,
					clientId: "owner-1",
					auth: { token: "tok-owner" as AuthToken, clientId: "owner-1" },
				},
			);
			expect(room.currentSource).toBeNull();
		} finally {
			room.cancelPendingPersistence();
		}
	});
});
