import { Op } from "sequelize";
import { CoWatchDaily as DbCoWatchDailyModel } from "../models/index.js";

export interface CoWatchDailyEntry {
	day: string;
	roomHash: string;
	userHash: string;
	seconds: number;
}

/**
 * Adds accumulated playback seconds for one day/room/user triple. Entries carry only
 * HMAC digests, never raw user ids or room names.
 */
export async function recordCoWatchSecondsBatch(entries: CoWatchDailyEntry[]): Promise<void> {
	for (const entry of entries) {
		if (entry.seconds <= 0) {
			continue;
		}
		const existing = await DbCoWatchDailyModel.findOne({
			where: {
				day: entry.day,
				roomHash: entry.roomHash,
				userHash: entry.userHash,
			},
		});
		if (existing) {
			await existing.increment("playSeconds", { by: entry.seconds });
			continue;
		}
		try {
			await DbCoWatchDailyModel.create({
				day: entry.day,
				roomHash: entry.roomHash,
				userHash: entry.userHash,
				playSeconds: entry.seconds,
			});
		} catch (error) {
			// Another worker inserted the same triple first; fall back to an increment.
			const row = await DbCoWatchDailyModel.findOne({
				where: {
					day: entry.day,
					roomHash: entry.roomHash,
					userHash: entry.userHash,
				},
			});
			if (row) {
				await row.increment("playSeconds", { by: entry.seconds });
			} else {
				throw error;
			}
		}
	}
}

export async function cleanupCoWatchDaily(olderThanDay: string): Promise<number> {
	return DbCoWatchDailyModel.destroy({ where: { day: { [Op.lt]: olderThanDay } } });
}
