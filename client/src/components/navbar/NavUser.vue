<template>
	<UiButton v-if="isEdgePreview" class="nav-user" variant="text" to="/my-rooms">
		{{ $t("edge-preview.guest") }}
	</UiButton>
	<UiMenu
		v-else-if="appStore.user"
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:max-width="320"
		:max-height="360"
		scroll-strategy="reposition"
	>
		<template v-slot:activator="{ props }">
			<UiButton
				class="nav-user"
				variant="text"
				v-bind="props"
				:key="appStore.user.username"
				:aria-label="appStore.user.username"
				data-cy="user-logged-in"
			>
				<UserAvatar :name="appStore.user.username" size="sm" class="nav-user-avatar" />
				<span class="nav-user-name">{{ appStore.user.username }}</span>
			</UiButton>
		</template>
		<UiList two-line max-width="400">
			<UiListItem to="/account">
				<UiListItemTitle>{{ $t("nav.account") }}</UiListItemTitle>
			</UiListItem>
			<UiListItem @click="goLoginDiscord" v-if="!appStore.user.discordLinked">
				<UiListItemTitle>{{ $t("nav.link-discord") }}</UiListItemTitle>
			</UiListItem>
			<UiListItem @click="$emit('logout')">
				<UiListItemTitle>{{ $t("nav.logout") }}</UiListItemTitle>
			</UiListItem>
		</UiList>
	</UiMenu>
	<UiButton
		class="nav-user"
		variant="text"
		@click="$emit('login')"
		data-cy="user-logged-out"
		v-else
	>
		{{ $t("nav.login") }}
	</UiButton>
</template>

<script lang="ts" setup>
import { ref, watch } from "vue";
import { useRoute } from "vue-router";
import { goLoginDiscord } from "@/util/discord";
import { useAppStore } from "@/store";
import { isEdgePreview } from "@/edge-preview";
import UserAvatar from "@/components/UserAvatar.vue";

defineEmits(["login", "logout"]);
const appStore = useAppStore();
const route = useRoute();
const menuOpen = ref(false);
watch([() => appStore.fullscreen, () => appStore.user?.username, () => route.fullPath], () => {
	menuOpen.value = false;
});
</script>

<style scoped>
.nav-user {
	max-width: 176px;
	min-height: 40px;
	padding-inline: 8px;
	gap: 8px;
}
.nav-user-name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
@media (max-width: 520px) {
	.nav-user {
		min-width: 40px;
		padding-inline: 6px;
	}
	.nav-user-name {
		display: none;
	}
}
</style>
