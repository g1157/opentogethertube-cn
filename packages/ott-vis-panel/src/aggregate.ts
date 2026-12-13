import type { Monolith, Room, SystemState } from "ott-vis";

/**
 * Builds a map of room names to the number of clients in each room from the room state.
 * @param state
 */
export function countRoomClients(state: SystemState): Record<string, number> {
	const roomClients: Record<string, number> = {};
	for (const balancer of state) {
		for (const monolith of balancer.monoliths) {
			for (const room of monolith.rooms) {
				roomClients[room.name] = (roomClients[room.name] ?? 0) + room.clients.length;
			}
		}
	}
	return roomClients;
}

/**
 * Collect a map of monolith ids to room names.
 * @param state
 * @returns
 */
export function aggMonolithRooms(state: SystemState): Record<string, string[]> {
	const roomClients: Record<string, Set<string>> = {};
	for (const balancer of state) {
		for (const monolith of balancer.monoliths) {
			const s = roomClients[monolith.id] ?? new Set();
			roomClients[monolith.id] = s;
			for (const room of monolith.rooms) {
				s.add(room.name);
			}
		}
	}
	return Object.fromEntries(Object.entries(roomClients).map(([k, v]) => [k, Array.from(v)]));
}

export function groupMonolithsByRegion(state: SystemState): Record<string, string[]> {
	const regionMonoliths: Record<string, Set<string>> = {};
	for (const balancer of state) {
		for (const monolith of balancer.monoliths) {
			const s = regionMonoliths[monolith.region] ?? new Set();
			s.add(monolith.id);
			regionMonoliths[monolith.region] = s;
		}
	}
	return Object.fromEntries(Object.entries(regionMonoliths).map(([k, v]) => [k, Array.from(v)]));
}

export function dedupeItems<T>(
	items: T[],
	getKey: (item: T) => string,
	reduce: (a: T, b: T) => T,
): T[] {
	const itemMap = new Map<string, T>();
	for (const item of items) {
		const key = getKey(item);
		let existingItem = itemMap.get(key);
		if (!existingItem) {
			existingItem = item;
			itemMap.set(key, existingItem);
			continue;
		}
		itemMap.set(key, reduce(existingItem, item));
	}
	return Array.from(itemMap.values());
}

/**
 * Takes a list of rooms and produces a new list of rooms such that each room only appears once.
 * Single-pass accumulation avoids quadratic client-array copying across large batches.
 * @param rooms List of all rooms across all balancers
 */
export function dedupeRooms(rooms: Room[]): Room[] {
	const roomMap = new Map<string, Room>();
	for (const room of rooms) {
		let existing = roomMap.get(room.name);
		if (!existing) {
			existing = { name: room.name, clients: room.clients.slice() };
			roomMap.set(room.name, existing);
		} else {
			for (const client of room.clients) {
				existing.clients.push(client);
			}
		}
	}
	return Array.from(roomMap.values());
}

export function dedupeMonoliths(monoliths: Monolith[]): Monolith[] {
	const monolithMap = new Map<string, { id: string; region: string; rooms: Map<string, Room> }>();
	for (const monolith of monoliths) {
		let entry = monolithMap.get(monolith.id);
		if (!entry) {
			entry = { id: monolith.id, region: monolith.region, rooms: new Map() };
			monolithMap.set(monolith.id, entry);
		}
		for (const room of monolith.rooms) {
			let existingRoom = entry.rooms.get(room.name);
			if (!existingRoom) {
				existingRoom = { name: room.name, clients: room.clients.slice() };
				entry.rooms.set(room.name, existingRoom);
			} else {
				for (const client of room.clients) {
					existingRoom.clients.push(client);
				}
			}
		}
	}
	return Array.from(monolithMap.values(), entry => ({
		id: entry.id,
		region: entry.region,
		rooms: Array.from(entry.rooms.values()),
	}));
}
