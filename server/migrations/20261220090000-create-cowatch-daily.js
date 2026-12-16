"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("CoWatchDaily", {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
			day: { type: Sequelize.STRING(10), allowNull: false },
			roomHash: { type: Sequelize.STRING(64), allowNull: false },
			userHash: { type: Sequelize.STRING(64), allowNull: false },
			playSeconds: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
			createdAt: { type: Sequelize.DATE, allowNull: false },
			updatedAt: { type: Sequelize.DATE, allowNull: false },
		});
		await queryInterface.addIndex("CoWatchDaily", ["day"]);
		await queryInterface.addIndex("CoWatchDaily", ["day", "roomHash", "userHash"], {
			unique: true,
		});
	},
	async down(queryInterface) {
		await queryInterface.dropTable("CoWatchDaily");
	},
};
