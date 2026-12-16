import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface NotificationAttributes {
	id: number;
	userId: number;
	type: string;
	title: string;
	body: string;
	url: string;
	readAt: Date | null;
}

type NotificationCreationAttributes = Optional<
	NotificationAttributes,
	"id" | "readAt" | "body" | "url"
>;

export class Notification
	extends Model<NotificationAttributes, NotificationCreationAttributes>
	implements NotificationAttributes
{
	declare id: number;
	declare userId: number;
	declare type: string;
	declare title: string;
	declare body: string;
	declare url: string;
	declare readAt: Date | null;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	Notification.init(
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
			type: {
				type: DataTypes.STRING(32),
				allowNull: false,
			},
			title: {
				type: DataTypes.STRING(255),
				allowNull: false,
			},
			body: {
				type: DataTypes.TEXT,
				allowNull: false,
				defaultValue: "",
			},
			url: {
				type: DataTypes.STRING(1024),
				allowNull: false,
				defaultValue: "",
			},
			readAt: {
				type: DataTypes.DATE,
				allowNull: true,
				defaultValue: null,
			},
		},
		{
			sequelize,
			modelName: "Notification",
			tableName: "Notifications",
			indexes: [{ fields: ["userId"] }, { fields: ["userId", "readAt"] }],
		},
	);

	return Notification;
};

export default createModel;
