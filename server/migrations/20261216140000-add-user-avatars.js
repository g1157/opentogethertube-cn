"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface, Sequelize) {
		await queryInterface.addColumn("Users", "avatarVersion", {
			type: Sequelize.STRING(32),
			allowNull: true,
			defaultValue: null,
		});
		await queryInterface.createTable("UserAvatars", {
			userId: {
				type: Sequelize.INTEGER,
				primaryKey: true,
				allowNull: false,
			},
			contentType: {
				type: Sequelize.STRING(32),
				allowNull: false,
			},
			data: {
				type: Sequelize.BLOB,
				allowNull: false,
			},
			version: {
				type: Sequelize.STRING(32),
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
	},

	async down(queryInterface) {
		await queryInterface.dropTable("UserAvatars");
		await queryInterface.removeColumn("Users", "avatarVersion");
	},
};
