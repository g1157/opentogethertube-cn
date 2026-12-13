import type { Module } from "vuex/types";

export interface MiscState {
	isLoadingCreateRoom: boolean;
	roomCreationId: number;
	/** The create-room dialog lives in the app shell; other pages ask for it through here. */
	showCreateRoomForm: boolean;
	/** Same idea for the login dialog: a page that needs an account cannot own it. */
	showLoginForm: boolean;
}

/** I couldn't figure out what to name this one. */
export const miscModule: Module<MiscState, unknown> = {
	namespaced: true,
	state: () => ({
		isLoadingCreateRoom: false,
		roomCreationId: 0,
		showCreateRoomForm: false,
		showLoginForm: false,
	}),
	mutations: {
		CREATING_ROOM(state: MiscState) {
			state.isLoadingCreateRoom = true;
			state.roomCreationId++;
		},
		SET_CREATE_ROOM_FORM(state: MiscState, value: boolean) {
			state.showCreateRoomForm = value;
		},
		SET_LOGIN_FORM(state: MiscState, value: boolean) {
			state.showLoginForm = value;
		},
		CANCELLED_ROOM_CREATION(state: MiscState) {
			state.isLoadingCreateRoom = false;
			state.roomCreationId++;
		},
		ROOM_CREATED(state: MiscState, _payload: { name: string }) {
			state.isLoadingCreateRoom = false;
		},
		ROOM_CREATE_FAILED(state: MiscState) {
			state.isLoadingCreateRoom = false;
		},
	},
};
