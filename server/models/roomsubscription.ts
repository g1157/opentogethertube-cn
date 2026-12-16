import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface RoomSubscriptionAttributes {
	id: number;
	userId: number;
	roomName: string;
}

type RoomSubscriptionCreationAttributes = Optional<RoomSubscriptionAttributes, "id">;

export class RoomSubscription
	extends Model<RoomSubscriptionAttributes, RoomSubscriptionCreationAttributes>
	implements RoomSubscriptionAttributes
{
	declare id: number;
	declare userId: number;
	declare roomName: string;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	RoomSubscription.init(
		{
			id: {
				type: DataTypes.INTEGER,
				primaryKey: true,
				autoIncrement: true,
			},
			userId: {
				type: DataTypes.INTEGER,
				allowNull: false,
			},
			roomName: {
				type: DataTypes.STRING,
				allowNull: false,
			},
		},
		{
			sequelize,
			modelName: "RoomSubscription",
			tableName: "RoomSubscriptions",
			indexes: [
				{ fields: ["userId"] },
				{ fields: ["roomName"] },
				{ unique: true, fields: ["userId", "roomName"] },
			],
		},
	);

	return RoomSubscription;
};

export default createModel;
