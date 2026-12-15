import {
	getRoomByName,
	getPermanentRoomList,
	getRoomPasswordHash,
	isRoomNameTaken,
	saveRoom,
	updateRoom,
	updateRoomPassword,
	deleteRoom,
} from "./storage/room.js";
import {
	getVideoInfo,
	getManyVideoInfo,
	updateVideoInfo,
	updateManyVideoInfo,
	getVideoInfoFields,
} from "./storage/cachedvideo.js";
import {
	addNote,
	countNotes,
	deleteAllNotes,
	deleteNote,
	listNotes,
	migrateBookmarkSource,
} from "./storage/roomnote.js";
import {
	addSubtitleUpload,
	countSubtitleUploads,
	deleteSubtitleUploadsForRoom,
	getSubtitleUpload,
} from "./storage/subtitle.js";
import { deleteAvatar, getAvatar, saveAvatar } from "./storage/avatar.js";

export default {
	getRoomByName,
	getPermanentRoomList,
	getRoomPasswordHash,
	isRoomNameTaken,
	saveRoom,
	updateRoom,
	updateRoomPassword,
	deleteRoom,
	getVideoInfo,
	getManyVideoInfo,
	updateVideoInfo,
	updateManyVideoInfo,
	getVideoInfoFields,
	listNotes,
	countNotes,
	addNote,
	deleteNote,
	deleteAllNotes,
	migrateBookmarkSource,
	addSubtitleUpload,
	countSubtitleUploads,
	getSubtitleUpload,
	deleteSubtitleUploadsForRoom,
	getAvatar,
	saveAvatar,
	deleteAvatar,
};
