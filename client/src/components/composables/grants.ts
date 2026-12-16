import { parseIntoGrantMask, type PermissionName } from "ott-common/permissions";
import { useUsersStore } from "@/store";

export function useGrants() {
	const usersStore = useUsersStore();

	/** Checks if the current user is granted the given permission. */
	function granted(permission: PermissionName) {
		const usermask = usersStore.grants;
		const permMask = parseIntoGrantMask([permission]);
		return (usermask & permMask) > 0;
	}

	return granted;
}
