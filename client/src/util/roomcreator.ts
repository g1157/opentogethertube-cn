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
import type { Store } from "vuex";
import type { FullOTTStoreState } from "@/store";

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

export async function createRoomHelper(
	store: Store<FullOTTStoreState>,
	options?: OttApiRequestRoomCreate,
): Promise<string | undefined> {
	if (store.state.misc.isLoadingCreateRoom) {
		return;
	}
	store.commit("misc/CREATING_ROOM");
	const requestId = store.state.misc.roomCreationId;
	const defaults = {
		autoSkipSegmentCategories:
			store.state.settings.defaultRoomSettings?.autoSkipSegmentCategories,
	};
	try {
		let name: string;
		if (options) {
			name = options.name;
			await createRoom({ ...options, ...defaults });
		} else {
			name = (await generateRoom(defaults)).room;
		}
		if (requestId !== store.state.misc.roomCreationId) {
			return;
		}
		store.commit("misc/ROOM_CREATED", { name });
		return name;
	} catch (err) {
		if (requestId !== store.state.misc.roomCreationId) {
			return;
		}
		store.commit("misc/ROOM_CREATE_FAILED");
		console.error(err);
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Error,
			content: i18n.global.t("create-room-form.create-failed"),
			duration: 6000,
		});
		throw err;
	}
}
