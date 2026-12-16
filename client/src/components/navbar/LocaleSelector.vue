<template>
	<v-menu
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:min-width="180"
		:max-width="260"
		:max-height="340"
		scroll-strategy="reposition"
	>
		<template #activator="{ props }">
			<v-btn
				class="locale-selector-btn"
				icon
				size="small"
				variant="text"
				v-bind="props"
				data-cy="locale-selector"
				:aria-label="$t('common.language')"
			>
				<v-icon :icon="mdiTranslate" size="20" />
				<v-tooltip activator="parent" location="bottom" :disabled="!canHover || menuOpen">
					{{ currentLocaleLabel }}
				</v-tooltip>
			</v-btn>
		</template>
		<v-list density="compact">
			<v-list-item
				v-for="item in locales"
				:key="item.value"
				:active="item.value === locale"
				:subtitle="item.partial ? $t('common.partial-translation') : undefined"
				:data-cy="`locale-option-${item.value}`"
				@click="selectLocale(item.value)"
			>
				<v-list-item-title>{{ item.text }}</v-list-item-title>
				<template #append>
					<v-icon v-if="item.value === locale" :icon="mdiCheck" size="small" />
				</template>
			</v-list-item>
		</v-list>
	</v-menu>
</template>

<script lang="ts" setup>
import { mdiCheck, mdiTranslate } from "@mdi/js";
import { useMediaQuery } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { loadLanguageAsync, selectedLanguage } from "@/i18n";
import { useSettingsStore, useAppStore } from "@/store";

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

const settingsStore = useSettingsStore();
const appStore = useAppStore();
const route = useRoute();
const menuOpen = ref(false);
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
watch([() => appStore.fullscreen, () => route.fullPath], () => {
	menuOpen.value = false;
});
const locale = computed(() => selectedLanguage.value);
const currentLocaleLabel = computed(
	() => locales.find(item => item.value === locale.value)?.text ?? locale.value,
);

function selectLocale(language: string) {
	menuOpen.value = false;
	void loadLanguageAsync(language).then(active => {
		if (selectedLanguage.value === active) {
			settingsStore.update({ locale: active });
		}
	});
}
</script>

<style scoped>
.locale-selector-btn {
	width: 36px;
	height: 36px;
}
</style>
