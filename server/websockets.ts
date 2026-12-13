import { WebSocketServer } from "ws";
import { getLogger } from "./logger.js";
import { conf } from "./ott-config.js";
import type { IncomingMessage, Server } from "node:http";
import type { Socket } from "node:net";

const log = getLogger("websockets");
export const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
const MAX_WS_CONNECTIONS_PER_IP = 32;
const activeConnectionsByIp = new Map<string, number>();

function clientIpFromUpgrade(req: IncomingMessage): string {
	const trustProxy = conf.get("trust_proxy");
	if (trustProxy > 0) {
		const raw = req.headers["x-forwarded-for"];
		const forwarded = Array.isArray(raw) ? raw.join(",") : raw;
		if (forwarded) {
			const hops = forwarded
				.split(",")
				.map(s => s.trim())
				.filter(Boolean);
			if (hops.length > 0) {
				const idx = Math.max(0, hops.length - trustProxy);
				return hops[idx];
			}
		}
	}
	return req.socket?.remoteAddress || "unknown";
}

function allowedOriginsForHost(host: string | undefined): Set<string> {
	const allowed = new Set<string>();
	if (!host) {
		return allowed;
	}
	let bareHost: string;
	try {
		bareHost = new URL(host.includes("://") ? host : `http://${host}`).host;
	} catch {
		return allowed;
	}
	for (const protocol of ["http:", "https:"]) {
		try {
			allowed.add(new URL(`${protocol}//${bareHost}`).origin);
		} catch {
			// An invalid configured host simply contributes no origin.
		}
	}
	return allowed;
}

/**
 * A browser page may only open the room socket from the same origin it is served from.
 * Non-browser clients (no Origin header) are allowed; the Bearer token remains the actual
 * authentication. Comparing against both Host and the configured hostname covers raw-IP
 * entries and reverse proxies that rewrite Host.
 */
export function isAllowedWebSocketOrigin(
	origin: string | string[] | undefined,
	requestHost: string | undefined,
	configuredHostname: string | undefined,
): boolean {
	if (origin === undefined) {
		return true;
	}
	if (typeof origin !== "string") {
		return false;
	}
	let parsed: URL;
	try {
		parsed = new URL(origin);
	} catch {
		// Includes the literal "null" origin sent by sandboxed documents.
		return false;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return false;
	}
	for (const host of [requestHost, configuredHostname]) {
		if (allowedOriginsForHost(host).has(parsed.origin)) {
			return true;
		}
	}
	return false;
}

/**
 * Set up the websocket server.
 */
export function setup(httpServer: Server) {
	log.debug("setting up websocket upgrader...");
	wss.on("error", e => {
		log.error(`Websocket server error: ${e}`);
	});
	httpServer.on("upgrade", (req, socket, head) => {
		if (!isAllowedWebSocketOrigin(req.headers.origin, req.headers.host, conf.get("hostname"))) {
			log.warn(
				`Rejecting websocket upgrade from origin ${String(req.headers.origin)} (host ${String(
					req.headers.host,
				)})`,
			);
			socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
			socket.destroy();
			return;
		}
		const clientIp = clientIpFromUpgrade(req);
		const currentCount = activeConnectionsByIp.get(clientIp) ?? 0;
		if (conf.get("env") !== "test" && currentCount >= MAX_WS_CONNECTIONS_PER_IP) {
			log.warn(`Rejecting websocket upgrade: IP ${clientIp} reached ${currentCount} sockets`);
			socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
			socket.destroy();
			return;
		}
		activeConnectionsByIp.set(clientIp, currentCount + 1);
		let released = false;
		const releaseConnection = () => {
			if (released) {
				return;
			}
			released = true;
			const next = (activeConnectionsByIp.get(clientIp) ?? 1) - 1;
			if (next <= 0) {
				activeConnectionsByIp.delete(clientIp);
			} else {
				activeConnectionsByIp.set(clientIp, next);
			}
		};
		// Bind release to the underlying TCP socket before handleUpgrade so malformed or
		// aborted upgrades cannot leak IP slots permanently.
		socket.once("close", releaseConnection);
		socket.once("error", releaseConnection);
		try {
			wss.handleUpgrade(req, socket as Socket, head, ws => {
				ws.once("close", releaseConnection);
				wss.emit("connection", ws, req);
			});
		} catch (e) {
			releaseConnection();
			log.warn(`Failed to upgrade websocket from ${clientIp}: ${String(e)}`);
			socket.destroy();
		}
	});
}

export default {
	setup,
	wss,
};
