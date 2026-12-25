<template>
	<div
		:class="cn('ott-slider flex w-full min-w-0 flex-1 flex-col gap-1', !hideDetails && 'pb-2')"
	>
		<div class="flex w-full min-w-0 items-center gap-2">
			<slot name="prepend"></slot>
			<SliderRoot
				:model-value="sliderArray"
				:min="numericMin"
				:max="numericMax"
				:step="numericStep"
				:disabled="disabled"
				:aria-label="ariaLabel ?? label"
				class="relative flex h-5 w-full min-w-0 flex-1 cursor-pointer touch-none items-center select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"
				@update:model-value="onUpdate"
				@value-commit="onCommit"
				@pointerdown="emit('start', numericValue)"
			>
				<SliderTrack
					class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--foreground)_22%,transparent)]"
					:style="trackColor ? { backgroundColor: trackColor } : undefined"
				>
					<SliderRange
						class="absolute h-full rounded-full bg-[var(--primary)]"
						:style="resolvedColor ? { backgroundColor: resolvedColor } : undefined"
					/>
				</SliderTrack>
				<SliderThumb
					:aria-label="ariaLabel ?? label"
					:aria-valuetext="ariaValuetext"
					class="block h-3.5 w-3.5 rounded-full border-2 border-[var(--primary)] bg-[var(--foreground)] shadow transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-50"
					:style="resolvedColor ? { borderColor: resolvedColor } : undefined"
				/>
			</SliderRoot>
			<slot name="append"></slot>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from "reka-ui";
import { cn, resolveColorVar } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: number;
		min?: number | string;
		max?: number | string;
		step?: number | string;
		disabled?: boolean;
		color?: string;
		trackColor?: string;
		thumbSize?: number | string;
		trackSize?: number | string;
		thumbLabel?: boolean | string;
		hideDetails?: boolean | "auto";
		density?: string;
		label?: string;
		ariaLabel?: string;
		ariaValuetext?: string;
	}>(),
	{
		modelValue: 0,
		min: 0,
		max: 100,
		step: 1,
		disabled: false,
		hideDetails: false,
	},
);

const emit = defineEmits<{
	(e: "update:modelValue", value: number): void;
	(e: "start", value: number): void;
	(e: "end", value: number): void;
}>();

const numericMin = computed(() => Number(props.min));
const numericMax = computed(() => Number(props.max));
const numericStep = computed(() => Number(props.step));
const numericValue = computed(() => Number(props.modelValue ?? 0));
const sliderArray = computed(() => [numericValue.value]);
const resolvedColor = computed(() => resolveColorVar(props.color));

function onUpdate(values: number[] | undefined) {
	if (!values || values.length === 0) {
		return;
	}
	emit("update:modelValue", values[0]);
}

function onCommit(values: number[]) {
	if (values.length > 0) {
		emit("end", values[0]);
	}
}
</script>
