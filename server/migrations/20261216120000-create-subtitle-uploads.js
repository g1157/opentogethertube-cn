"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.createTable("SubtitleUploads", {
			id: {
				type: Sequelize.STRING(32),
				primaryKey: true,
			},
			roomName: {
				type: Sequelize.STRING,
				allowNull: false,
			},
			format: {
				type: Sequelize.STRING(8),
				allowNull: false,
			},
			content: {
				type: Sequelize.TEXT,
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
		await queryInterface.addIndex("SubtitleUploads", ["roomName"]);
	},

	async down(queryInterface) {
		await queryInterface.dropTable("SubtitleUploads");
	},
};
