import { defineStore } from "pinia";
import { isEdgePreview } from "@/edge-preview";
import { ToastStyle, type ToastLevel } from "@/models/toast";
import {
	RoomRequestType,
	type ServerMessageEvent,
	type ServerMessageEventCustom,
} from "ott-common/models/messages";
import { secondsToTimestamp } from "@/util/timestamp";
import { i18n } from "@/i18n";
import { useSettingsStore } from "./settings";
import { useToastStore } from "./toast";
import { useUsersStore } from "./users";

const SELF_UNDO_TOAST_DURATION_MS = 8000;

export const useEventsStore = defineStore("events", {
	state: () => ({}),
	actions: {
		event(message: ServerMessageEvent) {
			const t = i18n.global.t;
			const usersStore = useUsersStore();
			const settingsStore = useSettingsStore();
			const toastStore = useToastStore();
			const selfId = usersStore.you?.id;
			const isSelf = Boolean(selfId && message.user?.id === selfId);
			const user = message.user.name;
			let text = "";
			let duration = 5000;
			// Fullscreen keeps only what explains the picture (critical) or its playback
			// (content); everything social is left to the windowed layout.
			let level: ToastLevel = "social";
			let replaceLocalToastText: string | null = null;

			if (message.request.type === RoomRequestType.PlaybackRequest) {
				if (isSelf) {
					return;
				}
				duration = 3000;
				level = "content";
				text = t(message.request.state ? "room-event.played" : "room-event.paused", {
					user,
				});
			} else if (
				message.request.type === RoomRequestType.SkipRequest &&
				message.additional.video
			) {
				if (isSelf && isEdgePreview) {
					return;
				}
				text = t("room-event.skipped", {
					user,
					video: message.additional.video.title,
				});
				duration = isSelf ? SELF_UNDO_TOAST_DURATION_MS : 20000;
				level = "critical";
			} else if (message.request.type === RoomRequestType.SeekRequest) {
				if (isSelf && isEdgePreview) {
					return;
				}
				text = t("room-event.seeked", {
					user,
					time: secondsToTimestamp(message.request.value),
				});
				duration = settingsStore.seekNoticeSeconds * 1000;
				level = "critical";
			} else if (message.request.type === RoomRequestType.JoinRequest) {
				if (isSelf) {
					return;
				}
				text = t("room-event.joined", { user });
				duration = settingsStore.presenceNoticeSeconds * 1000;
			} else if (
				message.request.type === RoomRequestType.LeaveRequest &&
				message.additional.user
			) {
				if (isSelf) {
					return;
				}
				text = t("room-event.left", { user: message.additional.user.name });
				duration = settingsStore.presenceNoticeSeconds * 1000;
			} else if (message.request.type === RoomRequestType.AddRequest) {
				if (isSelf && isEdgePreview) {
					return;
				}
				if (message.request.videos) {
					text = t("room-event.added-many", {
						user,
						count: message.request.videos.length,
					});
				} else if (message.additional.video) {
					text = t("room-event.added", {
						user,
						video: message.additional.video.title,
					});
				} else {
					text = t("room-event.added-unknown", { user });
				}
				duration = isSelf ? SELF_UNDO_TOAST_DURATION_MS : 20000;
				if (isSelf) {
					replaceLocalToastText = t("video-queue-item.messages.video-added").toString();
				}
			} else if (message.request.type === RoomRequestType.RemoveRequest) {
				if (isSelf && isEdgePreview) {
					return;
				}
				if (message.additional.video) {
					text = t("room-event.removed", {
						user,
						video: message.additional.video.title,
					});
				} else {
					text = t("room-event.removed-unknown", { user });
				}
				duration = isSelf ? SELF_UNDO_TOAST_DURATION_MS : 20000;
				if (isSelf) {
					replaceLocalToastText = t("video-queue-item.messages.video-removed").toString();
				}
			} else if (message.request.type === RoomRequestType.UpdateQueueItemRequest) {
				if (isSelf) {
					return;
				}
				if (message.additional.video) {
					text = t("room-event.updated", {
						user,
						video: message.additional.video.title,
					});
				} else {
					text = t("room-event.updated-unknown", { user });
				}
				duration = 20000;
			} else {
				// Settings changes and other internal room requests already have explicit UI feedback;
				// do not emit a vague "something happened" toast.
				console.debug(`Ignoring unhandled room event type: ${message.request.type}`);
				return;
			}

			if (duration === 0 || !text) {
				return;
			}
			// On servers with Undo support, upgrade the local success toast into the single
			// undoable event toast instead of stacking two notices for the same action.
			if (replaceLocalToastText) {
				for (const existing of [...toastStore.notifications]) {
					if (
						!existing.event &&
						existing.style === ToastStyle.Success &&
						existing.content === replaceLocalToastText
					) {
						toastStore.removeToast(existing.id);
					}
				}
			}
			toastStore.addToast({
				style: ToastStyle.Neutral,
				content: text,
				duration,
				event: message,
				level,
			});
		},
		eventCustom(message: ServerMessageEventCustom) {
			useToastStore().addToast({
				style: ToastStyle.Neutral,
				content: message.text,
				duration: message.duration ?? 3000,
				// A room-wide announcement is worth keeping in fullscreen.
				level: "content",
			});
		},
	},
});
