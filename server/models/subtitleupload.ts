import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";

export interface SubtitleUploadAttributes {
	id: string;
	roomName: string;
	format: string;
	content: string;
	createdAt?: Date;
}

type SubtitleUploadCreationAttributes = Optional<SubtitleUploadAttributes, "id">;

export class SubtitleUpload
	extends Model<SubtitleUploadAttributes, SubtitleUploadCreationAttributes>
	implements SubtitleUploadAttributes
{
	declare id: string;
	declare roomName: string;
	declare format: string;
	declare content: string;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
}

export const createModel = (sequelize: Sequelize) => {
	SubtitleUpload.init(
		{
			id: {
				type: DataTypes.STRING(32),
				primaryKey: true,
			},
			// Uploads follow the room name because the in-memory Room has no database id.
			roomName: {
				type: DataTypes.STRING,
				allowNull: false,
			},
			format: {
				type: DataTypes.STRING(8),
				allowNull: false,
			},
			content: {
				type: DataTypes.TEXT,
				allowNull: false,
			},
		},
		{
			sequelize,
			modelName: "SubtitleUpload",
			tableName: "SubtitleUploads",
			indexes: [{ fields: ["roomName"] }],
		},
	);

	return SubtitleUpload;
};

export default createModel;
