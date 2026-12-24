import { Room, type RoomState, type RoomStateFromRedis } from "./room.js";
import dayjs from "dayjs";
import type { Role, RoomOptions, Visibility } from "ott-common/models/types.js";
import { Mutex, Semaphore } from "@divine/synchronization";
import _ from "lodash";
import { getLogger } from "./logger.js";
import { redisClient } from "./redisclient.js";
import storage from "./storage.js";
import {
	getTemporaryRoomPasswordHash,
	temporaryPasswordKey,
	setRoomPassword,
} from "./room-password.js";
import {
	RoomAlreadyLoadedException,
	RoomNameTakenException,
	RoomNotFoundException,
} from "./exceptions.js";
import type { ServerMessage } from "ott-common/models/messages.js";
import { Counter, Gauge, Histogram } from "prom-client";
import { counterRoomCreated, counterRoomMultiViewerSeconds } from "./metrics.js";
import { recordCoWatchTick } from "./co-watch-metrics.js";
import { EventEmitter } from "node:events";
import { type Result, ok, err } from "ott-common/result.js";
import { Grants } from "ott-common/permissions.js";
import type { ClientManagerCommand } from "./clientmanager.js";
import { UnloadReason } from "./generated.js";

export const log = getLogger("roommanager");
export const rooms: Room[] = [];
/** Canonical lowercase-keyed registry preventing duplicate room loads by name. */
const roomsByKey = new Map<string, Room>();
const LOAD_EPOCH_KEY = "roommanager:load_epoch";
const roomOperations = new Map<string, { lock: Mutex; users: number }>();

function roomKey(name: string): string {
	return name.toLowerCase();
}

function findLoadedRoom(name: string): Room | undefined {
	const key = roomKey(name);
	const indexed = roomsByKey.get(key);
	if (indexed) {
		return indexed;
	}
	// Fallback for tests that push directly into the exported `rooms` array.
	return rooms.find(room => roomKey(room.name) === key);
}

function isRoomLoaded(room: Room): boolean {
	return roomsByKey.get(roomKey(room.name)) === room || rooms.includes(room);
}

/** Read-only lookup for link previews; never loads a room from Redis or the database. */
export function getLoadedRoom(roomName: string): Room | undefined {
	const key = roomKey(roomName);
	const indexed = roomsByKey.get(key);
	if (indexed) {
		return indexed;
	}
	// Tests and callers may replace the default export's `rooms` property directly.
	const list = roommanager.rooms;
	return (Array.isArray(list) ? list : rooms).find(room => roomKey(room.name) === key);
}

/** Serialize admission by canonical name without retaining locks for arbitrary room names. */
async function withRoomOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
	const key = name.toLowerCase();
	let entry = roomOperations.get(key);
	if (!entry) {
		entry = { lock: new Mutex(), users: 0 };
		roomOperations.set(key, entry);
	}
	entry.users++;
	try {
		return await entry.lock.protect(operation);
	} finally {
		if (--entry.users === 0) {
			roomOperations.delete(key);
		}
	}
}

export type RoomManagerEvents = "publish" | "load" | "unload" | "command";
export type RoomManagerEventHandlers<E> = E extends "publish"
	? (roomName: string, message: ServerMessage) => void
	: E extends "load"
		? (roomName: string) => void
		: E extends "unload"
			? (roomName: string, reason: UnloadReason) => void
			: E extends "command"
				? (roomName: string, command: ClientManagerCommand) => void
				: never;
const bus = new EventEmitter();
const roomOutput = { publish, command };

async function addRoom(room: Room) {
	const key = roomKey(room.name);
	if (findLoadedRoom(room.name)) {
		room.cancelPendingPersistence();
		throw new RoomAlreadyLoadedException(room.name);
	}
	try {
		const epoch = await redisClient.incr(LOAD_EPOCH_KEY);
		room.loadEpoch = epoch;
		if (epoch >= 2147483640) {
			// ensure we don't overflow the integer
			await redisClient.set(LOAD_EPOCH_KEY, 0);
		}
	} catch (error) {
		room.cancelPendingPersistence();
		throw error;
	}
	roomsByKey.set(key, room);
	rooms.push(room);
	bus.emit("load", room.name);
}

const MAX_CONCURRENT_ROOM_UPDATES = 8;
const roomUpdateSlots = new Semaphore(MAX_CONCURRENT_ROOM_UPDATES);
const roomUpdates = new Map<Room, Promise<void>>();
const roomCheckpoints = new Map<Room, Promise<void>>();
let updaterInterval: ReturnType<typeof setInterval> | null = null;

export async function start() {
	if (updaterInterval) {
		return;
	}
	log.info("Starting room manager");
	updaterInterval = setInterval(runUpdate, 1000);
}

/** Schedule one task per room without keeping a blocked global sweep alive. */
function runUpdate(): void {
	for (const room of [...rooms]) {
		if (roomUpdates.has(room)) {
			counterUpdateSkipped.inc();
			continue;
		}
		void scheduleRoomUpdate(room);
	}
}

export async function shutdown() {
	log.info("Shutting down room manager");
	if (updaterInterval) {
		clearInterval(updaterInterval);
		updaterInterval = null;
	}
	await Promise.all(
		rooms.map(room => unloadRoom(room.name, UnloadReason.Shutdown, { preserveRedis: true })),
	);
}

export function redisStateToState(state: RoomStateFromRedis): RoomState {
	const userRoles = new Map<Role, Set<number>>();
	for (const [role, userIds] of state.userRoles) {
		userRoles.set(role, new Set(userIds));
	}
	const grants = new Grants(state.grants);
	return {
		...state,
		grants,
		userRoles,
	};
}

export async function update(): Promise<void> {
	// Explicit callers can await both the in-memory tick and its checkpoint. Periodic ticks
	// schedule the two independently so slow persistence never stops playback state checks.
	await Promise.all(
		[...rooms].map(async room => {
			await scheduleRoomUpdate(room);
			await scheduleRoomCheckpoint(room);
		}),
	);
}

function scheduleRoomUpdate(room: Room): Promise<void> {
	const pending = roomUpdates.get(room);
	if (pending) {
		return pending;
	}
	// One in-memory tick per room. Its checkpoint is scheduled only after the tick finishes,
	// so a checkpoint can never read a half-applied state, but a slow checkpoint does not
	// keep the next tick from running.
	const task = (async () => {
		const endTimer = histUpdateDuration.startTimer();
		try {
			if (!isRoomLoaded(room)) {
				return;
			}
			await room.update();
			if (isRoomLoaded(room)) {
				if (room.isPlaying && room.realusers.length >= 2) {
					counterRoomMultiViewerSeconds.inc();
					recordCoWatchTick(room);
				}
				void scheduleRoomCheckpoint(room);
			}
		} catch (e) {
			log.error(`Error updating room ${room.name}: ${e}`);
		} finally {
			endTimer();
			roomUpdates.delete(room);
		}
	})();
	roomUpdates.set(room, task);
	return task;
}

function scheduleRoomCheckpoint(room: Room): Promise<void> {
	const pending = roomCheckpoints.get(room);
	if (pending) {
		return pending;
	}
	// Checkpoints are the slow DB/Redis part; cap them independently of the tick above.
	const task = (async () => {
		try {
			await roomUpdateSlots.protect(async () => {
				if (!isRoomLoaded(room)) {
					return;
				}
				await room.sync();
			});
		} catch (e) {
			log.error(`Error checkpointing room ${room.name}: ${e}`);
		} finally {
			roomCheckpoints.delete(room);
		}
		if (isRoomLoaded(room) && room.isStale && room.realusers.length === 0) {
			try {
				// Unload by object identity, never a replacement room with the same name.
				await unloadRoom(room, UnloadReason.Keepalive);
			} catch (e) {
				log.error(`Error unloading room ${room.name}: ${e}`);
			}
		}
	})();
	roomCheckpoints.set(room, task);
	return task;
}

export async function createRoom(
	options: Partial<RoomOptions> & { name: string; password?: string },
): Promise<void> {
	await withRoomOperation(options.name, () => createRoomUnlocked(options));
}

function roomRedisKey(name: string): string {
	return `room:${name.toLowerCase()}`;
}

function roomSyncRedisKey(name: string): string {
	return `room-sync:${name.toLowerCase()}`;
}

async function deleteRoomRedisKeys(name: string): Promise<void> {
	const keys = new Set([roomRedisKey(name), roomSyncRedisKey(name)]);
	if (name !== name.toLowerCase()) {
		keys.add(`room:${name}`);
		keys.add(`room-sync:${name}`);
	}
	for (const key of keys) {
		await redisClient.del(key);
	}
}

async function createRoomUnlocked(
	options: Partial<RoomOptions> & { name: string; password?: string },
): Promise<void> {
	if (findLoadedRoom(options.name)) {
		log.warn("can't create room, already loaded");
		throw new RoomNameTakenException(options.name);
	}
	if (
		(await redisClient.exists(roomRedisKey(options.name))) ||
		(options.name !== options.name.toLowerCase() &&
			(await redisClient.exists(`room:${options.name}`)))
	) {
		log.warn("can't create room, already in redis");
		throw new RoomNameTakenException(options.name);
	}
	if (await storage.isRoomNameTaken(options.name)) {
		log.warn("can't create room, already exists in database");
		throw new RoomNameTakenException(options.name);
	}
	const room = new Room(options, roomOutput);
	if (!room.isTemporary) {
		let saved = false;
		try {
			saved = await storage.saveRoom(room);
		} catch (error) {
			room.cancelPendingPersistence();
			throw error;
		}
		if (!saved) {
			room.cancelPendingPersistence();
			// A permanent room without a database row would retry its checkpoint
			// forever; fail the create instead of admitting a doomed room.
			throw new Error(`Failed to save room ${options.name} to storage`);
		}
	}
	try {
		if (options.password) {
			await setRoomPassword(room, options.password);
		}
		await room.update();
		await room.sync();
		await addRoom(room);
	} catch (error) {
		// The row (and possibly the password hash) is already written. Leaving it behind
		// makes the next create of the same name fail with "taken" while no room was ever
		// admitted, so remove exactly what this attempt wrote before reporting the failure.
		await rollbackRoomCreation(room);
		throw error;
	}
	counterRoomCreated.inc({ kind: room.isTemporary ? "temporary" : "permanent" });
	log.info(`Room created: ${room.name}`);
}

async function rollbackRoomCreation(room: Room): Promise<void> {
	try {
		await room.onBeforeUnload();
	} catch (error) {
		log.warn(`Failed to settle a rejected room ${room.name}: ${String(error)}`);
	} finally {
		room.cancelPendingPersistence();
	}
	try {
		await deleteRoomRedisKeys(room.name);
		if (room.isTemporary) {
			await redisClient.del(temporaryPasswordKey(room.name));
			try {
				await storage.deleteSubtitleUploadsForRoom(room.name);
			} catch (error) {
				log.warn(`Failed to delete subtitle uploads for ${room.name}: ${String(error)}`);
			}
		}
	} catch (error) {
		log.warn(`Failed to clear Redis state for a rejected room ${room.name}: ${String(error)}`);
	}
	if (!room.isTemporary) {
		try {
			await storage.deleteRoom(room.name);
		} catch (error) {
			log.error(`Failed to remove the row of a rejected room ${room.name}: ${String(error)}`);
		}
	}
}

/**
 * Get a room by name, or load it from storage if it's not loaded.
 * @param roomName
 * @param options
 * @param options.mustAlreadyBeLoaded If true, will throw if the room is not already loaded in the current Monolith.
 * @returns
 */
export async function getRoom(
	roomName: string,
	options: { mustAlreadyBeLoaded?: boolean } = {},
): Promise<Result<Room, RoomNotFoundException | RoomAlreadyLoadedException>> {
	return withRoomOperation(roomName, () => getRoomUnlocked(roomName, options));
}

async function getRoomUnlocked(
	roomName: string,
	options: { mustAlreadyBeLoaded?: boolean },
): Promise<Result<Room, RoomNotFoundException | RoomAlreadyLoadedException>> {
	_.defaults(options, {
		mustAlreadyBeLoaded: false,
	});
	const loaded = findLoadedRoom(roomName);
	if (loaded) {
		log.debug("found room in room manager");
		return ok(loaded);
	}

	if (options.mustAlreadyBeLoaded) {
		return err(new RoomNotFoundException(roomName));
	}

	let fixedState: ReturnType<typeof redisStateToState> | null = null;
	let snapshotRequiredPassword = false;
	let redisKey = roomRedisKey(roomName);
	let redisState = await redisClient.get(redisKey);
	if (!redisState && roomName !== roomName.toLowerCase()) {
		const legacyKey = `room:${roomName}`;
		redisState = await redisClient.get(legacyKey);
		if (redisState) {
			redisKey = legacyKey;
		}
	}
	if (redisState) {
		log.debug("found room in redis");
		try {
			const state = JSON.parse(redisState) as RoomStateFromRedis;
			snapshotRequiredPassword = Boolean(state.hasPassword);
			fixedState = redisStateToState(state);
			if (!fixedState.isTemporary) {
				fixedState.isPlaying = false;
			}
		} catch (e) {
			// A corrupt snapshot must not wedge every load; drop it and fall back to the DB.
			log.error(`Failed to parse redis state for room ${roomName}, discarding it: ${e}`);
			await redisClient.del(redisKey);
		}
	}
	if (fixedState) {
		// The snapshot never carries password material, so the hash is read back separately:
		// permanent rooms from Postgres, temporary rooms from their own Redis key. Skipping
		// this for temporary rooms reopened a private room unlocked after every restart.
		fixedState.passwordHash = fixedState.isTemporary
			? await getTemporaryRoomPasswordHash(fixedState.name)
			: await storage.getRoomPasswordHash(fixedState.name);
		if (snapshotRequiredPassword && !fixedState.passwordHash) {
			// Fail closed: never reopen a password-protected room as unlocked if its hash key expired or vanished.
			log.error(
				`Refusing to load room ${fixedState.name}: snapshot requires password but hash is missing`,
			);
			return err(new RoomNotFoundException(roomName));
		}
		const room = new Room(fixedState, roomOutput);
		if (room.isTemporary && room.isPlaying) {
			// A temporary room comes back playing, but nobody watched while the process was
			// down: resume from the snapshot position instead of advancing by the downtime.
			room.reanchorRestoredPlayback();
		}
		await addRoom(room);
		return ok(room);
	}

	const opts = await storage.getRoomByName(roomName);
	if (!opts) {
		log.debug("room not found in room manager, nor redis, nor database");
		return err(new RoomNotFoundException(roomName));
	}
	const room = new Room(opts, roomOutput);
	// No snapshot survived, so the room comes back paused with its queue loaded: only Redis
	// remembers whether the room was playing, and entering the room must not start it.
	room.restoreFromStorage();
	await addRoom(room);
	return ok(room);
}

export async function unloadRoom(
	room: string | Room,
	reason: UnloadReason,
	options: Partial<{ preserveRedis: boolean }> = {},
): Promise<void> {
	await withRoomOperation(typeof room === "string" ? room : room.name, () =>
		unloadRoomUnlocked(room, reason, options),
	);
}

async function unloadRoomUnlocked(
	room: string | Room,
	reason: UnloadReason,
	options: Partial<{ preserveRedis: boolean }>,
): Promise<void> {
	const opts = _.defaults(options, {
		preserveRedis: reason === UnloadReason.Commanded,
	});

	if (typeof room === "string") {
		const found = findLoadedRoom(room);
		if (!found) {
			throw new RoomNotFoundException(room);
		}
		room = found;
	}
	const roomName = room.name;
	if (reason === UnloadReason.Keepalive && room.realusers.length > 0) {
		log.warn(
			`Refusing keepalive unload of active room ${roomName} with ${room.realusers.length} users`,
		);
		room._keepAlivePing = dayjs();
		return;
	}
	log.info(`Unloading room: ${roomName}`);
	if (reason !== UnloadReason.Commanded) {
		await room.onBeforeUnload();
	} else {
		room.dispose();
	}
	if (reason === UnloadReason.Keepalive && room.realusers.length > 0) {
		log.warn(
			`Refusing keepalive unload of active room ${roomName} after flush (${room.realusers.length} users joined)`,
		);
		room._keepAlivePing = dayjs();
		return;
	}
	// Re-resolve by identity: the awaits above may have shifted the array, and a
	// Room object argument never produced a valid index here at all.
	const key = roomKey(roomName);
	const inIndex = roomsByKey.get(key) === room;
	const idx = rooms.indexOf(room);
	if (!inIndex && idx < 0) {
		throw new RoomNotFoundException(roomName);
	}
	if (inIndex) {
		roomsByKey.delete(key);
	}
	if (idx >= 0) {
		rooms.splice(idx, 1);
	}
	if (!opts.preserveRedis) {
		await deleteRoomRedisKeys(room.name);
		if (room.isTemporary) {
			await redisClient.del(temporaryPasswordKey(room.name));
			try {
				await storage.deleteSubtitleUploadsForRoom(room.name);
			} catch (error) {
				log.warn(`Failed to delete subtitle uploads for ${room.name}: ${String(error)}`);
			}
		}
	}
	bus.emit("unload", room.name, reason);
}

/**
 * Clear all rooms off of this node.
 * Does not "unload" rooms. Intended to only be used in tests.
 */
export function clearRooms(): void {
	roomsByKey.clear();
	rooms.length = 0;
}

/** Unload all rooms off of this node. Intended to only be used in tests. */
export async function unloadAllRooms(): Promise<void> {
	const names = rooms.map(r => r.name);
	await Promise.all(names.map(name => unloadRoom(name, UnloadReason.Admin)));
}

export function publish(roomName: string, msg: ServerMessage) {
	bus.emit("publish", roomName, msg);
}

export function command(roomName: string, cmd: ClientManagerCommand) {
	bus.emit("command", roomName, cmd);
}

export function on<E extends RoomManagerEvents>(event: E, listener: RoomManagerEventHandlers<E>) {
	bus.on(event, listener);
	return () => bus.off(event, listener);
}

/** In-memory room tick duration; checkpoint wait and persistence are not included. */
const histUpdateDuration = new Histogram({
	name: "ott_room_manager_update_duration_seconds",
	help: "How long one room's in-memory update takes, excluding checkpoint wait",
	buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
});

const counterUpdateSkipped = new Counter({
	name: "ott_room_manager_update_skipped_total",
	help: "Periodic updates skipped for rooms with work already pending",
});

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const gaugeRoomCount = new Gauge({
	name: "ott_room_count",
	help: "The number of loaded rooms.",
	labelNames: ["roomType", "visibility"],
	collect() {
		const counts: Record<"temporary" | "permanent", Record<Visibility, number>> = {
			temporary: {
				public: 0,
				unlisted: 0,
				private: 0,
			},
			permanent: {
				public: 0,
				unlisted: 0,
				private: 0,
			},
		};
		for (const room of rooms) {
			counts[room.isTemporary ? "temporary" : "permanent"][room.visibility] += 1;
		}
		for (const roomType of Object.keys(counts)) {
			for (const visibility of Object.keys(counts[roomType])) {
				const value = counts[roomType][visibility];
				this.set({ roomType, visibility }, value);
			}
		}
	},
});

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const gaugeUsersInRooms = new Gauge({
	name: "ott_users_in_rooms",
	help: "The number of users that the room manager thinks are in rooms.",
	collect() {
		let count = 0;
		for (const room of rooms) {
			count += room.users.length;
		}
		this.set(count);
	},
});

const roommanager = {
	rooms,
	log,
	start,
	shutdown,

	createRoom,
	getRoom,
	unloadRoom,
	clearRooms,
	unloadAllRooms,
	publish,
	command,
	on,
};

export default roommanager;
