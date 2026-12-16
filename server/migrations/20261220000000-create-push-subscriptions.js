"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("PushSubscriptions", {
			id: {
				type: Sequelize.INTEGER,
				primaryKey: true,
				autoIncrement: true,
			},
			userId: {
				type: Sequelize.INTEGER,
				allowNull: false,
			},
			endpoint: {
				type: Sequelize.TEXT,
				allowNull: false,
			},
			p256dh: {
				type: Sequelize.STRING(255),
				allowNull: false,
			},
			auth: {
				type: Sequelize.STRING(255),
				allowNull: false,
			},
			failureCount: {
				type: Sequelize.INTEGER,
				allowNull: false,
				defaultValue: 0,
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
		await queryInterface.addIndex("PushSubscriptions", ["userId"]);
		await queryInterface.addIndex("PushSubscriptions", ["endpoint"], { unique: true });
	},

	async down(queryInterface) {
		await queryInterface.dropTable("PushSubscriptions");
	},
};
