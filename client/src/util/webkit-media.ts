const IOS_USER_AGENT = /iPhone|iPad|iPod|CriOS|EdgiOS|FxiOS/;
const MAC_WEBKIT = /Macintosh.*AppleWebKit\//;
const SAFARI_USER_AGENT = /Safari\//;
const NON_SAFARI_BRAND = /(Chrome|Chromium|Edg|OPR)/;

/** macOS WKWebView omits the Safari token. Chromium also advertises AppleWebKit. */
export function usesWebKitMedia(
	userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
	return (
		IOS_USER_AGENT.test(userAgent) ||
		((SAFARI_USER_AGENT.test(userAgent) || MAC_WEBKIT.test(userAgent)) &&
			!NON_SAFARI_BRAND.test(userAgent))
	);
}

/**
 * Whether live playbackRate modulation is safe for drift correction on this engine.
 * WebKit's AVFoundation and MSE pipelines stall video presentation (~100–450 ms) and can
 * intermittently rewind the media clock (~450–600 ms) whenever playbackRate changes during
 * playback — even with preservesPitch=false at ±0.5–2%. Disabling live rate bending on
 * WebKit keeps playback steady at the room speed and falls back to threshold seeks instead.
 */
export function rateBendSupported(userAgent?: string): boolean {
	return !usesWebKitMedia(userAgent);
}
