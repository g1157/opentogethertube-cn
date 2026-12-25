<template>
	<UiContainer class="help-page">
		<PageHeader :eyebrow="$t('nav.help')" :title="$t('help.title')" />
		<p class="intro">{{ $t("help.intro") }}</p>

		<section class="help-card">
			<h2>{{ $t("help.add.title") }}</h2>
			<p>{{ $t("help.add.text") }}</p>
			<ul>
				<li v-for="key in addItems" :key="key">{{ $t(`help.add.items.${key}`) }}</li>
			</ul>
			<p class="note">{{ $t("help.add.note") }}</p>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.playback.title") }}</h2>
			<p>{{ $t("help.playback.text") }}</p>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.buffering.title") }}</h2>
			<ul>
				<li v-for="key in bufferingItems" :key="key">
					{{ $t(`help.buffering.items.${key}`) }}
				</li>
			</ul>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.enhance.title") }}</h2>
			<p>{{ $t("help.enhance.text") }}</p>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.shortcuts.title") }}</h2>
			<p>{{ $t("help.shortcuts.text") }}</p>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.rooms.title") }}</h2>
			<p>{{ $t("help.rooms.text") }}</p>
		</section>

		<section class="help-card">
			<h2>{{ $t("help.install.title") }}</h2>
			<p>{{ $t("help.install.text") }}</p>
			<ul>
				<li v-for="key in installItems" :key="key">
					{{ $t(`help.install.${key}`) }}
				</li>
			</ul>
			<p class="note">{{ $t("help.install.limits") }}</p>
			<UiButton
				v-if="pwaInstallAvailable && !standalone"
				variant="tonal"
				color="primary"
				:prepend-icon="mdiDownload"
				data-cy="pwa-install"
				@click="installPwa"
			>
				{{ $t("help.install.action") }}
			</UiButton>
		</section>

		<section class="help-card">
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
		</section>
	</UiContainer>
</template>

<script setup lang="ts">
import { mdiDownload } from "@mdi/js";
import PageHeader from "@/components/PageHeader.vue";
import { isStandalonePwa, promptPwaInstall, pwaInstallAvailable } from "@/util/pwa-install";

const addItems = ["youtube", "vimeo", "direct", "hls", "dash", "manifest", "bilibili"] as const;
const bufferingItems = ["cors", "unreachable", "retry", "gate", "source"] as const;
const installItems = ["ios", "android", "desktop"] as const;
const standalone = isStandalonePwa();

function installPwa() {
	void promptPwaInstall();
}
</script>

<style lang="scss" scoped>
.help-page {
	max-width: 900px;
	padding-bottom: 3rem;

	.help-card {
		margin-top: 16px;
		padding: 20px 24px;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--card);
	}

	h2 {
		margin: 0 0 10px;
		font-size: 1.1rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	p {
		margin: 8px 0;
		line-height: 1.7;
	}

	ul {
		margin: 8px 0;
		padding-left: 20px;
	}

	li {
		margin: 6px 0;
		line-height: 1.6;
	}

	.intro {
		margin: 0 0 16px;
		color: var(--muted-foreground);
	}

	.note {
		color: var(--muted-foreground);
		font-size: 0.9rem;
	}
}
</style>
