import { defineStore } from "pinia";
import { RoomRequestType } from "ott-common/models/messages";
import findIndex from "lodash/findIndex";

import { type Toast, ToastStyle } from "../models/toast";

/**
 * The queue keeps a bounded history. Notifier renders only the last few cards, so without a
 * cap a room that emits events faster than cards drain (joins, seeks, queue changes) grows
 * the array and the "more notices" counter without bound.
 */
const MAX_QUEUED_TOASTS = 30;

export interface ToastState {
	notifications: Toast[];
}

export const useToastStore = defineStore("toast", {
	state: (): ToastState => ({
		notifications: [],
	}),
	actions: {
		addToast(notification: Omit<Toast, "id">) {
			if (
				!notification.event &&
				notification.style === ToastStyle.Error &&
				notification.content &&
				this.notifications.some(
					existing =>
						!existing.event &&
						existing.style === ToastStyle.Error &&
						existing.content === notification.content,
				)
			) {
				// Avoid stacking identical active error toasts (e.g. repeated subtitle failures).
				return;
			}
			const now = Date.now();
			const isSocial =
				notification.style === ToastStyle.Neutral &&
				(notification.level === "social" || (!!notification.event && !notification.level));
			if (isSocial && this.notifications.length > 0) {
				const previous = this.notifications[this.notifications.length - 1];
				const previousIsSameKind =
					previous.style === ToastStyle.Neutral &&
					(previous.level === "social" || (!!previous.event && !previous.level)) &&
					Boolean(previous.event && notification.event) &&
					previous.event?.request.type === notification.event?.request.type &&
					previous.event?.user.name === notification.event?.user.name;
				if (previousIsSameKind && now - (previous.createdAt ?? 0) <= 3000) {
					// A rapid burst of the same kind of social notice replaces the card in place
					// and resets its timer instead of stacking duplicate cards.
					this.notifications.splice(this.notifications.length - 1, 1, {
						...notification,
						id: Symbol(),
						createdAt: now,
					});
					return;
				}
			}
			if (this.notifications.length > 0) {
				const last = this.notifications[this.notifications.length - 1];
				if (
					notification.event &&
					last.event &&
					notification.event.request.type === last.event.request.type
				) {
					if (last.event?.request.type === RoomRequestType.PlaybackRequest) {
						this.notifications.splice(this.notifications.length - 1, 1);
					} else if (
						last.event?.request.type === RoomRequestType.SeekRequest &&
						last.event?.user.name === notification.event?.user.name
					) {
						const removed = this.notifications.splice(this.notifications.length - 1, 1);
						notification.event.additional.prevPosition =
							removed[0].event?.additional.prevPosition;
					}
				}
			}
			this.notifications.push({
				...notification,
				id: Symbol(),
				createdAt: now,
			});
			if (this.notifications.length > MAX_QUEUED_TOASTS) {
				this.notifications.splice(0, this.notifications.length - MAX_QUEUED_TOASTS);
			}
		},
		removeToast(id: symbol) {
			const idx = findIndex(this.notifications, { id });
			if (idx < 0) {
				// A card closed twice, or after a clear, must not take the last toast with it:
				// splice(-1, 1) deletes from the end of the array.
				return;
			}
			this.notifications.splice(idx, 1);
		},
		clearAllToasts() {
			this.notifications = [];
		},
	},
});
