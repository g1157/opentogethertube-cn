<template>
	<div class="permissions-editor">
		<p class="perm-intro">{{ $t("permissions-editor.title") }}</p>
		<p class="perm-copy">{{ $t("permissions-editor.text1") }}</p>
		<p class="perm-copy">{{ $t("permissions-editor.text2") }}</p>
		<p class="perm-role">
			{{ $t("permissions-editor.viewing-as") }}:
			<strong>{{ $t(`roles.${currentRole}`) }}</strong>
		</p>
		<v-expansion-panels v-model="openGroups" multiple variant="accordion">
			<v-expansion-panel
				v-for="group in groups"
				:key="group.key"
				:data-cy="`perm-group-${group.key}`"
			>
				<v-expansion-panel-title>
					<span class="perm-group-title">{{
						$t(`permissions-editor.groups.${group.key}`)
					}}</span>
					<span class="perm-group-count">{{
						$t("permissions-editor.group-count", { count: group.permissions.length })
					}}</span>
				</v-expansion-panel-title>
				<v-expansion-panel-text>
					<div class="perm-table-wrap">
						<v-table density="compact">
							<thead>
								<tr>
									<th class="text-left" scope="col">
										{{ $t("permissions-editor.permission") }}
									</th>
									<th class="text-left" scope="col">
										{{ $t(`roles.${Role.UnregisteredUser}`) }}
									</th>
									<th class="text-left" scope="col">
										{{ $t(`roles.${Role.RegisteredUser}`) }}
									</th>
									<th class="text-left" scope="col">
										{{ $t(`roles.${Role.TrustedUser}`) }}
									</th>
									<th class="text-left" scope="col">
										{{ $t(`roles.${Role.Moderator}`) }}
									</th>
									<th class="text-left" scope="col">
										{{ $t(`roles.${Role.Administrator}`) }}
									</th>
								</tr>
							</thead>
							<tbody>
								<tr v-for="item in group.permissions" :key="item.name">
									<th scope="row">{{ permissionLabel(item.name) }}</th>
									<td v-for="r in 5" :key="r">
										<v-checkbox
											v-if="
												r - 1 >= item.minRole &&
												(currentRole > r - 1 || currentRole < 0) &&
												r - 1 < 4 &&
												granted(rolePerms[r - 1])
											"
											v-model="item[r - 1]"
											:disabled="getLowestGranted(item) < r - 1"
											:aria-label="`${permissionLabel(item.name)} · ${$t(`roles.${r - 1}`)}`"
											density="compact"
											hide-details
											color="primary"
											@update:model-value="onCheckboxModified"
											:data-cy="`perm-chk-${item.name}-${r - 1}`"
										/>
										<v-checkbox
											v-else
											v-model="item[r - 1]"
											:aria-label="`${permissionLabel(item.name)} · ${$t(`roles.${r - 1}`)}`"
											density="compact"
											hide-details
											:disabled="true"
											:data-cy="`perm-chk-${item.name}-${r - 1}`"
										/>
									</td>
								</tr>
							</tbody>
						</v-table>
					</div>
				</v-expansion-panel-text>
			</v-expansion-panel>
		</v-expansion-panels>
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
		currentRole?: number;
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
function getLowestGranted(permission: Permission): Role {
	const value = min(keys(pickBy(permission, v => v === true)));
	if (value !== undefined) {
		return parseInt(value, 10);
	}
	return 4;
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
	const grants: Record<number, number> = {};
	for (let role = 4; role >= 0; role--) {
		grants[role] = 0;
	}
	for (let i = 0; i < permissions.value.length; i++) {
		const lowest = getLowestGranted(permissions.value[i]);
		grants[lowest] |= permissions.value[i].mask;
	}
	return new Grants(grants);
}

watch(model, value => {
	permissions.value = extractFromGrants(value);
});

function onCheckboxModified() {
	const masks = rebuildMasks();
	permissions.value = extractFromGrants(masks);
	model.value = masks;
}
</script>

<style lang="scss" scoped>
.permissions-editor {
	margin-bottom: 12px;
}

.perm-intro {
	margin: 0 0 6px;
	font-weight: 600;
	color: var(--foreground);
}

.perm-copy {
	margin: 0 0 4px;
	color: var(--muted-foreground);
	font-size: 0.85rem;
	line-height: 1.5;
}

.perm-role {
	margin: 6px 0 12px;
	font-size: 0.85rem;
	color: var(--muted-foreground);

	strong {
		color: var(--foreground);
	}
}

.perm-group-title {
	font-weight: 600;
}

.perm-group-count {
	margin-left: auto;
	margin-right: 12px;
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.75rem;
}

.perm-table-wrap {
	overflow-x: auto;
}
</style>
