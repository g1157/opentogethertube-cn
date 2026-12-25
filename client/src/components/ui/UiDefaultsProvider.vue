<template>
	<slot></slot>
</template>

<script lang="ts" setup>
import { computed, inject, provide } from "vue";
import { UiDefaultsKey, type UiDefaultsMap } from "./ui-context";

const props = defineProps<{
	defaults?: UiDefaultsMap;
}>();

const parentDefaults = inject(UiDefaultsKey, null);

const merged = computed<UiDefaultsMap>(() => ({
	...(parentDefaults?.value ?? {}),
	...(props.defaults ?? {}),
}));

provide(UiDefaultsKey, merged);
</script>
