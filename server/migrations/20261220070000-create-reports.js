"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("Reports", {
			id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
			reporterId: { type: Sequelize.INTEGER, allowNull: false },
			targetType: { type: Sequelize.STRING(16), allowNull: false },
			targetId: { type: Sequelize.STRING(256), allowNull: false },
			reason: { type: Sequelize.STRING(32), allowNull: false },
			details: { type: Sequelize.TEXT, allowNull: false, defaultValue: "" },
			status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: "open" },
			resolvedAt: { type: Sequelize.DATE, allowNull: true, defaultValue: null },
			createdAt: { type: Sequelize.DATE, allowNull: false },
			updatedAt: { type: Sequelize.DATE, allowNull: false },
		});
		await queryInterface.addIndex("Reports", ["status"]);
		await queryInterface.addIndex("Reports", ["reporterId"]);
	},
	async down(queryInterface) {
		await queryInterface.dropTable("Reports");
	},
};
