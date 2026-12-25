import fs from "node:fs";
import path from "node:path";

const WORKER_DB_PATTERN = /^test\.worker-\d+\.sqlite/;

function cleanWorkerDatabases() {
	if (process.env.DB_MODE === "postgres") {
		return;
	}
	const dbDir = path.resolve(process.cwd(), "db");
	if (!fs.existsSync(dbDir)) {
		return;
	}
	for (const entry of fs.readdirSync(dbDir)) {
		if (WORKER_DB_PATTERN.test(entry)) {
			fs.rmSync(path.join(dbDir, entry), { force: true });
		}
	}
}

export function setup() {
	cleanWorkerDatabases();
}

export function teardown() {
	cleanWorkerDatabases();
}
