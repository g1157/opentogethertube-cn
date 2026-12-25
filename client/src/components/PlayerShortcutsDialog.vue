<template>
	<UiDialog
		:model-value="modelValue"
		@update:model-value="emit('update:modelValue', $event)"
		max-width="560"
		scrollable
	>
		<UiCard>
			<div class="ott-dialog-header">
				<UiCardTitle>{{ $t("player.shortcuts.title") }}</UiCardTitle>
				<UiButton
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					@click="emit('update:modelValue', false)"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</div>
			<UiCardText>
				<p class="shortcut-intro">{{ $t("player.shortcuts.gestures") }}</p>
				<p class="shortcut-intro">{{ $t("player.shortcuts.chat-hint") }}</p>
				<table class="player-shortcuts-table">
					<tbody>
						<tr v-for="[keys, label] in shortcuts" :key="label">
							<td>
								<kbd>{{ keys }}</kbd>
							</td>
							<td>{{ $t(`player.shortcuts.${label}`) }}</td>
						</tr>
					</tbody>
				</table>
				<p class="shortcut-intro">{{ $t("player.shortcuts.scope") }}</p>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton @click="emit('update:modelValue', false)">{{
					$t("common.close")
				}}</UiButton>
			</UiCardActions>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";

defineProps<{ modelValue: boolean }>();
const emit = defineEmits(["update:modelValue"]);
const shortcuts = [
	["Space / K", "play-pause"],
	["← / → · J / L", "seek-step"],
	["→ 长按 / Hold →", "speed-hold"],
	["↑ / ↓", "volume"],
	["M", "mute"],
	["D", "danmaku"],
	["Shift+D", "cinema-dimmer"],
	["F", "fullscreen"],
	["Esc", "escape"],
	["T", "chat"],
	["Enter", "chat-type"],
	["Home", "start"],
	["End", "skip"],
	["?", "help"],
	["右键 / Right-click", "stats"],
];
</script>

<style scoped>
.player-shortcuts-table {
	width: 100%;
	border-collapse: collapse;
}
.player-shortcuts-table td {
	padding: 6px 8px;
}
.player-shortcuts-table td:first-child {
	white-space: nowrap;
}
.shortcut-intro {
	margin: 12px 0;
	line-height: 1.6;
}
</style>
