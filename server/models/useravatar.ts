import { type Sequelize, Model, DataTypes } from "sequelize";

export interface UserAvatarAttributes {
	userId: number;
	contentType: string;
	data: Buffer;
	version: string;
}

type UserAvatarCreationAttributes = UserAvatarAttributes;

export class UserAvatar
	extends Model<UserAvatarAttributes, UserAvatarCreationAttributes>
	implements UserAvatarAttributes
{
	declare userId: number;
	declare contentType: string;
	declare data: Buffer;
	declare version: string;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	UserAvatar.init(
		{
			userId: {
				type: DataTypes.INTEGER,
				primaryKey: true,
				allowNull: false,
			},
			contentType: {
				type: DataTypes.STRING(32),
				allowNull: false,
			},
			data: {
				type: DataTypes.BLOB,
				allowNull: false,
			},
			version: {
				type: DataTypes.STRING(32),
				allowNull: false,
			},
		},
		{
			sequelize,
			modelName: "UserAvatar",
			tableName: "UserAvatars",
		},
	);

	return UserAvatar;
};

export default createModel;
