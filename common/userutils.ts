import { Role } from "./models/types.js";

export function canKickUser(yourRole: Role, targetRole: Role) {
	return yourRole === Role.Owner || (yourRole > targetRole && targetRole !== Role.Owner);
}

/** Muting follows the same role hierarchy as kicking. */
export function canMuteUser(yourRole: Role, targetRole: Role) {
	return canKickUser(yourRole, targetRole);
}
