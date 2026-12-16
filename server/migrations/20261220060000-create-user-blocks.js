"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("UserBlocks", {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
			blockerId: { type: Sequelize.INTEGER, allowNull: false },
			blockedId: { type: Sequelize.INTEGER, allowNull: false },
			createdAt: { type: Sequelize.DATE, allowNull: false },
			updatedAt: { type: Sequelize.DATE, allowNull: false },
		});
		await queryInterface.addIndex("UserBlocks", ["blockerId"]);
		await queryInterface.addIndex("UserBlocks", ["blockedId"]);
		await queryInterface.addIndex("UserBlocks", ["blockerId", "blockedId"], { unique: true });
	},
	async down(queryInterface) {
		await queryInterface.dropTable("UserBlocks");
	},
};
