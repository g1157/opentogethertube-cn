// Only timed, bottom-center dialogue is interchangeable with a plain text track.
// Leave large typesets, ambiguous formats, signs and overlapping effects to libass.
const MAX_CHARS = 512 * 1024;
const MAX_CUES = 4000;
const TIME = /^(\d{1,3}):([0-5]\d):([0-5]\d)\.(\d{2})$/;
const EVENT_FORMAT = /^(?:layer|marked),start,end,style,name,marginl,marginr,marginv,effect,text$/i;
const SPECIAL_TEXT = /[{}\uFFFD]/;
const ZERO = /^0+$/;
const LINE_END = /\r\n?|\n/;

function timecode(raw: string) {
	const match = TIME.exec(raw.trim());
	if (!match) {
		return null;
	}
	const [, hours, minutes, seconds, centis] = match;
	return {
		at: ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 100 + Number(centis),
		text: hours.padStart(2, "0") + ":" + minutes + ":" + seconds + "." + centis + "0",
	};
}

function cueText(raw: string) {
	if (raw.includes("\0") || SPECIAL_TEXT.test(raw)) {
		return null;
	}
	const text = raw
		.trim()
		.replaceAll("\\h", "\u00a0")
		.replaceAll("\\n", " ")
		.replaceAll("\\N", "\n");
	// A blank line would end a WebVTT cue. Keep angle brackets and entities literal.
	if (text.includes("\\") || text.split("\n").some(line => !line.trim())) {
		return null;
	}
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function assDialogueVtt(content: string): string | null {
	if (content.length > MAX_CHARS) {
		return null;
	}
	let section = "";
	let alignment = -1;
	let events = false;
	const styles = new Set<string>();
	const cues: string[] = [];
	let previousEnd = 0;
	for (const raw of content.split(LINE_END)) {
		const line = raw.trim();
		if (!line || line.startsWith(";")) {
			continue;
		}
		if (line.startsWith("[")) {
			section = line.toLowerCase();
			continue;
		}
		const colon = line.indexOf(":");
		const key = line.slice(0, colon).toLowerCase();
		const value = line.slice(colon + 1).trim();
		if (section === "[script info]" && key === "timer" && Number(value) !== 100) {
			return null;
		}
		if (section === "[v4+ styles]" || section === "[v4 styles]") {
			const fields = value.split(",").map(field => field.trim());
			if (key === "format") {
				alignment = fields.findIndex(field => field.toLowerCase() === "alignment");
			} else if (key === "style" && fields[0]) {
				if (fields[alignment] === "2") {
					styles.add(fields[0]);
				} else {
					styles.delete(fields[0]);
				}
			}
		}
		if (section !== "[events]" || key === "comment") {
			continue;
		}
		if (key === "format") {
			events = EVENT_FORMAT.test(value.replaceAll(" ", ""));
			continue;
		}
		if (!events || key !== "dialogue" || cues.length >= MAX_CUES) {
			return null;
		}
		const fields = value.split(",");
		if (fields.length < 10) {
			return null;
		}
		const start = timecode(fields[1]);
		const end = timecode(fields[2]);
		const text = cueText(fields.slice(9).join(","));
		if (
			!start ||
			!end ||
			!text ||
			end.at <= start.at ||
			start.at < previousEnd ||
			!styles.has(fields[3].trim()) ||
			(fields[0] !== "0" && fields[0] !== "Marked=0") ||
			!fields.slice(5, 8).every(margin => ZERO.test(margin.trim())) ||
			fields[8].trim()
		) {
			return null;
		}
		cues.push(start.text + " --> " + end.text + "\n" + text);
		previousEnd = end.at;
	}
	return cues.length ? "WEBVTT\n\n" + cues.join("\n\n") + "\n\n" : null;
}

/** Scope the generated track to this media element and selection. */
export function mountDialogueTrack(video: HTMLVideoElement, text: string, onError: () => void) {
	const track = document.createElement("track");
	const url = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
	track.kind = "subtitles";
	track.dataset.assDialogue = "";
	track.addEventListener("error", onError);
	const remove = () => {
		track.removeEventListener("error", onError);
		if (track.track) {
			track.track.mode = "disabled";
		}
		track.remove();
		URL.revokeObjectURL(url);
	};
	try {
		track.src = url;
		video.appendChild(track);
		track.track.mode = "showing";
		return remove;
	} catch (error) {
		remove();
		throw error;
	}
}
