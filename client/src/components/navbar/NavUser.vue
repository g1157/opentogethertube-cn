<template>
	<v-btn v-if="isEdgePreview" class="nav-user" variant="text" to="/my-rooms">
		{{ $t("edge-preview.guest") }}
	</v-btn>
	<v-menu
		v-else-if="appStore.user"
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:max-width="320"
		:max-height="360"
		scroll-strategy="reposition"
	>
		<template v-slot:activator="{ props }">
			<v-btn
				class="nav-user"
				variant="text"
				v-bind="props"
				:key="appStore.user.username"
				:aria-label="appStore.user.username"
				data-cy="user-logged-in"
			>
				<UserAvatar :name="appStore.user.username" size="sm" class="nav-user-avatar" />
				<span class="nav-user-name">{{ appStore.user.username }}</span>
			</v-btn>
		</template>
		<v-list two-line max-width="400">
			<v-list-item to="/account">
				<v-list-item-title>{{ $t("nav.account") }}</v-list-item-title>
			</v-list-item>
			<v-list-item @click="goLoginDiscord" v-if="!appStore.user.discordLinked">
				<v-list-item-title>{{ $t("nav.link-discord") }}</v-list-item-title>
			</v-list-item>
			<v-list-item @click="$emit('logout')">
				<v-list-item-title>{{ $t("nav.logout") }}</v-list-item-title>
			</v-list-item>
		</v-list>
	</v-menu>
	<v-btn class="nav-user" variant="text" @click="$emit('login')" data-cy="user-logged-out" v-else>
		{{ $t("nav.login") }}
	</v-btn>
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
}
.nav-user :deep(.v-btn__content) {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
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
