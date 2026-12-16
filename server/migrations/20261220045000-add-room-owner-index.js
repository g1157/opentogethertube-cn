"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
	async up(queryInterface) {
		await queryInterface.addIndex("Rooms", ["ownerId"]);
	},

	async down(queryInterface) {
		await queryInterface.removeIndex("Rooms", ["ownerId"]);
	},
};
