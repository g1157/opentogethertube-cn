"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("Notifications", {
			id: {
				type: Sequelize.INTEGER,
				primaryKey: true,
				autoIncrement: true,
			},
			userId: {
				type: Sequelize.INTEGER,
				allowNull: false,
			},
			type: {
				type: Sequelize.STRING(32),
				allowNull: false,
			},
			title: {
				type: Sequelize.STRING(255),
				allowNull: false,
			},
			body: {
				type: Sequelize.TEXT,
				allowNull: false,
				defaultValue: "",
			},
			url: {
				type: Sequelize.STRING(1024),
				allowNull: false,
				defaultValue: "",
			},
			readAt: {
				type: Sequelize.DATE,
				allowNull: true,
				defaultValue: null,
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
		await queryInterface.addIndex("Notifications", ["userId"]);
		await queryInterface.addIndex("Notifications", ["userId", "readAt"]);
	},

	async down(queryInterface) {
		await queryInterface.dropTable("Notifications");
	},
};
