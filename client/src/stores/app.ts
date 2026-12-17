import { defineStore } from "pinia";
import { ToastStyle } from "@/models/toast";
import type { ServerMessageError } from "ott-common/models/messages";
import { serverErrorMessage } from "@/util/server-error";
import { useToastStore } from "./toast";

export interface AppState {
	keepAliveInterval: number | null;

	playerBufferPercent: number | null;
	playerBufferSpans: TimeRanges | null;
	/** Locally measured media duration; fills in for sources queued with an unknown length. */
	playerDuration: number | null;
	playerStatus: string | null;

	// TODO: rename to "account" ??, make a proper type for this, and move it to it's own store
	user: {
		username: string;
		/** Optional legacy flag; a non-null user is the source of truth for being signed in. */
		loggedIn?: boolean;
		discordLinked: boolean;
	} | null;
	username: string | null;

	fullscreen: boolean;
	production: boolean;
	shortUrl?: string;
}

export const useAppStore = defineStore("app", {
	state: (): AppState => ({
		playerStatus: null,
		playerBufferPercent: null,
		playerBufferSpans: null,
		playerDuration: null,
		fullscreen: false,
		production: import.meta.env.PROD,
		/** Unregistered user's username  */
		username: null,
		/** Registered user */
		user: null,

		keepAliveInterval: null,

		shortUrl: import.meta.env.OTT_SHORT_URL_HOSTNAME,
	}),
	actions: {
		setPlaybackStatus(message: string | null) {
			if (this.playerStatus !== message) {
				this.playerStatus = message;
			}
		},
		setPlaybackBuffer(percent: number) {
			this.playerBufferPercent = percent;
		},
		setPlaybackBufferSpans(spans: TimeRanges) {
			this.playerBufferSpans = spans;
		},
		setPlaybackDuration(duration: number | null) {
			this.playerDuration = duration;
		},
		resetPlaybackBuffer() {
			this.playerBufferPercent = null;
			this.playerBufferSpans = null;
			this.playerDuration = null;
		},
		login(user: AppState["user"]) {
			this.user = user;
		},
		logout() {
			this.user = null;
		},
		setFullscreen(fullscreen: boolean) {
			this.fullscreen = fullscreen;
		},
		announcement(message: { text: string }) {
			useToastStore().addToast({
				style: ToastStyle.Important,
				content: message.text,
				duration: 60000,
			});
		},
		error(message: ServerMessageError) {
			useToastStore().addToast({
				style: ToastStyle.Error,
				content: serverErrorMessage(message),
				duration: 5000,
			});
		},
	},
});
