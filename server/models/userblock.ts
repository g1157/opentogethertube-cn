import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface UserBlockAttributes {
	id: number;
	blockerId: number;
	blockedId: number;
}

type UserBlockCreationAttributes = Optional<UserBlockAttributes, "id">;

export class UserBlock
	extends Model<UserBlockAttributes, UserBlockCreationAttributes>
	implements UserBlockAttributes
{
	declare id: number;
	declare blockerId: number;
	declare blockedId: number;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	UserBlock.init(
		{
			id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			blockerId: { type: DataTypes.INTEGER, allowNull: false },
			blockedId: { type: DataTypes.INTEGER, allowNull: false },
		},
		{
			sequelize,
			modelName: "UserBlock",
			tableName: "UserBlocks",
			indexes: [
				{ fields: ["blockerId"] },
				{ fields: ["blockedId"] },
				{ unique: true, fields: ["blockerId", "blockedId"] },
			],
		},
	);
	return UserBlock;
};

export default createModel;
