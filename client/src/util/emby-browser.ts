import {
	mdiAlertOutline,
	mdiCheckCircleOutline,
	mdiCloseCircleOutline,
	mdiHelpCircleOutline,
	mdiLinkVariant,
	mdiSwapHorizontal,
} from "@mdi/js";
import type { ComposerTranslation } from "vue-i18n";
import {
	EmbyError,
	type EmbyMediaSummary,
	type EmbyPlayabilityStatus,
	type EmbySubtitleTrack,
} from "@/util/emby";
import { TranscoderError } from "@/util/transcoder";

export const SERVER_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
export const TRAILING_SLASHES = /\/+$/;
const WEB_UI_PATH = /\/web(?:\/index\.html)?$/;
const INDEX_HTML_PATH = /\/index\.html$/;

/** Split the stored or pasted server address into the fields the form shows. */
export function splitEmbyServerInput(raw: string): {
	scheme: "http" | "https";
	host: string;
	port: string;
	path: string;
} {
	const trimmed = raw.trim();
	if (trimmed === "") {
		return { scheme: "https", host: "", port: "", path: "" };
	}
	// Users leave the scheme off as often as not; https is the safer guess for a remote
	// host, and the local-network case is the one that needs an explicit http:// anyway.
	const withScheme = SERVER_SCHEME_PATTERN.test(trimmed) ? trimmed : `https://${trimmed}`;
	try {
		const url = new URL(withScheme);
		const path = url.pathname
			.replace(TRAILING_SLASHES, "")
			.replace(WEB_UI_PATH, "")
			.replace(INDEX_HTML_PATH, "");
		return {
			scheme: url.protocol === "http:" ? "http" : "https",
			host: url.hostname,
			port: url.port,
			path,
		};
	} catch {
		return { scheme: "https", host: trimmed, port: "", path: "" };
	}
}

export function describeEmbyError(value: unknown, t: ComposerTranslation): string {
	if (value instanceof TranscoderError) {
		switch (value.kind) {
			case "invalid":
				return t("emby-browser.errors.transcoder-invalid");
			case "unauthorized":
				return t("emby-browser.errors.transcoder-unauthorized");
			case "timeout":
				return t("emby-browser.errors.transcoder-timeout");
			case "network":
				return t("emby-browser.errors.transcoder-network");
			case "http":
				return t("emby-browser.errors.transcoder-http", { message: value.message });
		}
	}
	if (value instanceof EmbyError) {
		switch (value.kind) {
			case "invalid":
				return t("emby-browser.errors.invalid-server");
			case "unauthorized":
				return t("emby-browser.errors.unauthorized");
			case "timeout":
				return t("emby-browser.errors.timeout");
			case "network":
				return t("emby-browser.errors.network");
			case "http":
				return value.status === 403
					? t("emby-browser.errors.forbidden")
					: t("emby-browser.errors.http", { status: value.status ?? "?" });
			case "unsupported":
				return t("emby-browser.errors.unsupported");
		}
	}
	return t("emby-browser.errors.unknown");
}

export function formatEmbySpecs(
	summary: EmbyMediaSummary | undefined,
	t: ComposerTranslation,
): string {
	if (!summary) {
		return "";
	}
	const estimated = summary.estimated ? ` · ${t("emby-browser.playability-estimated")}` : "";
	return `${summary.label}${estimated}`;
}

export function embyPlayabilityLabel(
	status: EmbyPlayabilityStatus,
	t: ComposerTranslation,
): string {
	switch (status) {
		case "direct":
			return t("emby-browser.playability-direct");
		case "direct-limited":
			return t("emby-browser.playability-direct-limited");
		case "direct-unverified":
			return t("emby-browser.playability-direct-unverified");
		case "transcode":
			return t("emby-browser.playability-transcode");
		case "unknown":
			return t("emby-browser.playability-unknown");
		default:
			return t("emby-browser.playability-unsupported");
	}
}

export function embyPlayabilityColor(status: EmbyPlayabilityStatus): string {
	switch (status) {
		case "direct":
			return "success";
		case "direct-limited":
		case "transcode":
			return "warning";
		case "unknown":
		case "direct-unverified":
			return "secondary";
		default:
			return "error";
	}
}

/**
 * "Unverified" gets a neutral grey chip instead of a theme colour: in the teal palette
 * `secondary` is #ffd166, all but identical to the amber `warning` used for transcoding,
 * which made the two states indistinguishable. Neutral grey also reads as "unknown" in
 * every palette, unlike role colours that are swapped around between themes.
 * The grey itself lives in `.emby-badge-unknown` / `.emby-chip-unknown` below: scoped
 * classes outrank Vuetify's `bg-*` helpers, which an inline style would not survive.
 */
export function embyPlayabilityIcon(status: EmbyPlayabilityStatus): string {
	switch (status) {
		case "direct":
			return mdiCheckCircleOutline;
		case "direct-limited":
			return mdiAlertOutline;
		case "direct-unverified":
			return mdiLinkVariant;
		case "transcode":
			return mdiSwapHorizontal;
		case "unknown":
			return mdiHelpCircleOutline;
		default:
			return mdiCloseCircleOutline;
	}
}

export function embyPlayabilityHint(summary: EmbyMediaSummary, t: ComposerTranslation): string {
	if (summary.status === "direct") {
		return t("emby-browser.playability-direct-hint");
	}
	if (summary.status === "direct-limited") {
		return t("emby-browser.playability-direct-limited-hint");
	}
	if (summary.status === "direct-unverified") {
		return t("emby-browser.playability-direct-unverified-hint");
	}
	if (summary.status === "transcode") {
		return t(
			summary.estimated
				? "emby-browser.playability-transcode-estimated"
				: "emby-browser.playability-transcode-hint",
		);
	}
	if (summary.status === "unknown") {
		return t("emby-browser.playability-unknown-hint");
	}
	return "";
}

export interface EmbyCompatibilityWarning {
	kind: "browser" | "audio" | "video";
	text: string;
}

export function buildEmbyCompatibilityWarnings(
	summary: EmbyMediaSummary | undefined,
	isNonChromium: boolean,
	t: ComposerTranslation,
): EmbyCompatibilityWarning[] {
	const compatibility = summary?.compatibility;
	if (!compatibility) {
		return [];
	}
	const warnings: EmbyCompatibilityWarning[] = [];
	if (compatibility.chromiumOnly && isNonChromium) {
		warnings.push({
			kind: "browser",
			text: t("emby-browser.compat-non-chromium"),
		});
	}
	if (compatibility.audioStatus === "incompatible" && compatibility.audioCodec) {
		warnings.push({
			kind: "audio",
			text: t("emby-browser.compat-audio-incompatible", {
				codec: compatibility.audioCodec,
			}),
		});
	} else if (
		compatibility.audioStatus === "fallback-track" &&
		compatibility.audioCodec &&
		compatibility.compatibleAudioCodec
	) {
		warnings.push({
			kind: "audio",
			text: t("emby-browser.compat-audio-fallback-track", {
				codec: compatibility.audioCodec,
				fallback: compatibility.compatibleAudioCodec,
			}),
		});
	}
	if (compatibility.unsupportedVideoCodec) {
		warnings.push({
			kind: "video",
			text: t("emby-browser.compat-video-unsupported", {
				codec: compatibility.unsupportedVideoCodec,
			}),
		});
	}
	return warnings;
}

export function embySubtitleSelectItems(
	tracks: EmbySubtitleTrack[],
	noneLabel: string,
): { title: string; value: string }[] {
	return [
		{ title: noneLabel, value: "" },
		...tracks.map(track => ({
			title: track.label,
			value: track.url,
		})),
	];
}
