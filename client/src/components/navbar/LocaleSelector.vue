<template>
	<v-select
		class="locale-selector"
		variant="outlined"
		density="compact"
		hide-details
		:menu-props="{
			minWidth: 160,
			maxWidth: 320,
			maxHeight: 320,
			location: 'bottom end',
			offset: 6,
			scrollStrategy: 'reposition',
		}"
		:menu="menuOpen"
		@update:menu="menuOpen = $event"
		:aria-label="$t('common.language')"
		item-title="text"
		:items="locales"
		v-model="locale"
	>
		<template #item="{ props: itemProps, item }">
			<v-list-item
				v-bind="itemProps"
				:subtitle="item.raw.partial ? $t('common.partial-translation') : undefined"
			/>
		</template>
	</v-select>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { loadLanguageAsync, selectedLanguage } from "@/i18n";
import { useStore } from "@/store";

// English and Simplified Chinese are complete; the other translations only cover a part of
// the interface, which the menu says out loud instead of pretending otherwise.
const locales = [
	// The fork's primary audience first: Chinese is the complete translation most visitors want.
	{
		text: "简体中文",
		value: "zh-CN",
		partial: false,
	},
	{
		text: "English",
		value: "en",
		partial: false,
	},
	{
		text: "Deutsch",
		value: "de",
		partial: true,
	},
	{
		text: "Français",
		value: "fr",
		partial: true,
	},
	{
		text: "Русский",
		value: "ru",
		partial: true,
	},
	{
		text: "Español",
		value: "es",
		partial: true,
	},
	{
		text: "Português",
		value: "pt-br",
		partial: true,
	},
];

const store = useStore();
const route = useRoute();
const menuOpen = ref(false);
watch([() => store.state.fullscreen, () => route.fullPath], () => {
	menuOpen.value = false;
});
const locale = computed({
	get: () => selectedLanguage.value,
	set: (language: string) => {
		void loadLanguageAsync(language).then(active => {
			if (selectedLanguage.value === active) {
				store.commit("settings/UPDATE", { locale: active });
			}
		});
	},
});
</script>

<style scoped>
.locale-selector {
	width: 132px;
	flex: 0 0 132px;
	font-size: 0.85rem;
}
</style>
