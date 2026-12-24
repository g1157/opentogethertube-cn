describe("Mobile room layout", () => {
	beforeEach(() => {
		cy.clearCookies();
		cy.clearLocalStorage();
		cy.ottEnsureToken();
		cy.ottResetRateLimit();
	});

	function openRoom(width: number, height: number) {
		cy.viewport(width, height);
		cy.ottRequest({ method: "POST", url: "/api/room/generate" }).then(resp => {
			// @ts-expect-error Cypress doesn't know how to respect this return type
			cy.visit(`/room/${resp.body.room}`);
		});
		cy.get("#connectStatus").should("contain", "Connected");
	}

	function addDirectVideo() {
		cy.contains("button", "Add a video").click();
		cy.get('[data-cy="add-preview-input"]').type("https://vjs.zencdn.net/v/oceans.mp4");
		cy.get('[data-cy="btn-add-to-queue"]').click();
		cy.get("video").should("exist");
		cy.ottCloseToasts();
	}

	it("keeps the player, settings sheet and portrait chat usable at 390x844", () => {
		openRoom(390, 844);
		addDirectVideo();

		cy.get('[data-cy="player-container"]').should("be.visible");
		cy.get('[data-cy="chat-activate"]').should("be.visible").click();
		cy.get('[data-cy="chat-input"] input')
			.should("be.visible")
			.type("hello from portrait mobile")
			.type("{enter}");
		cy.contains("hello from portrait mobile").should("be.visible");
		cy.get('[data-cy="player-container"]').should("be.visible");
		cy.get('[data-cy="chat-deactivate"]').click();

		cy.get('[data-cy="player-container"]').trigger("pointermove");
		cy.get('[data-cy="player-settings-toggle"]').should("be.visible").click();
		cy.get(".player-settings-sheet").should("be.visible");
	});

	it("keeps room controls reachable at 844x390", () => {
		openRoom(844, 390);
		addDirectVideo();

		cy.get('[data-cy="player-container"]').should("be.visible");
		cy.get('[data-cy="playback-toggle"]').should("be.visible");
		cy.get('[data-cy="player-settings-toggle"]').should("be.visible").click();
		cy.get(".player-settings-overlay").should("be.visible");
	});
});
