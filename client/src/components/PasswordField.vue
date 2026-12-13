<template>
	<v-text-field v-bind="$attrs" v-model="model" :type="visible ? 'text' : 'password'">
		<template #append-inner>
			<v-btn
				type="button"
				:icon="visible ? mdiEyeOffOutline : mdiEyeOutline"
				variant="text"
				size="small"
				density="compact"
				:aria-label="$t(visible ? 'room-password.hide' : 'room-password.show')"
				:aria-pressed="visible"
				:data-cy="toggleDataCy"
				@click="visible = !visible"
			/>
		</template>
	</v-text-field>
</template>

<script lang="ts" setup>
import { mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { ref } from "vue";

defineOptions({ inheritAttrs: false });

const model = defineModel<string>({ default: "" });
defineProps<{
	toggleDataCy?: string;
}>();

const visible = ref(false);

function resetVisibility() {
	visible.value = false;
}

defineExpose({ resetVisibility });
</script>
