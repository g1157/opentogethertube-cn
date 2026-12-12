import { createLogger, format, transports } from "winston";
import colors from "ansi-colors";
import { conf } from "./ott-config.js";

interface RoomEventLog {
	roomName?: string;
	parameters?: {
		video?: {
			description?: unknown;
		};
	};
}

const myFormat = format.printf(({ level, message, timestamp, namespace, roomName, roomEvent }) => {
	const ts = String(timestamp ?? "");
	const ns = String(namespace ?? "");
	const lvl = String(level ?? "");
	const msg = String(message ?? "");
	if (roomEvent && typeof roomEvent === "object") {
		const event = roomEvent as RoomEventLog;
		// HACK: video descriptions are long, so remove them to make logs easier to read.
		if (event.parameters?.video) {
			delete event.parameters.video.description;
		}
		return `${ts} ${ns} Room/${event.roomName ?? ""} ${lvl} Room event: ${JSON.stringify(event)}`;
	}
	if (roomName) {
		return `${ts} ${ns} Room/${String(roomName)} ${lvl} ${msg}`;
	}
	return `${ts} ${ns} ${lvl} ${msg}`;
});

const customColorizer = format(info => {
	const ts = String(info.timestamp ?? "");
	const ns = String(info.namespace ?? "");
	const msg = String(info.message ?? "");
	info.timestamp = colors.green(ts);
	info.namespace = colors.blue(ns);
	switch (info.level) {
		case "error":
			info.level = colors.bold.red(info.level);
			info.message = colors.red(msg);
			break;
		case "warn":
			info.level = colors.bold.yellow(info.level);
			info.message = colors.yellow(msg);
			break;
		case "info":
			info.level = colors.bold.white(info.level);
			info.message = colors.white(msg);
			break;
		case "debug":
			info.level = colors.bold.green(info.level);
			info.message = colors.green(msg);
			break;
		default:
			info.level = colors.bold(info.level);
			break;
	}
	return info;
});

const logger = createLogger({
	level: "info",
	format: format.combine(
		format.timestamp({
			format: "YYYY-MM-DD HH:mm:ss",
		}),
		myFormat,
	),
});

if (conf.get("log.file")) {
	logger.add(new transports.File({ filename: conf.get("log.file")! }));
}

if (conf.get("env") !== "production") {
	logger.add(
		new transports.Console({
			format: format.combine(customColorizer(), myFormat),
			silent: conf.get("env") === "test",
		}),
	);
} else {
	logger.add(
		new transports.Console({
			format: format.combine(customColorizer(), myFormat),
		}),
	);
}

export function getLogger(namespace) {
	return logger.child({ namespace });
}
export function setLogLevel(level) {
	logger.level = level;
}
