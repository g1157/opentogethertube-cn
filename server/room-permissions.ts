import _ from "lodash";
import { ALL_SKIP_CATEGORIES } from "ott-common/constants.js";
import { Role, Visibility, type RoomSettings } from "ott-common/models/types.js";
import type { Grants, PermissionName } from "ott-common/permissions.js";
import { BadApiArgumentException, ImpossiblePromotionException } from "./exceptions.js";

export const SETTINGS_PROP_PERMISSIONS: Record<keyof Omit<RoomSettings, "grants">, PermissionName> =
	{
		title: "configure-room.set-title",
		description: "configure-room.set-description",
		visibility: "configure-room.set-visibility",
		queueMode: "configure-room.set-queue-mode",
		autoSkipSegmentCategories: "configure-room.other",
		restoreQueueBehavior: "configure-room.other",
		enableVoteSkip: "configure-room.other",
		bufferGateMode: "configure-room.other",
		danmakuSource: "configure-room.set-danmaku-source",
	};

export const SETTINGS_ROLE_PERMISSIONS: Record<
	Exclude<Role, Role.Owner | Role.Administrator>,
	PermissionName
> = {
	[Role.UnregisteredUser]: "configure-room.set-permissions.for-all-unregistered-users",
	[Role.RegisteredUser]: "configure-room.set-permissions.for-all-registered-users",
	[Role.TrustedUser]: "configure-room.set-permissions.for-trusted-users",
	[Role.Moderator]: "configure-room.set-permissions.for-moderator",
};

/** Resolve a user's highest room role given ownership, assigned role sets, and login status. */
export function resolveRoomRole(
	ownerId: number | null | undefined,
	userRoles: Map<Role, Set<number>>,
	userId: number | null | undefined,
	isLoggedIn: boolean,
): Role {
	if (userId !== undefined && userId !== null) {
		if (ownerId !== undefined && ownerId !== null && ownerId === userId) {
			return Role.Owner;
		}
		for (let i = Role.Administrator; i >= Role.TrustedUser; i--) {
			if (userRoles.get(i)?.has(userId)) {
				return i;
			}
		}
		return Role.RegisteredUser;
	}
	return isLoggedIn ? Role.RegisteredUser : Role.UnregisteredUser;
}

/** Validate that a requested role is an assignable registered-user role (Registered..Admin). */
export function assertAssignableRole(requestedRole: Role): void {
	if (
		!Number.isInteger(requestedRole) ||
		requestedRole < Role.RegisteredUser ||
		requestedRole > Role.Administrator
	) {
		throw new BadApiArgumentException("role", "Expected an assignable registered-user role");
	}
}

/** Validate and authorize a room role promotion or demotion request. */
export function authorizeRoleChange(
	grants: Grants,
	actorRole: Role,
	targetCurrentRole: Role,
	requestedRole: Role,
): void {
	assertAssignableRole(requestedRole);
	let promotePerm: PermissionName | undefined;
	switch (requestedRole) {
		case Role.Administrator:
			promotePerm = "manage-users.promote-admin";
			break;
		case Role.Moderator:
			promotePerm = "manage-users.promote-moderator";
			break;
		case Role.TrustedUser:
			promotePerm = "manage-users.promote-trusted-user";
			break;
		default:
			break;
	}
	if (promotePerm) {
		grants.check(actorRole, promotePerm);
	}
	if (requestedRole < targetCurrentRole) {
		let demotePerm: PermissionName;
		switch (targetCurrentRole) {
			case Role.Administrator:
				demotePerm = "manage-users.demote-admin";
				break;
			case Role.Moderator:
				demotePerm = "manage-users.demote-moderator";
				break;
			case Role.TrustedUser:
				demotePerm = "manage-users.demote-trusted-user";
				break;
			default:
				throw new ImpossiblePromotionException();
		}
		grants.check(actorRole, demotePerm);
	}
	if (
		targetCurrentRole === Role.UnregisteredUser ||
		targetCurrentRole === Role.Owner ||
		requestedRole === targetCurrentRole
	) {
		throw new ImpossiblePromotionException();
	}
}

/** Update a user's membership across the room's persisted role sets. */
export function reassignUserRole(
	userRoles: Map<Role, Set<number>>,
	userId: number,
	targetRole: Role,
): void {
	for (let i = Role.Administrator; i >= Role.TrustedUser; i--) {
		const set = userRoles.get(i);
		if (set) {
			if (set.has(userId)) {
				set.delete(userId);
			}
			(userRoles as unknown as Record<number, number[]>)[i] = Array.from(set);
		}
	}
	if (targetRole >= Role.TrustedUser) {
		userRoles.get(targetRole)?.add(userId);
	}
}

export interface SettingsUpdateTarget {
	grants: Grants;
	hasPassword: boolean;
	title: string;
	description: string;
	visibility: Visibility;
	queueMode: RoomSettings["queueMode"];
	autoSkipSegmentCategories: RoomSettings["autoSkipSegmentCategories"];
	restoreQueueBehavior: RoomSettings["restoreQueueBehavior"];
	enableVoteSkip: boolean;
	bufferGateMode: RoomSettings["bufferGateMode"];
	danmakuSource: RoomSettings["danmakuSource"];
}

/**
 * Strip no-op fields from a settings patch, verify every required permission, normalize
 * SponsorBlock categories, and guard private-room visibility rules before applying.
 */
export function prepareAuthorizedSettingsUpdate(
	target: SettingsUpdateTarget,
	actorRole: Role,
	settings: Partial<RoomSettings>,
): { autoSkipSegmentCategoriesChanged: boolean } {
	for (const prop of Object.keys(settings) as (keyof Omit<RoomSettings, "grants">)[]) {
		if (Object.hasOwn(SETTINGS_PROP_PERMISSIONS, prop) && target[prop] === settings[prop]) {
			delete settings[prop];
		}
	}

	if (settings.grants) {
		for (const role of settings.grants.getRoles()) {
			if (Object.hasOwn(SETTINGS_ROLE_PERMISSIONS, role)) {
				if (settings.grants.getMask(role) === target.grants.getMask(role)) {
					settings.grants.deleteRole(role);
				}
			} else {
				settings.grants.deleteRole(role);
			}
		}
		if (settings.grants.isEmpty) {
			delete settings.grants;
		}
	}

	for (const prop of Object.keys(settings) as (keyof Omit<RoomSettings, "grants">)[]) {
		if (Object.hasOwn(SETTINGS_PROP_PERMISSIONS, prop)) {
			target.grants.check(actorRole, SETTINGS_PROP_PERMISSIONS[prop]);
		}
	}

	if (settings.grants) {
		for (const role of settings.grants.getRoles()) {
			if (Object.hasOwn(SETTINGS_ROLE_PERMISSIONS, role)) {
				target.grants.check(
					actorRole,
					SETTINGS_ROLE_PERMISSIONS[role as keyof typeof SETTINGS_ROLE_PERMISSIONS],
				);
			}
		}
	}

	let autoSkipSegmentCategoriesChanged = false;
	if (settings.autoSkipSegmentCategories) {
		const nextSet = new Set(settings.autoSkipSegmentCategories);
		if (!_.isEqual(nextSet, new Set(target.autoSkipSegmentCategories))) {
			settings.autoSkipSegmentCategories = ALL_SKIP_CATEGORIES.filter(category =>
				nextSet.has(category),
			);
			autoSkipSegmentCategoriesChanged = true;
		}
	}

	if (settings.visibility === Visibility.Private && !target.hasPassword) {
		throw new BadApiArgumentException("visibility", "Private rooms require a password");
	}

	return { autoSkipSegmentCategoriesChanged };
}
