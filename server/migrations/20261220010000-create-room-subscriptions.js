"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("RoomSubscriptions", {
			id: {
				type: Sequelize.INTEGER,
				primaryKey: true,
				autoIncrement: true,
			},
			userId: {
				type: Sequelize.INTEGER,
				allowNull: false,
			},
			roomName: {
				type: Sequelize.STRING,
				allowNull: false,
			},
			createdAt: {
				type: Sequelize.DATE,
				allowNull: false,
			},
			updatedAt: {
				type: Sequelize.DATE,
				allowNull: false,
			},
		});
		await queryInterface.addIndex("RoomSubscriptions", ["userId"]);
		await queryInterface.addIndex("RoomSubscriptions", ["roomName"]);
		await queryInterface.addIndex("RoomSubscriptions", ["userId", "roomName"], {
			unique: true,
		});
	},

	async down(queryInterface) {
		await queryInterface.dropTable("RoomSubscriptions");
	},
};
