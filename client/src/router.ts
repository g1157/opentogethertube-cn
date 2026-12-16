import {
	createRouter,
	createWebHistory,
	type RouteRecordRaw,
	type RouteLocation,
} from "vue-router";
import { isOfficialSite } from "./util/misc";

export const routes: RouteRecordRaw[] = [
	{
		path: "/",
		name: "home",
		component: () => import("@/views/Home.vue"),
	},
	{
		path: "/rooms",
		name: "room-list",
		component: () => import("./views/RoomList.vue"),
	},
	{
		path: "/my-rooms",
		name: "my-rooms",
		component: () => import("./views/MyRooms.vue"),
	},
	{
		path: "/account",
		name: "account",
		component: () => import("./views/Account.vue"),
	},
	{
		path: "/u/:username",
		name: "user-profile",
		component: () => import("./views/UserProfile.vue"),
	},
	{
		path: "/room/:roomId",
		name: "room",
		component: () => import("./views/Room.vue"),
	},
	{
		path: "/attribution",
		name: "attribution",
		component: () => import("./views/Attribution.vue"),
	},
	{
		path: "/help",
		name: "help",
		component: () => import("./views/Help.vue"),
	},
	{
		path: "/r/:roomId",
		redirect: redirectToRoom,
	},
	{
		path: "/rooms/:roomId",
		redirect: redirectToRoom,
	},
	{
		path: "/passwordreset",
		name: "password-reset",
		component: () => import("./views/PasswordReset.vue"),
	},
	{
		path: "/:catchAll(.*)",
		name: "not-found",
		component: () => import("./views/NotFound.vue"),
	},
];

function redirectToRoom(to: RouteLocation) {
	return { name: "room", params: { roomId: to.params.roomId } };
}

// FIXME: only render on official site
if (import.meta.env.DEV || isOfficialSite()) {
	routes.push({
		path: "/privacypolicy",
		name: "privacypolicy",
		component: () => import("./views/Privacy.vue"),
	});
}

if (import.meta.env.DEV) {
	routes.push({
		path: "/playground",
		name: "playground",
		component: () => import("./views/dev/Playground.vue"),
	});
	routes.push({
		path: "/themes",
		name: "themes",
		component: () => import("./views/dev/ThemeTester.vue"),
	});
}

export const router = createRouter({
	history: createWebHistory(import.meta.env.BASE_URL),
	routes,
	scrollBehavior(_to, _from, savedPosition) {
		return savedPosition ?? { top: 0 };
	},
});

router.beforeEach((to, from) => {
	console.log("Navigation: ", { to, from });
});
