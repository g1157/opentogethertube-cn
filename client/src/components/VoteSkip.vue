<template>
	<Transition appear name="banner">
		<v-banner
			lines="one"
			density="compact"
			class="vote-skip"
			v-if="roomStore.enableVoteSkip && currentVotes > 0"
		>
			<v-banner-text>
				{{ $t("vote-skip.remaining", { count: votesRemaining }) }}
			</v-banner-text>
		</v-banner>
	</Transition>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useRoomStore, useUsersStore } from "@/store";
import { voteSkipThreshold, countEligibleVoters } from "ott-common/voteskip";

const roomStore = useRoomStore();
const usersStore = useUsersStore();

const votesRemaining = computed(() => {
	const users = Array.from(usersStore.users.values());
	const eligibleVoters = countEligibleVoters(users, roomStore.grants);
	return voteSkipThreshold(eligibleVoters) - roomStore.votesToSkip.size;
});

const currentVotes = computed(() => {
	return roomStore.votesToSkip.size;
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./banner-transitions.scss";
</style>
