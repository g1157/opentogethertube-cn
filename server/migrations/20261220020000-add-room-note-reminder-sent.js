"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.addColumn("RoomNotes", "reminderSentAt", {
			type: Sequelize.DATE,
			allowNull: true,
			defaultValue: null,
		});
		await queryInterface.addIndex("RoomNotes", ["reminderSentAt"]);
	},

	async down(queryInterface) {
		await queryInterface.removeIndex("RoomNotes", ["reminderSentAt"]);
		await queryInterface.removeColumn("RoomNotes", "reminderSentAt");
	},
};
