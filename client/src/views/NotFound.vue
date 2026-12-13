<template>
	<section class="not-found-page">
		<div class="not-found-card">
			<span class="not-found-code" aria-hidden="true">404</span>
			<h1 class="not-found-title">{{ $t("not-found.title") }}</h1>
			<div class="not-found-actions">
				<v-btn color="primary" variant="flat" size="large" to="/">
					{{ $t("not-found.home") }}
				</v-btn>
				<v-btn variant="outlined" size="large" to="/rooms">
					{{ $t("not-found.browse") }}
				</v-btn>
			</div>
		</div>
	</section>
</template>

<style lang="scss" scoped>
.not-found-page {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: calc(100svh - 80px);
	padding: 2rem 1.25rem;
}

.not-found-card {
	width: min(100%, 32rem);
	padding: 2.5rem 2rem;
	border: 1px solid var(--line-strong);
	border-radius: 0.75rem;
	background: var(--card);
	text-align: center;
	box-shadow: var(--shadow-panel);
}

.not-found-code {
	display: block;
	margin-bottom: 0.5rem;
	color: var(--primary);
	font-family: var(--font-display);
	font-size: clamp(3.5rem, 10vw, 5.5rem);
	line-height: 1;
	letter-spacing: 0.06em;
	text-shadow: var(--text-glow-primary);
}

.not-found-title {
	margin: 0 0 1.75rem;
	color: var(--foreground);
	font-size: clamp(1.25rem, 3vw, 1.65rem);
	line-height: 1.4;
}

.not-found-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 0.75rem;
}
</style>
