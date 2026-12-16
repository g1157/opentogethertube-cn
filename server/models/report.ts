import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface ReportAttributes {
	id: number;
	reporterId: number;
	targetType: string;
	targetId: string;
	reason: string;
	details: string;
	status: string;
	resolvedAt: Date | null;
}

type ReportCreationAttributes = Optional<
	ReportAttributes,
	"id" | "details" | "status" | "resolvedAt"
>;

export class Report
	extends Model<ReportAttributes, ReportCreationAttributes>
	implements ReportAttributes
{
	declare id: number;
	declare reporterId: number;
	declare targetType: string;
	declare targetId: string;
	declare reason: string;
	declare details: string;
	declare status: string;
	declare resolvedAt: Date | null;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	Report.init(
		{
			id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
			reporterId: { type: DataTypes.INTEGER, allowNull: false },
			targetType: { type: DataTypes.STRING(16), allowNull: false },
			targetId: { type: DataTypes.STRING(256), allowNull: false },
			reason: { type: DataTypes.STRING(32), allowNull: false },
			details: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
			status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "open" },
			resolvedAt: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
		},
		{
			sequelize,
			modelName: "Report",
			tableName: "Reports",
			indexes: [{ fields: ["status"] }, { fields: ["reporterId"] }],
		},
	);
	return Report;
};

export default createModel;
