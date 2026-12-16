"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("RoomVisits", {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
			userId: { type: Sequelize.INTEGER, allowNull: false },
			roomName: { type: Sequelize.STRING, allowNull: false },
			lastJoinedAt: { type: Sequelize.DATE, allowNull: false },
			createdAt: { type: Sequelize.DATE, allowNull: false },
			updatedAt: { type: Sequelize.DATE, allowNull: false },
		});
		await queryInterface.addIndex("RoomVisits", ["userId"]);
		await queryInterface.addIndex("RoomVisits", ["roomName"]);
		await queryInterface.addIndex("RoomVisits", ["userId", "roomName"], { unique: true });
	},
	async down(queryInterface) {
		await queryInterface.dropTable("RoomVisits");
	},
};
