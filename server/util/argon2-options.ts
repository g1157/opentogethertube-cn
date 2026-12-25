import type { HashOptions } from "argon2";
import { conf } from "../ott-config.js";

/**
 * Use fast, low-memory Argon2id parameters during automated tests while keeping
 * argon2's secure defaults in development and production.
 */
export function getArgon2HashOptions(): HashOptions | undefined {
	if (conf.get("env") === "test") {
		return {
			memoryCost: 1024,
			timeCost: 1,
			parallelism: 1,
		};
	}
	return undefined;
}
