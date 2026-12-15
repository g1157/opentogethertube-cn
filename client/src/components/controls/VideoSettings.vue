<template>
	<!-- Phones in portrait get a bottom sheet: the anchored menu opened upward over the
	     picture, so adjusting a setting cost you sight of what you were adjusting. The sheet
	     leaves the video visible above it; desktop and fullscreen keep the anchored menu. -->
	<component
		:is="overlayComponent"
		ref="menu"
		v-model="isMenuOpen"
		v-bind="asSheet ? sheetProps : menuProps"
		:content-class="
			asSheet ? 'player-settings-overlay player-settings-sheet' : 'player-settings-overlay'
		"
	>
		<template v-if="!asSheet" #activator="{ props: activatorProps }">
			<v-btn
				v-bind="activatorProps"
				variant="text"
				icon
				class="media-control"
				data-cy="player-settings-toggle"
				:aria-label="$t('room.player-settings')"
			>
				<v-icon :icon="mdiCog" />
				<v-tooltip activator="parent" location="top" :disabled="!canHover || isMenuOpen">
					{{ $t("room.player-settings") }}
				</v-tooltip>
			</v-btn>
		</template>

		<v-container
			v-if="isMenuOpen"
			ref="menuBody"
			class="settings-menu-container"
			data-player-shortcuts="off"
		>
			<div class="menu-container">
				<div>
					<!-- Found the following hack in Room.vue -->
					<!-- HACK: For some reason, safari really doesn't like typescript enums. As a result, we are forced to not use the enums, and use their literal values instead. -->
					<!-- Main menu -->
					<v-list v-if="currentMenu === 'main'" key="main" class="menu-content">
						<v-list-item v-if="compact">
							<div class="compact-playback-options">
								<VolumeControl />
								<PlaybackRateSwitcher />
								<PictureInPictureButton />
							</div>
						</v-list-item>
						<v-list-item
							v-if="compact"
							link
							class="menu-item"
							:disabled="!isQualitySupported"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiTune"
							@click="navigateToMenu('quality')"
							data-cy="player-quality-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.quality") }}</span>
								<span class="menu-item-value">
									{{ currentQualityDisplay }}
								</span>
							</div>
						</v-list-item>
						<v-list-item
							v-if="compact"
							link
							class="menu-item"
							:disabled="!isCaptionsSupported"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiClosedCaptionOutline"
							@click="navigateToMenu('subtitle')"
							data-cy="player-subtitle-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.subtitles") }}</span>
								<span v-if="currentSubtitleDisplay" class="menu-item-value">
									{{ currentSubtitleDisplay }}
								</span>
							</div>
						</v-list-item>
						<v-list-item
							v-if="compact"
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiCommentMultipleOutline"
							@click="navigateToMenu('danmaku')"
							data-cy="player-danmaku-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.danmaku.title") }}</span>
								<span class="menu-item-value">{{ danmakuLabel }}</span>
							</div>
						</v-list-item>
						<v-list-item
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiAutoFix"
							@click="navigateToMenu('upscale')"
							data-cy="player-upscale-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.upscale.title") }}</span>
								<span class="menu-item-value">{{ upscaleLabel }}</span>
							</div>
						</v-list-item>
						<v-list-item
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiMusicNote"
							@click="navigateToMenu('audio')"
							data-cy="player-audio-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.audio.title") }}</span>
								<span class="menu-item-value">{{ audioLabel }}</span>
							</div>
						</v-list-item>
						<v-list-item
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiAspectRatio"
							@click="navigateToMenu('display')"
							data-cy="player-display-toggle"
						>
							<div class="menu-item-content">
								<span>{{ $t("room.display.title") }}</span>
								<span class="menu-item-value">{{ displayLabel }}</span>
							</div>
						</v-list-item>
						<v-divider class="menu-divider" />
						<v-list-item
							v-if="store.state.fullscreen"
							link
							class="menu-item"
							:prepend-icon="mdiLinkVariant"
							data-cy="player-invite"
							@click="showInvite"
						>
							{{ $t("share-invite.title") }}
						</v-list-item>
						<v-list-item
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiDotsHorizontal"
							@click="navigateToMenu('more')"
							data-cy="player-more-toggle"
						>
							{{ $t("room.more-settings") }}
						</v-list-item>
					</v-list>

					<!-- Everything that is set once and left alone -->
					<v-list v-else-if="currentMenu === 'more'" key="more" class="menu-content">
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.more-settings") }}
						</v-list-item>
						<v-list-item>
							<v-list-item-title>{{
								$t("player.interactions.seek-step")
							}}</v-list-item-title>
							<v-btn-toggle
								v-model="seekSeconds"
								mandatory
								density="compact"
								color="primary"
								class="seek-step-options"
							>
								<v-btn
									v-for="seconds in SEEK_SECONDS_OPTIONS"
									:key="seconds"
									:value="seconds"
									size="small"
								>
									{{ $t("player.interactions.seconds", { count: seconds }) }}
								</v-btn>
							</v-btn-toggle>
						</v-list-item>
						<v-list-item
							link
							class="menu-item"
							:append-icon="mdiChevronRight"
							:prepend-icon="mdiTune"
							@click="navigateToMenu('preferences')"
							data-cy="player-preferences-toggle"
						>
							{{ $t("client-settings.playback-preferences") }}
						</v-list-item>
						<v-list-item link :prepend-icon="mdiKeyboardOutline" @click="showShortcuts">
							{{ $t("player.shortcuts.title") }}
						</v-list-item>
						<v-list-item link :prepend-icon="mdiInformationOutline" @click="showStats">
							{{ $t("player.stats.title") }}
						</v-list-item>
						<v-divider class="menu-divider" />
						<v-list-item class="rate-bend-item">
							<div class="rate-bend-row">
								<div class="rate-bend-copy">
									<div class="rate-bend-title">
										<v-list-item-title>{{
											$t("player.stats.rate-bend")
										}}</v-list-item-title>
										<v-menu
											v-bind="preferenceMenuProps"
											:open-on-hover="hoverToOpen"
											:open-delay="120"
											:close-delay="150"
											:close-on-content-click="false"
											location="bottom end"
											:offset="6"
											:max-width="300"
											content-class="settings-help-popover"
										>
											<template #activator="{ props: helpProps }">
												<v-btn
													v-bind="helpProps"
													icon
													size="x-small"
													variant="text"
													data-cy="rate-bend-help"
													:aria-label="$t('player.stats.rate-bend-help')"
													@click.stop
												>
													<v-icon
														:icon="mdiInformationOutline"
														size="small"
													/>
												</v-btn>
											</template>
											<div class="settings-help">
												<p>
													{{
														$t(
															rateBendBrowserSupported
																? "player.stats.rate-bend-help-text"
																: "player.stats.rate-bend-help-webkit",
														)
													}}
												</p>
											</div>
										</v-menu>
									</div>
								</div>
								<div class="rate-bend-controls">
									<v-switch
										v-model="rateBendEnabled"
										:disabled="!rateBendBrowserSupported"
										density="compact"
										hide-details
										color="primary"
										data-cy="rate-bend-toggle"
										:aria-label="$t('player.stats.rate-bend')"
									/>
								</div>
							</div>
						</v-list-item>
					</v-list>

					<v-list
						v-else-if="currentMenu === 'preferences'"
						key="preferences"
						class="menu-content"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("client-settings.playback-preferences") }}
						</v-list-item>
						<v-list-item>
							<v-checkbox
								v-model="sfxEnabled"
								:label="$t('client-settings.sfx-enable')"
								:hint="$t('client-settings.sfx-hint')"
								persistent-hint
								density="compact"
								data-cy="chat-sound-enabled"
							/>
						</v-list-item>
						<v-list-item class="preference-row">
							<v-list-item-title>{{
								$t("client-settings.chat-overlay-duration")
							}}</v-list-item-title>
							<v-btn-toggle
								v-model="chatOverlaySeconds"
								mandatory
								density="compact"
								color="primary"
								class="preference-chips"
								data-cy="chat-overlay-duration"
							>
								<v-btn
									v-for="seconds in CHAT_OVERLAY_SECONDS_OPTIONS"
									:key="seconds"
									:value="seconds"
									size="x-small"
								>
									{{ secondsLabel(seconds) }}
								</v-btn>
							</v-btn-toggle>
							<div class="preference-hint">
								{{ $t("client-settings.chat-overlay-hint") }}
							</div>
						</v-list-item>
						<v-list-item class="preference-row">
							<v-list-item-title>{{
								$t("client-settings.controls-hide-delay")
							}}</v-list-item-title>
							<v-btn-toggle
								v-model="controlsHideSeconds"
								mandatory
								density="compact"
								color="primary"
								class="preference-chips"
								data-cy="controls-hide-delay"
							>
								<v-btn
									v-for="value in CONTROLS_HIDE_SECONDS_OPTIONS"
									:key="value"
									:value="value"
									size="x-small"
								>
									{{ secondsLabel(value) }}
								</v-btn>
							</v-btn-toggle>
							<div class="preference-hint">
								{{ $t("client-settings.controls-hide-hint") }}
							</div>
						</v-list-item>
						<v-list-item class="preference-row">
							<v-list-item-title>{{
								$t("client-settings.hls-buffer-duration")
							}}</v-list-item-title>
							<v-btn-toggle
								v-model="hlsBufferSeconds"
								mandatory
								density="compact"
								color="primary"
								class="preference-chips"
								data-cy="hls-buffer-duration"
							>
								<v-btn
									v-for="value in HLS_BUFFER_SECONDS_OPTIONS"
									:key="value"
									:value="value"
									size="x-small"
								>
									{{ secondsLabel(value) }}
								</v-btn>
							</v-btn-toggle>
							<div class="preference-hint">
								{{ $t("client-settings.hls-buffer-hint") }}
							</div>
						</v-list-item>
						<v-list-item
							v-for="notice in roomNotices"
							:key="notice.setting"
							class="preference-row"
						>
							<v-list-item-title>
								{{ $t(`client-settings.${notice.label}`) }}
							</v-list-item-title>
							<v-btn-toggle
								:model-value="store.state.settings[notice.setting]"
								@update:model-value="
									value =>
										store.commit('settings/UPDATE', { [notice.setting]: value })
								"
								mandatory
								density="compact"
								color="primary"
								class="preference-chips"
								:data-cy="notice.label"
							>
								<v-btn
									v-for="seconds in ROOM_NOTICE_SECONDS_OPTIONS"
									:key="seconds"
									:value="seconds"
									size="x-small"
								>
									{{ secondsLabel(seconds) }}
								</v-btn>
							</v-btn-toggle>
							<div class="preference-hint">
								{{ $t("client-settings.room-notice-hint") }}
							</div>
						</v-list-item>
					</v-list>

					<!-- Quality submenu; desktop reaches the same list from the control bar. -->
					<v-list
						v-else-if="currentMenu === 'quality'"
						key="quality"
						class="menu-content"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.quality") }}
						</v-list-item>

						<QualityMenuPanel @select="closeMenu" />
					</v-list>

					<!-- Audio submenu -->
					<v-list
						v-else-if="currentMenu === 'audio'"
						key="audio"
						class="menu-content"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.audio.title") }}
						</v-list-item>
						<template v-if="!audioEqBrowserSupported">
							<v-list-item>
								<v-list-item-title class="settings-unavailable">
									{{ $t("room.audio.browser-unsupported") }}
								</v-list-item-title>
							</v-list-item>
						</template>
						<template v-else-if="audioEqSupported">
							<v-list-item v-if="audioEqBlocked">
								<v-list-item-title class="settings-unavailable">
									{{ $t("room.audio.blocked") }}
								</v-list-item-title>
							</v-list-item>
							<v-list-item
								v-for="option in audioEqOptions"
								:key="option.value"
								link
								:active="store.state.settings.audioEqPreset === option.value"
								:data-cy="`audio-eq-${option.value}`"
								@click="selectAudioEq(option.value)"
							>
								{{ option.text }}
							</v-list-item>
							<v-divider class="my-1" />
							<v-list-item class="audio-boost-inline" @click.stop>
								<div class="audio-boost-inline-head">
									<span>{{ $t("client-settings.audio-boost") }}</span>
									<span class="audio-boost-inline-val"
										>{{ store.state.settings.audioBoost }}%</span
									>
								</div>
								<v-slider
									:model-value="store.state.settings.audioBoost"
									:aria-label="$t('client-settings.audio-boost')"
									min="100"
									max="300"
									step="5"
									density="compact"
									color="primary"
									hide-details
									data-cy="video-settings-audio-boost"
									@update:model-value="selectAudioBoost($event)"
								/>
							</v-list-item>
							<v-list-item>
								<v-list-item-subtitle class="settings-note">
									{{ $t("room.audio.hint") }}
								</v-list-item-subtitle>
							</v-list-item>
						</template>
						<v-list-item v-else>
							<v-list-item-title class="settings-unavailable">
								{{ $t("room.audio.unavailable") }}
							</v-list-item-title>
						</v-list-item>
					</v-list>

					<!-- Display submenu -->
					<v-list
						v-else-if="currentMenu === 'display'"
						key="display"
						class="menu-content"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.display.title") }}
						</v-list-item>
						<template v-if="nativeSurfaceSupported">
							<v-list-item
								v-for="option in fillModeOptions"
								:key="option.value"
								link
								:active="videoFillMode === option.value"
								:data-cy="`video-fill-${option.value}`"
								@click="selectFillMode(option.value)"
							>
								{{ option.text }}
							</v-list-item>
							<v-list-item>
								<v-checkbox
									v-model="videoMirror"
									:label="$t('room.display.mirror')"
									density="compact"
									hide-details
									data-cy="video-mirror"
								/>
							</v-list-item>
							<v-list-item>
								<v-list-item-subtitle class="settings-note">
									{{ $t("room.display.hint") }}
								</v-list-item-subtitle>
							</v-list-item>
						</template>
						<v-list-item v-else>
							<v-list-item-title class="settings-unavailable">
								{{ $t("room.display.unavailable") }}
							</v-list-item-title>
						</v-list-item>
					</v-list>

					<!-- Subtitle submenu; desktop reaches the same list from the control bar. -->
					<v-list
						v-else-if="currentMenu === 'subtitle'"
						key="subtitle"
						class="menu-content"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.subtitles") }}
						</v-list-item>

						<SubtitleMenuPanel @select="closeMenu" />
					</v-list>

					<!-- Video enhancement submenu -->
					<v-list
						v-else-if="currentMenu === 'upscale'"
						key="upscale"
						class="menu-content upscale-menu"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.upscale.title") }}
							<template #append>
								<!-- The tiers explain themselves on hover. A tap opens the same
								     popover, but hover must be off there: on touch a tap fires a
								     synthetic mouseenter (open) and then the click (close), which
								     left it looking dead. -->
								<v-menu
									v-bind="preferenceMenuProps"
									:open-on-hover="hoverToOpen"
									:open-delay="120"
									:close-delay="150"
									:close-on-content-click="false"
									location="bottom end"
									:offset="6"
									:max-width="300"
									content-class="upscale-help-popover"
								>
									<template #activator="{ props: helpProps }">
										<v-btn
											v-bind="helpProps"
											icon
											:size="44"
											variant="text"
											data-cy="upscale-help"
											:aria-label="$t('room.upscale.help')"
											@click.stop
										>
											<v-icon :icon="mdiInformationOutline" size="small" />
										</v-btn>
									</template>
									<div class="upscale-help">
										<p>{{ $t("room.upscale.intro-sharpen") }}</p>
										<p>{{ $t("room.upscale.intro-film") }}</p>
										<p>{{ $t("room.upscale.intro-anime4k") }}</p>
										<p>{{ $t("room.upscale.intro-anime4k-quality") }}</p>
										<p>{{ $t("room.upscale.intro-anime4k-ultra") }}</p>
										<p class="upscale-help-note">
											{{ $t("room.upscale.intro-note") }}
										</p>
									</div>
								</v-menu>
							</template>
						</v-list-item>

						<p
							v-if="!enhancementSupported"
							class="upscale-note"
							data-cy="upscale-source-unavailable"
						>
							{{ $t("room.upscale.source-unsupported-hint") }}
						</p>
						<v-list-item class="upscale-tiers-item">
							<v-btn-toggle
								v-model="upscaleMode"
								mandatory
								density="compact"
								color="primary"
								class="upscale-tiers"
								data-cy="upscale-tiers"
							>
								<v-btn
									v-for="option in upscaleOptions"
									:key="option.value"
									:value="option.value"
									:disabled="!enhancementSupported && option.value !== 'off'"
									size="small"
									:data-cy="`upscale-tier-${option.value}`"
									:aria-label="$t(`room.upscale.${option.value}`)"
									:aria-pressed="option.value === upscaleMode"
									:min-height="44"
								>
									{{ option.text }}
								</v-btn>
							</v-btn-toggle>
						</v-list-item>

						<button
							v-if="
								enhancementSupported && enhancementTarget && upscaleMode !== 'off'
							"
							type="button"
							class="upscale-live"
							data-cy="upscale-live"
							:aria-label="[$t('player.stats.title'), enhancementTarget].join(' · ')"
							@click="showStats"
						>
							<span>{{ enhancementTarget }}</span>
							<v-icon :icon="mdiChevronRight" size="18" aria-hidden="true" />
						</button>
						<div
							v-if="heavyTierOnIntegratedGpu"
							data-cy="upscale-integrated-gpu"
							class="upscale-device"
						>
							<p>
								{{
									integratedGpuName
										? $t("room.upscale.integrated-gpu", {
												gpu: integratedGpuName,
											})
										: $t("room.upscale.no-model")
								}}
							</p>
							<v-btn
								size="small"
								variant="text"
								color="primary"
								min-height="44"
								data-cy="upscale-use-sharpen"
								@click="upscaleMode = 'sharpen'"
							>
								{{ $t("room.upscale.use-sharpen") }}
							</v-btn>
						</div>

						<v-list-item class="upscale-advanced-label">
							<v-list-item-title class="upscale-section-title">
								{{ $t("room.upscale.advanced") }}
							</v-list-item-title>
						</v-list-item>

						<v-list-item v-if="SLIDER_STRENGTH_MODES.includes(upscaleMode)">
							<v-slider
								v-model="upscaleStrength"
								:label="$t('room.upscale.strength')"
								:min="MIN_UPSCALE_STRENGTH"
								:max="MAX_UPSCALE_STRENGTH"
								:step="0.05"
								:disabled="!enhancementSupported"
								density="compact"
								thumb-label
								data-cy="upscale-strength"
							/>
						</v-list-item>
						<v-list-item>
							<v-select
								v-model="upscaleScale"
								:disabled="!enhancementSupported"
								:label="$t('room.upscale.scale')"
								:hint="$t('room.upscale.scale-hint')"
								:items="upscaleScaleOptions"
								:menu-props="preferenceMenuProps"
								persistent-hint
								density="compact"
								class="my-2"
								data-cy="upscale-scale"
							/>
						</v-list-item>
						<v-list-item>
							<v-checkbox
								v-model="upscaleAutoDegrade"
								:disabled="!enhancementSupported"
								:label="$t('room.upscale.auto-degrade')"
								:hint="
									$t(
										upscaleMode === 'anime4k' &&
											enhancementBackend === 'webgpu' &&
											(adapter.class === 'integrated' || touchDevice)
											? 'room.upscale.fast-hint'
											: 'room.upscale.auto-degrade-hint',
									)
								"
								persistent-hint
								density="compact"
								data-cy="upscale-auto-degrade"
							/>
						</v-list-item>
					</v-list>

					<!-- Bullet comment submenu; desktop reaches the same panel from the
					     control bar, next to the danmaku toggle. -->
					<v-list
						v-else-if="currentMenu === 'danmaku'"
						key="danmaku"
						class="menu-content danmaku-panel-list"
						color="primary"
					>
						<v-list-item
							link
							class="menu-header"
							:prepend-icon="mdiChevronLeft"
							@click="navigateToMenu('main')"
						>
							{{ $t("room.danmaku.title") }}
						</v-list-item>
						<DanmakuSettingsPanel />
					</v-list>
				</div>
			</div>
		</v-container>
	</component>
	<v-btn
		v-if="asSheet"
		variant="text"
		icon
		class="media-control"
		data-cy="player-settings-toggle"
		:aria-label="$t('room.player-settings')"
		@click="isMenuOpen = !isMenuOpen"
	>
		<v-icon :icon="mdiCog" />
		<v-tooltip activator="parent" location="top" :disabled="!canHover || isMenuOpen">
			{{ $t("room.player-settings") }}
		</v-tooltip>
	</v-btn>
</template>

<script lang="ts" setup>
import { ref, computed, nextTick, watch } from "vue";
import { VBottomSheet } from "vuetify/components/VBottomSheet";
import { VMenu } from "vuetify/components/VMenu";
import { useI18n } from "vue-i18n";
import { useMediaQuery, useWindowSize } from "@vueuse/core";
import {
	audioEqSourceBlocked,
	useCaptions,
	useDanmaku,
	useMediaPlayer,
	useQualities,
} from "../composables";
import type { MediaPlayer, MediaPlayerWithAudioBoost } from "../composables";
import {
	mdiCog,
	mdiAutoFix,
	mdiAspectRatio,
	mdiClosedCaptionOutline,
	mdiDotsHorizontal,
	mdiLinkVariant,
	mdiMusicNote,
	mdiTune,
	mdiChevronLeft,
	mdiChevronRight,
	mdiKeyboardOutline,
	mdiInformationOutline,
	mdiCommentMultipleOutline,
} from "@mdi/js";
import { getFriendlyResolutionLabel } from "@/util/misc";
import { probeAdapter, shortRendererName } from "@/util/upscale/adapter";
import { isCnnUpscaleTier } from "@/util/upscale/scale";
import { enhancementBackend, enhancementTarget } from "@/util/upscale/status";
import { qualityTierFromHeight } from "@/util/quality-display";
import { elementAudioRoutingSupported } from "@/util/audio-eq";
import { rateBendSupported } from "@/util/webkit-media";
import { type VideoTrack, captionLabel } from "@/models/media-tracks";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { usePlayerMenuProps } from "@/components/composables/room-fullscreen";
import { usePlayerControlsActivity } from "@/util/player-controls";
import { useStore } from "@/store";
import {
	AUDIO_EQ_PRESETS,
	CHAT_OVERLAY_SECONDS_OPTIONS,
	CONTROLS_HIDE_SECONDS_OPTIONS,
	HLS_BUFFER_SECONDS_OPTIONS,
	MAX_UPSCALE_STRENGTH,
	MIN_UPSCALE_STRENGTH,
	ROOM_NOTICE_SECONDS_OPTIONS,
	SEEK_SECONDS_OPTIONS,
	UPSCALE_MODES,
	UPSCALE_SCALES,
	VIDEO_FILL_MODES,
	type AudioEqPreset,
	type VideoFillMode,
} from "@/stores/settings";
import VolumeControl from "./VolumeControl.vue";
import PlaybackRateSwitcher from "./PlaybackRateSwitcher.vue";
import { DanmakuSettingsPanel } from "./lazy-danmaku-settings";
import QualityMenuPanel from "./QualityMenuPanel.vue";
import { SubtitleMenuPanel } from "./lazy-subtitle-menu";
import PictureInPictureButton from "./PictureInPictureButton.vue";

const props = withDefaults(
	defineProps<{ compact?: boolean; sheet?: boolean; controlsHeight?: number }>(),
	{
		controlsHeight: 90,
		sheet: undefined,
	},
);
const emit = defineEmits(["show-shortcuts", "show-stats", "show-invite"]);
const store = useStore();
const { t } = useI18n();

/** Hover-open only where a pointer can actually hover; touch taps must toggle on click. */
const hoverToOpen =
	typeof window !== "undefined" &&
	typeof window.matchMedia === "function" &&
	!window.matchMedia("(pointer: coarse)").matches;

type UpscaleMode = (typeof UPSCALE_MODES)[number];
// Keep every tier visible; the layer selects a backend and reports GPU failures.
// Source support is separate: iframe and no-CORS playback cannot upload video textures.
const controls = useMediaPlayer();
const enhancementSupported = computed(
	() =>
		controls.checkForPlayer(controls.player.value) &&
		controls.player.value?.isVideoEnhancementSupported?.() === true,
);
const upscaleLabel = computed(() =>
	enhancementSupported.value
		? t(`room.upscale.${store.state.settings.upscaleMode}`)
		: t("room.upscale.source-unsupported"),
);
const upscaleOptions = computed(() =>
	UPSCALE_MODES.map(mode => ({
		value: mode,
		text: t(`room.upscale.short.${mode}`),
	})),
);
/** The tiers whose shader actually reads `upscaleStrength`; the CNN tiers replace it wholesale. */
const SLIDER_STRENGTH_MODES: UpscaleMode[] = ["sharpen", "film"];
const upscaleMode = computed({
	get: () => store.state.settings.upscaleMode as UpscaleMode,
	set: value => store.commit("settings/UPDATE", { upscaleMode: value }),
});
/**
 * Which GPU the browser will render the enhancement on. A heavy tier stays selectable on an
 * integrated one — hiding tiers is what broke this menu in v1.2.x — but the panel says so, and
 * offers the tier that fits, instead of letting a viewer find out frame by frame.
 */
// A throwaway WebGL context should not be part of entering every room.
const adapter = computed(() => probeAdapter());
const touchDevice = useMediaQuery("(pointer: coarse)");
const heavyTierOnIntegratedGpu = computed(
	() =>
		enhancementSupported.value &&
		isCnnUpscaleTier(upscaleMode.value) &&
		adapter.value.class === "integrated",
);
const integratedGpuName = computed(() => shortRendererName(adapter.value.renderer));
const upscaleStrength = computed({
	get: () => store.state.settings.upscaleStrength,
	set: value => store.commit("settings/UPDATE", { upscaleStrength: value }),
});
const upscaleScale = computed({
	get: () => store.state.settings.upscaleScale,
	set: value => store.commit("settings/UPDATE", { upscaleScale: value }),
});
const upscaleAutoDegrade = computed({
	get: () => store.state.settings.upscaleAutoDegrade,
	set: value => store.commit("settings/UPDATE", { upscaleAutoDegrade: value }),
});
const upscaleScaleOptions = computed(() =>
	UPSCALE_SCALES.map(option => ({
		title: option === "auto" ? t("room.upscale.scale-auto") : `${option}×`,
		value: option,
	})),
);
const danmaku = useDanmaku();
const danmakuAvailable = computed(() => danmaku.available.value);
const danmakuLabel = computed(() => {
	if (!danmakuAvailable.value) {
		return t("player.settings.disabled");
	}
	return store.state.settings.danmakuEnabled ? t("common.on") : t("common.off");
});

function implementsAudioBoost(p: MediaPlayer | null): p is MediaPlayerWithAudioBoost {
	return !!p && "setAudioBoost" in p;
}

/** WebKit would stutter on attached element audio; the feature stays off there. */
const audioEqBrowserSupported = elementAudioRoutingSupported();

/** Sound shaping and picture fitting need the media element; iframe players have none. */
const nativeSurfaceSupported = computed(
	() =>
		controls.checkForPlayer(controls.player.value) &&
		implementsAudioBoost(controls.player.value),
);
const audioEqSupported = computed(() => nativeSurfaceSupported.value);
const audioEqBlocked = computed(() => audioEqSourceBlocked.value);
const audioEqOptions = computed(() =>
	AUDIO_EQ_PRESETS.map(preset => ({
		text: t(`room.audio.${preset}`),
		value: preset,
	})),
);
const audioLabel = computed(() =>
	!audioEqBrowserSupported
		? t("player.settings.disabled")
		: nativeSurfaceSupported.value
			? t(`room.audio.${store.state.settings.audioEqPreset}`)
			: t("player.settings.disabled"),
);

function selectAudioBoost(value: number): void {
	store.commit("settings/UPDATE", {
		audioBoost: Math.min(300, Math.max(100, Math.round(value))),
	});
}

function selectAudioEq(preset: AudioEqPreset): void {
	store.commit("settings/UPDATE", { audioEqPreset: preset });
	closeMenu();
	if (preset === "off") {
		return;
	}
	// The player applies the preset through a watcher; one tick later it has reported
	// whether this source could be routed through Web Audio at all.
	void nextTick().then(() => {
		if (audioEqBlocked.value) {
			toast.add({
				style: ToastStyle.Neutral,
				content: t("room.audio.blocked-toast"),
				duration: 6000,
			});
		}
	});
}

const videoFillMode = computed({
	get: () => store.state.settings.videoFillMode,
	set: value => store.commit("settings/UPDATE", { videoFillMode: value }),
});
const videoMirror = computed({
	get: () => store.state.settings.videoMirror,
	set: value => store.commit("settings/UPDATE", { videoMirror: value }),
});
const fillModeOptions = computed(() =>
	VIDEO_FILL_MODES.map(mode => ({
		text: t(`room.display.${mode}`),
		value: mode,
	})),
);
const displayLabel = computed(() =>
	nativeSurfaceSupported.value
		? t(`room.display.${videoFillMode.value}`)
		: t("player.settings.disabled"),
);

function selectFillMode(mode: VideoFillMode): void {
	videoFillMode.value = mode;
}
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const menu = ref<{ updateLocation?: () => void } | null>(null);
const menuBody = ref<{ $el: HTMLElement } | null>(null);
/** Portrait phones: a sheet from the bottom instead of a menu floating over the video. */
const asSheet = computed(() => props.sheet ?? props.compact === true);
// Use the imported components, not string names: the production build does not register
// every Vuetify component globally, so a runtime `is="v-menu"` would render nothing.
const overlayComponent = computed(() => (asSheet.value ? VBottomSheet : VMenu));
const { height: viewportHeight } = useWindowSize({ type: "visual" });
const menuProps = computed(() => ({
	location: "top end" as const,
	origin: "auto" as const,
	offset: 36,
	width: 300,
	minWidth: 0,
	maxWidth: 300,
	// The overlay library parses numeric constraints before choosing a side.
	maxHeight: Math.max(
		144,
		Math.min(480, (viewportHeight.value || window.innerHeight) - props.controlsHeight - 28),
	),
	closeOnContentClick: false,
	scrollStrategy: "reposition" as const,
	transition: "fade-transition",
}));
const sheetProps = {
	scrollable: true,
	maxHeight: "56vh",
};
const preferenceMenuProps = usePlayerMenuProps();
const seekSeconds = computed({
	get: () => store.state.settings.seekSeconds,
	set: value => store.commit("settings/UPDATE", { seekSeconds: value }),
});
/** WebKit stalls and rewinds audio/video on live playbackRate writes; rate bending stays off there. */
const rateBendBrowserSupported = rateBendSupported();
const rateBendEnabled = computed({
	get: () => rateBendBrowserSupported && store.state.settings.rateBendEnabled,
	set: enabled => {
		if (!rateBendBrowserSupported) {
			return;
		}
		store.commit("settings/UPDATE", { rateBendEnabled: enabled });
	},
});
const sfxEnabled = computed({
	get: () => store.state.settings.sfxEnabled,
	set: value => store.commit("settings/UPDATE", { sfxEnabled: value }),
});
const chatOverlaySeconds = computed({
	get: () => store.state.settings.chatOverlaySeconds,
	set: value => store.commit("settings/UPDATE", { chatOverlaySeconds: value }),
});
const controlsHideSeconds = computed({
	get: () => store.state.settings.controlsHideSeconds,
	set: value => store.commit("settings/UPDATE", { controlsHideSeconds: value }),
});
const hlsBufferSeconds = computed({
	get: () => store.state.settings.hlsBufferSeconds,
	set: value => store.commit("settings/UPDATE", { hlsBufferSeconds: value }),
});
const roomNotices = [
	{ setting: "presenceNoticeSeconds", label: "presence-notice-duration" },
	{ setting: "seekNoticeSeconds", label: "seek-notice-duration" },
] as const;

/** One label style for every duration chip row. */
function secondsLabel(seconds: number): string {
	return seconds > 0 ? t("player.interactions.seconds", { count: seconds }) : t("common.off");
}

// Menu types - using literal string values instead of enum due to Safari compatibility issues
const currentMenu = ref<
	| "main"
	| "more"
	| "quality"
	| "subtitle"
	| "preferences"
	| "upscale"
	| "danmaku"
	| "audio"
	| "display"
>("main");
const isMenuOpen = ref<boolean>(false);
usePlayerControlsActivity(isMenuOpen);

watch(isMenuOpen, open => {
	if (!open) {
		currentMenu.value = "main";
	}
});
watch(currentMenu, async () => {
	await nextTick();
	if (isMenuOpen.value) {
		if (menuBody.value?.$el) {
			menuBody.value.$el.scrollTop = 0;
		}
		menu.value?.updateLocation?.();
	}
});
// Fullscreen changes the overlay's containing block. Reopen using its new attachment.
watch(() => [store.state.fullscreen, store.state.settings.roomLayout], closeMenu);

function showShortcuts() {
	closeMenu();
	emit("show-shortcuts");
}

function showInvite() {
	closeMenu();
	emit("show-invite");
}

function showStats() {
	closeMenu();
	emit("show-stats");
}

const qualities = useQualities();
const captions = useCaptions();

const isQualitySupported = computed(
	() => qualities.isQualitySupported.value && qualities.videoTracks.value.length > 0,
);

const isCaptionsSupported = computed(
	() => captions.isCaptionsSupported.value && captions.captionsTracks.value.length > 0,
);

const currentSubtitleDisplay = computed(() => {
	const isEnabled =
		isCaptionsSupported.value &&
		captions.isCaptionsEnabled.value &&
		captions.currentTrack.value !== null;
	const index = captions.currentTrack.value ?? 0;
	const track = captions.captionsTracks.value[index];
	return isEnabled
		? captionLabel(track, t("room.caption-track", { number: index + 1 }))
		: t("player.settings.disabled");
});

function formatQuality(videoTrack: VideoTrack): string {
	const resolution = videoTrack.label ?? getFriendlyResolutionLabel(videoTrack);
	const resolutionText = `${resolution}p`;
	const tier = qualityTierFromHeight(videoTrack.height);
	if (!tier) {
		return resolutionText;
	}
	return `${t(`player.settings.quality-tiers.${tier}`)} · ${resolutionText}`;
}

const autoQualityDisplay = computed(() => {
	const hasActiveQuality =
		qualities.currentVideoTrack.value === -1 &&
		qualities.videoTracks.value.length > 0 &&
		qualities.currentActiveQuality.value !== null;

	const currentQuality = qualities.videoTracks.value[qualities.currentActiveQuality.value!];
	return hasActiveQuality
		? t("player.settings.auto-with-value", { value: formatQuality(currentQuality) })
		: t("player.settings.auto");
});

const currentQualityDisplay = computed(() => {
	if (!isQualitySupported.value) {
		return t("player.settings.disabled");
	}

	const isAutoQualitySupported = qualities.isAutoQualitySupported.value;
	const currentTrack = qualities.currentVideoTrack.value;
	if (isAutoQualitySupported && currentTrack === -1) {
		return autoQualityDisplay.value;
	}

	const currentQuality = qualities.videoTracks.value[currentTrack];
	if (currentTrack >= 0 && currentQuality) {
		return formatQuality(currentQuality);
	}

	return "";
});

function navigateToMenu(menu): void {
	currentMenu.value = menu;
}

function closeMenu(): void {
	isMenuOpen.value = false;
	currentMenu.value = "main";
}
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";

.settings-menu-container {
	background: media-controls.$menu-background;
	border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
	border-radius: media-controls.$menu-radius;
	padding: 0;
	width: 100%;
	min-height: 0;
	max-height: inherit;
	box-shadow: 0 4px 20px rgba(var(--v-theme-surface), 0.3);
	overflow-y: auto;
	overscroll-behavior: contain;
}

/* The phone sheet hugs the bottom edge, so its panel squares off there. */
.player-settings-sheet {
	background: media-controls.$menu-background;
}

.player-settings-sheet .settings-menu-container {
	border-radius: 14px 14px 0 0;
	border-bottom: 0;
}

.menu-divider {
	margin: 4px 0;
	opacity: 0.5;
}

.seek-step-options {
	margin: 6px 0;
}

.preference-row {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	padding-top: 4px;
	padding-bottom: 4px;
}

.preference-chips {
	flex-wrap: wrap;
	margin-top: 4px;

	.v-btn {
		min-width: 0;
		padding: 0 6px;
		font-size: 0.72rem;
		text-transform: none;
	}
}

.preference-hint {
	font-size: 0.72rem;
	opacity: 0.6;
	line-height: 1.4;
	margin-top: 2px;
	white-space: normal;
}

.rate-bend-row {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
}

.rate-bend-copy {
	flex: 1 1 auto;
	min-width: 0;
}

.rate-bend-title {
	display: flex;
	align-items: center;
	gap: 2px;
	min-width: 0;
}

.rate-bend-controls {
	display: flex;
	align-items: center;
	flex: 0 0 auto;
	/* The switch thumb overhangs its layout box; keep it off the menu's right edge. */
	margin-right: 6px;
}

.rate-bend-controls .v-switch {
	flex: 0 0 auto;
}

.settings-help-popover {
	background: rgb(var(--v-theme-surface));
	border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
	border-radius: media-controls.$menu-radius;
	box-shadow: 0 6px 20px rgb(0 0 0 / 35%);
}

.settings-help {
	padding: 12px 14px;

	p {
		margin: 0;
		font-size: 0.8rem;
		line-height: 1.6;
		opacity: 0.85;
	}
}

.compact-playback-options {
	display: flex;
	align-items: center;
	gap: 4px;
	padding: 8px 0;

	.volume {
		flex: 1 1 80px;
		min-width: 60px;
		margin-inline: 4px 8px;
	}
}

.menu-container {
	border-radius: 10px;
	overflow: hidden;
}

.menu-content {
	width: 100%;
	min-height: fit-content;
	background: transparent;

	/* The menus are the densest surface in the app: rows keep their labels and values on
	   one line, so they can be shorter than Vuetify's defaults without losing anything. */
	.v-list-item {
		min-height: 34px;
	}
}

/*
 * The menus are taller than the 360px they are allowed to take, so they scroll. Without
 * a hint the reader assumes the panel ends where the last visible row does and misses
 * the settings below it. These layers draw a soft shadow at the edges that still have
 * content (the "local" layers hide it once that end is reached).
 */
.settings-menu-container {
	/* The gradients below paint the scroll shadows; this solid colour keeps the panel
	   itself opaque, so the video never shows through between rows. */
	background-color: media-controls.$menu-background;
	background-image:
		linear-gradient(media-controls.$menu-background 30%, transparent) top / 100% 20px no-repeat
			local,
		linear-gradient(transparent, media-controls.$menu-background 70%) bottom / 100% 20px
			no-repeat local,
		radial-gradient(farthest-side at 50% 0, rgb(0 0 0 / 35%), transparent) top / 100% 10px
			no-repeat scroll,
		radial-gradient(farthest-side at 50% 100%, rgb(0 0 0 / 35%), transparent) bottom / 100% 10px
			no-repeat scroll;
}

.menu-item {
	&-content {
		display: flex;
		justify-content: space-between;
		align-items: center;
		width: 100%;
		min-width: 0;
		font-weight: 500;
	}

	&-value {
		color: rgba(var(--v-theme-on-surface), 0.6);
		font-size: 0.875rem;
		margin-left: 1rem;
		font-weight: 400;
		min-width: 0;
		max-width: 55%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
}

.menu-header {
	font-weight: 500;
}

/* In a short landscape viewport the back button must survive a scroll to the last setting. */
.settings-menu-container {
	scroll-padding-top: 48px;
}
.settings-menu-container .menu-container {
	overflow: clip;
}
.settings-menu-container .menu-content {
	overflow: visible;

	.menu-header {
		position: sticky;
		top: 0;
		z-index: 3;
		min-height: 44px;
		background: media-controls.$menu-background;
		border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1);
	}
	.menu-item {
		min-height: 44px;
	}
}
.settings-menu-container .upscale-menu {
	padding-top: 0;
	.v-messages__message {
		line-height: 1.45;
	}
}
.upscale-tiers.v-btn-toggle {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 5px;
	width: 100%;
	height: auto;

	.v-btn {
		min-width: 0;
		height: auto;
		padding: 4px;
		text-transform: none;
		letter-spacing: normal;
		border-radius: 7px !important;
		background: rgba(var(--v-theme-on-surface), 0.055);
		color: rgb(var(--v-theme-on-surface));
	}
	.v-btn[aria-pressed="true"] {
		background: rgb(var(--v-theme-primary));
		color: rgb(var(--v-theme-on-primary));
		font-weight: 650;
	}
	.v-btn__content {
		white-space: normal;
		text-align: center;
		font-size: 0.79rem;
		line-height: 1.25;
	}
}
.upscale-tiers-item,
.upscale-advanced-label {
	min-height: 0;
	padding-top: 8px;
	padding-bottom: 0;
}
.upscale-note,
.upscale-device,
.upscale-live {
	display: flex;
	align-items: center;
	gap: 6px;
	margin: 0 16px;
	padding: 6px 0;
	min-height: 44px;
	font-size: 0.78rem;
	line-height: 1.45;
	overflow-wrap: anywhere;
	color: rgba(var(--v-theme-on-surface), 0.82);
}
.upscale-device {
	border-block: 1px solid rgba(var(--v-theme-on-surface), 0.1);
}
.upscale-live {
	width: calc(100% - 32px);
	color: rgb(var(--v-theme-primary));
	font-variant-numeric: tabular-nums;
	justify-content: space-between;
	text-align: left;
}
.upscale-live:focus-visible {
	outline: 2px solid currentColor;
	outline-offset: -2px;
}

.danmaku-advanced-label {
	min-height: 0;
	padding-top: 4px;
	padding-bottom: 0;
}

.danmaku-section-title {
	font-size: 0.75rem;
	font-weight: 500;
	letter-spacing: 0.04em;
	opacity: 0.6;
}

.danmaku-unavailable {
	font-size: 0.8rem;
	opacity: 0.7;
	padding: 4px 0;
}

.settings-unavailable {
	font-size: 0.8rem;
	opacity: 0.7;
	padding: 4px 0;
}

.settings-note {
	font-size: 0.75rem;
	line-height: 1.5;
	opacity: 0.6;
	white-space: normal;
	padding: 4px 0;
}

.upscale-section-title {
	font-size: 0.75rem;
	font-weight: 500;
	letter-spacing: 0.04em;
	opacity: 0.6;
}

/* Menus in this app draw their own surface (the default overlay content is
   transparent), and this popover sits on top of the settings menu, so it needs an
   opaque one plus a border to stay readable. */
.upscale-help-popover {
	background: rgb(var(--v-theme-surface));
	border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
	border-radius: media-controls.$menu-radius;
	box-shadow: 0 6px 20px rgb(0 0 0 / 35%);
}

.upscale-help {
	padding: 12px 14px;

	p {
		margin: 0 0 8px;
		font-size: 0.8rem;
		line-height: 1.6;
		opacity: 0.85;
	}

	.upscale-help-note {
		margin-bottom: 0;
		opacity: 0.6;
	}
}

.audio-boost-inline {
	padding-top: 6px;
	padding-bottom: 6px;
}

.audio-boost-inline-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	font-size: 0.84rem;
	margin-bottom: 2px;
}

.audio-boost-inline-val {
	font-variant-numeric: tabular-nums;
	color: var(--muted-foreground);
	font-size: 0.8rem;
}
</style>
