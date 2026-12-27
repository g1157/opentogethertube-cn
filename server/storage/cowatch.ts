import { Op } from "sequelize";
import { CoWatchDaily as DbCoWatchDailyModel, sequelize } from "../models/index.js";

export interface CoWatchDailyEntry {
	day: string;
	roomHash: string;
	userHash: string;
	seconds: number;
}

function tripleKey(day: string, roomHash: string, userHash: string): string {
	return `${day}\0${roomHash}\0${userHash}`;
}

/**
 * Adds accumulated playback seconds for one day/room/user triple. Entries carry only
 * HMAC digests, never raw user ids or room names. Coalesces duplicates and batches
 * reads/inserts in a single transaction instead of issuing 2N sequential queries.
 */
export async function recordCoWatchSecondsBatch(entries: CoWatchDailyEntry[]): Promise<void> {
	const merged = new Map<string, CoWatchDailyEntry>();
	for (const entry of entries) {
		if (entry.seconds <= 0) {
			continue;
		}
		const key = tripleKey(entry.day, entry.roomHash, entry.userHash);
		const prev = merged.get(key);
		if (prev) {
			prev.seconds += entry.seconds;
		} else {
			merged.set(key, { ...entry });
		}
	}
	if (merged.size === 0) {
		return;
	}

	const uniqueEntries = [...merged.values()];
	const existingRows = await DbCoWatchDailyModel.findAll({
		where: {
			[Op.or]: uniqueEntries.map(entry => ({
				day: entry.day,
				roomHash: entry.roomHash,
				userHash: entry.userHash,
			})),
		},
	});
	const existingByKey = new Map(
		existingRows.map(row => [tripleKey(row.day, row.roomHash, row.userHash), row]),
	);

	const toInsert: { day: string; roomHash: string; userHash: string; playSeconds: number }[] = [];
	const toIncrement: { row: (typeof existingRows)[number]; seconds: number }[] = [];

	for (const entry of uniqueEntries) {
		const existing = existingByKey.get(tripleKey(entry.day, entry.roomHash, entry.userHash));
		if (existing) {
			toIncrement.push({ row: existing, seconds: entry.seconds });
		} else {
			toInsert.push({
				day: entry.day,
				roomHash: entry.roomHash,
				userHash: entry.userHash,
				playSeconds: entry.seconds,
			});
		}
	}

	if (toIncrement.length > 0) {
		await sequelize.transaction(async transaction => {
			for (const { row, seconds } of toIncrement) {
				await row.increment("playSeconds", { by: seconds, transaction });
			}
		});
	}

	if (toInsert.length > 0) {
		try {
			await DbCoWatchDailyModel.bulkCreate(toInsert);
		} catch (error) {
			// Another worker inserted one or more of these triples concurrently; fall back row-by-row.
			for (const item of toInsert) {
				const row = await DbCoWatchDailyModel.findOne({
					where: {
						day: item.day,
						roomHash: item.roomHash,
						userHash: item.userHash,
					},
				});
				if (row) {
					await row.increment("playSeconds", { by: item.playSeconds });
				} else {
					try {
						await DbCoWatchDailyModel.create(item);
					} catch {
						const raced = await DbCoWatchDailyModel.findOne({
							where: {
								day: item.day,
								roomHash: item.roomHash,
								userHash: item.userHash,
							},
						});
						if (raced) {
							await raced.increment("playSeconds", { by: item.playSeconds });
						} else {
							throw error;
						}
					}
				}
			}
		}
	}
}

export async function cleanupCoWatchDaily(olderThanDay: string): Promise<number> {
	return DbCoWatchDailyModel.destroy({ where: { day: { [Op.lt]: olderThanDay } } });
}
