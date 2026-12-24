import type { OttRoomConnection } from "@/plugins/connection";
import {
	type ClientMessageNotify,
	type RoomMomentRequest,
	type TemporaryPlaybackSpeedRequest,
	RoomRequestType,
} from "ott-common/models/messages";
import type { ClientId, Role } from "ott-common/models/types";
import type { VideoAdd, VideoId } from "ott-common/models/video";

export function useRoomApi(connection: OttRoomConnection) {
	return new RoomApi(connection);
}

export class RoomApi {
	private connection: OttRoomConnection;

	constructor(connection: OttRoomConnection) {
		this.connection = connection;
	}

	/** Send a message to play the video. */
	play() {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.PlaybackRequest,
				state: true,
			},
		});
	}

	/** Send a message to pause the video. */
	pause() {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.PlaybackRequest,
				state: false,
			},
		});
	}

	/** Send a message to skip the current video. */
	skip() {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.SkipRequest,
			},
		});
	}

	seek(position: number, bookmarkSource?: string) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.SeekRequest,
				value: position,
				...(bookmarkSource && { bookmarkSource }),
			},
		});
	}

	/**
	 * Move the video from `fromIdx` to `toIdx` in the queue.
	 * */
	queueMove(fromIdx: number, toIdx: number) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.OrderRequest,
				fromIdx,
				toIdx,
			},
		});
	}

	async undoEvent(event) {
		throw new Error("Not yet implemented");
		// await API.post(`/room/${this.$route.params.roomId}/undo`, { data: { event } });
	}

	kickMe(reason?: number) {
		this.connection.send({
			action: "kickme",
			reason,
		});
	}

	promoteUser(clientId: ClientId, role: Role) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.PromoteRequest,
				targetClientId: clientId,
				role,
			},
		});
	}

	chat(text: string) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.ChatRequest,
				text,
			},
		});
	}

	playNow(video: VideoAdd) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.PlayNowRequest,
				video,
			},
		});
	}

	shuffle() {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.ShuffleRequest,
			},
		});
	}

	setPlaybackRate(rate: number) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.PlaybackSpeedRequest,
				speed: rate,
			},
		});
	}

	temporaryPlaybackRate(
		action: TemporaryPlaybackSpeedRequest["action"],
		gestureId: string,
		video: VideoId,
	) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.TemporaryPlaybackSpeedRequest,
				action,
				gestureId,
				video: { service: video.service, id: video.id },
			},
		});
	}

	restoreQueue(options?: { discard?: boolean }) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.RestoreQueueRequest,
				discard: options?.discard,
			},
		});
	}

	kickUser(clientId: ClientId) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.KickRequest,
				clientId: clientId,
			},
		});
	}

	muteUser(clientId: ClientId, action: "mute" | "unmute", durationSeconds?: 300 | 900 | 3600) {
		if (action === "mute") {
			this.connection.send({
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId,
					action: "mute",
					durationSeconds: durationSeconds ?? 300,
				},
			});
		} else {
			this.connection.send({
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId,
					action: "unmute",
				},
			});
		}
	}

	transferOwnership(
		action: "offer" | "cancel" | "accept" | "decline",
		targetClientId?: ClientId,
	) {
		if (action === "offer") {
			this.connection.send({
				action: "req",
				request: {
					type: RoomRequestType.TransferOwnershipRequest,
					action: "offer",
					targetClientId: targetClientId ?? "",
				},
			});
		} else {
			this.connection.send({
				action: "req",
				request: {
					type: RoomRequestType.TransferOwnershipRequest,
					action,
				},
			});
		}
	}

	notify(message: ClientMessageNotify["message"]) {
		this.connection.send({
			action: "notify",
			message,
		});
	}

	/** Append a note to the room's shared list. */
	addNote(text: string, moment?: RoomMomentRequest, submissionId?: string) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.AddNoteRequest,
				text,
				...(submissionId && { submissionId }),
				...(moment && { moment }),
			},
		});
	}

	deleteNote(noteId: number) {
		this.connection.send({
			action: "req",
			request: {
				type: RoomRequestType.DeleteNoteRequest,
				noteId,
			},
		});
	}
}
