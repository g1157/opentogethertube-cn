import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const CLAIM_SECRET_HASH_PATTERN = /^[a-f0-9]{64}$/i;

/** Generate a one-time claim secret shown to the room creator once. */
export function generateClaimSecret(): string {
	return randomBytes(32).toString("base64url");
}

/** Hash a claim secret for storage; the plaintext is never persisted or logged. */
export function hashClaimSecret(secret: string): string {
	return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Constant-time verification of a presented claim secret against its stored hash. */
export function verifyClaimSecret(secret: string, expectedHash: string): boolean {
	if (!secret || !CLAIM_SECRET_HASH_PATTERN.test(expectedHash)) {
		return false;
	}
	const actual = Buffer.from(hashClaimSecret(secret), "hex");
	const expected = Buffer.from(expectedHash, "hex");
	if (actual.length !== expected.length) {
		return false;
	}
	return timingSafeEqual(actual, expected);
}
