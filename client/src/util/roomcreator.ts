import { API } from "@/common-http";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import type {
	OttResponseBody,
	OttApiResponseRoomGenerate,
	OttApiResponseRoomCreate,
	OttApiRequestRoomCreate,
	OttApiRequestRoomGenerate,
} from "ott-common/models/rest-api";
import { useMiscStore, useSettingsStore, useToastStore } from "@/store";
import { saveRoomClaimSecret } from "@/util/room-claim-secret";

/** Generate a temporary room. */
export async function generateRoom(
	options: OttApiRequestRoomGenerate,
): Promise<OttApiResponseRoomGenerate> {
	const resp = await API.post("/room/generate", options, {
		validateStatus: status => status >= 200 && status < 400,
	});
	const data: OttResponseBody<OttApiResponseRoomGenerate> = resp.data;

	if (data.success) {
		return data;
	} else {
		throw new Error(`${data.error.name}: ${data.error.message}`);
	}
}

/** Create a room using the given options. */
export async function createRoom(
	options: OttApiRequestRoomCreate,
): Promise<OttApiResponseRoomCreate> {
	const resp = await API.post("/room/create", options, {
		validateStatus: status => status >= 200 && status < 400,
	});
	const data: OttResponseBody<OttApiResponseRoomCreate> = resp.data;

	if (data.success) {
		return data;
	} else {
		throw new Error(`${data.error.name}: ${data.error.message}`);
	}
}

/**
 * Queue a video in a room from its URL, without opening a socket first.
 *
 * Used to have the film ready before the invite goes out, which is the difference between
 * "come to my empty room" and "come watch this with me".
 */
export async function addVideoUrlToRoom(name: string, url: string): Promise<void> {
	const resp = await API.post(
		`/room/${name}/queue`,
		{ url },
		{ validateStatus: status => status >= 200 && status < 400 },
	);
	const data: OttResponseBody<unknown> = resp.data;
	if (!data.success) {
		throw new Error(`${data.error.name}: ${data.error.message}`);
	}
}

/**
 * Keep a temporary room: same name, so the invite link already shared keeps working.
 */
export async function promoteRoom(name: string): Promise<void> {
	const resp = await API.post(
		`/room/${name}/promote`,
		{},
		{ validateStatus: status => status >= 200 && status < 400 },
	);
	const data: OttResponseBody<unknown> = resp.data;
	if (!data.success) {
		throw new Error(`${data.error.name}: ${data.error.message}`);
	}
}

export async function createRoomHelper(
	options?: OttApiRequestRoomCreate,
	extra?: { firstVideoUrl?: string },
): Promise<string | undefined> {
	const miscStore = useMiscStore();
	const settingsStore = useSettingsStore();
	const toastStore = useToastStore();
	if (miscStore.isLoadingCreateRoom) {
		return;
	}
	miscStore.creatingRoom();
	const requestId = miscStore.roomCreationId;
	const defaults = {
		autoSkipSegmentCategories: settingsStore.defaultRoomSettings?.autoSkipSegmentCategories,
	};
	try {
		let name: string;
		if (options) {
			name = options.name;
			const created = await createRoom({ ...options, ...defaults });
			if (created.claimSecret) {
				saveRoomClaimSecret(name, created.claimSecret);
			}
		} else {
			name = (await generateRoom(defaults)).room;
		}
		if (requestId !== miscStore.roomCreationId) {
			return;
		}
		if (extra?.firstVideoUrl) {
			// Land in the room either way: an empty room the viewer can add to is a better
			// outcome than a created room they were never shown.
			try {
				await addVideoUrlToRoom(name, extra.firstVideoUrl);
			} catch (err) {
				if (requestId !== miscStore.roomCreationId) {
					return;
				}
				console.error(err);
				toastStore.addToast({
					style: ToastStyle.Error,
					content: i18n.global.t("landing.quickstart.failed"),
					duration: 9000,
				});
			}
			if (requestId !== miscStore.roomCreationId) {
				return;
			}
		}
		miscStore.roomCreated({ name });
		return name;
	} catch (err) {
		if (requestId !== miscStore.roomCreationId) {
			return;
		}
		miscStore.roomCreateFailed();
		console.error(err);
		toastStore.addToast({
			style: ToastStyle.Error,
			content: i18n.global.t("create-room-form.create-failed"),
			duration: 6000,
		});
		throw err;
	}
}
