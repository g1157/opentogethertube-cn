import { defineStore } from "pinia";

export interface MiscState {
	isLoadingCreateRoom: boolean;
	roomCreationId: number;
	/** The create-room dialog lives in the app shell; other pages ask for it through here. */
	showCreateRoomForm: boolean;
	/** Same idea for the login dialog: a page that needs an account cannot own it. */
	showLoginForm: boolean;
	/** Mobile portrait chat drawer is open and owns the bottom of the viewport. */
	portraitChatOpen: boolean;
}

/** I couldn't figure out what to name this one. */
export const useMiscStore = defineStore("misc", {
	state: (): MiscState => ({
		isLoadingCreateRoom: false,
		roomCreationId: 0,
		showCreateRoomForm: false,
		showLoginForm: false,
		portraitChatOpen: false,
	}),
	actions: {
		creatingRoom() {
			this.isLoadingCreateRoom = true;
			this.roomCreationId++;
		},
		setCreateRoomForm(value: boolean) {
			this.showCreateRoomForm = value;
		},
		setLoginForm(value: boolean) {
			this.showLoginForm = value;
		},
		setPortraitChatOpen(value: boolean) {
			this.portraitChatOpen = value;
		},
		cancelledRoomCreation() {
			this.isLoadingCreateRoom = false;
			this.roomCreationId++;
		},
		roomCreated(_payload: { name: string }) {
			this.isLoadingCreateRoom = false;
		},
		roomCreateFailed() {
			this.isLoadingCreateRoom = false;
		},
	},
});
