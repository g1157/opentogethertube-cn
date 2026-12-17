const EXACT_ALLOWED_HOSTS = new Set([
	"fcm.googleapis.com",
	"android.googleapis.com",
	"push.services.mozilla.com",
]);

const SUFFIX_ALLOWED_HOSTS = [
	"push.services.mozilla.com",
	"push.apple.com",
	"notify.windows.com",
	"wns.windows.com",
	"webpush.opera.com",
];

const IPV4_LITERAL = /^(?:\d{1,3}\.){3}\d{1,3}$/;

function isIpLiteral(hostname: string): boolean {
	return IPV4_LITERAL.test(hostname) || hostname.includes(":") || hostname.startsWith("[");
}

function isAllowedPushHostname(hostname: string): boolean {
	if (EXACT_ALLOWED_HOSTS.has(hostname)) {
		return true;
	}
	return SUFFIX_ALLOWED_HOSTS.some(suffix => hostname.endsWith(`.${suffix}`));
}

/**
 * Strict, DNS-free validation for browser Web Push endpoints. Only well-known push
 * providers are accepted, so a signed-in account cannot turn the server into an SSRF
 * proxy or make it POST arbitrary internal URLs.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
	try {
		const parsed = new URL(endpoint);
		if (parsed.protocol !== "https:") {
			return false;
		}
		if (parsed.username !== "" || parsed.password !== "") {
			return false;
		}
		if (parsed.port !== "" && parsed.port !== "443") {
			return false;
		}
		const hostname = parsed.hostname.toLowerCase();
		if (!hostname || hostname.endsWith(".") || isIpLiteral(hostname)) {
			return false;
		}
		return isAllowedPushHostname(hostname);
	} catch {
		return false;
	}
}
