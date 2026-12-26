import { conf } from "../ott-config.js";

export interface Argon2HashOptions {
	memoryCost?: number;
	timeCost?: number;
	parallelism?: number;
}

/**
 * Use fast, low-memory Argon2id parameters during automated tests while keeping
 * secure defaults (64 MiB, 3 iterations, 4 lanes) in development and production.
 */
export function getArgon2HashOptions(): Argon2HashOptions | undefined {
	if (conf.get("env") === "test") {
		return {
			memoryCost: 1024,
			timeCost: 1,
			parallelism: 1,
		};
	}
	return undefined;
}
