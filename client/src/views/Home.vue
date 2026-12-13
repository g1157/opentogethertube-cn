<template>
	<div class="home" :lang="$i18n.locale">
		<section ref="hero" class="hero" :class="{ 'motion-active': effectsActive }">
			<HeroShader :active="effectsActive" :light="isLightTheme" />
			<div class="hero-inner">
				<div class="hero-copy">
					<p class="hero-pill">
						<span class="hero-dot" aria-hidden="true"></span>
						<span>{{ $t("landing.hero.eyebrow") }}</span>
					</p>
					<h1 class="hero-title">{{ $t("landing.hero.title") }}</h1>
					<p class="hero-description">{{ $t("landing.hero.description") }}</p>

					<div class="hero-actions">
						<v-btn
							class="home-btn home-btn-primary"
							size="x-large"
							variant="flat"
							:loading="store.state.misc.isLoadingCreateRoom"
							:prepend-icon="mdiPlay"
							data-cy="hero-create-room"
							@click="createTempRoom"
						>
							{{ $t("landing.hero.btns.create") }}
						</v-btn>
						<v-btn
							class="home-btn home-btn-ghost"
							size="x-large"
							variant="outlined"
							to="/rooms"
							data-cy="hero-browse-rooms"
						>
							{{ $t("landing.hero.btns.browse") }}
						</v-btn>
					</div>

					<form class="quick-join" @submit.prevent="joinRoomByInput">
						<v-icon
							:icon="mdiDoorOpen"
							size="18"
							class="quick-join-icon"
							aria-hidden="true"
						/>
						<input
							v-model="quickJoinValue"
							type="text"
							class="quick-join-input"
							:placeholder="$t('landing.hero.quick-join-placeholder')"
							:aria-label="$t('landing.hero.quick-join-placeholder')"
							autocomplete="off"
							spellcheck="false"
							data-cy="quick-join-input"
						/>
						<button
							type="submit"
							class="quick-join-btn"
							:disabled="!quickJoinTarget"
							data-cy="quick-join-submit"
						>
							<span>{{ $t("landing.hero.quick-join-action") }}</span>
							<v-icon :icon="mdiArrowRight" size="16" aria-hidden="true" />
						</button>
					</form>

					<ul class="hero-highlights">
						<li>{{ $t("landing.hero.highlights.free") }}</li>
						<li>{{ $t("landing.hero.highlights.instant") }}</li>
						<li>{{ $t("landing.hero.highlights.devices") }}</li>
					</ul>
				</div>

				<div class="stage-showcase" aria-hidden="true">
					<div class="stage-glow"></div>
					<div class="stage-window">
						<div class="stage-chrome">
							<span class="stage-live-dot"></span>
							<span class="stage-room-name">{{
								$t("landing.showcase.room-name")
							}}</span>
							<span class="stage-sync-pill">{{
								$t("landing.showcase.sync-pill")
							}}</span>
							<span class="stage-viewers">{{ $t("landing.showcase.viewers") }}</span>
						</div>

						<div class="stage-grid">
							<div class="stage-screen">
								<div class="stage-art"></div>
								<span class="stage-hud-badge">{{
									$t("landing.showcase.hud-badge")
								}}</span>

								<div class="stage-danmaku-lane">
									<span class="dm-line dm-1">{{
										$t("landing.showcase.dm1")
									}}</span>
									<span class="dm-line dm-2">{{
										$t("landing.showcase.dm2")
									}}</span>
									<span class="dm-line dm-3">{{
										$t("landing.showcase.dm3")
									}}</span>
								</div>

								<div class="stage-controls">
									<div class="stage-progress">
										<div class="stage-progress-fill"></div>
									</div>
									<div class="stage-control-row">
										<span class="stage-play-pill">
											<v-icon :icon="mdiPlay" size="13" />
											<span>00:42:18 / 01:06:00</span>
										</span>
										<span class="stage-tags">
											<span>1.0x</span>
											<span>CC</span>
										</span>
									</div>
								</div>
							</div>

							<div class="stage-side">
								<div class="stage-side-tabs">
									<span class="is-on">{{ $t("room.sidebar.chat") }}</span>
									<span>{{ $t("room.sidebar.notes") }}</span>
								</div>
								<div class="stage-chat-list">
									<div class="stage-msg">
										<span class="stage-msg-user">{{
											$t("landing.showcase.user1")
										}}</span>
										<span>{{ $t("landing.showcase.msg1") }}</span>
									</div>
									<div class="stage-msg">
										<span class="stage-msg-user is-alt">{{
											$t("landing.showcase.user2")
										}}</span>
										<span>{{ $t("landing.showcase.msg2") }}</span>
									</div>
								</div>
								<div class="stage-voice-pill">
									<v-icon :icon="mdiMicrophone" size="13" />
									<span>{{ $t("landing.showcase.voice") }}</span>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</section>

		<div class="home-content">
			<section class="sources-strip">
				<p class="sources-label">{{ $t("landing.sources.label") }}</p>
				<div class="sources-list">
					<span v-for="source in supportedSources" :key="source" class="source-chip">
						{{ source }}
					</span>
				</div>
			</section>

			<section class="steps-section">
				<header class="section-head">
					<p class="section-kicker">{{ $t("landing.steps.kicker") }}</p>
					<h2 class="section-heading">{{ $t("landing.steps.title") }}</h2>
				</header>
				<div class="steps-grid">
					<article v-for="(step, idx) in steps" :key="step" class="step-card">
						<span class="step-num">{{ String(idx + 1).padStart(2, "0") }}</span>
						<h3>{{ $t(`landing.steps.items.${step}.title`) }}</h3>
						<p>{{ $t(`landing.steps.items.${step}.text`) }}</p>
					</article>
				</div>
			</section>

			<section class="bento-section">
				<header class="section-head">
					<p class="section-kicker">{{ $t("landing.features.kicker") }}</p>
					<h2 class="section-heading">{{ $t("landing.features.title") }}</h2>
				</header>
				<div class="bento-grid">
					<article
						v-for="feature in features"
						:key="feature.key"
						class="bento-card"
						:class="`span-${feature.span}`"
					>
						<div class="bento-icon-wrap" aria-hidden="true">
							<v-icon :icon="feature.icon" size="22" />
						</div>
						<h3>{{ $t(`landing.features.${feature.key}.title`) }}</h3>
						<p>{{ $t(`landing.features.${feature.key}.text`) }}</p>
						<div v-if="feature.tags?.length" class="bento-tags">
							<span v-for="tag in feature.tags" :key="tag" class="bento-tag">
								{{ $t(`landing.features.tags.${tag}`) }}
							</span>
						</div>
					</article>
				</div>
			</section>

			<section class="closing-cta">
				<div class="closing-cta-copy">
					<h2>{{ $t("landing.cta.title") }}</h2>
					<p>{{ $t("landing.cta.description") }}</p>
				</div>
				<div class="closing-cta-actions">
					<v-btn
						class="home-btn home-btn-primary"
						size="large"
						variant="flat"
						:loading="store.state.misc.isLoadingCreateRoom"
						:prepend-icon="mdiPlay"
						@click="createTempRoom"
					>
						{{ $t("landing.cta.primary") }}
					</v-btn>
					<v-btn
						class="home-btn home-btn-ghost"
						size="large"
						variant="outlined"
						to="/rooms"
					>
						{{ $t("landing.hero.btns.browse") }}
					</v-btn>
				</div>
			</section>

			<aside class="oss-strip" :aria-label="$t('landing.upstream.title')">
				<div class="oss-strip-copy">
					<v-icon :icon="mdiSourceBranch" size="16" class="oss-icon" aria-hidden="true" />
					<span>{{ $t("landing.oss.summary") }}</span>
				</div>
				<div class="oss-strip-links">
					<a :href="sourceUrl" target="_blank" rel="noopener noreferrer">
						{{ $t("landing.hero.btns.source") }}
					</a>
					<a :href="upstreamUrl" target="_blank" rel="noopener noreferrer">
						{{ $t("landing.upstream.repo") }}
					</a>
					<a
						href="https://github.com/g1157/opentogethertube-cn/issues"
						target="_blank"
						rel="noopener noreferrer"
					>
						{{ $t("landing.oss.issues") }}
					</a>
					<a
						href="https://github.com/sponsors/dyc3"
						target="_blank"
						rel="noopener noreferrer"
					>
						{{ $t("landing.upstream.sponsor") }}
					</a>
				</div>
			</aside>

			<p class="home-disclaimer">{{ $t("footer.disclaimer") }}</p>
			<AppFooter />
		</div>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiArrowRight,
	mdiAutoFix,
	mdiCommentMultiple,
	mdiDoorOpen,
	mdiMicrophone,
	mdiMusicNote,
	mdiNoteTextOutline,
	mdiPlay,
	mdiShieldLockOutline,
	mdiSourceBranch,
	mdiSync,
} from "@mdi/js";
import {
	useDocumentVisibility,
	useIntersectionObserver,
	usePreferredReducedMotion,
} from "@vueuse/core";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import AppFooter from "@/components/AppFooter.vue";
import HeroShader from "@/components/HeroShader.vue";
import { isEdgePreview } from "@/edge-preview";
import { useStore } from "@/store";
import { LIGHT_THEMES } from "@/stores/settings";
import { createRoomHelper } from "@/util/roomcreator";

const store = useStore();
const router = useRouter();
const { t } = useI18n();
const sourceUrl = import.meta.env.VITE_SOURCE_URL || "https://github.com/g1157/opentogethertube-cn";
const upstreamUrl = "https://github.com/dyc3/opentogethertube";
const hero = ref<HTMLElement | null>(null);
const heroVisible = ref(false);
const documentVisibility = useDocumentVisibility();
const preferredMotion = usePreferredReducedMotion();
const effectsActive = computed(
	() =>
		heroVisible.value &&
		documentVisibility.value === "visible" &&
		preferredMotion.value !== "reduce",
);
const isLightTheme = computed(() => LIGHT_THEMES.includes(store.state.settings.theme));

// VueUse releases the observer and visibility/media listeners when this view unmounts.
useIntersectionObserver(hero, ([entry]) => {
	heroVisible.value = Boolean(entry?.isIntersecting);
});

const quickJoinValue = ref("");

const ROOM_URL_RE = /\/room\/([^/?#]+)/i;
const LEADING_SLASHES_RE = /^\/+/;
const ROOM_SPLIT_RE = /[/?#]/;

function parseRoomTarget(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		return "";
	}
	const roomMatch = trimmed.match(ROOM_URL_RE);
	if (roomMatch?.[1]) {
		try {
			return decodeURIComponent(roomMatch[1]).trim();
		} catch {
			return roomMatch[1].trim();
		}
	}
	return trimmed.replace(LEADING_SLASHES_RE, "").split(ROOM_SPLIT_RE)[0]?.trim() ?? "";
}

const quickJoinTarget = computed(() => parseRoomTarget(quickJoinValue.value));

function joinRoomByInput() {
	const roomId = quickJoinTarget.value;
	if (!roomId) {
		return;
	}
	void router.push({ name: "room", params: { roomId } });
}

const supportedSources = computed(() =>
	isEdgePreview
		? [
				t("landing.sources.direct"),
				"HLS (.m3u8)",
				"DASH (.mpd)",
				t("landing.sources.manifest"),
				t("landing.sources.subtitles"),
			]
		: [
				t("landing.sources.direct"),
				"HLS (.m3u8)",
				"DASH (.mpd)",
				t("landing.sources.emby"),
				"Bilibili",
				"YouTube",
				"Vimeo",
				"PeerTube",
				t("landing.sources.subtitles"),
			],
);

const steps = ["create", "share", "watch"] as const;

const features: { key: string; icon: string; span: 2 | 3 | 4; tags?: string[] }[] = [
	{
		key: "sync-tuning",
		icon: mdiSync,
		span: 4,
		tags: ["rate-bend", "buffer-gate", "low-latency"],
	},
	{ key: "danmaku", icon: mdiCommentMultiple, span: 2 },
	{ key: "enhancement", icon: mdiAutoFix, span: 2 },
	{
		key: "cinema-control",
		icon: mdiShieldLockOutline,
		span: 4,
		tags: ["password", "emby", "command-palette", "themes"],
	},
	{ key: "audio", icon: mdiMusicNote, span: 3 },
	{ key: "room-extras", icon: mdiNoteTextOutline, span: 3 },
];

async function createTempRoom() {
	if (store.state.misc.isLoadingCreateRoom) {
		return;
	}
	try {
		await createRoomHelper(store);
	} catch {
		// The shared helper already displays the failure and clears the loading state.
	}
}
</script>

<style scoped>
.home {
	--h-accent-bg: color-mix(in srgb, var(--primary) 12%, transparent);
	--h-accent-line: color-mix(in srgb, var(--primary) 34%, var(--line));
	width: 100%;
	background: var(--background);
	color: var(--foreground);
	font-family: var(--font-body);
}

.hero {
	position: relative;
	isolation: isolate;
	overflow: hidden;
	background: var(--ink);
	border-bottom: 1px solid var(--line);
}

.hero-inner {
	position: relative;
	z-index: 1;
	display: grid;
	grid-template-columns: minmax(0, 1.04fr) minmax(0, 0.96fr);
	align-items: center;
	gap: clamp(2rem, 4vw, 4rem);
	max-width: 1240px;
	min-height: min(760px, calc(100svh - 64px));
	margin: 0 auto;
	padding: clamp(3rem, 7vh, 5.25rem) 1.5rem;
}

.hero-copy,
.stage-showcase,
.bento-card {
	min-width: 0;
}

.hero-pill,
.stage-sync-pill,
.stage-voice-pill,
.step-num,
.bento-icon-wrap {
	border: 1px solid var(--h-accent-line);
	background: var(--h-accent-bg);
	color: var(--primary);
}

.hero-pill,
.stage-sync-pill,
.step-num,
.source-chip,
.bento-tag {
	border-radius: 999px;
}

.hero-pill {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	margin: 0 0 1.25rem;
	padding: 5px 12px;
	font-size: 0.78rem;
	font-weight: 600;
	letter-spacing: 0.03em;
}

.hero-dot,
.stage-live-dot {
	width: 7px;
	height: 7px;
	border-radius: 50%;
}

.hero-dot {
	background: var(--primary);
	box-shadow: 0 0 10px var(--primary);
	animation: pulse 3.2s ease-in-out infinite;
	animation-play-state: paused;
}

.hero-title {
	margin: 0;
	font-family: var(--font-display);
	font-size: clamp(2.8rem, 6vw, 4.75rem);
	font-weight: 700;
	line-height: 1.06;
	letter-spacing: -0.015em;
	text-wrap: balance;
}

.hero-title:lang(zh) {
	font-family: var(--font-body);
	font-size: clamp(2.35rem, 4.8vw, 3.85rem);
	font-weight: 800;
	line-height: 1.15;
}

.hero-description {
	max-width: 540px;
	margin: 1.1rem 0 0;
	color: var(--muted-foreground);
	font-size: clamp(0.98rem, 1.35vw, 1.12rem);
	line-height: 1.75;
}

.hero-actions,
.closing-cta-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
}

.hero-actions {
	margin-top: 1.75rem;
}

.home-btn.v-btn {
	min-height: 46px;
	border-radius: 10px;
	font-weight: 700;
	letter-spacing: 0.02em;
	text-transform: none;
}

.home-btn-primary.v-btn {
	background: var(--primary);
	color: var(--primary-foreground);
	box-shadow: var(--glow-primary);
}

.home-btn-ghost.v-btn {
	border-color: var(--line-strong);
	background: color-mix(in srgb, var(--card) 75%, transparent);
	color: var(--foreground);
}

.quick-join {
	display: flex;
	align-items: center;
	gap: 8px;
	max-width: 440px;
	margin-top: 1.15rem;
	padding: 5px 5px 5px 12px;
	border: 1px solid var(--line-strong);
	border-radius: 12px;
	background: color-mix(in srgb, var(--card) 86%, transparent);
}

.quick-join:focus-within {
	border-color: var(--primary);
}

.quick-join-icon {
	color: var(--muted-foreground);
	flex-shrink: 0;
}

.quick-join-input {
	flex: 1;
	min-width: 0;
	border: 0;
	background: transparent;
	color: var(--foreground);
	font-size: 0.875rem;
	outline: none;
}

.quick-join-input::placeholder {
	color: var(--muted-foreground);
}

.quick-join-btn {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 7px 12px;
	border: 0;
	border-radius: 8px;
	background: var(--h-accent-bg);
	color: var(--primary);
	font-size: 0.82rem;
	font-weight: 600;
	cursor: pointer;
}

.quick-join-btn:hover:not(:disabled) {
	background: color-mix(in srgb, var(--primary) 24%, transparent);
}

.quick-join-btn:disabled {
	opacity: 0.45;
	cursor: default;
}

.hero-highlights {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem 1.25rem;
	margin: 1.25rem 0 0;
	padding: 0;
	list-style: none;
	color: var(--muted-foreground);
	font-size: 0.82rem;
}

.hero-highlights li {
	position: relative;
	padding-left: 12px;
}

.hero-highlights li::before {
	content: "";
	position: absolute;
	left: 0;
	top: 0.55em;
	width: 5px;
	height: 5px;
	border-radius: 50%;
	background: var(--primary);
}

.stage-showcase {
	position: relative;
}

.stage-glow {
	position: absolute;
	inset: -14% -8%;
	background: radial-gradient(
		60% 55% at 55% 45%,
		color-mix(in srgb, var(--primary) 26%, transparent),
		transparent 72%
	);
	filter: blur(28px);
	pointer-events: none;
}

.stage-window {
	position: relative;
	border: 1px solid var(--line-strong);
	border-radius: 16px;
	background: var(--card);
	box-shadow: 0 24px 60px rgb(0 0 0 / 0.36);
	overflow: hidden;
}

.stage-chrome {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 10px 14px;
	border-bottom: 1px solid var(--line);
	font-size: 0.75rem;
}

.stage-live-dot {
	background: var(--success, #22c55e);
	box-shadow: 0 0 8px var(--success, #22c55e);
}

.stage-room-name {
	font-weight: 700;
}

.stage-sync-pill {
	margin-left: auto;
	padding: 2px 8px;
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.stage-viewers {
	color: var(--muted-foreground);
	font-size: 0.72rem;
}

.stage-grid {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 152px;
}

.stage-screen {
	position: relative;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	aspect-ratio: 16 / 10;
	padding: 10px 12px;
	background: #061317;
	color: #eef6f7;
	overflow: hidden;
}

.stage-art {
	position: absolute;
	inset: 0;
	background:
		radial-gradient(
			62% 52% at 62% 38%,
			color-mix(in srgb, var(--primary) 34%, transparent),
			transparent 70%
		),
		linear-gradient(155deg, #07191f 0%, #030b0e 100%);
}

.stage-hud-badge,
.stage-danmaku-lane,
.stage-controls {
	position: relative;
	z-index: 1;
}

.stage-hud-badge {
	align-self: flex-start;
	padding: 3px 8px;
	border: 1px solid rgb(255 255 255 / 0.14);
	border-radius: 6px;
	background: rgb(4 14 18 / 0.62);
	font-family: var(--font-mono);
	font-size: 0.66rem;
}

.stage-danmaku-lane,
.stage-controls,
.stage-side,
.stage-chat-list,
.stage-msg {
	display: flex;
	flex-direction: column;
}

.stage-danmaku-lane {
	gap: 8px;
}

.dm-line {
	align-self: flex-start;
	padding: 2px 8px;
	border-radius: 999px;
	background: rgb(0 0 0 / 0.36);
	font-size: 0.72rem;
	white-space: nowrap;
	animation: dm-float 9s ease-in-out infinite alternate;
	animation-play-state: paused;
}

.dm-1 {
	margin-left: 16%;
}
.dm-2 {
	margin-left: 38%;
	animation-delay: -3s;
}
.dm-3 {
	margin-left: 8%;
	animation-delay: -6s;
}

.stage-controls {
	gap: 6px;
}

.stage-progress {
	height: 4px;
	border-radius: 999px;
	background: rgb(255 255 255 / 0.2);
	overflow: hidden;
}

.stage-progress-fill {
	width: 64%;
	height: 100%;
	background: var(--primary);
}

.stage-control-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	font-family: var(--font-mono);
	font-size: 0.65rem;
	opacity: 0.85;
}

.stage-play-pill,
.stage-tags {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

.stage-tags span {
	padding: 1px 5px;
	border: 1px solid rgb(255 255 255 / 0.16);
	border-radius: 4px;
}

.stage-side {
	border-left: 1px solid var(--line);
	padding: 8px;
	gap: 8px;
}

.stage-side-tabs {
	display: flex;
	gap: 4px;
	font-size: 0.68rem;
	color: var(--muted-foreground);
}

.stage-side-tabs span {
	padding: 3px 7px;
	border-radius: 6px;
}

.stage-side-tabs .is-on {
	background: var(--h-accent-bg);
	color: var(--primary);
	font-weight: 600;
}

.stage-chat-list {
	gap: 7px;
	flex: 1;
}

.stage-msg {
	gap: 2px;
	padding: 6px 7px;
	border: 1px solid var(--line);
	border-radius: 8px;
	background: var(--background);
	font-size: 0.69rem;
	line-height: 1.4;
}

.stage-msg-user {
	font-weight: 700;
	color: var(--primary);
}

.stage-msg-user.is-alt {
	color: var(--signal);
}

.stage-voice-pill {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 5px 8px;
	border-radius: 8px;
	font-size: 0.68rem;
	font-weight: 600;
}

.home-content {
	max-width: 1180px;
	margin: 0 auto;
	padding: 3rem 1.5rem 2.5rem;
}

.sources-strip {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 0.9rem;
	margin-bottom: 4.5rem;
	text-align: center;
}

.sources-label {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.84rem;
}

.sources-list {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
}

.source-chip {
	padding: 6px 13px;
	border: 1px solid var(--line);
	background: var(--card);
	font-size: 0.8rem;
	font-weight: 500;
}

.section-head {
	margin-bottom: 2rem;
}

.section-kicker {
	margin: 0 0 0.45rem;
	color: var(--primary);
	font-size: 0.8rem;
	font-weight: 700;
	letter-spacing: 0.08em;
	text-transform: uppercase;
}

.section-heading {
	margin: 0;
	font-size: clamp(1.5rem, 3vw, 2.15rem);
	font-weight: 800;
	line-height: 1.25;
}

.steps-section,
.bento-section {
	margin-bottom: 5rem;
}

.steps-grid,
.bento-grid {
	display: grid;
	gap: 16px;
}

.steps-grid {
	grid-template-columns: repeat(3, minmax(0, 1fr));
}

.bento-grid {
	grid-template-columns: repeat(6, minmax(0, 1fr));
}

.step-card,
.bento-card {
	padding: 1.5rem;
	border: 1px solid var(--line);
	border-radius: 15px;
	background: var(--card);
}

.bento-card {
	display: flex;
	flex-direction: column;
	transition:
		border-color 0.2s ease,
		transform 0.2s ease;
}

.span-4 {
	grid-column: span 4;
}
.span-3 {
	grid-column: span 3;
}
.span-2 {
	grid-column: span 2;
}

.step-num,
.bento-icon-wrap {
	display: inline-flex;
	align-items: center;
	justify-content: center;
}

.step-num {
	padding: 3px 9px;
	font-family: var(--font-mono);
	font-size: 0.74rem;
	font-weight: 600;
}

.bento-icon-wrap {
	width: 40px;
	height: 40px;
	border-radius: 10px;
}

.step-card h3,
.bento-card h3 {
	margin: 0.95rem 0 0.45rem;
	font-size: 1.1rem;
	font-weight: 700;
}

.step-card p,
.bento-card p {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.9rem;
	line-height: 1.72;
}

.bento-tags {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
	margin-top: auto;
	padding-top: 1rem;
}

.bento-tag {
	padding: 3px 9px;
	border: 1px solid var(--line);
	background: var(--background);
	color: var(--muted-foreground);
	font-size: 0.74rem;
}

.closing-cta {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 2rem;
	margin-bottom: 2.5rem;
	padding: clamp(1.75rem, 4vw, 2.75rem);
	border: 1px solid var(--h-accent-line);
	border-radius: 18px;
	background:
		radial-gradient(60% 100% at 85% 50%, var(--h-accent-bg), transparent 70%), var(--card);
}

.closing-cta-copy h2 {
	margin: 0;
	font-size: clamp(1.35rem, 2.6vw, 1.85rem);
	font-weight: 800;
}

.closing-cta-copy p {
	margin: 0.5rem 0 0;
	color: var(--muted-foreground);
	font-size: 0.94rem;
}

.closing-cta-actions {
	flex-shrink: 0;
}

.oss-strip {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 0.75rem 1.5rem;
	margin-bottom: 1.75rem;
	padding: 0.95rem 1.2rem;
	border: 1px solid var(--line);
	border-radius: 12px;
	background: var(--card);
	font-size: 0.82rem;
	color: var(--muted-foreground);
}

.oss-strip-copy {
	display: flex;
	align-items: center;
	gap: 8px;
}

.oss-icon {
	color: var(--primary);
	flex-shrink: 0;
}

.oss-strip-links {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem 1.15rem;
}

.oss-strip-links a {
	color: var(--foreground);
	text-decoration: none;
	font-weight: 500;
}

.oss-strip-links a:hover {
	color: var(--primary);
	text-decoration: underline;
}

.home-disclaimer {
	margin: 0 0 1.75rem;
	color: var(--muted-foreground);
	font-size: 0.78rem;
	text-align: center;
}

.motion-active .hero-dot,
.motion-active .dm-line {
	animation-play-state: running;
}

@keyframes pulse {
	50% {
		opacity: 0.45;
	}
}

@keyframes dm-float {
	from {
		transform: translateX(-8px);
	}
	to {
		transform: translateX(12px);
	}
}

@media (hover: hover) {
	.bento-card:hover {
		border-color: var(--h-accent-line);
		transform: translateY(-2px);
	}
}

@media (max-width: 1023px) {
	.hero-inner,
	.steps-grid {
		grid-template-columns: minmax(0, 1fr);
		min-height: auto;
	}

	.bento-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.span-4,
	.span-3,
	.span-2 {
		grid-column: span 1;
	}

	.closing-cta {
		flex-direction: column;
		align-items: flex-start;
	}
}

@media (max-width: 599px) {
	.hero-inner {
		padding: 2.25rem 1.15rem 2.75rem;
	}

	.hero-actions {
		flex-direction: column;
	}

	.stage-grid,
	.bento-grid {
		grid-template-columns: minmax(0, 1fr);
	}

	.stage-side {
		display: none;
	}

	.home-content {
		padding: 2.25rem 1.15rem 2rem;
	}
}

@media (prefers-reduced-motion: reduce) {
	.hero-dot,
	.dm-line {
		animation: none;
	}

	.bento-card {
		transition: none;
	}
}
</style>
