<template>
	<UiListItem :role="menuRole" @click="$emit('createtemp')">
		<template #prepend>
			<UiIcon :icon="mdiPlusBox" />
		</template>
		<UiListItemTitle>{{ $t("nav.create.temp") }}</UiListItemTitle>
		<UiListItemSubtitle class="text-muted">
			{{ $t("nav.create.temp-desc") }}
		</UiListItemSubtitle>
	</UiListItem>
	<UiListItem :role="menuRole" @click="$emit('createperm')">
		<template #prepend>
			<UiIcon :icon="mdiPlusBox" />
		</template>
		<UiListItemTitle>{{ $t("nav.create.perm") }}</UiListItemTitle>
		<UiListItemSubtitle class="text-muted">
			{{ $t("nav.create.perm-desc") }}
		</UiListItemSubtitle>
	</UiListItem>
</template>

<script lang="ts" setup>
import { mdiPlusBox } from "@mdi/js";
/**
 * The items live in two different parents: a `role="menu"` dropdown and the navigation
 * drawer. A `menuitem` is only valid inside a menu, so the role is opt-in and the drawer
 * leaves it out (its list is a plain navigation list).
 */
withDefaults(
	defineProps<{
		menuRole?: string;
	}>(),
	{
		menuRole: undefined,
	},
);
defineEmits(["createtemp", "createperm"]);
</script>

<style scoped>
.ott-list-item-subtitle {
	white-space: normal;
	-webkit-line-clamp: unset;
	line-height: 1.6;
	padding-top: 4px;
}
</style>
