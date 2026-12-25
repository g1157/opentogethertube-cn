<template>
	<span data-cy="processed-text">
		<span v-for="(item, index) in content" :key="index">
			<span v-if="item.type === 'text'">{{ item.text }}</span>
			<span v-else-if="item.type === 'mention'" class="mention">{{ item.text }}</span>
			<a
				v-else-if="item.type === 'link'"
				class="link text-primary"
				:href="item.text"
				rel="noopener noreferrer"
				@click="e => onLinkClick(e, item.text)"
			>
				<span>
					{{ item.text }}
					<UiTooltip top activator="parent" v-if="showAddQueueTooltip">
						<span>{{ $t("processed-text.link-hint") }}</span>
					</UiTooltip>
				</span>
			</a>
		</span>
	</span>
</template>

<script lang="ts" setup>
import { ref, onMounted, watch, type Ref, toRefs } from "vue";

const urlRegex = /(https?:\/\/[^\s]+)/;
const mentionRegex = /(@[^\s@]+)/;

interface ContentItem {
	type: "text" | "link" | "mention";
	text: string;
}

const props = withDefaults(
	defineProps<{
		text: string;
		showAddQueueTooltip?: boolean;
		highlightMentions?: boolean;
	}>(),
	{
		showAddQueueTooltip: true,
		highlightMentions: false,
	},
);

const emit = defineEmits<{
	"link-click": [link: string];
}>();

const { text } = toRefs(props);
const content: Ref<ContentItem[]> = ref([]);

function onLinkClick(e: Event, link: string) {
	if (props.showAddQueueTooltip) {
		e.preventDefault();
		e.stopPropagation();
		emit("link-click", link);
	}
}

function pushText(text: string) {
	if (!props.highlightMentions) {
		content.value.push({ type: "text", text });
		return;
	}
	let lastIndex = 0;
	const matches = text.matchAll(new RegExp(mentionRegex.source, "g"));
	for (const match of matches) {
		const index = match.index ?? 0;
		if (index > lastIndex) {
			content.value.push({ type: "text", text: text.slice(lastIndex, index) });
		}
		content.value.push({ type: "mention", text: match[0] });
		lastIndex = index + match[0].length;
	}
	if (lastIndex < text.length) {
		content.value.push({ type: "text", text: text.slice(lastIndex) });
	}
}

function processText() {
	content.value = [];
	if (!text.value) {
		return;
	}
	let match;
	let index = 0;
	let loop = 0;
	// biome-ignore lint/suspicious/noAssignInExpressions: biome migration
	while ((match = urlRegex.exec(text.value.substring(index))) !== null) {
		// console.log("msg:", this.text, "match", match, "content", this.content);
		if (match.index > 0) {
			pushText(text.value.slice(index, index + match.index));
		}
		content.value.push({ type: "link", text: match[0] });
		index += match.index + match[0].length;
		loop++;
		if (loop > 10) {
			break;
		}
	}
	if (index < text.value.length) {
		pushText(text.value.substring(index));
	}
}

onMounted(() => {
	processText();
});

watch(text, () => {
	processText();
});
</script>

<style lang="scss" scoped>
@use "../variables.scss";

.mention {
	color: rgb(var(--v-theme-primary));
	font-weight: 600;
}
</style>
