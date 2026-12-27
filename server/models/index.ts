import fs from "node:fs";
import Sequelize from "sequelize";
import type { Options } from "sequelize";
import { getLogger } from "../logger.js";
import { conf } from "../ott-config.js";
import { createModel as createModelRoom } from "./room.js";
import { createModel as createModelUser } from "./user.js";
import { createModel as createModelCachedVideo } from "./cachedvideo.js";
import { createModel as createModelRoomNote } from "./roomnote.js";
import { createModel as createModelSubtitleUpload } from "./subtitleupload.js";
import { createModel as createModelUserAvatar } from "./useravatar.js";
import { createModel as createModelPushSubscription } from "./pushsubscription.js";
import { createModel as createModelRoomSubscription } from "./roomsubscription.js";
import { createModel as createModelNotification } from "./notification.js";
import { createModel as createModelUserBlock } from "./userblock.js";
import { createModel as createModelReport } from "./report.js";
import { createModel as createModelRoomVisit } from "./roomvisit.js";
import { createModel as createModelCoWatchDaily } from "./cowatchdaily.js";

const log = getLogger("db");

export let sequelize: Sequelize.Sequelize;
export function loadModels() {
	log.info("Database models loading");
	const config = getDbConfig();
	sequelize = buildConnection(config);
	buildModels(sequelize);
}

function getDbConfig(): Options {
	const dbmode = conf.get("db.mode");
	const dburl: string | null = conf.get("db.url");

	if (dbmode === "postgres") {
		if (dburl) {
			return {
				dialect: "postgres",
			};
		} else {
			return {
				dialect: "postgres",
				host: conf.get("db.host"),
				port: conf.get("db.port"),
				database: conf.get("db.name"),
				username: conf.get("db.user"),
				password: conf.get("db.password") ?? undefined,
			};
		}
	} else if (dbmode === "sqlite") {
		const env = conf.get("env");
		const workerId = env === "test" ? process.env.VITEST_POOL_ID : undefined;
		const templateStorage = `db/${env}.sqlite`;
		let storage = templateStorage;
		if (workerId) {
			storage = `db/${env}.worker-${workerId}.sqlite`;
			if (!fs.existsSync(storage) && fs.existsSync(templateStorage)) {
				fs.copyFileSync(templateStorage, storage);
			}
		}
		return {
			dialect: "sqlite",
			database: conf.get("db.name"),
			storage,
		};
	} else {
		throw new Error(`Unknown db mode: ${dbmode}`);
	}
}

const POSTGRES_POOL_OPTIONS: Sequelize.PoolOptions = {
	max: 15,
	min: 2,
	idle: 10_000,
	acquire: 15_000,
};

const POSTGRES_STATEMENT_TIMEOUT_MS = 15_000;

function buildConnection(config: Sequelize.Options): Sequelize.Sequelize {
	const heroku = conf.get("heroku");
	const dbmode = conf.get("db.mode");
	const dburl: string | null = conf.get("db.url");
	const env = conf.get("env");

	config.logging = msg => log.silly(msg);

	if (dburl && heroku) {
		// for heroku
		return new Sequelize.Sequelize(dburl, {
			dialect: "postgres",
			protocol: "postgres",
			pool: POSTGRES_POOL_OPTIONS,
			dialectOptions: {
				ssl: { rejectUnauthorized: false },
				statement_timeout: POSTGRES_STATEMENT_TIMEOUT_MS,
			},
			logging: msg => log.silly(msg),
		});
	} else if (dburl) {
		return new Sequelize.Sequelize(dburl, {
			dialect: "postgres",
			protocol: "postgres",
			pool: POSTGRES_POOL_OPTIONS,
			dialectOptions: {
				statement_timeout: POSTGRES_STATEMENT_TIMEOUT_MS,
			},
			logging: msg => log.silly(msg),
		});
	} else {
		if (!config.database) {
			log.error("No database name specified.");
			throw new Error("No database name specified.");
		}
		log.info(`Using database: ${config.database}`);
		if (dbmode === "sqlite") {
			log.info(`Using storage: ${config.storage}`);
			const sqliteInstance = new Sequelize.Sequelize(config.database, "", "", {
				...config,
				retry: { max: 5 },
			});
			sqliteInstance.addHook("afterConnect", (connection: unknown) => {
				const sqliteConn = connection as {
					run?: (sql: string, cb?: (err: Error | null) => void) => void;
				};
				if (typeof sqliteConn?.run !== "function") {
					return;
				}
				sqliteConn.run("PRAGMA busy_timeout = 5000");
				if (env !== "test") {
					sqliteConn.run("PRAGMA journal_mode = WAL");
					sqliteConn.run("PRAGMA synchronous = NORMAL");
				}
			});
			return sqliteInstance;
		} else {
			if (!config.username) {
				log.error("No username specified.");
				throw new Error("No username specified.");
			}
			return new Sequelize.Sequelize(config.database, config.username, config.password, {
				...config,
				pool: POSTGRES_POOL_OPTIONS,
				dialectOptions: {
					...(config.dialectOptions ?? {}),
					statement_timeout: POSTGRES_STATEMENT_TIMEOUT_MS,
				},
			});
		}
	}
}

export let Room: ReturnType<typeof createModelRoom>;
export let User: ReturnType<typeof createModelUser>;
export let CachedVideo: ReturnType<typeof createModelCachedVideo>;
export let RoomNote: ReturnType<typeof createModelRoomNote>;
export let SubtitleUpload: ReturnType<typeof createModelSubtitleUpload>;
export let UserAvatar: ReturnType<typeof createModelUserAvatar>;
export let PushSubscription: ReturnType<typeof createModelPushSubscription>;
export let RoomSubscription: ReturnType<typeof createModelRoomSubscription>;
export let Notification: ReturnType<typeof createModelNotification>;
export let UserBlock: ReturnType<typeof createModelUserBlock>;
export let Report: ReturnType<typeof createModelReport>;
export let RoomVisit: ReturnType<typeof createModelRoomVisit>;
export let CoWatchDaily: ReturnType<typeof createModelCoWatchDaily>;
function buildModels(sequelize: Sequelize.Sequelize) {
	Room = createModelRoom(sequelize);
	User = createModelUser(sequelize);
	CachedVideo = createModelCachedVideo(sequelize);
	RoomNote = createModelRoomNote(sequelize);
	SubtitleUpload = createModelSubtitleUpload(sequelize);
	UserAvatar = createModelUserAvatar(sequelize);
	PushSubscription = createModelPushSubscription(sequelize);
	RoomSubscription = createModelRoomSubscription(sequelize);
	Notification = createModelNotification(sequelize);
	UserBlock = createModelUserBlock(sequelize);
	Report = createModelReport(sequelize);
	RoomVisit = createModelRoomVisit(sequelize);
	CoWatchDaily = createModelCoWatchDaily(sequelize);

	Room.belongsTo(User, { foreignKey: "ownerId", as: "owner" });
}
