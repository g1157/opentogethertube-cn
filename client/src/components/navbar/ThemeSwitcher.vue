<template>
	<UiMenu
		v-model="open"
		location="bottom end"
		:offset="8"
		:max-width="280"
		:max-height="380"
		scroll-strategy="reposition"
	>
		<template #activator="{ props }">
			<UiButton
				icon
				size="small"
				variant="text"
				v-bind="props"
				data-cy="theme-switcher"
				:aria-label="$t('client-settings.theme')"
			>
				<UiIcon :icon="mdiThemeLightDark" size="20" />
				<UiTooltip activator="parent" location="bottom" :disabled="!canHover || open">
					{{ $t("client-settings.theme") }}
				</UiTooltip>
			</UiButton>
		</template>
		<UiList density="compact">
			<!-- Each row previews its own palette, so the list reads as swatches rather than
			     colour names. -->
			<UiThemeProvider
				v-for="item in themes"
				:key="item.value"
				:theme="item.value"
				with-background
			>
				<UiListItem
					:active="item.value === theme"
					:data-cy="`theme-option-${item.value}`"
					@click="select(item.value)"
				>
					<UiListItemTitle>{{ item.title }}</UiListItemTitle>
					<template #append>
						<UiIcon v-if="item.value === theme" :icon="mdiCheck" size="small" />
					</template>
				</UiListItem>
			</UiThemeProvider>
		</UiList>
	</UiMenu>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { mdiCheck, mdiThemeLightDark } from "@mdi/js";
import { useSettingsStore } from "@/store";
import { Theme } from "@/stores/settings";
import { enumKeys } from "@/util/misc";

const settingsStore = useSettingsStore();
const { t } = useI18n();
const open = ref(false);
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const theme = computed(() => settingsStore.theme);
const themes = computed(() =>
	enumKeys(Theme).map(value => ({
		title: t(`client-settings.themes.${value}`),
		value,
	})),
);

function select(value: Theme) {
	settingsStore.update({ theme: value });
	open.value = false;
}
</script>
