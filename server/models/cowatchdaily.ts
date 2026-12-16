import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface CoWatchDailyAttributes {
	id: number;
	day: string;
	roomHash: string;
	userHash: string;
	playSeconds: number;
}

type CoWatchDailyCreationAttributes = Optional<CoWatchDailyAttributes, "id" | "playSeconds">;

export class CoWatchDaily
	extends Model<CoWatchDailyAttributes, CoWatchDailyCreationAttributes>
	implements CoWatchDailyAttributes
{
	declare id: number;
	declare day: string;
	declare roomHash: string;
	declare userHash: string;
	declare playSeconds: number;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	CoWatchDaily.init(
		{
			id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			day: { type: DataTypes.STRING(10), allowNull: false },
			roomHash: { type: DataTypes.STRING(64), allowNull: false },
			userHash: { type: DataTypes.STRING(64), allowNull: false },
			playSeconds: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
		},
		{
			sequelize,
			modelName: "CoWatchDaily",
			tableName: "CoWatchDaily",
			indexes: [
				{ fields: ["day"] },
				{ unique: true, fields: ["day", "roomHash", "userHash"] },
			],
		},
	);
	return CoWatchDaily;
};

export default createModel;
