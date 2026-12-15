import { Transaction } from "sequelize";
import {
	sequelize,
	User as DbUserModel,
	UserAvatar as DbUserAvatarModel,
} from "../models/index.js";

function avatarTransactionOptions() {
	// SQLite's deferred transactions deadlock when two writers read before updating;
	// start immediate so the busy timeout can serialize them instead of failing with SQLITE_BUSY.
	return sequelize.getDialect() === "sqlite" ? { type: Transaction.TYPES.IMMEDIATE } : {};
}

export interface StoredAvatar {
	contentType: string;
	data: Buffer;
	version: string;
}

export async function getAvatar(userId: number): Promise<StoredAvatar | null> {
	const avatar = await DbUserAvatarModel.findByPk(userId);
	if (!avatar) {
		return null;
	}
	return {
		contentType: avatar.contentType,
		data: avatar.data,
		version: avatar.version,
	};
}

export async function saveAvatar(
	userId: number,
	contentType: string,
	data: Buffer,
	version: string,
): Promise<void> {
	await sequelize.transaction(avatarTransactionOptions(), async transaction => {
		const existing = await DbUserAvatarModel.findByPk(userId, { transaction });
		if (existing) {
			await existing.update({ contentType, data, version }, { transaction });
		} else {
			await DbUserAvatarModel.create({ userId, contentType, data, version }, { transaction });
		}
		await DbUserModel.update(
			{ avatarVersion: version },
			{ where: { id: userId }, transaction, validate: false, silent: true },
		);
	});
}

export async function deleteAvatar(userId: number): Promise<void> {
	await sequelize.transaction(avatarTransactionOptions(), async transaction => {
		await DbUserAvatarModel.destroy({ where: { userId }, transaction });
		await DbUserModel.update(
			{ avatarVersion: null },
			{ where: { id: userId }, transaction, validate: false, silent: true },
		);
	});
}
