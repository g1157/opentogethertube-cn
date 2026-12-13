<template>
	<v-card>
		<v-form ref="form" @submit="submit">
			<v-card-title>{{ $t("create-room-form.card-title") }}</v-card-title>
			<v-card-text>
				<v-alert v-if="isEdgePreview" type="info" variant="tonal" class="mb-4">
					{{ $t("edge-preview.ownership") }}
				</v-alert>
				<v-text-field
					:label="$t('create-room-form.name')"
					:hint="$t('create-room-form.name-hint')"
					v-model="options.name"
					required
					counter="32"
					:rules="rules.name"
					@keydown="() => (isRoomNameTaken = false)"
					persistent-hint
				/>
				<v-checkbox
					v-model="showSettings"
					:label="$t('room.tabs.settings')"
					:false-icon="mdiChevronUp"
					:true-icon="mdiChevronDown"
				/>
				<v-expand-transition>
					<div v-if="showSettings">
						<v-text-field
							:label="$t('create-room-form.title')"
							:hint="$t('create-room-form.title-hint')"
							v-model="options.title"
							persistent-hint
						/>
						<v-text-field
							:label="$t('create-room-form.description')"
							:hint="$t('create-room-form.description-hint')"
							v-model="options.description"
							persistent-hint
						/>
						<v-select
							:label="$t('create-room-form.visibility')"
							:hint="$t('create-room-form.visibility-hint')"
							:items="[
								{ title: $t('create-room-form.public'), value: 'public' },
								{ title: $t('create-room-form.unlisted'), value: 'unlisted' },
							]"
							v-model="options.visibility"
							:rules="rules.visibility"
							persistent-hint
						/>
						<v-text-field
							:label="$t('room-password.create-label')"
							:hint="$t('room-password.create-hint')"
							v-model="options.password"
							:type="showPassword ? 'text' : 'password'"
							autocomplete="new-password"
							:rules="rules.password"
							persistent-hint
						>
							<template #append-inner>
								<v-btn
									type="button"
									:icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline"
									variant="text"
									size="x-small"
									:aria-label="
										$t(
											showPassword
												? 'room-password.hide'
												: 'room-password.show',
										)
									"
									:aria-pressed="showPassword"
									@click="showPassword = !showPassword"
								/>
							</template>
						</v-text-field>
						<v-select
							:label="$t('create-room-form.queue-mode')"
							:items="[
								{ title: $t('create-room-form.manual'), value: 'manual' },
								{ title: $t('create-room-form.vote'), value: 'vote' },
								{ title: $t('create-room-form.loop'), value: 'loop' },
								...(!isEdgePreview
									? [{ title: $t('create-room-form.dj'), value: 'dj' }]
									: []),
							]"
							v-model="options.queueMode"
							:rules="rules.queueMode"
							persistent-hint
						/>
					</div>
				</v-expand-transition>
				<v-alert v-if="error" type="error" variant="tonal" density="compact" role="alert">
					{{ error }}
				</v-alert>
			</v-card-text>
			<v-card-actions>
				<v-spacer />
				<v-btn
					type="submit"
					variant="text"
					:loading="isSubmitting"
					:disabled="!isFormValid"
					color="primary"
					>{{ $t("create-room-form.create-room") }}</v-btn
				>
				<v-btn variant="text" @click="$emit('cancel')">{{ $t("common.cancel") }}</v-btn>
			</v-card-actions>
		</v-form>
	</v-card>
</template>

<script lang="ts" setup>
import { mdiChevronUp, mdiChevronDown, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { computed, reactive, type Ref, ref, watch } from "vue";
import { createRoomHelper } from "@/util/roomcreator";
import { ROOM_NAME_REGEX } from "ott-common/constants";
import { Visibility, QueueMode } from "ott-common/models/types";
import { useI18n } from "vue-i18n";
import { useStore } from "@/store";
import { isEdgePreview } from "@/edge-preview";
import { serverErrorMessage } from "@/util/server-error";

const emit = defineEmits(["roomCreated", "cancel"]);

const store = useStore();
const { t } = useI18n();

const options = reactive({
	name: "",
	title: "",
	description: "",
	visibility: Visibility.Public,
	queueMode: QueueMode.Manual,
	password: "",
});

const rules = {
	name: [
		(v: string) => !!v || t("create-room-form.rules.name.name-required"),
		(v: string) => (v && !v.includes(" ")) || t("create-room-form.rules.name.no-spaces"),
		(v: string) =>
			(v && v.length >= 3 && v.length <= 32) || t("create-room-form.rules.name.length"),
		(v: string) =>
			(v && ROOM_NAME_REGEX.test(v)) || t("create-room-form.rules.name.alphanumeric"),
		(v: string) => (v && !isRoomNameTaken.value) || t("create-room-form.rules.name.taken"),
	],
	// eslint-disable-next-line array-bracket-newline
	visibility: [
		// eslint-disable-next-line array-bracket-newline
		(v: string) =>
			(v && [Visibility.Public, Visibility.Unlisted].includes(v as Visibility)) ||
			t("create-room-form.rules.invalid-visibility"),
	],
	// eslint-disable-next-line array-bracket-newline
	queueMode: [
		// eslint-disable-next-line array-bracket-newline
		(v: string) =>
			(v &&
				[QueueMode.Manual, QueueMode.Vote, QueueMode.Loop, QueueMode.Dj].includes(
					v as QueueMode,
				)) ||
			t("create-room-form.rules.invalid-queue"),
	],
	// eslint-disable-next-line array-bracket-newline
	password: [
		// eslint-disable-next-line array-bracket-newline
		(v: string) => !v || v.length >= 4 || t("room-password.too-short"),
		(v: string) => !v || v.length <= 64 || t("room-password.too-long"),
	],
};

/** Enable submit only when every rule passes; untouched fields still show no errors. */
const isFormValid = computed(
	() =>
		rules.name.every(rule => rule(options.name) === true) &&
		rules.visibility.every(rule => rule(options.visibility) === true) &&
		rules.queueMode.every(rule => rule(options.queueMode) === true) &&
		rules.password.every(rule => rule(options.password) === true),
);
const isSubmitting = computed(() => store.state.misc.isLoadingCreateRoom);
const isRoomNameTaken = ref(false);
const error = ref("");
const form: Ref<{ validate(): Promise<{ valid: boolean }> } | undefined> = ref();
const showSettings = ref(false);
const showPassword = ref(false);

async function submit(e): Promise<void> {
	e.preventDefault();
	if (isSubmitting.value) {
		return;
	}
	if (!form.value) {
		console.error("Form not found");
		return;
	}
	const { valid } = await form.value.validate();
	if (!valid) {
		return;
	}

	try {
		const { password, ...rest } = options;
		const opts = {
			...rest,
			isTemporary: false,
			...(password ? { password } : {}),
		};
		const created = await createRoomHelper(store, opts);
		if (!created) {
			return;
		}
		emit("roomCreated", created);
		options.name = "";
		options.title = "";
		options.description = "";
		options.visibility = Visibility.Public;
		options.queueMode = QueueMode.Manual;
		options.password = "";
	} catch (err) {
		if (err.response) {
			if (err.response.status === 400) {
				if (err.response.data.error.name === "RoomNameTakenException") {
					isRoomNameTaken.value = true;
				}
				error.value = serverErrorMessage(err.response.data.error);
			} else {
				error.value = t("create-room-form.unknown-error");
			}
		} else {
			console.error("Failed to create the room", err);
			error.value = t("errors.network");
		}
		await form.value?.validate();
	}
}

watch(options, () => {
	isRoomNameTaken.value = false;
	error.value = "";
});
</script>

<style lang="scss" scoped></style>
