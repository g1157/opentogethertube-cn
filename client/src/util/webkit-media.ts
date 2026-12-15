const IOS_USER_AGENT = /iPhone|iPad|iPod/;
const SAFARI_USER_AGENT = /Safari\//;
const NON_SAFARI_BRAND = /(Chrome|Chromium|CriOS|Edg|EdgiOS|FxiOS|OPR)/;

/** macOS WKWebView omits the Safari token. Chromium also advertises AppleWebKit. */
export function usesWebKitMedia(
	userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
	return (
		IOS_USER_AGENT.test(userAgent) ||
		((SAFARI_USER_AGENT.test(userAgent) || /Macintosh.*AppleWebKit\//.test(userAgent)) &&
			!NON_SAFARI_BRAND.test(userAgent))
	);
}
