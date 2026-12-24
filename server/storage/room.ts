import { Room as DbRoomModel, User as UserModel } from "../models/index.js";
import type { Room as DbRoom, RoomAttributes } from "../models/room.js";
import { Role, Visibility, type RoomOptions } from "ott-common/models/types.js";
import type { RoomListItem } from "ott-common/models/rest-api.js";
import type { Video } from "ott-common/models/video.js";
import { getLogger } from "../logger.js";
import { sanitizePublicVideoSource } from "../public-video-source.js";
import { avatarUrlForUser } from "../avatar.js";
import type { User as UserRow } from "../models/user.js";
import Sequelize from "sequelize";
import type { WhereOptions } from "sequelize";
import permissions from "ott-common/permissions.js";
import type { RoomStatePersistable } from "../room.js";
import _ from "lodash";
import { deleteAllNotes } from "./roomnote.js";
import { deleteSubtitleUploadsForRoom } from "./subtitle.js";
import { deleteRoomSubscriptionsForRoom } from "./notifications.js";
import { deleteRoomVisitsForRoom } from "./community.js";

const log = getLogger("storage/room");

export const ROOM_LIST_DEFAULT_LIMIT = 200;
export const ROOM_LIST_MAX_LIMIT = 200;
const ROOM_LIST_CACHE_TTL = 5000;
const ROOM_LIST_CACHE_MAX_ENTRIES = 128;

export interface RoomListFilter {
	/** Case-insensitive substring matched against name, title and description. */
	q?: string;
	/** Only public rooms that do not require a password. */
	open?: boolean;
}

/** Minimal room projection for link previews; never includes password hashes or raw source URLs. */
export interface RoomShareCardRecord {
	name: string;
	title: string;
	description: string;
	visibility: Visibility;
	hasPassword: boolean;
	currentSource: Video | null;
}

function normalizeRoomListQuery(filter?: RoomListFilter): string {
	return (filter?.q ?? "").trim().toLowerCase();
}

/** Escape LIKE wildcards so user input is always matched literally. */
function escapeRoomListQuery(value: string): string {
	return value.replace(/[!%_]/g, match => `!${match}`);
}

/** Parameterized search condition; the query never enters the SQL string itself. */
function roomListSearchCondition(query: string) {
	return Sequelize.literal(
		"(LOWER(name) LIKE :roomListQuery ESCAPE '!' OR LOWER(title) LIKE :roomListQuery ESCAPE '!' OR LOWER(description) LIKE :roomListQuery ESCAPE '!')",
	);
}

function roomListSearchReplacements(query: string) {
	return { roomListQuery: `%${escapeRoomListQuery(query)}%` };
}

type RoomListCache = {
	generation: number;
	pendingNames: Map<string, Promise<DbRoom[]>>;
	pending: Map<string, Promise<RoomListItem[]>>;
	entries: Map<string, { expiresAt: number; rooms: RoomListItem[] }>;
};
const roomListCaches = new WeakMap<Sequelize.Sequelize, RoomListCache>();

export function normalizeRoomListPagination(limit = ROOM_LIST_DEFAULT_LIMIT, offset = 0) {
	return {
		limit: Number.isFinite(limit)
			? Math.min(ROOM_LIST_MAX_LIMIT, Math.max(1, Math.floor(limit)))
			: ROOM_LIST_DEFAULT_LIMIT,
		offset: Number.isFinite(offset)
			? Math.min(
					Number.MAX_SAFE_INTEGER - ROOM_LIST_MAX_LIMIT,
					Math.max(0, Math.floor(offset)),
				)
			: 0,
	};
}

function getRoomListCache(): RoomListCache {
	const connection = DbRoomModel.sequelize!;
	let cache = roomListCaches.get(connection);
	if (!cache) {
		cache = { generation: 0, pendingNames: new Map(), pending: new Map(), entries: new Map() };
		roomListCaches.set(connection, cache);
		const invalidate = () => {
			cache!.generation++;
			cache!.pending.clear();
			cache!.pendingNames.clear();
			cache!.entries.clear();
		};
		// Invalidate even for writes made outside this storage module (password/visibility changes).
		for (const hook of [
			"afterSave",
			"afterDestroy",
			"afterBulkCreate",
			"afterBulkUpdate",
			"afterBulkDestroy",
		] as const) {
			DbRoomModel.addHook(hook, "invalidateRoomList", invalidate);
		}
	}
	return cache;
}

/** List saved rooms without loading them or making unlisted rooms public. */
function ownerInclude() {
	if (!UserModel) {
		return [];
	}
	return [
		{
			model: UserModel,
			as: "owner",
			attributes: ["id", "username", "avatarVersion"],
			required: false,
		},
	];
}

function ownerSummary(owner: UserRow | null | undefined): RoomListItem["owner"] {
	if (!owner) {
		return null;
	}
	return {
		username: owner.username,
		avatarUrl: avatarUrlForUser(owner),
	};
}

/** Only public permanent names, never the caller's local visit history. */
export async function getOpenRoomNames(limit: number, offset: number, filter?: RoomListFilter) {
	// Only coalesce overlapping queries. Do not retain a visibility decision after the read.
	const pending = getRoomListCache().pendingNames;
	const query = normalizeRoomListQuery(filter);
	const key = `${limit}:${offset}:${filter?.open ? 1 : 0}:${query}`;
	let read = pending.get(key);
	if (!read) {
		const conditions: WhereOptions[] = [{ visibility: Visibility.Public, passwordHash: null }];
		if (query) {
			conditions.push(roomListSearchCondition(query));
		}
		const where: WhereOptions =
			conditions.length === 1 ? conditions[0] : Sequelize.and(...conditions);
		read = DbRoomModel.findAll({
			where,
			...(query ? { replacements: roomListSearchReplacements(query) } : {}),
			attributes: ["name"],
			order: [["id", "ASC"]],
			limit: limit + 1,
			offset,
		});
		pending.set(key, read);
	}
	try {
		const rows = await read;
		return {
			names: rows.slice(0, limit).map(row => row.name),
			nextOffset: rows.length > limit ? offset + limit : null,
		};
	} finally {
		if (pending.get(key) === read) {
			pending.delete(key);
		}
	}
}

export async function getPermanentRoomList(
	includeUnlisted = false,
	limit = ROOM_LIST_DEFAULT_LIMIT,
	offset = 0,
	excludedNames: readonly string[] = [],
	filter?: RoomListFilter,
): Promise<RoomListItem[]> {
	({ limit, offset } = normalizeRoomListPagination(limit, offset));
	const cache = getRoomListCache();
	const query = normalizeRoomListQuery(filter);
	const open = !!filter?.open;
	const key = `${!!includeUnlisted}:${limit}:${offset}:${open ? 1 : 0}:${query}`;
	const now = Date.now();
	// A live-room exclusion set is specific to this request, not a reusable saved page.
	// Searches are not cached so arbitrary queries cannot evict the directory pages.
	const cacheable = excludedNames.length === 0 && query === "";
	const cached = cacheable && cache.entries.get(key);
	if (cached && cached.expiresAt > now) {
		// Callers merge live rooms into this array; never let them mutate the cache.
		return structuredClone(cached.rooms);
	}
	for (const [key, entry] of cache.entries) {
		if (entry.expiresAt <= now) {
			cache.entries.delete(key);
		}
	}
	if (!cacheable) {
		return readRoomPage(includeUnlisted, limit, offset, excludedNames, filter);
	}
	const pending = cache.pending.get(key);
	if (pending) {
		return structuredClone(await pending);
	}
	const generation = cache.generation;
	const read = readRoomPage(includeUnlisted, limit, offset, excludedNames, filter);
	cache.pending.set(key, read);
	try {
		const result = await read;
		if (cache.generation === generation) {
			if (cache.entries.size >= ROOM_LIST_CACHE_MAX_ENTRIES) {
				cache.entries.delete(cache.entries.keys().next().value);
			}
			cache.entries.set(key, { expiresAt: Date.now() + ROOM_LIST_CACHE_TTL, rooms: result });
		}
		return structuredClone(result);
	} finally {
		if (cache.pending.get(key) === read) {
			cache.pending.delete(key);
		}
	}
}

async function readRoomPage(
	includeUnlisted: boolean,
	limit: number,
	offset: number,
	excludedNames: readonly string[],
	filter?: RoomListFilter,
): Promise<RoomListItem[]> {
	const query = normalizeRoomListQuery(filter);
	const dialect = DbRoomModel.sequelize!.getDialect();
	const firstSource =
		dialect === "postgres"
			? Sequelize.literal('"prevQueue"->0')
			: dialect === "sqlite" || dialect === "mysql" || dialect === "mariadb"
				? Sequelize.fn(
						"json_extract",
						Sequelize.col("prevQueue"),
						Sequelize.literal("'$[0]'"),
					)
				: null;
	// Room names are ASCII. Match the API's case-sensitive name ordering even on
	// PostgreSQL/MySQL installations whose default collation ignores case/punctuation.
	const nameOrder =
		dialect === "postgres"
			? Sequelize.literal('"name" COLLATE "C"')
			: dialect === "mysql" || dialect === "mariadb"
				? Sequelize.literal("BINARY `name`")
				: "name";
	const conditions: WhereOptions[] = [];
	if (!includeUnlisted) {
		conditions.push({ visibility: Visibility.Public });
	}
	if (filter?.open) {
		conditions.push({ passwordHash: null });
	}
	if (excludedNames.length > 0) {
		conditions.push(
			Sequelize.where(Sequelize.fn("lower", Sequelize.col("name")), {
				[Sequelize.Op.notIn]: [...excludedNames],
			}),
		);
	}
	if (query) {
		conditions.push(roomListSearchCondition(query));
	}
	const where: WhereOptions =
		conditions.length === 0
			? {}
			: conditions.length === 1
				? conditions[0]
				: Sequelize.and(...conditions);
	const rooms = await DbRoomModel.findAll({
		where,
		...(query ? { replacements: roomListSearchReplacements(query) } : {}),
		attributes: [
			"name",
			"title",
			"description",
			"visibility",
			"queueMode",
			firstSource ? [firstSource, "listCurrentSource"] : "prevQueue",
			"passwordHash",
			"ownerId",
		],
		include: ownerInclude(),
		order: [
			[nameOrder, "ASC"],
			["id", "ASC"],
		],
		limit,
		offset,
	});
	const result = rooms.map(room => {
		const source = firstSource ? room.get("listCurrentSource") : room.prevQueue?.[0];
		const hasPassword = !!room.passwordHash;
		return {
			name: room.name,
			title: room.title,
			description: room.description,
			visibility: room.visibility,
			queueMode: room.queueMode,
			isTemporary: false,
			currentSource: publicListCurrentSource(source, hasPassword),
			users: 0,
			// Only the boolean leaves storage; the hash itself stays in the row.
			hasPassword,
			owner: ownerSummary(room.owner),
		} satisfies RoomListItem;
	});
	return result;
}

function parseListCurrentSource(source: unknown): Video | null {
	// SQLite returns JSON text for an extracted object; PostgreSQL returns an object.
	return (typeof source === "string" ? JSON.parse(source) : source) ?? null;
}

function publicListCurrentSource(source: unknown, hasPassword: boolean): Video | null {
	return hasPassword ? null : sanitizePublicVideoSource(parseListCurrentSource(source));
}

/** Saved room summaries for a fixed set of room names (used by the followed-room list). */
export async function getRoomListByNames(
	names: string[],
	includeUnlisted = true,
): Promise<RoomListItem[]> {
	if (names.length === 0) {
		return [];
	}
	const lowerNames = names.map(name => name.toLowerCase());
	const dialect = DbRoomModel.sequelize!.getDialect();
	const firstSource =
		dialect === "postgres"
			? Sequelize.literal('"prevQueue"->0')
			: dialect === "sqlite" || dialect === "mysql" || dialect === "mariadb"
				? Sequelize.fn(
						"json_extract",
						Sequelize.col("prevQueue"),
						Sequelize.literal("'$[0]'"),
					)
				: null;
	const rooms = await DbRoomModel.findAll({
		where: Sequelize.and(
			Sequelize.where(Sequelize.fn("lower", Sequelize.col("name")), {
				[Sequelize.Op.in]: lowerNames,
			}),
			includeUnlisted ? {} : { visibility: Visibility.Public },
		),
		attributes: [
			"name",
			"title",
			"description",
			"visibility",
			"queueMode",
			firstSource ? [firstSource, "listCurrentSource"] : "prevQueue",
			"passwordHash",
			"ownerId",
		],
		include: ownerInclude(),
		order: [["id", "ASC"]],
	});
	return rooms.map(room => {
		const source = firstSource ? room.get("listCurrentSource") : room.prevQueue?.[0];
		const hasPassword = !!room.passwordHash;
		return {
			name: room.name,
			title: room.title,
			description: room.description,
			visibility: room.visibility,
			queueMode: room.queueMode,
			isTemporary: false,
			// Followed rooms are user-visible lists: never expose credentials or locked sources.
			currentSource: publicListCurrentSource(source, hasPassword),
			users: 0,
			hasPassword,
			owner: ownerSummary(room.owner),
		} satisfies RoomListItem;
	});
}

export async function getRoomOwnerIdsByNames(names: string[]): Promise<Map<string, number | null>> {
	const result = new Map<string, number | null>();
	if (names.length === 0) {
		return result;
	}
	const lowerNames = names.map(name => name.toLowerCase());
	const rooms = await DbRoomModel.findAll({
		where: Sequelize.where(Sequelize.fn("lower", Sequelize.col("name")), {
			[Sequelize.Op.in]: lowerNames,
		}),
		attributes: ["name", "ownerId"],
	});
	for (const room of rooms) {
		result.set(room.name.toLowerCase(), room.ownerId ?? null);
	}
	return result;
}

/** Public permanent rooms owned by a user, for their public profile page. */
export async function getPublicRoomsByOwner(ownerId: number): Promise<RoomListItem[]> {
	const dialect = DbRoomModel.sequelize!.getDialect();
	const firstSource =
		dialect === "postgres"
			? Sequelize.literal('"prevQueue"->0')
			: dialect === "sqlite" || dialect === "mysql" || dialect === "mariadb"
				? Sequelize.fn(
						"json_extract",
						Sequelize.col("prevQueue"),
						Sequelize.literal("'$[0]'"),
					)
				: null;
	const rooms = await DbRoomModel.findAll({
		where: { ownerId, visibility: Visibility.Public },
		attributes: [
			"name",
			"title",
			"description",
			"visibility",
			"queueMode",
			firstSource ? [firstSource, "listCurrentSource"] : "prevQueue",
			"passwordHash",
			"ownerId",
		],
		include: ownerInclude(),
		order: [["id", "ASC"]],
	});
	return rooms.map(room => {
		const source = firstSource ? room.get("listCurrentSource") : room.prevQueue?.[0];
		const hasPassword = !!room.passwordHash;
		return {
			name: room.name,
			title: room.title,
			description: room.description,
			visibility: room.visibility,
			queueMode: room.queueMode,
			isTemporary: false,
			// Public profiles must never expose credentials or locked room sources.
			currentSource: publicListCurrentSource(source, hasPassword),
			users: 0,
			hasPassword,
			owner: ownerSummary(room.owner),
		} satisfies RoomListItem;
	});
}

function buildFindRoomWhere(roomName: string) {
	return Sequelize.and(
		Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("name")),
			Sequelize.fn("lower", roomName),
		),
	);
}

export async function getRoomByName(roomName: string): Promise<RoomOptions | null> {
	try {
		const dbroom = await DbRoomModel.findOne({
			where: buildFindRoomWhere(roomName),
			include: {
				model: UserModel,
				as: "owner",
				// Room state only needs the owner's identity; never pull password
				// material into memory where it can leak into snapshots or logs.
				attributes: { exclude: ["salt", "hash"] },
			},
		});
		if (!dbroom) {
			log.debug(`Room ${roomName} does not exist in db.`);
			return null;
		}
		return dbToRoomArgs(dbroom);
	} catch (err) {
		log.error(`Failed to get room by name: ${err} ${err.stack}`);
	}
	return null;
}

export async function isRoomNameTaken(roomName: string): Promise<boolean> {
	try {
		const room = await DbRoomModel.findOne({
			where: buildFindRoomWhere(roomName),
		});
		return !!room;
	} catch (err) {
		log.error(`${err} ${err.stack}`);
		throw err;
	}
}

/**
 * Create a room in the database, if it doesn't already exist
 * @returns boolean indicating whether the room was saved successfully
 */
export async function saveRoom(room: RoomStatePersistable): Promise<boolean> {
	const options = roomToDb(room);
	// HACK: search for the room to see if it exists
	if (await isRoomNameTaken(room.name)) {
		return false;
	}
	try {
		const room: DbRoom = await DbRoomModel.create(options);
		log.info(`Saved room ${room.name} to db: id ${room.dataValues.id}`);
		return true;
	} catch (err) {
		log.error(`Failed to save room ${room.name} to storage: ${err}`);
		return false;
	}
}

/**
 *Create a room in the database, if it doesn't already exist
 * @returns boolean indicating whether the room was saved successfully
 */
export async function updateRoom(room: Partial<RoomStatePersistable>): Promise<boolean> {
	if (!room.name) {
		throw new Error(`Cannot update room with no name`);
	}
	try {
		const options = roomToDbPartial(room);
		// Sequelize reports zero affected rows for an empty update, even if the room exists.
		if (_.isEmpty(options)) {
			return await isRoomNameTaken(room.name);
		}
		log.debug(`updating room ${room.name} fields: ${Object.keys(options).join(", ")}`);
		const result = await DbRoomModel.update(options, {
			where: buildFindRoomWhere(room.name),
		});
		return result[0] > 0;
	} catch (error) {
		log.error(`Failed to update room ${room.name} in storage: ${error}`);
		return false;
	}
}

export async function deleteRoom(roomName: string): Promise<boolean> {
	try {
		const deleted = await DbRoomModel.destroy({
			where: buildFindRoomWhere(roomName),
		});
		if (deleted === 0) {
			log.debug(`Room ${roomName} not found in db to delete.`);
		} else {
			log.info(`Deleted room ${roomName} from db: ${deleted} row(s)`);
		}
		// Notes, uploaded subtitles, room subscriptions, and room visits are keyed by room
		// name without a foreign key, so clean them up explicitly.
		await deleteAllNotes(roomName);
		await deleteSubtitleUploadsForRoom(roomName);
		await deleteRoomSubscriptionsForRoom(roomName);
		await deleteRoomVisitsForRoom(roomName);
		return deleted > 0;
	} catch (err) {
		log.error(`Failed to delete room ${roomName} from storage: ${err}`);
		throw err;
	}
}

function dbToRoomArgs(db: DbRoom): RoomOptions {
	const room = {
		name: db.name,
		title: db.title,
		description: db.description,
		isTemporary: false,
		visibility: db.visibility,
		queueMode: db.queueMode,
		owner: db.owner,
		grants: new permissions.Grants(db.permissions),
		userRoles: new Map<Role, Set<number>>(),
		autoSkipSegmentCategories: db.autoSkipSegmentCategories,
		prevQueue: db.prevQueue,
		restoreQueueBehavior: db.restoreQueueBehavior,
		enableVoteSkip: db.enableVoteSkip,
		bufferGateMode: db.bufferGateMode,
		danmakuSource: db.danmakuSource,
		passwordHash: db.passwordHash,
		claimSecretHash: db.claimSecretHash ?? null,
		// A row saved before the revision column existed carries null: treat it like the
		// old snapshots (revision 0) so the additions are applied exactly once.
		permissionsRevision: db.permissionsRevision ?? undefined,
	};
	for (let i = Role.TrustedUser; i <= 4; i++) {
		room.userRoles.set(i, new Set(db[`role-${permissions.ROLE_NAMES[i]}`]));
	}
	return room;
}

export async function getRoomShareCardByName(
	roomName: string,
): Promise<RoomShareCardRecord | null> {
	try {
		const room = await DbRoomModel.findOne({
			where: buildFindRoomWhere(roomName),
			attributes: ["name", "title", "description", "visibility", "passwordHash", "prevQueue"],
		});
		if (!room) {
			return null;
		}
		const hasPassword = !!room.passwordHash;
		return {
			name: room.name,
			title: room.title,
			description: room.description,
			visibility: room.visibility,
			hasPassword,
			currentSource: publicListCurrentSource(room.prevQueue?.[0], hasPassword),
		};
	} catch (err) {
		log.error(`Failed to read share card metadata for room ${roomName}: ${err}`);
		throw err;
	}
}

export async function getRoomPasswordHash(roomName: string): Promise<string | null> {
	try {
		const room = await DbRoomModel.findOne({
			where: buildFindRoomWhere(roomName),
			attributes: ["passwordHash"],
		});
		return room?.passwordHash ?? null;
	} catch (err) {
		// Fail closed: a lookup error must not load a locked room as if it had no password.
		// The room simply fails to load until the database answers again.
		log.error(`Failed to read the password hash for room ${roomName}: ${err}`);
		throw err;
	}
}

export async function getRoomClaimSecretHash(roomName: string): Promise<string | null> {
	try {
		const room = await DbRoomModel.findOne({
			where: buildFindRoomWhere(roomName),
			attributes: ["claimSecretHash"],
		});
		return room?.claimSecretHash ?? null;
	} catch (err) {
		log.error(`Failed to read the claim secret hash for room ${roomName}: ${err}`);
		throw err;
	}
}

export async function updateRoomPassword(
	roomName: string,
	passwordHash: string | null,
): Promise<boolean> {
	try {
		const [updated] = await DbRoomModel.update(
			{ passwordHash },
			{ where: buildFindRoomWhere(roomName) },
		);
		return updated > 0;
	} catch (err) {
		log.error(`Failed to update the password for room ${roomName}: ${err}`);
		return false;
	}
}

/**
 * Converts a room into an object that can be stored in the database
 */
export function roomToDb(room: RoomStatePersistable): Omit<RoomAttributes, "id"> {
	const grantsFiltered = _.cloneDeep(room.grants);
	// No need to waste storage space on these
	grantsFiltered.deleteRole(Role.Administrator);
	grantsFiltered.deleteRole(Role.Owner);

	const db: Omit<RoomAttributes, "id"> = {
		name: room.name,
		title: room.title,
		description: room.description,
		visibility: room.visibility,
		queueMode: room.queueMode,
		autoSkipSegmentCategories: room.autoSkipSegmentCategories,
		permissions: grantsFiltered.toJSON(),
		ownerId: null,
		"role-trusted": [],
		"role-mod": [],
		"role-admin": [],
		prevQueue: room.prevQueue,
		restoreQueueBehavior: room.restoreQueueBehavior,
		enableVoteSkip: room.enableVoteSkip,
		bufferGateMode: room.bufferGateMode,
		danmakuSource: room.danmakuSource ?? null,
		passwordHash: room.passwordHash ?? null,
		claimSecretHash: room.claimSecretHash ?? null,
		permissionsRevision: room.permissionsRevision ?? null,
	};
	if (room.owner) {
		db.ownerId = room.owner.id;
	}
	if (room.userRoles) {
		for (let i = Role.TrustedUser; i <= 4; i++) {
			db[`role-${permissions.ROLE_NAMES[i]}`] = Array.from(
				room.userRoles.get(i)?.values() ?? [],
			);
		}
	}
	return db;
}

/**
 * Converts a room into an object that can be stored in the database
 */
export function roomToDbPartial(
	room: Partial<RoomStatePersistable>,
): Partial<Omit<RoomAttributes, "id" | "name">> {
	const db: Partial<Omit<RoomAttributes, "id" | "name">> = _.pickBy(
		{
			title: room.title,
			description: room.description,
			visibility: room.visibility,
			queueMode: room.queueMode,
			autoSkipSegmentCategories: room.autoSkipSegmentCategories,
			restoreQueueBehavior: room.restoreQueueBehavior,
			enableVoteSkip: room.enableVoteSkip,
			bufferGateMode: room.bufferGateMode,
			danmakuSource: room.danmakuSource,
			passwordHash: room.passwordHash,
			claimSecretHash: room.claimSecretHash,
			permissionsRevision: room.permissionsRevision,
		},
		v => v !== undefined,
	);
	// room.prevQueue will become null if its length is 0, so we need to explicitly check for null here
	if (room.prevQueue || room.prevQueue === null) {
		db.prevQueue = room.prevQueue;
	}
	if (room.grants) {
		const grantsFiltered = _.cloneDeep(room.grants);
		// No need to waste storage space on these
		grantsFiltered.deleteRole(Role.Administrator);
		grantsFiltered.deleteRole(Role.Owner);
		db.permissions = grantsFiltered.toJSON();
	}
	if (room.owner) {
		db.ownerId = room.owner.id;
	}
	if (room.userRoles) {
		for (let i = Role.TrustedUser; i <= 4; i++) {
			db[`role-${permissions.ROLE_NAMES[i]}`] = Array.from(
				room.userRoles.get(i)?.values() ?? [],
			);
		}
	}
	return db;
}
