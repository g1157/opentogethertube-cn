<template>
	<div class="home" :lang="$i18n.locale">
		<section class="hero">
			<div class="hero-ambient" aria-hidden="true"></div>
			<div class="hero-grid">
				<div class="hero-copy">
					<p class="hero-badge">
						<span class="hero-status" aria-hidden="true"></span>
						<span>{{ $t("landing.hero.eyebrow") }}</span>
					</p>
					<h1 class="hero-title">{{ $t("landing.hero.title") }}</h1>
					<p class="hero-description">{{ $t("landing.hero.description") }}</p>
					<div class="hero-buttons">
						<v-btn
							class="cinema-btn cinema-btn-primary"
							size="large"
							variant="flat"
							:loading="store.state.misc.isLoadingCreateRoom"
							:prepend-icon="mdiPlay"
							@click="createTempRoom"
						>
							{{ $t("landing.hero.btns.create") }}
						</v-btn>
						<v-btn
							class="cinema-btn cinema-btn-ghost"
							size="large"
							variant="outlined"
							to="/rooms"
						>
							{{ $t("landing.hero.btns.browse") }}
						</v-btn>
					</div>
					<!--
						"Come to my empty room" and "come watch this with me" are different
						invitations. Have the film ready before the link goes out.
					-->
					<form class="hero-quickstart" @submit.prevent="startWithLink">
						<v-text-field
							v-model="quickUrl"
							class="quickstart-field"
							density="comfortable"
							variant="outlined"
							hide-details
							single-line
							:placeholder="$t('landing.quickstart.placeholder')"
							:disabled="quickBusy"
							data-cy="home-quickstart-url"
						/>
						<v-btn
							type="submit"
							class="cinema-btn cinema-btn-primary quickstart-go"
							size="large"
							variant="flat"
							:loading="quickBusy"
							:disabled="!quickUrl.trim()"
							data-cy="home-quickstart-start"
						>
							{{ $t("landing.quickstart.action") }}
						</v-btn>
					</form>
					<p class="quickstart-hint">{{ $t("landing.quickstart.hint") }}</p>
				</div>

				<div class="hero-preview" aria-hidden="true">
					<div class="preview-topbar">
						<div class="preview-room-id">
							<span class="preview-accent-bar"></span>
							<span class="preview-room-name">{{
								$t("landing.hero.preview.room")
							}}</span>
						</div>
						<div class="preview-badges">
							<span class="preview-pill preview-pill-sync">
								<span class="preview-dot"></span>
								{{ $t("landing.hero.preview.sync") }}
							</span>
							<span class="preview-pill">{{
								$t("landing.hero.preview.viewers")
							}}</span>
						</div>
					</div>
					<div class="preview-body">
						<div class="preview-stage">
							<div class="preview-screen-glow"></div>
							<span class="preview-now-playing">{{
								$t("landing.hero.preview.episode")
							}}</span>
							<div class="preview-controls">
								<div class="preview-scrubber">
									<div class="preview-scrubber-buf"></div>
									<div class="preview-scrubber-fill"></div>
								</div>
								<div class="preview-time-row">
									<span class="tabular-nums">24:18 / 48:00</span>
									<span class="preview-tag">Anime4K</span>
								</div>
							</div>
						</div>
						<div class="preview-sidebar">
							<div class="preview-tabs">
								<span class="preview-tab is-active">{{
									$t("landing.hero.preview.chat")
								}}</span>
								<span class="preview-tab">{{
									$t("landing.hero.preview.members")
								}}</span>
							</div>
							<div class="preview-messages">
								<div class="preview-msg">
									<span class="preview-msg-user">{{
										$t("landing.hero.preview.msg1User")
									}}</span>
									<span class="preview-msg-text">{{
										$t("landing.hero.preview.msg1Text")
									}}</span>
								</div>
								<div class="preview-msg">
									<span class="preview-msg-user">{{
										$t("landing.hero.preview.msg2User")
									}}</span>
									<span class="preview-msg-text">{{
										$t("landing.hero.preview.msg2Text")
									}}</span>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</section>

		<div class="home-content">
			<section v-if="recentRooms.length" class="recent-section" data-cy="recent-rooms">
				<header class="section-head">
					<p class="section-kicker">{{ $t("landing.recent.kicker") }}</p>
					<h2 class="section-heading">{{ $t("landing.recent.title") }}</h2>
				</header>
				<ul class="recent-list">
					<li v-for="room in recentRooms" :key="room.name" class="recent-item">
						<router-link
							class="recent-link"
							:to="{ name: 'room', params: { roomId: room.name } }"
						>
							<span class="recent-name">{{ room.title || room.name }}</span>
							<span v-if="room.position !== undefined" class="recent-point">
								{{
									$t("room-notes.saved", {
										time: secondsToTimestamp(room.position),
									})
								}}
							</span>
							<span v-if="room.startsAt" class="recent-point">
								{{
									$t("room-notes.next", {
										time: screeningTime(room.startsAt, locale),
									})
								}}
							</span>
							<span class="recent-meta">
								<span v-if="room.permanent" class="recent-badge">
									{{ $t("landing.recent.kept") }}
								</span>
								<span>{{ seenLabel(room.lastSeen) }}</span>
							</span>
						</router-link>
						<v-btn
							class="recent-forget"
							variant="text"
							size="x-small"
							icon
							:aria-label="$t('landing.recent.forget')"
							@click="forget(room.name)"
						>
							<v-icon :icon="mdiClose" size="16" />
						</v-btn>
					</li>
				</ul>
			</section>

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
						<span class="step-num tabular-nums">{{
							String(idx + 1).padStart(2, "0")
						}}</span>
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
							<v-icon :icon="feature.icon" size="20" />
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
						class="cinema-btn cinema-btn-primary"
						size="large"
						variant="flat"
						:loading="store.state.misc.isLoadingCreateRoom"
						:prepend-icon="mdiPlay"
						@click="createTempRoom"
					>
						{{ $t("landing.cta.primary") }}
					</v-btn>
					<v-btn
						class="cinema-btn cinema-btn-ghost"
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
	mdiAutoFix,
	mdiCommentMultiple,
	mdiMusicNote,
	mdiClose,
	mdiNoteTextOutline,
	mdiPlay,
	mdiShieldLockOutline,
	mdiSourceBranch,
	mdiSync,
} from "@mdi/js";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import AppFooter from "@/components/AppFooter.vue";
import { isEdgePreview } from "@/edge-preview";
import { useStore } from "@/store";
import { createRoomHelper } from "@/util/roomcreator";
import { screeningTime } from "@/util/room-moments";
import { secondsToTimestamp } from "@/util/timestamp";
import { forgetRoom, listRecentRooms, type RecentRoom } from "@/util/recent-rooms";

const store = useStore();
const { t, locale } = useI18n();
const sourceUrl = import.meta.env.VITE_SOURCE_URL || "https://github.com/g1157/opentogethertube-cn";
const upstreamUrl = "https://github.com/dyc3/opentogethertube";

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

const quickUrl = ref("");
const quickBusy = ref(false);
const recentRooms = ref<RecentRoom[]>(listRecentRooms());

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

/**
 * Open a room with the film already queued. The helper navigates on success; a link it
 * could not resolve leaves the viewer in the room with a toast instead of nowhere.
 */
async function startWithLink() {
	const url = quickUrl.value.trim();
	if (!url || quickBusy.value || store.state.misc.isLoadingCreateRoom) {
		return;
	}
	quickBusy.value = true;
	try {
		await createRoomHelper(store, undefined, { firstVideoUrl: url });
	} catch {
		// Reported by the shared helper.
	} finally {
		quickBusy.value = false;
	}
}

function forget(name: string) {
	forgetRoom(name);
	recentRooms.value = listRecentRooms();
}

function seenLabel(timestamp: number): string {
	const minutes = Math.floor((Date.now() - timestamp) / 60_000);
	if (minutes < 1) {
		return t("landing.recent.just-now");
	}
	if (minutes < 60) {
		return t("landing.recent.minutes", { n: minutes });
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		return t("landing.recent.hours", { n: hours });
	}
	return t("landing.recent.days", { n: Math.floor(hours / 24) });
}
</script>

<style scoped>
.hero-quickstart {
	display: flex;
	max-width: 560px;
	align-items: center;
	gap: 8px;
	margin-top: 18px;
}

.quickstart-field {
	flex: 1 1 auto;
	min-width: 0;
}

.quickstart-go {
	flex: none;
}

.quickstart-hint {
	margin: 8px 0 0;
	color: var(--muted-foreground);
	font-size: 0.78rem;
}

.recent-section {
	margin: 0 0 40px;
}

.recent-list {
	display: flex;
	flex-wrap: wrap;
	gap: 10px;
	margin: 0;
	padding: 0;
	list-style: none;
}

.recent-point {
	font-size: 0.82rem;
	font-variant-numeric: tabular-nums;
	color: var(--primary);
}

.recent-item {
	max-width: 100%;
	display: flex;
	align-items: center;
	gap: 2px;
	border: 1px solid var(--line);
	border-radius: 10px;
	background: var(--card);
	padding: 2px 4px 2px 0;
}

.recent-link {
	display: flex;
	min-width: 0;
	flex-direction: column;
	gap: 2px;
	padding: 8px 12px;
	color: inherit;
	text-decoration: none;
}

.recent-link:hover .recent-name,
.recent-link:focus-visible .recent-name {
	color: var(--primary);
}

.recent-name {
	overflow: hidden;
	font-size: 0.88rem;
	font-weight: 600;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.recent-meta {
	display: flex;
	align-items: center;
	gap: 6px;
	color: var(--muted-foreground);
	font-size: 0.72rem;
}

.recent-badge {
	padding: 1px 6px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--primary) 16%, transparent);
	color: var(--primary);
	font-size: 0.68rem;
}

.recent-forget {
	flex: none;
}

.home {
	--h-accent-bg: color-mix(in srgb, var(--primary) 11%, transparent);
	--h-accent-line: color-mix(in srgb, var(--primary) 30%, var(--line));
	width: 100%;
	background: var(--background);
	color: var(--foreground);
	font-family: var(--font-body);
}

.hero {
	position: relative;
	isolation: isolate;
	overflow: hidden;
	border-bottom: 1px solid var(--line);
	background: var(--ink);
}

.hero-ambient {
	position: absolute;
	inset: 0;
	z-index: 0;
	pointer-events: none;
	background:
		radial-gradient(
			64% 58% at 24% -6%,
			color-mix(in srgb, var(--primary) 14%, transparent),
			transparent 70%
		),
		radial-gradient(
			48% 52% at 84% 20%,
			color-mix(in srgb, var(--signal) 9%, transparent),
			transparent 72%
		);
}

.hero-grid {
	position: relative;
	z-index: 1;
	display: grid;
	grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
	align-items: center;
	gap: clamp(2rem, 4vw, 3.5rem);
	max-width: 1200px;
	margin: 0 auto;
	padding: clamp(3.5rem, 8vh, 5.5rem) 1.5rem clamp(3.5rem, 7vh, 5rem);
}

.hero-copy {
	min-width: 0;
}

.hero-badge {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	margin: 0 0 1.25rem;
	padding: 5px 12px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: color-mix(in srgb, var(--card) 86%, transparent);
	color: var(--muted-foreground);
	font-size: 0.78rem;
	font-weight: 500;
	line-height: 1.4;
}

.hero-status {
	flex: 0 0 7px;
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: var(--primary);
}

.hero-title {
	margin: 0;
	color: var(--foreground);
	font-family: var(--font-display);
	font-size: clamp(2.25rem, 4.8vw, 3.75rem);
	font-weight: 700;
	line-height: 1.15;
	letter-spacing: -0.025em;
	text-wrap: balance;
}

.hero-description {
	max-width: 520px;
	margin: 1.25rem 0 0;
	color: var(--muted-foreground);
	font-size: clamp(0.96rem, 1.35vw, 1.08rem);
	line-height: 1.75;
	white-space: pre-line;
}

.hero-buttons {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
	margin-top: 2rem;
}

.cinema-btn.v-btn {
	min-height: var(--h-ctrl-lg);
	padding-inline: 22px;
	border-radius: var(--r-md);
	font-weight: 600;
	letter-spacing: 0.01em;
	text-transform: none;
}

.cinema-btn-primary.v-btn {
	background: var(--primary);
	color: var(--primary-foreground);
	box-shadow: var(--glow-primary);
}

.cinema-btn-ghost.v-btn {
	border-color: var(--line-strong);
	background: color-mix(in srgb, var(--card) 72%, transparent);
	color: var(--foreground);
}

/* Quiet Cinema Screening Room Preview */
.hero-preview {
	border: 1px solid var(--line-strong);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow:
		var(--surface-highlight),
		0 24px 60px -24px rgb(0 0 0 / 0.75);
	overflow: hidden;
}

.preview-topbar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 10px 14px;
	border-bottom: 1px solid var(--line);
	background: var(--surface-2);
}

.preview-room-id {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.preview-accent-bar {
	width: 3px;
	height: 14px;
	border-radius: 999px;
	background: var(--primary);
}

.preview-room-name {
	font-size: 0.8rem;
	font-weight: 600;
	color: var(--foreground);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.preview-badges {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

.preview-pill {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 2px 8px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: var(--card);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.68rem;
}

.preview-pill-sync {
	color: var(--primary);
	border-color: var(--h-accent-line);
	background: var(--h-accent-bg);
}

.preview-dot {
	width: 5px;
	height: 5px;
	border-radius: 50%;
	background: var(--primary);
}

.preview-body {
	display: grid;
	grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
	min-height: 230px;
}

.preview-stage {
	position: relative;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	padding: 12px;
	background: #06070a;
	overflow: hidden;
}

.preview-screen-glow {
	position: absolute;
	inset: 0;
	background: radial-gradient(
		75% 65% at 50% 42%,
		color-mix(in srgb, var(--primary) 18%, transparent),
		transparent 70%
	);
	pointer-events: none;
}

.preview-now-playing {
	position: relative;
	z-index: 1;
	align-self: flex-start;
	padding: 3px 8px;
	border-radius: var(--r-sm);
	background: rgb(0 0 0 / 0.55);
	color: rgb(255 255 255 / 0.88);
	font-size: 0.7rem;
	font-weight: 500;
}

.preview-controls {
	position: relative;
	z-index: 1;
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.preview-scrubber {
	position: relative;
	height: 4px;
	border-radius: var(--r-pill);
	background: rgb(255 255 255 / 0.16);
	overflow: hidden;
}

.preview-scrubber-buf {
	position: absolute;
	inset: 0 auto 0 0;
	width: 74%;
	background: rgb(255 255 255 / 0.25);
}

.preview-scrubber-fill {
	position: absolute;
	inset: 0 auto 0 0;
	width: 52%;
	background: var(--primary);
}

.preview-time-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	color: rgb(255 255 255 / 0.75);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.preview-tag {
	padding: 1px 6px;
	border-radius: 4px;
	background: var(--h-accent-bg);
	color: var(--primary);
	font-size: 0.64rem;
}

.preview-sidebar {
	display: flex;
	flex-direction: column;
	border-left: 1px solid var(--line);
	background: var(--card);
}

.preview-tabs {
	display: flex;
	gap: 4px;
	padding: 8px;
	border-bottom: 1px solid var(--line);
}

.preview-tab {
	padding: 3px 8px;
	border-radius: var(--r-sm);
	color: var(--muted-foreground);
	font-size: 0.7rem;
	font-weight: 600;
}

.preview-tab.is-active {
	background: var(--surface-2);
	color: var(--primary);
}

.preview-messages {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 10px;
}

.preview-msg {
	display: flex;
	flex-direction: column;
	gap: 2px;
}

.preview-msg-user {
	color: var(--primary);
	font-size: 0.7rem;
	font-weight: 600;
}

.preview-msg-text {
	color: var(--muted-foreground);
	font-size: 0.73rem;
	line-height: 1.45;
}

/* Main Content */
.home-content {
	max-width: 1180px;
	margin: 0 auto;
	padding: 3rem 1.5rem 2.5rem;
}

.sources-strip {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 0.85rem;
	margin-bottom: 4.25rem;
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
	padding: 5px 12px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: var(--card);
	font-size: 0.8rem;
	font-weight: 500;
}

.section-head {
	margin-bottom: 1.75rem;
}

.section-kicker {
	margin: 0 0 0.4rem;
	color: var(--primary);
	font-size: 0.78rem;
	font-weight: 600;
	letter-spacing: 0.06em;
	text-transform: uppercase;
}

.section-heading {
	margin: 0;
	font-size: clamp(1.45rem, 2.8vw, 2rem);
	font-weight: 700;
	line-height: 1.25;
}

.steps-section,
.bento-section {
	margin-bottom: 4.5rem;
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
	min-width: 0;
	padding: 1.5rem;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow: var(--surface-highlight);
}

.bento-card {
	display: flex;
	flex-direction: column;
	transition:
		border-color 0.2s var(--ease-cinema),
		transform 0.2s var(--ease-cinema);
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
	border: 1px solid var(--h-accent-line);
	background: var(--h-accent-bg);
	color: var(--primary);
}

.step-num {
	padding: 2px 9px;
	border-radius: var(--r-pill);
	font-family: var(--font-mono);
	font-size: 0.74rem;
	font-weight: 600;
}

.bento-icon-wrap {
	width: 38px;
	height: 38px;
	border-radius: var(--r-md);
}

.step-card h3,
.bento-card h3 {
	margin: 0.9rem 0 0.45rem;
	font-size: 1.05rem;
	font-weight: 650;
}

.step-card p,
.bento-card p {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.89rem;
	line-height: 1.7;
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
	border-radius: var(--r-pill);
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-size: 0.74rem;
}

.closing-cta {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 2rem;
	margin-bottom: 2.25rem;
	padding: clamp(1.75rem, 3.5vw, 2.5rem);
	border: 1px solid var(--h-accent-line);
	border-radius: var(--r-lg);
	background:
		radial-gradient(60% 100% at 85% 50%, var(--h-accent-bg), transparent 70%), var(--card);
	box-shadow: var(--surface-highlight);
}

.closing-cta-copy h2 {
	margin: 0;
	font-size: clamp(1.3rem, 2.4vw, 1.75rem);
	font-weight: 700;
}

.closing-cta-copy p {
	margin: 0.45rem 0 0;
	color: var(--muted-foreground);
	font-size: 0.92rem;
}

.closing-cta-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.75rem;
	flex-shrink: 0;
}

.oss-strip {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 0.75rem 1.5rem;
	margin-bottom: 1.5rem;
	padding: 0.9rem 1.2rem;
	border: 1px solid var(--line);
	border-radius: var(--r-md);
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

@media (hover: hover) {
	.bento-card:hover {
		border-color: var(--line-strong);
		transform: translateY(-2px);
	}
}

@media (max-width: 1023px) {
	.hero-grid {
		grid-template-columns: minmax(0, 1fr);
	}

	.steps-grid {
		grid-template-columns: minmax(0, 1fr);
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
	.hero-grid {
		padding: 2.75rem 1.15rem 2.5rem;
	}

	.hero-buttons {
		flex-direction: column;
	}

	.preview-body {
		grid-template-columns: minmax(0, 1fr);
	}

	.preview-stage {
		min-height: 150px;
	}

	.preview-sidebar {
		border-left: 0;
		border-top: 1px solid var(--line);
	}

	.bento-grid {
		grid-template-columns: minmax(0, 1fr);
	}

	.home-content {
		padding: 2.25rem 1.15rem 2rem;
	}
}

@media (prefers-reduced-motion: reduce) {
	.bento-card {
		transition: none;
	}
}
</style>
