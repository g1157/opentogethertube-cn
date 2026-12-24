import { describe, expect, it } from "vitest";
import { generateClaimSecret, hashClaimSecret, verifyClaimSecret } from "../../room-claim.js";

const URL_SAFE_SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

describe("room claim secrets", () => {
	it("generates distinct high-entropy URL-safe secrets", () => {
		const first = generateClaimSecret();
		const second = generateClaimSecret();
		expect(first).not.toBe(second);
		expect(first).toMatch(URL_SAFE_SECRET_RE);
	});

	it("stores only a SHA-256 hex digest of the secret", () => {
		const secret = generateClaimSecret();
		const hash = hashClaimSecret(secret);
		expect(hash).toMatch(SHA256_HEX_RE);
		expect(hash).not.toContain(secret);
	});

	it("verifies the matching secret and rejects wrong or malformed hashes", () => {
		const secret = generateClaimSecret();
		const hash = hashClaimSecret(secret);
		expect(verifyClaimSecret(secret, hash)).toBe(true);
		expect(verifyClaimSecret(generateClaimSecret(), hash)).toBe(false);
		expect(verifyClaimSecret("", hash)).toBe(false);
		expect(verifyClaimSecret(secret, "not-a-hash")).toBe(false);
		expect(verifyClaimSecret(secret, hashClaimSecret(secret).toUpperCase())).toBe(true);
	});
});
