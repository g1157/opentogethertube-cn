export interface RoomPosterStyle {
	gradient: string;
	accent: string;
	monogram: string;
}

const POSTER_PALETTES: ReadonlyArray<readonly [string, string, string]> = [
	["#162a33", "#0c141c", "#38d9c5"],
	["#2b1e38", "#120d1a", "#b48bff"],
	["#332417", "#140f0b", "#f5b855"],
	["#182d24", "#0c1511", "#6ee7b7"],
	["#331a24", "#150b10", "#fb7185"],
	["#1b253b", "#0b101b", "#7dd3fc"],
	["#2e2719", "#13100a", "#fcd34d"],
	["#1e293b", "#0f172a", "#94a3b8"],
];

const LEADING_NON_ALNUM_RE = /^[^\p{L}\p{N}]+/u;

function hashString(input: string): number {
	let hash = 2166136261;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return hash >>> 0;
}

export function roomPosterStyle(roomName: string, displayTitle?: string | null): RoomPosterStyle {
	const key = (roomName || "room").toLowerCase();
	const [from, to, accent] = POSTER_PALETTES[hashString(key) % POSTER_PALETTES.length];
	const label = (displayTitle?.trim() || roomName || "R").replace(LEADING_NON_ALNUM_RE, "");
	const monogram = Array.from(label)[0]?.toUpperCase() ?? "R";
	return {
		gradient: `radial-gradient(circle at 78% 22%, ${accent}33, transparent 52%), linear-gradient(145deg, ${from} 0%, ${to} 100%)`,
		accent,
		monogram,
	};
}
