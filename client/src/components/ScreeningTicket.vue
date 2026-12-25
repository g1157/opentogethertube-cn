<template>
	<article
		v-if="remainingMs > 0 && !dismissed"
		class="screening-ticket"
		:class="{ 'is-soon': isSoon }"
		data-cy="screening-ticket"
	>
		<div class="ticket-main">
			<span class="ticket-eyebrow label-mono">{{ $t("room.ticket.eyebrow") }}</span>
			<h3 class="ticket-title">{{ title }}</h3>
			<p class="ticket-meta tabular-nums">
				<span class="ticket-time">{{ formattedTime }}</span>
				<span class="ticket-sep" aria-hidden="true">·</span>
				<span class="ticket-countdown">{{ countdownText }}</span>
			</p>
			<p v-if="noteText" class="ticket-note">{{ noteText }}</p>
		</div>
		<div class="ticket-actions">
			<UiButton
				size="small"
				variant="tonal"
				:prepend-icon="exported ? mdiCheck : mdiCalendarPlus"
				class="ticket-export-btn"
				data-cy="ticket-export-ics"
				@click="exportIcs"
			>
				{{ exported ? $t("room.ticket.added-calendar") : $t("room.ticket.add-calendar") }}
			</UiButton>
			<slot name="action"></slot>
			<UiButton
				icon
				variant="text"
				size="small"
				:aria-label="$t('common.close')"
				data-cy="ticket-dismiss"
				@click="dismissTicket"
			>
				<UiIcon :icon="mdiClose" />
			</UiButton>
		</div>
	</article>
</template>

<script lang="ts" setup>
import { mdiCalendarPlus, mdiCheck, mdiClose } from "@mdi/js";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ToastStyle } from "@/models/toast";
import { useToastStore } from "@/store";
import { downloadScreeningIcs } from "@/util/calendar-ics";
import { screeningTime } from "@/util/room-moments";

const props = withDefaults(
	defineProps<{
		title: string;
		startsAt: number;
		now: number;
		roomUrl: string;
		noteText?: string;
		dismissOnExport?: boolean;
	}>(),
	{
		dismissOnExport: false,
	},
);

const emit = defineEmits<{
	dismiss: [];
	exported: [];
}>();

const { t, locale } = useI18n();
const toastStore = useToastStore();

function readDismissed(key: string): boolean {
	try {
		return sessionStorage.getItem(key) === "1";
	} catch {
		return false;
	}
}

const dismissKey = computed(() => `ott:ticket-dismissed:${props.roomUrl}:${props.startsAt}`);
const dismissed = ref(readDismissed(dismissKey.value));
const exported = ref(false);

watch(dismissKey, nextKey => {
	dismissed.value = readDismissed(nextKey);
	exported.value = false;
});

const remainingMs = computed(() => props.startsAt - props.now);
const remainingMinutes = computed(() => Math.ceil(remainingMs.value / 60_000));
const isSoon = computed(() => remainingMinutes.value <= 15);
const formattedTime = computed(() => screeningTime(props.startsAt, locale.value));

const countdownText = computed(() => {
	const totalMinutes = remainingMinutes.value;
	if (totalMinutes < 60) {
		return t("room.ticket.in-minutes", { n: totalMinutes });
	}
	if (totalMinutes < 24 * 60) {
		const h = Math.floor(totalMinutes / 60);
		const m = totalMinutes % 60;
		return t("room.ticket.in-hours-minutes", { h, m });
	}
	const n = Math.floor(totalMinutes / (24 * 60));
	return t("room.ticket.in-days", { n });
});

function dismissTicket(): void {
	dismissed.value = true;
	try {
		sessionStorage.setItem(dismissKey.value, "1");
	} catch {
		// Ignore storage failures in restricted browsing contexts.
	}
	emit("dismiss");
}

function exportIcs(): void {
	downloadScreeningIcs({
		title: props.title,
		roomUrl: props.roomUrl,
		startsAt: props.startsAt,
		description: props.noteText,
	});
	toastStore.addToast({
		style: ToastStyle.Success,
		content: t("room.ticket.exported-toast"),
		duration: 3500,
	});
	exported.value = true;
	emit("exported");
	if (props.dismissOnExport) {
		dismissTicket();
	}
}
</script>

<style lang="scss" scoped>
.screening-ticket {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: space-between;
	flex-wrap: wrap;
	gap: 12px 20px;
	padding: 14px 16px 14px 20px;
	overflow: hidden;
	background: var(--card);
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	color: var(--foreground);
	transition: border-color 0.2s ease;

	&::before {
		content: "";
		position: absolute;
		inset: 0 auto 0 0;
		width: 3px;
		background: var(--signal, var(--primary));
	}
}

.screening-ticket.is-soon {
	border-color: color-mix(in srgb, var(--primary) 55%, var(--line));

	&::before {
		background: var(--primary);
	}
}

.ticket-main {
	min-width: 0;
	flex: 1 1 220px;
	display: grid;
	gap: 3px;
}

.ticket-eyebrow {
	color: var(--primary);
	text-transform: uppercase;
}

.ticket-title {
	margin: 0;
	font-size: 1rem;
	line-height: 1.35;
	color: var(--foreground);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ticket-meta {
	margin: 0;
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px;
	font-size: 0.85rem;
	color: var(--muted-foreground);
}

.ticket-countdown {
	color: var(--primary);
	font-weight: 550;
}

.ticket-note {
	margin: 2px 0 0;
	font-size: 0.84rem;
	color: var(--muted-foreground);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ticket-actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
}

.ticket-export-btn {
	color: var(--foreground);
}

@media (pointer: coarse) {
	.ticket-actions :deep(.ott-btn),
	.ticket-actions button {
		min-height: 40px;
	}
}
</style>
