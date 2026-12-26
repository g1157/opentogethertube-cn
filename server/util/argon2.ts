import { getNativeAddon } from "../native-bridge.js";
import type { Argon2HashOptions } from "./argon2-options.js";

function toBuffer(input: string | Buffer): Buffer {
	return Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8");
}

function requireNativeArgon2() {
	const addon = getNativeAddon();
	if (!addon) {
		throw new Error(
			"Rust native addon (server/native/ott-native.node) is required for Argon2 hashing; run `yarn build:native`.",
		);
	}
	return addon;
}

/** Pure-Rust Argon2id password hasher backed by `ott-native.node` (no C++ `argon2` dependency). */
export const passwordHasher = {
	async hash(input: string | Buffer, options?: Argon2HashOptions): Promise<string> {
		const addon = requireNativeArgon2();
		return await addon.argon2Hash(
			toBuffer(input),
			options?.memoryCost,
			options?.timeCost,
			options?.parallelism,
		);
	},

	async verify(hash: string, input: string | Buffer): Promise<boolean> {
		const addon = requireNativeArgon2();
		return await addon.argon2Verify(hash, toBuffer(input));
	},

	needsRehash(hash: string, options?: Argon2HashOptions): boolean {
		const addon = requireNativeArgon2();
		return addon.argon2NeedsRehash(
			hash,
			options?.memoryCost,
			options?.timeCost,
			options?.parallelism,
		);
	},
};
