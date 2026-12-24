import { type Sequelize, Model, DataTypes, type Optional } from "sequelize";
import {
	QueueMode,
	Visibility,
	type Role,
	BehaviorOption,
	BufferGateMode,
	type RoomDanmakuSource,
} from "ott-common/models/types.js";
import type { User } from "./user.js";
import { ALL_SKIP_CATEGORIES, ROOM_NAME_REGEX } from "ott-common/constants.js";
import type { OldRoleGrants, GrantMask } from "ott-common/permissions.js";
import type { QueueItem } from "ott-common/models/video.js";
import type { Category } from "sponsorblock-api";

export interface RoomAttributes {
	id: number;
	name: string;
	title: string;
	description: string;
	visibility: Visibility;
	queueMode: QueueMode;
	ownerId: number | null;
	permissions: [Role, GrantMask][] | OldRoleGrants;
	"role-admin": Array<number>;
	"role-mod": Array<number>;
	"role-trusted": Array<number>;
	autoSkipSegmentCategories: Array<Category>;
	prevQueue: Array<QueueItem> | null;
	restoreQueueBehavior: BehaviorOption;
	enableVoteSkip: boolean;
	bufferGateMode: BufferGateMode;
	danmakuSource: RoomDanmakuSource | null;
	passwordHash?: string | null;
	/** SHA-256 hash of the one-time claim secret for an unowned permanent room. */
	claimSecretHash?: string | null;
	/** Which round of default-permission additions this row already knows about. */
	permissionsRevision: number | null;
}

type RoomCreationAttributes = Optional<RoomAttributes, "id">;

export class Room extends Model<RoomAttributes, RoomCreationAttributes> implements RoomAttributes {
	declare id: number;
	declare public readonly createdAt: Date;
	declare public readonly updatedAt: Date;
	declare name: string;
	declare title: string;
	declare description: string;
	declare visibility: Visibility;
	declare queueMode: QueueMode;
	declare ownerId: number | null;
	declare owner: User | null;
	declare permissions: [Role, GrantMask][] | OldRoleGrants;
	declare "role-admin": Array<number>;
	declare "role-mod": Array<number>;
	declare "role-trusted": Array<number>;
	declare autoSkipSegmentCategories: Array<Category>;
	declare prevQueue: Array<QueueItem> | null;
	declare restoreQueueBehavior: BehaviorOption;
	declare enableVoteSkip: boolean;
	declare bufferGateMode: BufferGateMode;
	declare danmakuSource: RoomDanmakuSource | null;
	declare passwordHash: string | null;
	declare claimSecretHash: string | null;
	declare permissionsRevision: number | null;
}

export const createModel = (sequelize: Sequelize) => {
	Room.init(
		{
			id: {
				type: DataTypes.INTEGER,
				primaryKey: true,
				autoIncrement: true,
			},
			name: {
				type: DataTypes.STRING,
				allowNull: false,
				unique: true,
				validate: {
					is: ROOM_NAME_REGEX,
					// User-chosen names stop at 32 (see OttApiRequestRoomCreateSchema), but a
					// temporary room is named by uuidv4 and is 36 characters long. Keeping the
					// limit at 32 meant no generated room could ever be saved as permanent.
					len: [3, 64],
				},
			},
			title: DataTypes.STRING,
			description: DataTypes.TEXT,
			visibility: {
				type: DataTypes.STRING,
				defaultValue: Visibility.Public,
				validate: {
					// eslint-disable-next-line array-bracket-newline
					isIn: [[Visibility.Public, Visibility.Unlisted, Visibility.Private]],
				},
			},
			queueMode: {
				type: DataTypes.STRING,
				defaultValue: QueueMode.Manual,
				validate: {
					// eslint-disable-next-line array-bracket-newline
					isIn: [[QueueMode.Manual, QueueMode.Vote, QueueMode.Loop, QueueMode.Dj]],
				},
			},
			ownerId: {
				type: DataTypes.INTEGER,
				allowNull: true,
			},
			permissions: {
				type: DataTypes.JSONB,
			},
			"role-admin": {
				type: DataTypes.JSONB,
			},
			"role-mod": {
				type: DataTypes.JSONB,
			},
			"role-trusted": {
				type: DataTypes.JSONB,
			},
			autoSkipSegmentCategories: {
				type: DataTypes.JSONB,
				allowNull: false,
				defaultValue: ALL_SKIP_CATEGORIES,
			},
			prevQueue: {
				type: DataTypes.JSONB,
				allowNull: true,
			},
			restoreQueueBehavior: {
				type: DataTypes.INTEGER,
				allowNull: false,
				defaultValue: BehaviorOption.Always,
				validate: {
					isIn: [[BehaviorOption.Always, BehaviorOption.Prompt, BehaviorOption.Never]],
				},
			},
			enableVoteSkip: {
				type: DataTypes.BOOLEAN,
				allowNull: false,
				defaultValue: false,
			},
			bufferGateMode: {
				type: DataTypes.STRING,
				allowNull: false,
				defaultValue: BufferGateMode.Off,
				validate: { isIn: [[BufferGateMode.Off, BufferGateMode.Pause]] },
			},
			danmakuSource: {
				type: DataTypes.JSONB,
				allowNull: true,
				defaultValue: null,
			},
			passwordHash: {
				type: DataTypes.STRING,
				allowNull: true,
				defaultValue: null,
			},
			claimSecretHash: {
				type: DataTypes.STRING,
				allowNull: true,
				defaultValue: null,
			},
			permissionsRevision: {
				type: DataTypes.INTEGER,
				allowNull: true,
				defaultValue: null,
			},
		},
		{
			sequelize,
			modelName: "Room",
		},
	);

	return Room;
};

export default createModel;
