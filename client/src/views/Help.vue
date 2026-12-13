<template>
	<section class="help-page">
		<PageHeader :title="$t('help.title')" :description="$t('help.intro')" />

		<div class="help-sections">
			<article class="help-card">
				<h2>{{ $t("help.add.title") }}</h2>
				<p>{{ $t("help.add.text") }}</p>
				<ul>
					<li v-for="key in addItems" :key="key">{{ $t(`help.add.items.${key}`) }}</li>
				</ul>
				<p class="note">{{ $t("help.add.note") }}</p>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.playback.title") }}</h2>
				<p>{{ $t("help.playback.text") }}</p>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.buffering.title") }}</h2>
				<ul>
					<li v-for="key in bufferingItems" :key="key">
						{{ $t(`help.buffering.items.${key}`) }}
					</li>
				</ul>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.enhance.title") }}</h2>
				<p>{{ $t("help.enhance.text") }}</p>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.shortcuts.title") }}</h2>
				<p>{{ $t("help.shortcuts.text") }}</p>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.rooms.title") }}</h2>
				<p>{{ $t("help.rooms.text") }}</p>
			</article>

			<article class="help-card">
				<h2>{{ $t("help.contact.title") }}</h2>
				<p>{{ $t("help.contact.text") }}</p>
				<ul>
					<li>
						<a
							href="https://github.com/dyc3/opentogethertube/discussions/830"
							target="_blank"
							rel="noopener noreferrer"
						>
							{{ $t("help.contact.upstream") }}
						</a>
					</li>
					<li>
						<a
							href="https://github.com/g1157/opentogethertube-cn/issues"
							target="_blank"
							rel="noopener noreferrer"
						>
							{{ $t("help.contact.bug") }}
						</a>
					</li>
				</ul>
			</article>
		</div>
	</section>
</template>

<script setup lang="ts">
import PageHeader from "@/components/PageHeader.vue";

const addItems = ["youtube", "vimeo", "direct", "hls", "dash", "manifest", "bilibili"] as const;
const bufferingItems = ["cors", "unreachable", "retry", "gate", "source"] as const;
</script>

<style lang="scss" scoped>
.help-page {
	width: min(100%, 58rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}

.help-sections {
	display: flex;
	flex-direction: column;
	gap: 1rem;
}

.help-card {
	padding: 1.25rem 1.5rem;
	border: 1px solid var(--line);
	border-radius: 0.75rem;
	background: var(--card);

	h2 {
		margin: 0 0 0.65rem;
		font-size: 1.15rem;
		color: var(--foreground);
	}

	p {
		margin: 0.5rem 0;
		color: var(--muted-foreground);
		line-height: 1.75;
	}

	ul {
		margin: 0.5rem 0;
		padding-left: 1.25rem;
	}

	li {
		margin: 0.35rem 0;
		color: var(--muted-foreground);
		line-height: 1.65;
	}

	a {
		color: var(--signal);
		text-decoration: underline;
		text-underline-offset: 3px;
	}

	.note {
		margin-top: 0.75rem;
		font-size: 0.875rem;
		color: var(--muted-foreground);
	}
}
</style>
