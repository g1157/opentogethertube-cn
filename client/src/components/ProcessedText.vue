<template>
	<span data-cy="processed-text">
		<span v-for="(item, index) in content" :key="index">
			<span v-if="item.type === 'text'">{{ item.text }}</span>
			<a
				v-else-if="item.type === 'link'"
				class="link text-primary"
				:href="item.text"
				:target="showAddQueueTooltip ? undefined : '_blank'"
				rel="noopener noreferrer"
				@click="e => onLinkClick(e, item.text)"
			>
				<span>
					{{ item.text }}
					<v-tooltip location="top" activator="parent" v-if="showAddQueueTooltip">
						<span>{{ $t("processed-text.link-hint") }}</span>
					</v-tooltip>
				</span>
			</a>
		</span>
	</span>
</template>

<script lang="ts" setup>
import { computed } from "vue";

const urlRegex = /(https?:\/\/[^\s]+)/;
const TRAILING_PUNCTUATION = /[.,;:!?)'"\]。，；：！？）】》」』]+$/;

interface ContentItem {
	type: "text" | "link";
	text: string;
}

const props = withDefaults(
	defineProps<{
		text: string;
		showAddQueueTooltip?: boolean;
	}>(),
	{
		showAddQueueTooltip: true,
	},
);

const emit = defineEmits<{
	"link-click": [link: string];
}>();

function onLinkClick(e: Event, link: string) {
	if (props.showAddQueueTooltip) {
		e.preventDefault();
		e.stopPropagation();
		emit("link-click", link);
	}
}

const content = computed<ContentItem[]>(() => {
	const items: ContentItem[] = [];
	const source = props.text;
	if (!source) {
		return items;
	}
	let match: RegExpExecArray | null;
	let index = 0;
	let loop = 0;
	// biome-ignore lint/suspicious/noAssignInExpressions: incremental URL scanner
	while ((match = urlRegex.exec(source.substring(index))) !== null) {
		if (match.index > 0) {
			items.push({
				type: "text",
				text: source.slice(index, index + match.index),
			});
		}
		const rawUrl = match[0];
		const cleanedUrl = rawUrl.replace(TRAILING_PUNCTUATION, "") || rawUrl;
		items.push({ type: "link", text: cleanedUrl });
		index += match.index + cleanedUrl.length;
		loop++;
		if (loop > 10) {
			break;
		}
	}
	if (index < source.length) {
		items.push({ type: "text", text: source.substring(index) });
	}
	return items;
});
</script>

<style lang="scss" scoped>
@use "../variables.scss";
</style>
