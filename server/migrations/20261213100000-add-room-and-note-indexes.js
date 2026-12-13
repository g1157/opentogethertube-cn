"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface) {
		if (queryInterface.sequelize.getDialect() !== "postgres") {
			return;
		}
		await queryInterface.sequelize.query(
			'CREATE INDEX IF NOT EXISTS "rooms_visibility_name" ON "Rooms" ("visibility", "name")',
		);
		await queryInterface.sequelize.query(
			'CREATE INDEX IF NOT EXISTS "room_notes_room_name_id" ON "RoomNotes" ("roomName", "id")',
		);
	},

	async down(queryInterface) {
		if (queryInterface.sequelize.getDialect() !== "postgres") {
			return;
		}
		await queryInterface.sequelize.query('DROP INDEX IF EXISTS "room_notes_room_name_id"');
		await queryInterface.sequelize.query('DROP INDEX IF EXISTS "rooms_visibility_name"');
	},
};
