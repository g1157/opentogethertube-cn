import { z } from "zod";
import { RoomRequestType as R } from "ott-common/models/messages.js";
import { QueueMode, Visibility } from "ott-common/models/types.js";
import { OttApiRequestRoomCreateSchema } from "ott-common/models/zod-schemas.js";
import { DEFAULT_MAX_QUEUE_IMPORT_LINES, MAX_QUEUE_ITEMS } from "ott-common/constants.js";
import { commandSchema, videoAdd, videoId } from "./commands";
import { resolveMedia, Probe } from "./media";
import { findRoom, idleMilliseconds, listItem, roomStub, type RoomRecord } from "./room-index";
import { checkOrigin, digest, grant, limit, requireSession } from "./session";
import { ApiError, errorResponse, json, readJson, type Env, type GuestSession } from "./types";

export { RoomObject } from "./room-object";
export { MaintenanceObject } from "./maintenance-object";

let maintenanceScheduled = false;

const TRAILING_SLASH = /\/$/;
const ROOM_ROUTE = /^\/api\/room\/([^/]+)(?:\/(queue|vote|undo))?$/;
const ACCOUNT_ROUTE = /^\/api\/(user\/(login|register|logout|recover|account)|auth\/discord)/;

const createSchema = OttApiRequestRoomCreateSchema.extend({
	description: z.string().max(2000).optional(),
	visibility: z.enum([Visibility.Public, Visibility.Unlisted]).optional(),
	queueMode: z.enum([QueueMode.Manual, QueueMode.Vote, QueueMode.Loop]).optional(),
	autoSkipSegmentCategories: z.array(z.never()).optional(),
});

async function createRoom(
	request: Request,
	env: Env,
	session: GuestSession,
	generated: boolean,
): Promise<Response> {
	const body = await readJson(request);
	if (
		body &&
		typeof body === "object" &&
		"password" in body &&
		(body as { password?: unknown }).password !== undefined &&
		(body as { password?: unknown }).password !== null &&
		(body as { password?: unknown }).password !== ""
	) {
		throw new ApiError(400, "Cloudflare 预览版暂不支持房间密码。");
	}
	const options: z.infer<typeof createSchema> = generated
		? {
				...z
					.object({ autoSkipSegmentCategories: z.array(z.never()).optional() })
					.parse(body),
				name: `room-${crypto.randomUUID().slice(0, 12)}`,
				isTemporary: true,
				visibility: Visibility.Unlisted,
			}
		: createSchema.parse(body);
	options.name = options.name.toLowerCase();
	// Validate the normalized spelling too, so reserved names cannot be bypassed with uppercase.
	createSchema.parse(options);
	await limit(env.DB, `create:${session.identity_id}`, 6);
	const instance = crypto.randomUUID();
	try {
		const inserted = await env.DB.prepare(`INSERT INTO rooms
			(name, instance_id, owner_id, title, description, visibility, is_temporary, queue_mode, expires_at, created_at)
			SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM rooms WHERE owner_id = ?) < 20`)
			.bind(
				options.name,
				instance,
				session.identity_id,
				options.title ?? "",
				options.description ?? "",
				options.visibility ?? Visibility.Public,
				options.isTemporary ? 1 : 0,
				options.queueMode ?? QueueMode.Manual,
				options.isTemporary ? Date.now() + idleMilliseconds(env) : null,
				Date.now(),
				session.identity_id,
			)
			.run();
		if (!inserted.meta.changes) {
			throw new ApiError(429, "每个访客身份最多保留 20 个房间，请先删除不再使用的房间。");
		}
	} catch (error) {
		if (
			error instanceof Error &&
			error.message.includes("UNIQUE constraint failed: rooms.name")
		) {
			throw new ApiError(409, "这个房间名称已经被使用。", "RoomAlreadyExistsException");
		}
		throw error;
	}
	try {
		await roomStub(env, instance).initialize(
			{ ...options, visibility: options.visibility ?? Visibility.Public },
			session,
			instance,
		);
	} catch (error) {
		await env.DB.prepare("DELETE FROM rooms WHERE name = ? AND instance_id = ?")
			.bind(options.name, instance)
			.run();
		throw error;
	}
	return json({ success: true, room: options.name }, 201);
}

function rejectedSocket(code: number, reason: string): Response {
	const pair = new WebSocketPair();
	pair[1].accept();
	pair[1].close(code, reason);
	return new Response(null, { status: 101, webSocket: pair[0] });
}

async function roomRequest(
	request: Request,
	env: Env,
	name: string,
	action?: string,
): Promise<Response> {
	const websocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
	let row: RoomRecord;
	try {
		row = await findRoom(env, name);
	} catch (error) {
		if (websocket && error instanceof ApiError && error.status === 404) {
			return rejectedSocket(4002, "Room not found");
		}
		throw error;
	}
	const room = roomStub(env, row.instance_id);
	if (websocket) {
		if (action || request.method !== "GET") {
			throw new ApiError(400, "无效的房间连接地址。");
		}
		const ip = request.headers.get("CF-Connecting-IP") ?? "local-development";
		await limit(env.DB, `connect:${await digest(ip)}`, 60);
		return room.fetch(request);
	}
	const session = await requireSession(request, env);
	if (!action && request.method === "GET") {
		return room.inspect();
	}
	if (!action && request.method === "DELETE") {
		return room.remove(session);
	}
	await limit(env.DB, `room-command:${session.identity_id}`, 120);
	const body = await readJson(request);
	let command: unknown;
	if (!action && request.method === "PATCH") {
		if (body && typeof body === "object" && "claim" in body) {
			throw new ApiError(400, "创建者已自动获得房主身份，无需认领。");
		}
		command = { type: R.ApplySettingsRequest, settings: body };
	} else if (action === "queue" && request.method === "POST") {
		const input = z
			.union([
				z.object({ videos: z.array(videoAdd).min(1).max(10) }),
				z.object({ url: z.string().max(4096) }),
				videoAdd,
			])
			.parse(body);
		command =
			"service" in input
				? { type: R.AddRequest, video: input }
				: { type: R.AddRequest, ...input };
	} else if (action === "queue" && request.method === "DELETE") {
		command = { type: R.RemoveRequest, video: videoId.parse(body) };
	} else if (action === "queue" && request.method === "PATCH") {
		const input = z
			.union([
				videoAdd,
				z.object({ video: videoId, update: videoAdd.omit({ service: true, id: true }) }),
			])
			.parse(body);
		command =
			"video" in input
				? { type: R.UpdateQueueItemRequest, ...input }
				: {
						type: R.UpdateQueueItemRequest,
						video: { service: input.service, id: input.id },
						update: {
							subtitleUrl: input.subtitleUrl,
							startAt: input.startAt,
							endAt: input.endAt,
						},
					};
	} else if (action === "vote" && ["POST", "DELETE"].includes(request.method)) {
		command = {
			type: R.VoteRequest,
			video: videoId.parse(body),
			add: request.method === "POST",
		};
	} else if (action === "undo") {
		throw new ApiError(400, "此预览版暂不支持撤销操作。");
	} else {
		throw new ApiError(404, "接口不存在。");
	}
	return room.command(commandSchema.parse(command), session, new URL(request.url).origin);
}

async function api(request: Request, env: Env): Promise<Response> {
	checkOrigin(request);
	const url = new URL(request.url);
	const path = url.pathname.replace(TRAILING_SLASH, "");
	if (path === "/api/status" && request.method === "GET") {
		await env.DB.prepare("SELECT 1").first();
		return json({
			status: "ok",
			backend: "cloudflare",
			instance: env.OTT_INSTANCE_ID,
			searchEnabled: false,
			maxQueueItems: MAX_QUEUE_ITEMS,
			maxQueueImportLines: DEFAULT_MAX_QUEUE_IMPORT_LINES,
		});
	}
	if (path === "/api/status/version" && request.method === "GET") {
		return json({ revision: env.OTT_CLIENT_REVISION });
	}
	if (path === "/api/auth/grant" && request.method === "GET") {
		return grant(request, env);
	}
	const match = ROOM_ROUTE.exec(path);
	if (match && !["generate", "create", "list"].includes(match[1])) {
		let name: string;
		try {
			name = decodeURIComponent(match[1]);
		} catch {
			throw new ApiError(400, "无效的房间名称。", "RoomNotFoundException");
		}
		return roomRequest(request, env, name, match[2]);
	}
	const session = await requireSession(request, env);
	if (path === "/api/user" && request.method === "GET") {
		return json({ loggedIn: false, username: session.username, discordLinked: false });
	}
	if (path === "/api/user" && request.method === "POST") {
		await limit(env.DB, `rename:${session.identity_id}`, 10);
		const { username } = z
			.object({
				username: z
					.string()
					.trim()
					.min(1)
					.max(48)
					.refine(value =>
						[...value].every(
							char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127,
						),
					),
			})
			.parse(await readJson(request));
		await env.DB.prepare("UPDATE sessions SET username = ? WHERE token_hash = ?")
			.bind(username, session.token_hash)
			.run();
		return json({ success: true });
	}
	if (
		(path === "/api/room/list" || path === "/api/user/owned-rooms") &&
		request.method === "GET"
	) {
		const owned = path === "/api/user/owned-rooms";
		const params = url.searchParams;
		const limit = z.coerce
			.number()
			.int()
			.min(1)
			.max(200)
			.parse(params.get("limit") ?? 200);
		const offset = z.coerce
			.number()
			.int()
			.nonnegative()
			.parse(params.get("offset") ?? 0);
		if (!owned && params.get("view") === "open-names") {
			const page = await env.DB.prepare(
				"SELECT name FROM rooms WHERE visibility = ? AND is_temporary = 0 AND (expires_at IS NULL OR expires_at > ?) ORDER BY name ASC LIMIT ? OFFSET ?",
			)
				.bind(Visibility.Public, Date.now(), limit + 1, offset)
				.all<{ name: string }>();
			return json({
				names: page.results.slice(0, limit).map(r => r.name),
				nextOffset: page.results.length > limit ? offset + limit : null,
			});
		}
		const paged = owned && params.has("after");
		const start = paged
			? z.coerce.number().int().nonnegative().parse(params.get("after"))
			: offset;
		const count = paged ? 24 : limit;
		const rows =
			await env.DB.prepare(`SELECT * FROM rooms WHERE ${owned ? "owner_id = ?" : "visibility = ?"}
			AND (expires_at IS NULL OR expires_at > ?) ORDER BY ${paged ? "name ASC" : "user_count DESC, name ASC"} LIMIT ? OFFSET ?`)
				.bind(
					owned ? session.identity_id : Visibility.Public,
					Date.now(),
					paged ? count + 1 : count,
					start,
				)
				.all<RoomRecord>();
		if (paged) {
			return json({
				success: true,
				data: rows.results.slice(0, count).map(listItem),
				nextCursor: rows.results.length > count ? start + count : null,
			});
		}
		const list = rows.results.map(listItem);
		return json(owned ? { success: true, data: list } : list);
	}
	if (["/api/room/generate", "/api/room/create"].includes(path) && request.method === "POST") {
		return createRoom(request, env, session, path.endsWith("generate"));
	}
	if (path === "/api/data/previewAdd" && request.method === "GET") {
		await limit(env.DB, `media:${session.identity_id}`, 20);
		const input = z.string().min(1).max(4096).parse(url.searchParams.get("input"));
		return json({
			success: true,
			result: [await resolveMedia(env, input.trim(), new Probe(url.origin))],
		});
	}
	if (ACCOUNT_ROUTE.test(path)) {
		throw new ApiError(
			501,
			"此预览版使用当前浏览器的访客身份，暂不支持账号登录。",
			"FeatureDisabledException",
		);
	}
	throw new ApiError(404, "接口不存在。");
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		if (!maintenanceScheduled && env.MAINTENANCE) {
			try {
				// Never cache an I/O Promise across requests: workerd rejects reusing another
				// request's IoContext in ctx.waitUntil() with error 1101.
				const scheduleTask = env.MAINTENANCE.get(env.MAINTENANCE.idFromName("maintenance"))
					.ensureScheduled()
					.then(() => {
						maintenanceScheduled = true;
					})
					.catch(error => {
						console.error(
							"edge cleanup scheduling failed",
							error instanceof Error ? error.name : "Unknown",
						);
					});
				ctx.waitUntil(scheduleTask);
			} catch (error) {
				console.error(
					"edge cleanup scheduling threw",
					error instanceof Error ? error.name : "Unknown",
				);
			}
		}
		try {
			if (new URL(request.url).pathname.startsWith("/api/")) {
				return await api(request, env);
			}
			return await env.ASSETS.fetch(request);
		} catch (error) {
			return errorResponse(error);
		}
	},
} satisfies ExportedHandler<Env>;
