import { describe, expect, it } from "vitest";
import { Grants } from "ott-common/permissions.js";
import {
	BufferGateMode,
	BehaviorOption,
	QueueMode,
	Role,
	Visibility,
} from "ott-common/models/types.js";
import { BadApiArgumentException, ImpossiblePromotionException } from "../../exceptions.js";
import {
	authorizeRoleChange,
	prepareAuthorizedSettingsUpdate,
	reassignUserRole,
	resolveRoomRole,
} from "../../room-permissions.js";

describe("room permissions policy", () => {
	it("resolves owner, explicit assigned roles, registered users, and guests in precedence order", () => {
		const roles = new Map<Role, Set<number>>([
			[Role.Administrator, new Set([10])],
			[Role.Moderator, new Set([20])],
			[Role.TrustedUser, new Set([30])],
		]);
		expect(resolveRoomRole(1, roles, 1, true)).toBe(Role.Owner);
		expect(resolveRoomRole(1, roles, 10, true)).toBe(Role.Administrator);
		expect(resolveRoomRole(1, roles, 20, true)).toBe(Role.Moderator);
		expect(resolveRoomRole(1, roles, 30, true)).toBe(Role.TrustedUser);
		expect(resolveRoomRole(1, roles, 99, true)).toBe(Role.RegisteredUser);
		expect(resolveRoomRole(1, roles, 99, false)).toBe(Role.UnregisteredUser);
		expect(resolveRoomRole(1, roles, undefined, false)).toBe(Role.UnregisteredUser);
	});

	it("rejects out-of-range roles, owner/guest targets, and no-op role changes", () => {
		const grants = new Grants();
		expect(() =>
			authorizeRoleChange(grants, Role.Owner, Role.RegisteredUser, Role.Owner),
		).toThrow(BadApiArgumentException);
		expect(() =>
			authorizeRoleChange(grants, Role.Owner, Role.UnregisteredUser, Role.TrustedUser),
		).toThrow(ImpossiblePromotionException);
		expect(() =>
			authorizeRoleChange(grants, Role.Owner, Role.Owner, Role.Administrator),
		).toThrow(ImpossiblePromotionException);
		expect(() =>
			authorizeRoleChange(grants, Role.Owner, Role.Moderator, Role.Moderator),
		).toThrow(ImpossiblePromotionException);
	});

	it("moves a user cleanly between role sets without leaving stale memberships", () => {
		const roles = new Map<Role, Set<number>>([
			[Role.Administrator, new Set<number>()],
			[Role.Moderator, new Set<number>([7])],
			[Role.TrustedUser, new Set<number>()],
		]);
		reassignUserRole(roles, 7, Role.Administrator);
		expect(roles.get(Role.Moderator)?.has(7)).toBe(false);
		expect(roles.get(Role.Administrator)?.has(7)).toBe(true);
		reassignUserRole(roles, 7, Role.RegisteredUser);
		expect(roles.get(Role.Administrator)?.has(7)).toBe(false);
	});

	it("strips unchanged settings and rejects private visibility without a room password", () => {
		const grants = new Grants();
		const target = {
			grants,
			hasPassword: false,
			title: "Room",
			description: "",
			visibility: Visibility.Unlisted,
			queueMode: QueueMode.Manual,
			autoSkipSegmentCategories: [],
			restoreQueueBehavior: BehaviorOption.Always,
			enableVoteSkip: false,
			bufferGateMode: BufferGateMode.Off,
			danmakuSource: null,
		};
		const noopPatch = { title: "Room" };
		prepareAuthorizedSettingsUpdate(target, Role.UnregisteredUser, noopPatch);
		expect(noopPatch).toEqual({});

		expect(() =>
			prepareAuthorizedSettingsUpdate(target, Role.Owner, { visibility: Visibility.Private }),
		).toThrow(BadApiArgumentException);
	});
});
