<template>
	<v-dialog
		:model-value="modelValue"
		@update:model-value="emit('update:modelValue', $event)"
		:fullscreen="$vuetify.display.xs"
		:max-width="$vuetify.display.xs ? undefined : 560"
		scrollable
	>
		<v-card>
			<v-card-title class="shortcuts-header">
				<span>{{ $t("player.shortcuts.title") }}</span>
				<v-btn
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					@click="emit('update:modelValue', false)"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</v-card-title>
			<v-divider />
			<v-card-text>
				<p class="shortcut-intro">{{ $t("player.shortcuts.gestures") }}</p>
				<p class="shortcut-intro">{{ $t("player.shortcuts.chat-hint") }}</p>
				<table class="player-shortcuts-table">
					<thead>
						<tr>
							<th scope="col">{{ $t("player.shortcuts.col-key") }}</th>
							<th scope="col">{{ $t("player.shortcuts.col-action") }}</th>
						</tr>
					</thead>
					<tbody>
						<tr v-for="item in shortcuts" :key="item.label">
							<td class="shortcut-keys">
								<kbd v-for="cap in item.keys" :key="cap" class="shortcut-kbd">{{
									item.keyI18n ? $t(cap) : cap
								}}</kbd>
							</td>
							<td>{{ $t(`player.shortcuts.${item.label}`) }}</td>
						</tr>
					</tbody>
				</table>
				<p class="shortcut-intro">{{ $t("player.shortcuts.scope") }}</p>
			</v-card-text>
			<v-divider />
			<v-card-actions>
				<v-spacer />
				<v-btn variant="flat" color="primary" @click="emit('update:modelValue', false)">{{
					$t("common.close")
				}}</v-btn>
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<script setup lang="ts">
import { mdiClose } from "@mdi/js";

defineProps<{ modelValue: boolean }>();
const emit = defineEmits(["update:modelValue"]);

interface ShortcutRow {
	keys: string[];
	label: string;
	keyI18n?: boolean;
}

const shortcuts: ShortcutRow[] = [
	{ keys: ["Space", "K"], label: "play-pause" },
	{ keys: ["←", "→", "J", "L"], label: "seek-step" },
	{ keys: ["player.shortcuts.key-hold-right"], label: "speed-hold", keyI18n: true },
	{ keys: ["[", "]", "Shift + ,", "Shift + ."], label: "speed-step" },
	{ keys: ["Home"], label: "start" },
	{ keys: ["End"], label: "skip" },
	{ keys: ["↑", "↓"], label: "volume" },
	{ keys: ["M"], label: "mute" },
	{ keys: ["C"], label: "subtitles" },
	{ keys: ["D"], label: "danmaku" },
	{ keys: ["P"], label: "pip" },
	{ keys: ["W"], label: "theater" },
	{ keys: ["F"], label: "fullscreen" },
	{ keys: ["N"], label: "sidebar" },
	{ keys: ["T"], label: "chat" },
	{ keys: ["Enter"], label: "chat-type" },
	{ keys: ["V"], label: "voice" },
	{ keys: ["S"], label: "room-settings" },
	{ keys: ["I", "player.shortcuts.key-right-click"], label: "stats", keyI18n: true },
	{ keys: ["Ctrl / ⌘ + K"], label: "command-palette" },
	{ keys: ["Esc"], label: "escape" },
	{ keys: ["?"], label: "help" },
];
</script>

<style scoped>
.shortcuts-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
}

.player-shortcuts-table {
	width: 100%;
	border-collapse: collapse;
}

.player-shortcuts-table thead th {
	padding: 6px 8px;
	border-bottom: 1px solid var(--line-strong);
	color: var(--signal);
	font-family: var(--font-mono);
	font-size: 0.72rem;
	font-weight: 600;
	letter-spacing: 0.08em;
	text-align: left;
	text-transform: uppercase;
}

.player-shortcuts-table tbody tr {
	border-bottom: 1px solid var(--line);
}

.player-shortcuts-table td {
	padding: 8px;
	vertical-align: middle;
}

.shortcut-keys {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	white-space: nowrap;
}

.shortcut-kbd {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 1.65rem;
	padding: 2px 7px;
	border: 1px solid var(--line-strong);
	border-bottom-width: 2px;
	border-radius: 5px;
	background: var(--surface-2);
	color: var(--foreground);
	font-family: var(--font-mono);
	font-size: 0.75rem;
	line-height: 1.4;
	box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--foreground) 12%, transparent);
}

.shortcut-intro {
	margin: 12px 0;
	color: var(--muted-foreground);
	font-size: 0.9rem;
	line-height: 1.6;
}
</style>
