<template>
	<UiContainer>
		<UiRow class="center-shit">
			<div>
				<h1>{{ $t("not-found.title") }}</h1>
				<UiButton block class="not-found-btn" elevation="12" size="x-large" to="/">
					{{ $t("not-found.home") }}
				</UiButton>
				<UiButton block class="not-found-btn" elevation="12" size="x-large" to="/rooms">
					{{ $t("not-found.browse") }}
				</UiButton>
			</div>
		</UiRow>
	</UiContainer>
</template>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
.not-found-btn {
	margin: 8px;
}
</style>
