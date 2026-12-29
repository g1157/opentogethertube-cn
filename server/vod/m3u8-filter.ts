/**
 * HLS manifest rewriter and `#EXT-X-DISCONTINUITY` ad-block cleaner.
 *
 * Only tiny text playlists are rewritten; media segments always stream directly from
 * their original CDN to each viewer's browser (zero server video bandwidth relay).
 */

interface SegmentBlock {
	lines: string[];
	uri: string;
	duration: number;
}

interface DiscontinuityGroup {
	segments: SegmentBlock[];
	totalDuration: number;
	host: string;
	pathPrefix: string;
}

export interface RewriteM3u8Options {
	baseUrl: string;
	filterAds?: boolean;
	/** Optional callback to wrap master-playlist child URIs back through the signed proxy. */
	rewriteVariantUrl?: (absoluteUrl: string) => string;
}

export interface RewriteM3u8Result {
	playlist: string;
	isMaster: boolean;
	removedSegments: number;
	totalSegments: number;
}

const TAG_URI_RE = /URI="([^"]+)"/gi;
const EXTINF_RE = /^#EXTINF:([0-9.]+)/i;
const STREAM_INF_RE = /^#EXT-X-STREAM-INF\b/i;
const MASTER_URI_TAG_RE = /^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF)\b/i;
const ENDLIST_RE = /^#EXT-X-ENDLIST\b/i;
const DISCONTINUITY_RE = /^#EXT-X-DISCONTINUITY\b/i;
const KEY_OR_MAP_RE = /^#EXT-X-(?:KEY|MAP)\b/i;
const SEGMENT_SCOPED_TAG_RE =
	/^#EXTINF\b|^#EXT-X-BYTERANGE\b|^#EXT-X-KEY\b|^#EXT-X-MAP\b|^#EXT-X-PROGRAM-DATE-TIME\b/i;

function resolveUri(raw: string, baseUrl: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		return trimmed;
	}
	try {
		return new URL(trimmed, baseUrl).toString();
	} catch {
		return trimmed;
	}
}

function rewriteTagUriAttributes(line: string, baseUrl: string): string {
	return line.replace(TAG_URI_RE, (_match, uri: string) => {
		const resolved = resolveUri(uri, baseUrl);
		return `URI="${resolved}"`;
	});
}

function segmentSignature(uri: string): { host: string; pathPrefix: string } {
	try {
		const parsed = new URL(uri);
		const dir = parsed.pathname.slice(0, parsed.pathname.lastIndexOf("/") + 1);
		return { host: parsed.host.toLowerCase(), pathPrefix: dir };
	} catch {
		return { host: "", pathPrefix: "" };
	}
}

function parseDuration(lines: string[]): number {
	for (const line of lines) {
		const match = EXTINF_RE.exec(line);
		if (match) {
			const val = Number(match[1]);
			if (Number.isFinite(val) && val > 0) {
				return val;
			}
		}
	}
	return 0;
}

/**
 * Identify ad-spliced `#EXT-X-DISCONTINUITY` groups using conservative heuristics inspired
 * by MoonTV / LibreTV:
 * 1. Only considers playlists with multiple discontinuity groups (at least 2 groups).
 * 2. Computes the dominant host+pathPrefix (main program content by segment count).
 * 3. Marks a group as an ad splice ONLY when:
 *    - it is NOT the dominant main group (different host or path prefix, OR a tiny isolated
 *      group of <= 12 segments / <= 45s sandwiched between main-content groups), AND
 *    - removing all candidate ad groups removes at most 35% of total segments and leaves at
 *      least 2 main segments.
 */
function selectAdGroupIndices(groups: DiscontinuityGroup[]): Set<number> {
	if (groups.length < 2) {
		return new Set();
	}
	const totalSegments = groups.reduce((acc, g) => acc + g.segments.length, 0);
	if (totalSegments < 6) {
		return new Set();
	}

	const keyCounts = new Map<string, number>();
	for (const group of groups) {
		const key = `${group.host}|${group.pathPrefix}`;
		keyCounts.set(key, (keyCounts.get(key) ?? 0) + group.segments.length);
	}
	let dominantKey = "";
	let dominantCount = 0;
	for (const [key, count] of keyCounts) {
		if (count > dominantCount) {
			dominantKey = key;
			dominantCount = count;
		}
	}

	const candidates = new Set<number>();
	let removedCount = 0;

	for (let i = 0; i < groups.length; i += 1) {
		const group = groups[i];
		const key = `${group.host}|${group.pathPrefix}`;
		const isDifferentOrigin = Boolean(dominantKey && key !== dominantKey);
		const isShortIsolated = group.segments.length <= 12 && group.totalDuration <= 45;
		const prevIsMain =
			i > 0 && `${groups[i - 1].host}|${groups[i - 1].pathPrefix}` === dominantKey;
		const nextIsMain =
			i + 1 < groups.length &&
			`${groups[i + 1].host}|${groups[i + 1].pathPrefix}` === dominantKey;

		// Only strip clearly foreign-origin short splices or short blocks sandwiched inside main content.
		if (
			(isDifferentOrigin && group.segments.length <= 20 && group.totalDuration <= 90) ||
			(isShortIsolated && prevIsMain && nextIsMain)
		) {
			candidates.add(i);
			removedCount += group.segments.length;
		}
	}

	// Safety guard: never strip more than 35% of segments or leave fewer than 2 segments.
	if (
		candidates.size === 0 ||
		removedCount / totalSegments > 0.35 ||
		totalSegments - removedCount < 2
	) {
		return new Set();
	}
	return candidates;
}

export function rewriteVodM3u8(text: string, options: RewriteM3u8Options): RewriteM3u8Result {
	const rawLines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
	const isMaster = rawLines.some(line => STREAM_INF_RE.test(line.trim()));

	if (isMaster) {
		const out: string[] = [];
		let expectingVariantUri = false;
		for (const raw of rawLines) {
			const trimmed = raw.trim();
			if (!trimmed) {
				continue;
			}
			if (trimmed.startsWith("#")) {
				const rewrittenTag = MASTER_URI_TAG_RE.test(trimmed)
					? rewriteTagUriAttributes(trimmed, options.baseUrl)
					: trimmed;
				out.push(rewrittenTag);
				if (STREAM_INF_RE.test(trimmed)) {
					expectingVariantUri = true;
				}
				continue;
			}
			const abs = resolveUri(trimmed, options.baseUrl);
			if (expectingVariantUri && options.rewriteVariantUrl) {
				out.push(options.rewriteVariantUrl(abs));
			} else {
				out.push(abs);
			}
			expectingVariantUri = false;
		}
		return {
			playlist: `${out.join("\n")}\n`,
			isMaster: true,
			removedSegments: 0,
			totalSegments: 0,
		};
	}

	// Media playlist: separate header lines, discontinuity groups, and trailing tags.
	const headerLines: string[] = [];
	const footerLines: string[] = [];
	const groups: DiscontinuityGroup[] = [];
	let currentGroup: SegmentBlock[] = [];
	let pendingTags: string[] = [];
	let seenSegment = false;
	let ended = false;

	function pushCurrentGroup(): void {
		if (currentGroup.length === 0) {
			return;
		}
		const firstSig = segmentSignature(currentGroup[0].uri);
		const totalDuration = currentGroup.reduce((sum, seg) => sum + seg.duration, 0);
		groups.push({
			segments: currentGroup,
			totalDuration,
			host: firstSig.host,
			pathPrefix: firstSig.pathPrefix,
		});
		currentGroup = [];
	}

	for (const raw of rawLines) {
		const trimmed = raw.trim();
		if (!trimmed) {
			continue;
		}
		if (ended) {
			footerLines.push(trimmed);
			continue;
		}
		if (ENDLIST_RE.test(trimmed)) {
			pushCurrentGroup();
			footerLines.push(trimmed);
			ended = true;
			continue;
		}
		if (DISCONTINUITY_RE.test(trimmed)) {
			if (seenSegment) {
				pushCurrentGroup();
			}
			continue;
		}
		if (trimmed.startsWith("#")) {
			const rewritten = KEY_OR_MAP_RE.test(trimmed)
				? rewriteTagUriAttributes(trimmed, options.baseUrl)
				: trimmed;
			if (!seenSegment && !SEGMENT_SCOPED_TAG_RE.test(rewritten)) {
				headerLines.push(rewritten);
			} else {
				pendingTags.push(rewritten);
			}
			continue;
		}

		// Segment URI line.
		seenSegment = true;
		const absUri = resolveUri(trimmed, options.baseUrl);
		const segLines = [...pendingTags, absUri];
		const duration = parseDuration(pendingTags);
		pendingTags = [];
		currentGroup.push({ lines: segLines, uri: absUri, duration });
	}
	pushCurrentGroup();

	const totalSegments = groups.reduce((acc, g) => acc + g.segments.length, 0);
	const adIndices = options.filterAds ? selectAdGroupIndices(groups) : new Set<number>();

	let removedSegments = 0;
	const out: string[] = [...headerLines];
	let emittedGroupCount = 0;
	for (let i = 0; i < groups.length; i += 1) {
		if (adIndices.has(i)) {
			removedSegments += groups[i].segments.length;
			continue;
		}
		if (emittedGroupCount > 0) {
			out.push("#EXT-X-DISCONTINUITY");
		}
		for (const seg of groups[i].segments) {
			out.push(...seg.lines);
		}
		emittedGroupCount += 1;
	}
	out.push(...footerLines);

	return {
		playlist: `${out.join("\n")}\n`,
		isMaster: false,
		removedSegments,
		totalSegments,
	};
}
