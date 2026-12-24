import { describe, expect, it, vi } from "vitest";
import { createTrustProxyWarningMiddleware } from "../../trust-proxy-warning.js";

function run(
	middleware: ReturnType<typeof createTrustProxyWarningMiddleware>,
	headers: Record<string, string>,
) {
	const next = vi.fn();
	middleware({ headers } as never, {} as never, next);
	return next;
}

describe("trust proxy warning middleware", () => {
	it("does not warn for direct requests without forwarding headers", () => {
		const onWarn = vi.fn();
		const middleware = createTrustProxyWarningMiddleware(0, onWarn);
		const next = run(middleware, {});
		expect(next).toHaveBeenCalledOnce();
		expect(onWarn).not.toHaveBeenCalled();
	});

	it("warns exactly once when forwarding headers arrive with TRUST_PROXY=0", () => {
		const onWarn = vi.fn();
		const middleware = createTrustProxyWarningMiddleware(0, onWarn);
		run(middleware, { "x-forwarded-for": "203.0.113.9" });
		run(middleware, { "x-real-ip": "203.0.113.9" });
		run(middleware, { "x-forwarded-for": "203.0.113.10" });
		expect(onWarn).toHaveBeenCalledOnce();
	});

	it("does not warn when TRUST_PROXY is configured", () => {
		const onWarn = vi.fn();
		const middleware = createTrustProxyWarningMiddleware(1, onWarn);
		run(middleware, { "x-forwarded-for": "203.0.113.9" });
		expect(onWarn).not.toHaveBeenCalled();
	});
});
