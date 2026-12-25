<template>
	<div class="permissions-editor">
		<div class="perm-header">
			<div class="perm-header-main">
				<h4 class="perm-title">{{ $t("permissions-editor.title") }}</h4>
				<span class="perm-role-badge">
					{{ $t("permissions-editor.viewing-as") }}:
					<strong>{{ $t(`roles.${currentRole}`) }}</strong>
				</span>
			</div>
			<p class="perm-description">
				{{ $t("permissions-editor.text1") }} {{ $t("permissions-editor.text2") }}
			</p>
		</div>
		<UiExpansionPanels v-model="openGroups" multiple variant="accordion" class="perm-groups">
			<UiExpansionPanel
				v-for="group in groups"
				:key="group.key"
				:data-cy="`perm-group-${group.key}`"
			>
				<UiExpansionPanelTitle>
					<div class="perm-group-header">
						<span class="perm-group-title">{{
							$t(`permissions-editor.groups.${group.key}`)
						}}</span>
						<span class="perm-group-count">{{
							$t("permissions-editor.group-count", {
								count: group.permissions.length,
							})
						}}</span>
					</div>
				</UiExpansionPanelTitle>
				<UiExpansionPanelText class="perm-panel-body">
					<UiTable density="compact" class="perm-table">
						<thead>
							<tr>
								<th class="perm-col-name" scope="col">
									{{ $t("permissions-editor.permission") }}
								</th>
								<th class="perm-col-role" scope="col">
									{{ $t(`roles.${Role.UnregisteredUser}`) }}
								</th>
								<th class="perm-col-role" scope="col">
									{{ $t(`roles.${Role.RegisteredUser}`) }}
								</th>
								<th class="perm-col-role" scope="col">
									{{ $t(`roles.${Role.TrustedUser}`) }}
								</th>
								<th class="perm-col-role" scope="col">
									{{ $t(`roles.${Role.Moderator}`) }}
								</th>
								<th class="perm-col-role" scope="col">
									{{ $t(`roles.${Role.Administrator}`) }}
								</th>
							</tr>
						</thead>
						<tbody>
							<tr v-for="item in group.permissions" :key="item.name">
								<th class="perm-row-name" scope="row">
									{{ permissionLabel(item.name) }}
								</th>
								<td v-for="r in 5" :key="r" class="perm-cell">
									<UiCheckbox
										v-if="
											r - 1 >= item.minRole &&
											(currentRole > r - 1 || currentRole < 0) &&
											r - 1 < 4 &&
											granted(rolePerms[r - 1])
										"
										v-model="item[r - 1]"
										:disabled="getLowestGranted(item) < r - 1"
										color="primary"
										hide-details
										class="perm-checkbox"
										@update:model-value="onCheckboxModified"
										:data-cy="`perm-chk-${item.name}-${r - 1}`"
									/>
									<UiCheckbox
										v-else
										v-model="item[r - 1]"
										:disabled="true"
										hide-details
										class="perm-checkbox"
										:data-cy="`perm-chk-${item.name}-${r - 1}`"
									/>
								</td>
							</tr>
						</tbody>
					</UiTable>
				</UiExpansionPanelText>
			</UiExpansionPanel>
		</UiExpansionPanels>
	</div>
</template>

<script lang="ts" setup>
import { computed, ref, type Ref, toRefs, watch } from "vue";
import keys from "lodash/keys";
import min from "lodash/min";
import pickBy from "lodash/pickBy";
import { useI18n } from "vue-i18n";
import { PERMISSIONS, type Permission, Grants } from "ott-common/permissions";
import { Role } from "ott-common/models/types";
import { useGrants } from "./composables/grants";

const { t } = useI18n();

/**
 * The editor groups permissions by area so the table stays readable.
 * `match` keeps the delegation permissions out of the general room group.
 */
const PERMISSION_GROUPS: { key: string; match: (name: string) => boolean }[] = [
	{ key: "playback", match: name => name.startsWith("playback.") },
	{ key: "queue", match: name => name.startsWith("manage-queue.") },
	{ key: "chat", match: name => name === "chat" },
	{
		key: "room",
		match: name =>
			name.startsWith("configure-room.") &&
			!name.startsWith("configure-room.set-permissions."),
	},
	{ key: "users", match: name => name.startsWith("manage-users.") },
	{ key: "advanced", match: name => name.startsWith("configure-room.set-permissions.") },
];

/** Permission names are stable identifiers; show a translated label when one exists. */
function permissionLabel(name: string): string {
	const key = `permissions.${name}`;
	const label = t(key);
	// vue-i18n returns the key itself when no message exists (new permissions).
	return label === key ? name : label;
}

const model = defineModel<Grants>({ required: true, validator: val => val instanceof Grants });
const props = withDefaults(
	defineProps<{
		currentRole: number;
	}>(),
	{
		currentRole: 4,
	},
);
const { currentRole } = toRefs(props);

const permissions: Ref<Permission[]> = ref(extractFromGrants(model.value));
const granted = useGrants();

interface PermissionGroup {
	key: string;
	permissions: Permission[];
}

function buildGroups(list: Permission[]): PermissionGroup[] {
	const result: PermissionGroup[] = [];
	for (const definition of PERMISSION_GROUPS) {
		const items = list.filter(perm => definition.match(perm.name));
		if (items.length > 0) {
			result.push({ key: definition.key, permissions: items });
		}
	}
	return result;
}

const groups = computed<PermissionGroup[]>(() => buildGroups(permissions.value));
// No group opens by default: one expanded table pushes every other group below the fold,
// and the group headers alone already say what can be configured.
const openGroups = ref<number[]>([]);

const rolePerms = {
	[Role.Moderator]: "configure-room.set-permissions.for-moderator",
	[Role.TrustedUser]: "configure-room.set-permissions.for-trusted-users",
	[Role.RegisteredUser]: "configure-room.set-permissions.for-all-registered-users",
	[Role.UnregisteredUser]: "configure-room.set-permissions.for-all-unregistered-users",
};

/**
 * Gets the id of the lowest role with this permission granted.
 */
function getLowestGranted(permission): Role {
	const value = min(keys(pickBy(permission, v => v === true)));
	if (value !== undefined) {
		return parseInt(value);
	} else {
		return 4;
	}
}

function extractFromGrants(grants: Grants): Permission[] {
	const extracted: Permission[] = [];
	for (const perm of PERMISSIONS) {
		const copy: Permission = { ...perm };
		for (let role = 4; role >= 0; role--) {
			let fullmask = grants.getMask(role);
			for (let r = role - 1; r >= 0; r--) {
				fullmask |= grants[r];
			}
			copy[role] = (fullmask & copy.mask) > 0;
		}
		extracted.push(copy);
	}
	return extracted;
}

function rebuildMasks(): Grants {
	const grants = {};
	for (let role = 4; role >= 0; role--) {
		grants[role] = 0;
	}
	for (let i = 0; i < PERMISSIONS.length; i++) {
		const lowest = getLowestGranted(permissions.value[i]);
		grants[lowest] |= PERMISSIONS[i].mask;
	}
	return new Grants(grants);
}

watch(model, value => {
	console.log("model changed", value);
	permissions.value = extractFromGrants(value);
});

function onCheckboxModified() {
	const masks = rebuildMasks();
	permissions.value = extractFromGrants(masks);
	model.value = masks;
}
</script>

<style scoped lang="scss">
.permissions-editor {
	display: flex;
	flex-direction: column;
	gap: 12px;
	width: 100%;
	min-width: 0;
}

.perm-header {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 0 0 8px;
	border-bottom: 1px solid var(--line);
}

.perm-header-main {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.perm-title {
	margin: 0;
	font-size: 0.9rem;
	font-weight: 600;
	color: var(--foreground);
}

.perm-role-badge {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px 10px;
	border: 1px solid var(--line-strong);
	border-radius: 999px;
	background: color-mix(in srgb, var(--foreground) 4%, transparent);
	color: var(--muted-foreground);
	font-size: 0.75rem;
	line-height: 1.5;

	strong {
		color: var(--foreground);
		font-weight: 600;
	}
}

.perm-description {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.8rem;
	line-height: 1.55;
}

.perm-groups {
	gap: 8px;

	:deep(.ott-expansion-panel) {
		border-color: var(--line);
		background: color-mix(in srgb, var(--foreground) 2.5%, transparent);
	}

	:deep(.ott-expansion-panel-title) {
		padding: 11px 14px;
		background: transparent;
	}

	:deep(.ott-expansion-panel-text) {
		padding: 0;
		border-top-color: var(--line);
		background: transparent;
	}
}

.perm-group-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	width: 100%;
}

.perm-group-title {
	font-size: 0.875rem;
	font-weight: 600;
	color: var(--foreground);
}

.perm-group-count {
	padding: 1px 8px;
	border: 1px solid var(--line);
	border-radius: 999px;
	background: color-mix(in srgb, var(--foreground) 5%, transparent);
	color: var(--muted-foreground);
	font-size: 0.75rem;
	font-weight: 500;
	font-variant-numeric: tabular-nums;
}

.perm-panel-body {
	padding: 0;
}

.perm-table {
	border: none;
	border-radius: 0;
	background: transparent;

	:deep(table) {
		border-collapse: collapse;
		width: 100%;
		background: transparent;
	}

	:deep(thead th) {
		background: color-mix(in srgb, var(--foreground) 4%, transparent);
		color: var(--muted-foreground);
		font-size: 0.75rem;
		font-weight: 600;
		padding: 8px 14px;
		white-space: nowrap;
	}

	:deep(tbody tr) {
		transition: background-color 0.12s ease;

		&:hover {
			background: color-mix(in srgb, var(--foreground) 4.5%, transparent);
		}
	}

	:deep(tbody th),
	:deep(tbody td) {
		padding: 8px 14px;
		border-top: 1px solid var(--line);
		border-bottom: none;
		vertical-align: middle;
	}
}

.perm-col-name,
.perm-row-name {
	text-align: left;
	font-weight: 500;
	color: var(--foreground);
	min-width: 150px;
}

.perm-col-role,
.perm-cell {
	text-align: center;
	min-width: 68px;
}

.perm-checkbox {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	padding-bottom: 0;
}
</style>
