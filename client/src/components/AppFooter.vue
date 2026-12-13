<template>
	<footer class="app-footer" :lang="$i18n.locale">
		<nav class="footer-links" :aria-label="$t('common.nav-menu')">
			<router-link to="/help">{{ $t("nav.faq") }}</router-link>
			<span class="footer-sep" aria-hidden="true">·</span>
			<router-link to="/attribution">{{ $t("footer.attribution") }}</router-link>
			<span class="footer-sep" aria-hidden="true">·</span>
			<router-link to="/privacypolicy">{{ $t("footer.privacy-policy") }}</router-link>
		</nav>
		<p class="footer-upstream">
			{{ $t("footer.upstream") }}:
			<a
				href="https://github.com/dyc3/opentogethertube"
				target="_blank"
				rel="noopener noreferrer"
				>OpenTogetherTube</a
			>
		</p>
	</footer>
</template>

<style scoped>
.app-footer {
	border-top: 1px solid var(--line);
	padding-top: 2rem;
	color: var(--muted-foreground);
	font-family: var(--font-body);
	font-size: 0.75rem;
	line-height: 1.9;
	text-align: center;
}

.footer-links {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 0.5rem 0.75rem;
	margin-bottom: 0.75rem;
}

.footer-sep {
	color: var(--line-strong);
}

.footer-upstream {
	margin: 0 0 0.5rem;
	font-family: var(--font-mono);
	letter-spacing: 0.04em;
}

.app-footer a {
	color: var(--signal);
	text-decoration: none;
	text-underline-offset: 3px;
	transition: color 0.15s ease;
}

.app-footer a:hover,
.app-footer a:focus-visible {
	color: var(--primary);
	text-decoration: underline;
}

.app-footer a:focus-visible {
	outline: 2px solid var(--signal);
	outline-offset: 4px;
}

@media (prefers-reduced-motion: reduce) {
	.app-footer a {
		transition: none;
	}
}
</style>
