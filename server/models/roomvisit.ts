import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface RoomVisitAttributes {
	id: number;
	userId: number;
	roomName: string;
	lastJoinedAt: Date;
}

type RoomVisitCreationAttributes = Optional<RoomVisitAttributes, "id">;

export class RoomVisit
	extends Model<RoomVisitAttributes, RoomVisitCreationAttributes>
	implements RoomVisitAttributes
{
	declare id: number;
	declare userId: number;
	declare roomName: string;
	declare lastJoinedAt: Date;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	RoomVisit.init(
		{
			id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			userId: { type: DataTypes.INTEGER, allowNull: false },
			roomName: { type: DataTypes.STRING, allowNull: false },
			lastJoinedAt: { type: DataTypes.DATE, allowNull: false },
		},
		{
			sequelize,
			modelName: "RoomVisit",
			tableName: "RoomVisits",
			indexes: [
				{ fields: ["userId"] },
				{ fields: ["roomName"] },
				{ unique: true, fields: ["userId", "roomName"] },
			],
		},
	);
	return RoomVisit;
};

export default createModel;
