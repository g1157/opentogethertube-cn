<template>
	<v-app id="app" class="ott-app" :class="{ 'is-cinema-dimmed': isCinemaDimmed }">
		<a class="skip-link" href="#main-content">{{ $t("common.skip-content") }}</a>
		<v-app-bar
			v-show="!fullscreen"
			class="ott-app-bar"
			:class="{ 'is-room-route': $route.name === 'room' }"
			:height="$vuetify.display.mdAndUp ? 52 : 50"
			:elevation="0"
		>
			<div class="nav-shell">
				<v-btn
					v-if="!$vuetify.display.lgAndUp"
					icon
					size="small"
					variant="text"
					:aria-label="$t('common.nav-menu')"
					@click="drawer = true"
				>
					<v-icon :icon="mdiMenu" />
				</v-btn>
				<router-link
					class="nav-brand"
					to="/"
					:aria-label="`OpenTogetherTube · ${$t('nav.home')}`"
				>
					<img :src="logoUrl" width="24" height="24" alt="" />
					<span class="nav-brand-text">OpenTogetherTube</span>
				</router-link>
				<nav
					v-if="$vuetify.display.lgAndUp"
					class="nav-links"
					:aria-label="$t('common.nav-menu')"
				>
					<v-btn variant="text" size="small" class="nav-link-btn" to="/rooms">{{
						$t("nav.browse")
					}}</v-btn>
					<v-btn
						v-if="appStore.user || isEdgePreview"
						variant="text"
						size="small"
						class="nav-link-btn"
						to="/my-rooms"
						>{{ $t("nav.my-rooms") }}</v-btn
					>
					<v-btn variant="text" size="small" class="nav-link-btn" to="/help">{{
						$t("nav.faq")
					}}</v-btn>
				</nav>
				<div class="nav-actions">
					<v-menu
						v-if="$vuetify.display.mdAndUp"
						v-model="showCreateMenu"
						location="bottom end"
						:offset="8"
						:max-width="320"
						:max-height="360"
						scroll-strategy="reposition"
					>
						<template #activator="{ props }">
							<v-btn
								class="nav-create"
								size="small"
								variant="flat"
								color="primary"
								:prepend-icon="mdiPlusBox"
								v-bind="props"
								:disabled="isEdgePreview && !identityReady"
								>{{ $t("nav.create.title") }}</v-btn
							>
						</template>
						<v-list role="menu" width="320" max-width="90vw">
							<NavCreateRoom
								menu-role="menuitem"
								@createtemp="createTempRoom"
								@createperm="createPermanentRoom"
							/>
						</v-list>
					</v-menu>
					<NotificationBell />
					<ThemeSwitcher />
					<NavUser @login="openLogin" @logout="logout" />
					<LocaleSelector v-if="$vuetify.display.mdAndUp" />
					<v-menu
						v-if="$vuetify.display.lgAndUp"
						v-model="showMoreMenu"
						location="bottom end"
						:offset="8"
						:max-width="320"
						:max-height="360"
						scroll-strategy="reposition"
					>
						<template #activator="{ props }">
							<v-btn
								icon
								variant="text"
								:aria-label="$t('common.more')"
								v-bind="props"
								><v-icon :icon="mdiDotsHorizontal"
							/></v-btn>
						</template>
						<v-list>
							<v-list-item
								href="https://github.com/g1157/opentogethertube-cn"
								target="_blank"
								rel="noopener noreferrer"
								:prepend-icon="mdiGithub"
								:title="$t('landing.hero.btns.source')"
							/>
							<v-list-item
								href="https://github.com/g1157/opentogethertube-cn/issues"
								target="_blank"
								rel="noopener noreferrer"
								:prepend-icon="mdiBug"
								:title="$t('nav.bug')"
							/>
							<v-list-item
								href="https://github.com/sponsors/dyc3"
								target="_blank"
								rel="noopener noreferrer"
								:prepend-icon="mdiHeart"
								:title="$t('nav.support')"
							/>
						</v-list>
					</v-menu>
				</div>
			</div>
		</v-app-bar>
		<v-navigation-drawer
			v-model="drawer"
			class="nav-drawer"
			temporary
			:width="300"
			:inert="!drawer"
		>
			<div class="drawer-heading">
				<span class="label-mono">{{ $t("common.nav-menu") }}</span><v-btn
					icon
					variant="text"
					:aria-label="$t('common.close')"
					@click="drawer = false"
					><v-icon :icon="mdiClose"
				/></v-btn>
			</div>
			<v-list nav>
				<v-list-item to="/" @click="drawer = false">{{ $t("nav.home") }}</v-list-item>
				<v-list-item to="/rooms" @click="drawer = false">{{
					$t("nav.browse")
				}}</v-list-item>
				<v-list-item
					v-if="appStore.user || isEdgePreview"
					to="/my-rooms"
					@click="drawer = false"
					>{{ $t("nav.my-rooms") }}</v-list-item
				>
				<v-list-item to="/help" @click="drawer = false">{{ $t("nav.faq") }}</v-list-item>
				<v-list-item
					href="https://github.com/g1157/opentogethertube-cn/issues"
					target="_blank"
					rel="noopener noreferrer"
					:prepend-icon="mdiBug"
					>{{ $t("nav.bug") }}</v-list-item
				>
				<v-divider class="drawer-divider" />
				<NavCreateRoom
					v-if="!isEdgePreview || identityReady"
					@createtemp="createTempRoom"
					@createperm="createPermanentRoom"
				/>
			</v-list>
			<template #append>
				<div v-if="drawer" class="drawer-account">
					<NotificationBell /><ThemeSwitcher /><NavUser
						@login="openLogin"
						@logout="logout"
					/><LocaleSelector />
				</div>
			</template>
		</v-navigation-drawer>
		<v-main id="main-content" tabindex="-1">
			<p v-if="isEdgePreview && !fullscreen" class="edge-preview-notice">
				{{ $t("edge-preview.notice") }}
				<a class="ml-2" href="/source-code.tar.gz">{{ $t("landing.hero.btns.source") }}</a>
			</p>
			<ClientUpdateNotice />
			<!-- Keying by lowercased room id remounts when switching between rooms while
			     letting canonical-case URL normalization keep the active Room instance alive. -->
			<router-view
				v-if="!isEdgePreview || identityReady"
				:key="
					$route.name === 'room'
						? `room:${String($route.params.roomId ?? '').toLowerCase()}`
						: $route.fullPath
				"
			/>
			<div v-else class="room-creation-progress" role="status">
				<span>{{
					identityFailed ? $t("edge-preview.connection-failed") : $t("common.loading")
				}}</span>
				<v-btn v-if="identityFailed" variant="outlined" @click="loadIdentity()">{{
					$t("common.retry")
				}}</v-btn>
			</div>
		</v-main>
		<v-dialog
			v-model="showCreateRoomForm"
			persistent
			:fullscreen="$vuetify.display.xs"
			:max-width="$vuetify.display.xs ? undefined : 600"
			scrollable
			:aria-label="$t('create-room-form.card-title')"
		>
			<component
				v-if="createForm"
				:is="createForm"
				@roomCreated="showCreateRoomForm = false"
				@cancel="showCreateRoomForm = false"
			/>
			<div v-else class="room-creation-progress" role="status">
				<span>{{ $t("common.loading") }}</span>
				<v-btn variant="outlined" @click="showCreateRoomForm = false">{{
					$t("common.cancel")
				}}</v-btn>
			</div>
		</v-dialog>
		<v-dialog
			v-model="showLogin"
			:fullscreen="$vuetify.display.xs"
			:max-width="$vuetify.display.xs ? undefined : 440"
			scrollable
			:aria-label="$t('nav.login')"
		>
			<component v-if="loginForm" :is="loginForm" @shouldClose="showLogin = false" />
			<div v-else class="room-creation-progress" role="status">
				<span>{{ $t("common.loading") }}</span>
				<v-btn variant="outlined" @click="showLogin = false">{{
					$t("common.cancel")
				}}</v-btn>
			</div>
		</v-dialog>
		<v-overlay class="overlay-loading-create-room" :model-value="miscStore.isLoadingCreateRoom">
			<div class="room-creation-progress" role="status">
				<v-progress-circular color="primary" indeterminate :size="48" />
				<span>{{ $t("quick-room.text") }}</span>
				<v-btn variant="outlined" @click="cancelRoom">{{ $t("common.cancel") }}</v-btn>
			</div>
		</v-overlay>
		<Notifier />
	</v-app>
</template>

<script lang="ts">
import {
	mdiBug,
	mdiHeart,
	mdiPlusBox,
	mdiMenu,
	mdiClose,
	mdiDotsHorizontal,
	mdiGithub,
} from "@mdi/js";
import {
	defineComponent,
	inject,
	onMounted,
	onUnmounted,
	ref,
	shallowRef,
	type Component,
	type Ref,
	computed,
	watch,
	watchEffect,
} from "vue";
import { API } from "@/common-http";
import { clearPushBindingOnLogout, syncPushSubscriptionOnLogin } from "@/util/push-notifications";
import { sfxInjectKey } from "@/plugins/sfx";
import ClientUpdateNotice from "@/components/ClientUpdateNotice.vue";
import { ToastStyle } from "@/models/toast";
import NavUser from "@/components/navbar/NavUser.vue";
import NotificationBell from "@/components/NotificationBell.vue";
import ThemeSwitcher from "@/components/navbar/ThemeSwitcher.vue";
import NavCreateRoom from "@/components/navbar/NavCreateRoom.vue";
import Notifier from "@/components/Notifier.vue";
import { createRoomHelper } from "@/util/roomcreator";
import { useRouter } from "vue-router";
import { useDisplay } from "vuetify";
import logoUrl from "@/assets/logo.svg";
import {
	useSettingsStore,
	useRoomStore,
	useUsersStore,
	useToastStore,
	useMiscStore,
	useAppStore,
	useBlocksStore,
} from "@/store";
import LocaleSelector from "@/components/navbar/LocaleSelector.vue";
import { waitWithin } from "@/util/wait-within";
import { getAuthToken } from "@/util/token";
import { ALL_THEMES, Theme } from "@/stores/settings";
import "@/styles/cinema-fonts.css";
import { isEdgePreview } from "@/edge-preview";
import { useI18n } from "vue-i18n";

const routeTitleKeys: Record<string, string> = {
	"room-list": "nav.browse",
	"my-rooms": "nav.my-rooms",
	"account": "nav.account",
	"attribution": "footer.attribution",
	"not-found": "not-found.title",
	"privacypolicy": "footer.privacy-policy",
	"help": "help.title",
	"password-reset": "page-title.password-reset",
	"playground": "page-title.playground",
	"themes": "page-title.themes",
};

// biome-ignore lint/style/noVueOptionsApi: TODO: convert to setup
const App = defineComponent({
	name: "app",
	components: {
		ClientUpdateNotice,
		NavUser,
		ThemeSwitcher,
		NotificationBell,
		NavCreateRoom,
		Notifier,
		LocaleSelector,
	},
	setup() {
		const settingsStore = useSettingsStore();
		const roomStore = useRoomStore();
		const usersStore = useUsersStore();
		const toastStore = useToastStore();
		const miscStore = useMiscStore();
		const appStore = useAppStore();
		const blocksStore = useBlocksStore();
		const router = useRouter();
		const { t } = useI18n({ useScope: "global" });
		watchEffect(() => {
			const route = router.currentRoute.value;
			const site = t("page-title.site");
			if (route.name === "room") {
				const id = typeof route.params.roomId === "string" ? route.params.roomId : "";
				// Navigation can precede room sync: never reuse the previous room's title.
				const roomTitle =
					roomStore.name.toLowerCase() === id.toLowerCase()
						? roomStore.title.trim() ||
							(roomStore.isTemporary ? t("room.title-temp") : "")
						: "";
				document.title = `${roomTitle || id || t("page-title.room")} · ${site}`;
				return;
			}
			if (route.name === "user-profile") {
				const profileName =
					typeof route.params.username === "string" ? route.params.username.trim() : "";
				document.title = `${profileName || t("profile.eyebrow")} · ${site}`;
				return;
			}
			const titleKey = routeTitleKeys[String(route.name)];
			document.title = titleKey ? `${t(titleKey)} · ${site}` : site;
		});
		const { lgAndUp } = useDisplay();
		let unsubscribe: (() => void) | undefined;
		onUnmounted(() => unsubscribe?.());
		const sfx = inject(sfxInjectKey, null);
		if (sfx) {
			watch(
				() => [settingsStore.sfxEnabled, settingsStore.sfxVolume] as const,
				([enabled, volume]) => {
					sfx.enabled = enabled;
					sfx.volume.value = volume;
				},
				{ immediate: true },
			);
		}
		watch(
			() => appStore.user?.username,
			username => {
				if (username) {
					void blocksStore.loadBlocks();
				} else {
					blocksStore.reset();
				}
			},
			{ immediate: true },
		);
		watch(
			() => settingsStore.theme,
			theme => {
				document.documentElement.dataset.theme = ALL_THEMES.includes(theme)
					? theme
					: Theme.dark;
			},
			{ immediate: true },
		);

		const showCreateRoomForm = computed({
			get: () => miscStore.showCreateRoomForm,
			set: (value: boolean) => miscStore.setCreateRoomForm(value),
		});
		const showLogin = ref(false);
		function dialogForm(open: Ref<boolean>, load: () => Promise<{ default: Component }>) {
			const form = shallowRef<Component>();
			watch(
				open,
				async (visible, _previous, onCleanup) => {
					if (!visible || form.value) {
						return;
					}
					let active = true;
					onCleanup(() => {
						active = false;
					});
					try {
						form.value = (await load()).default;
					} catch {
						if (active) {
							open.value = false;
							toastStore.addToast({
								style: ToastStyle.Error,
								content: t("errors.network"),
								duration: 6000,
							});
						}
					}
				},
				{ immediate: true },
			);
			return form;
		}
		const createForm = dialogForm(
			showCreateRoomForm,
			() => import("@/components/CreateRoomForm.vue"),
		);
		const loginForm = dialogForm(showLogin, () => import("@/components/LogInForm.vue"));
		const drawer = ref(false);
		const showCreateMenu = ref(false);
		const showMoreMenu = ref(false);
		const lifetime = new AbortController();
		onUnmounted(() => lifetime.abort());
		let initialGrant = inject<Promise<void> | null>("initialGrant", null);
		const identityReady = ref(false);
		const identityFailed = ref(false);
		const loadIdentity = async (attempt = 0): Promise<void> => {
			identityFailed.value = false;
			try {
				const grant = initialGrant ?? usersStore.getNewToken();
				initialGrant = null;
				await grant;
				if (lifetime.signal.aborted) {
					return;
				}
				identityReady.value = true;
			} catch {
				// Tunnel blips and rate limits are transient; retry with backoff before
				// surfacing the failure. Room pages retry on their own afterwards.
				if (lifetime.signal.aborted) {
					return;
				}
				if (attempt < 2) {
					await waitWithin(2000 * 2 ** attempt, lifetime.signal);
					if (lifetime.signal.aborted) {
						return;
					}
					await loadIdentity(attempt + 1);
					return;
				}
				identityFailed.value = true;
			}
		};
		watch([() => appStore.fullscreen, () => router.currentRoute.value.fullPath], () => {
			drawer.value = false;
			showCreateMenu.value = false;
			showMoreMenu.value = false;
		});
		watch(lgAndUp, wideScreen => {
			if (wideScreen) {
				drawer.value = false;
			}
		});

		const logout = async () => {
			try {
				await clearPushBindingOnLogout();
				const res = await API.post("/user/logout");
				if (!res.data.success) {
					throw new Error("Logout failed");
				}
				appStore.logout();
			} catch {
				toastStore.addToast({
					style: ToastStyle.Error,
					content: t("errors.network"),
					duration: 6000,
				});
			}
		};

		const cancelRoom = () => {
			miscStore.cancelledRoomCreation();
		};

		const createTempRoom = async () => {
			drawer.value = false;
			await createRoomHelper().catch(() => undefined);
		};
		const createPermanentRoom = () => {
			drawer.value = false;
			showCreateMenu.value = false;
			showCreateRoomForm.value = true;
		};
		const openLogin = () => {
			drawer.value = false;
			showLogin.value = true;
		};
		// The dialog lives in the shell, but the need for it is discovered inside a room (a
		// guest who wants to keep it needs an account first).
		watch(
			() => miscStore.showLoginForm,
			requested => {
				if (!requested) {
					return;
				}
				miscStore.setLoginForm(false);
				openLogin();
			},
		);

		onMounted(async () => {
			unsubscribe = miscStore.$onAction(({ name, args, after }) => {
				if (name === "roomCreated") {
					const payload = args[0] as { name: string };
					after(() => {
						try {
							router.push(`/room/${payload.name}`);
						} catch (e) {
							if (e.name !== "NavigationDuplicated") {
								throw e;
							}
						}
					});
				}
			});

			await loadIdentity();
			if (isEdgePreview || !identityReady.value) {
				return;
			}

			// ask the server if we are logged in or not, and update the client to reflect that status.
			try {
				const token = getAuthToken();
				const current = appStore.user;
				const resp = await API.get("/user", { timeout: 10000, signal: lifetime.signal });
				if (
					lifetime.signal.aborted ||
					token !== getAuthToken() ||
					current !== appStore.user
				) {
					return;
				}
				if (resp.data.loggedIn) {
					const user = { ...resp.data };
					delete user.loggedIn;
					appStore.login(user);
					void syncPushSubscriptionOnLogin();
				}
			} catch {
				toastStore.addToast({
					style: ToastStyle.Error,
					content: t("errors.network"),
					duration: 6000,
				});
			}
		});

		const fullscreen = computed(() => appStore.fullscreen);
		const isCinemaDimmed = computed(
			() =>
				router.currentRoute.value.name === "room" &&
				Boolean(roomStore.currentSource?.id) &&
				!fullscreen.value &&
				settingsStore.cinemaDimmer,
		);

		return {
			isEdgePreview,
			identityReady,
			identityFailed,
			loadIdentity,
			showCreateRoomForm,
			showLogin,
			createForm,
			loginForm,
			drawer,
			showCreateMenu,
			showMoreMenu,
			fullscreen,
			isCinemaDimmed,
			logout,
			cancelRoom,
			createTempRoom,
			createPermanentRoom,
			openLogin,
			logoUrl,
			appStore,
			miscStore,
			roomStore,
			settingsStore,
			toastStore,
			usersStore,
			mdiBug,
			mdiHeart,
			mdiPlusBox,
			mdiMenu,
			mdiClose,
			mdiDotsHorizontal,
			mdiGithub,
		};
	},
});

// biome-ignore lint/style/noVueOptionsApi: TODO: convert to setup
export default App;
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: app-wide theme -->
<style lang="scss">
@use "./fonts.scss";
@use "./common.scss";
@use "./styles/cinema.scss";

.link {
	text-decoration: underline;
	cursor: pointer;
}
.link-invis {
	text-decoration: none;
	color: inherit !important;
}
.side-pad {
	margin: 0 4px;
}
.text-muted {
	opacity: 0.7;
}
.edge-preview-notice {
	padding: 10px 20px;
	margin: 0;
	text-align: center;
	font-size: 0.8rem;
	color: var(--text-secondary);
	background: var(--surface);
	border-bottom: 1px solid var(--line-strong);
}

.ott-app .ott-app-bar {
	border-bottom: 1px solid var(--line);
	background: color-mix(in srgb, var(--background) 84%, transparent);
	backdrop-filter: blur(16px);

	&.is-room-route {
		border-bottom-color: color-mix(in srgb, var(--line) 72%, transparent);
		background: color-mix(in srgb, var(--background) 92%, transparent);
	}
}
.nav-shell {
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	max-width: 1600px;
	padding: 0 20px;
	margin: 0 auto;
}
.nav-brand {
	display: inline-flex;
	align-items: center;
	gap: 9px;
	min-height: 40px;
	flex: 0 1 auto;
	min-width: 0;
	color: var(--foreground) !important;
	font-family: var(--font-display);
	font-size: 1rem;
	font-weight: 600;
	line-height: 1;
	letter-spacing: -0.015em;
	transition: opacity 160ms var(--ease-cinema);

	&:hover {
		opacity: 0.88;
	}
}
.nav-brand img {
	flex-shrink: 0;
	border-radius: 6px;
}
.nav-brand > span {
	min-width: 0;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.nav-links,
.nav-actions {
	display: flex;
	align-items: center;
	gap: 4px;
}
.nav-links {
	margin-left: 16px;
}
.nav-links .nav-link-btn {
	position: relative;
	height: var(--h-ctrl-sm);
	font-size: 0.875rem;
	font-weight: 500;
	color: var(--muted-foreground);
	border-radius: var(--r-sm);

	&:hover {
		color: var(--foreground);
	}
}
.nav-links .v-btn--active {
	color: var(--foreground);

	&::after {
		content: "";
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: -9px;
		height: 1.5px;
		border-radius: var(--r-pill);
		background: var(--primary);
	}
}
.nav-actions {
	margin-left: auto;
	flex-shrink: 0;
}
.nav-create {
	height: var(--h-ctrl-sm);
	margin-right: 4px;
	padding-inline: 12px;
	font-weight: 600;
	letter-spacing: 0;
}
.ott-app .nav-drawer {
	border-right: 1px solid var(--line-strong);

	.v-list-item {
		color: var(--foreground);
	}

	.v-list-item--active {
		color: var(--primary);
	}
}
.drawer-heading,
.drawer-account {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 12px 16px;
}
.drawer-heading {
	color: var(--primary);
	border-bottom: 1px solid var(--line);
}
.drawer-divider {
	margin: 12px 4px;
}
.drawer-account {
	border-top: 1px solid var(--line);
	flex-wrap: wrap;
}
.overlay-loading-create-room {
	align-items: center;
	justify-content: center;
}
.room-creation-progress {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 24px;
	padding: 32px;
	border: 1px solid var(--line-strong);
	border-radius: var(--radius-lg);
	background: var(--card);
	color: var(--foreground);
}
.skip-link {
	position: fixed;
	top: -100px;
	left: 12px;
	z-index: 5000;
	padding: 12px 20px;
	background: var(--primary);
	color: var(--primary-foreground) !important;
}
.skip-link:focus {
	top: 12px;
}

@media (max-width: 959px) {
	.nav-shell {
		gap: 4px;
		padding: 0 8px;
	}
	.nav-brand {
		gap: 8px;
		font-size: clamp(1rem, 4.3vw, 1.18rem);
	}
	.nav-brand img {
		width: 26px;
		height: 26px;
	}
	.nav-actions {
		gap: 0;
		min-width: 0;
	}
	.nav-actions > .v-btn {
		min-width: 48px;
		padding: 0 10px;
	}
}
@media (max-width: 389px) {
	.nav-brand {
		gap: 6px;
		font-size: 0.92rem;
	}
	.nav-brand img {
		width: 22px;
		height: 22px;
	}
}
@media (max-width: 349px) {
	.nav-brand-text {
		display: none;
	}
	.nav-brand {
		justify-content: center;
		width: 42px;
		height: 44px;
	}
}
</style>
