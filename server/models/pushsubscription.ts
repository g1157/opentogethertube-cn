import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface PushSubscriptionAttributes {
	id: number;
	userId: number;
	endpoint: string;
	p256dh: string;
	auth: string;
	failureCount: number;
}

type PushSubscriptionCreationAttributes = Optional<
	PushSubscriptionAttributes,
	"id" | "failureCount"
>;

export class PushSubscription
	extends Model<PushSubscriptionAttributes, PushSubscriptionCreationAttributes>
	implements PushSubscriptionAttributes
{
	declare id: number;
	declare userId: number;
	declare endpoint: string;
	declare p256dh: string;
	declare auth: string;
	declare failureCount: number;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	PushSubscription.init(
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
			endpoint: {
				type: DataTypes.TEXT,
				allowNull: false,
			},
			p256dh: {
				type: DataTypes.STRING(255),
				allowNull: false,
			},
			auth: {
				type: DataTypes.STRING(255),
				allowNull: false,
			},
			failureCount: {
				type: DataTypes.INTEGER,
				allowNull: false,
				defaultValue: 0,
			},
		},
		{
			sequelize,
			modelName: "PushSubscription",
			tableName: "PushSubscriptions",
			indexes: [{ fields: ["userId"] }, { unique: true, fields: ["endpoint"] }],
		},
	);

	return PushSubscription;
};

export default createModel;
