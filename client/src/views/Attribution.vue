<template>
	<section class="attribution-page">
		<PageHeader :title="$t('footer.attribution')" />
		<article class="attribution-card">
			<p>
				{{ $t("attribution.sponsorblock-text") }}
				<a href="https://sponsor.ajay.app" target="_blank" rel="noopener noreferrer"
					>https://sponsor.ajay.app</a
				>
			</p>
		</article>
	</section>
</template>

<script lang="ts" setup>
import PageHeader from "@/components/PageHeader.vue";
</script>

<style lang="scss" scoped>
.attribution-page {
	width: min(100%, 54rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}

.attribution-card {
	padding: 1.5rem;
	border: 1px solid var(--line);
	border-radius: 0.75rem;
	background: var(--card);

	p {
		margin: 0;
		color: var(--muted-foreground);
		line-height: 1.75;
	}

	a {
		color: var(--signal);
		text-decoration: underline;
		text-underline-offset: 3px;
	}
}
</style>
