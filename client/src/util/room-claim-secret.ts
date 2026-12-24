const CLAIM_SECRET_PREFIX = "ott:claim-secret:";

function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

export function saveRoomClaimSecret(roomName: string, secret: string): void {
	storage()?.setItem(CLAIM_SECRET_PREFIX + roomName, secret);
}

export function getRoomClaimSecret(roomName: string): string | null {
	return storage()?.getItem(CLAIM_SECRET_PREFIX + roomName) ?? null;
}

export function clearRoomClaimSecret(roomName: string): void {
	storage()?.removeItem(CLAIM_SECRET_PREFIX + roomName);
}
