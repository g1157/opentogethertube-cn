<template>
	<div class="disconnected" role="alert">
		<div class="disconnected-card">
			<h1>{{ $t("connect-overlay.title") }}</h1>
			<p class="dc-reason">{{ reasonText }}</p>
			<div class="disconnected-actions">
				<v-btn
					v-if="needsPassword"
					color="primary"
					variant="flat"
					data-cy="btn-reenter-room-password"
					@click="emit('enter-password')"
				>
					{{ $t("room-password.enter-action") }}
				</v-btn>
				<v-btn v-if="canReconnect" color="primary" variant="flat" @click="reconnect">{{
					$t("connect-overlay.reconnect")
				}}</v-btn>
				<v-btn variant="outlined" to="/rooms">{{
					$t("connect-overlay.find-another")
				}}</v-btn>
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useConnection } from "@/plugins/connection";
import { OttWebsocketError } from "ott-common/models/types";

const emit = defineEmits<{
	(e: "enter-password"): void;
}>();

const { t } = useI18n();
const connection = useConnection();
const route = useRoute();

// A generic close is worth another attempt; explicit kicks and missing rooms are not.
const canReconnect = computed(() => connection.kickReason.value === OttWebsocketError.UNKNOWN);
const needsPassword = computed(
	() => connection.kickReason.value === OttWebsocketError.ROOM_PASSWORD_REQUIRED,
);

const reasonText = computed(() => {
	if (connection.kickReason.value) {
		return t(`connect-overlay.dc-reasons.${connection.kickReason.value}`);
	}
	return t("connect-overlay.dc-reasons.unknown");
});

function reconnect() {
	const roomId = route.params.roomId;
	if (typeof roomId === "string" && roomId.length > 0) {
		connection.connect(roomId);
	}
}
</script>

<style lang="scss" scoped>
.disconnected {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 55vh;
	width: 100%;
	padding: 2rem 1rem;
}

.disconnected-card {
	display: flex;
	flex-direction: column;
	align-items: center;
	width: min(100%, 34rem);
	padding: 2rem 1.75rem;
	border: 1px solid var(--line-strong);
	border-radius: 0.75rem;
	background: var(--card);
	text-align: center;
	box-shadow: var(--shadow-panel);

	h1 {
		margin: 0 0 0.75rem;
		font-size: clamp(1.4rem, 3vw, 1.85rem);
		color: var(--foreground);
	}

	.dc-reason {
		margin: 0 0 1.5rem;
		max-width: 480px;
		color: var(--muted-foreground);
		line-height: 1.6;
	}

	.disconnected-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 12px;
	}
}
</style>
