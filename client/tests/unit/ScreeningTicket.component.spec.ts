import { beforeEach, describe, expect, it, vi } from "vitest";
import ScreeningTicket from "@/components/ScreeningTicket.vue";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { downloadScreeningIcs } from "@/util/calendar-ics";
import { mountComponent } from "./component-test-utils";

vi.mock("@/util/calendar-ics", () => ({
	downloadScreeningIcs: vi.fn(),
}));

const downloadMock = vi.mocked(downloadScreeningIcs);
const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const ROOM_URL = "https://watch.example.com/room/night-cinema";

describe("ScreeningTicket", () => {
	beforeEach(() => {
		downloadMock.mockReset();
		sessionStorage.clear();
	});

	it("hides itself once the screening time has passed", () => {
		const { wrapper } = mountComponent(ScreeningTicket, {
			props: {
				title: "Past Movie",
				startsAt: NOW - 1000,
				now: NOW,
				roomUrl: ROOM_URL,
			},
		});

		expect(wrapper.find('[data-cy="screening-ticket"]').exists()).toBe(false);
	});

	it("renders minutes countdown and adds is-soon within 15 minutes", () => {
		const { wrapper } = mountComponent(ScreeningTicket, {
			props: {
				title: "Starting Soon",
				startsAt: NOW + 12 * 60_000,
				now: NOW,
				roomUrl: ROOM_URL,
			},
		});

		const ticket = wrapper.find('[data-cy="screening-ticket"]');
		expect(ticket.exists()).toBe(true);
		expect(ticket.classes()).toContain("is-soon");
		expect(wrapper.find(".ticket-countdown").text()).toBe(
			i18n.global.t("room.ticket.in-minutes", { n: 12 }),
		);
	});

	it("renders hours and minutes countdown without is-soon beyond 15 minutes", () => {
		const { wrapper } = mountComponent(ScreeningTicket, {
			props: {
				title: "Tonight Feature",
				startsAt: NOW + (2 * 60 + 35) * 60_000,
				now: NOW,
				roomUrl: ROOM_URL,
			},
		});

		const ticket = wrapper.find('[data-cy="screening-ticket"]');
		expect(ticket.classes()).not.toContain("is-soon");
		expect(wrapper.find(".ticket-countdown").text()).toBe(
			i18n.global.t("room.ticket.in-hours-minutes", { h: 2, m: 35 }),
		);
	});

	it("renders days countdown for screenings at least 24 hours away", () => {
		const { wrapper } = mountComponent(ScreeningTicket, {
			props: {
				title: "Weekend Marathon",
				startsAt: NOW + (3 * 24 + 4) * 60 * 60_000,
				now: NOW,
				roomUrl: ROOM_URL,
			},
		});

		expect(wrapper.find(".ticket-countdown").text()).toBe(
			i18n.global.t("room.ticket.in-days", { n: 3 }),
		);
	});

	it("exports an .ics file with ticket details when clicking add-calendar", async () => {
		const startsAt = NOW + 30 * 60_000;
		const { wrapper, toastStore } = mountComponent(ScreeningTicket, {
			props: {
				title: "Interstellar",
				startsAt,
				now: NOW,
				roomUrl: ROOM_URL,
				noteText: "Bring popcorn",
			},
			slots: {
				action: '<button type="button" data-cy="custom-slot-btn">Enter</button>',
			},
		});

		expect(wrapper.find(".ticket-note").text()).toBe("Bring popcorn");
		expect(wrapper.find('[data-cy="custom-slot-btn"]').exists()).toBe(true);

		await wrapper.find('[data-cy="ticket-export-ics"]').trigger("click");

		expect(downloadMock).toHaveBeenCalledTimes(1);
		expect(downloadMock).toHaveBeenCalledWith({
			title: "Interstellar",
			roomUrl: ROOM_URL,
			startsAt,
			description: "Bring popcorn",
		});
		expect(wrapper.find('[data-cy="ticket-export-ics"]').text()).toBe(
			i18n.global.t("room.ticket.added-calendar"),
		);
		expect(wrapper.emitted("exported")).toHaveLength(1);
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].style).toBe(ToastStyle.Success);
		expect(toastStore.notifications[0].content).toBe(
			i18n.global.t("room.ticket.exported-toast"),
		);
		expect(wrapper.find('[data-cy="screening-ticket"]').exists()).toBe(true);
	});

	it("dismisses the ticket and emits dismiss when clicking the close button", async () => {
		const startsAt = NOW + 45 * 60_000;
		const { wrapper } = mountComponent(ScreeningTicket, {
			props: {
				title: "Late Show",
				startsAt,
				now: NOW,
				roomUrl: ROOM_URL,
			},
		});

		await wrapper.find('[data-cy="ticket-dismiss"]').trigger("click");

		expect(wrapper.find('[data-cy="screening-ticket"]').exists()).toBe(false);
		expect(wrapper.emitted("dismiss")).toHaveLength(1);
		expect(sessionStorage.getItem(`ott:ticket-dismissed:${ROOM_URL}:${startsAt}`)).toBe("1");
	});

	it("hides the ticket immediately after export when dismissOnExport is true", async () => {
		const startsAt = NOW + 60 * 60_000;
		const { wrapper, toastStore } = mountComponent(ScreeningTicket, {
			props: {
				title: "Matinee",
				startsAt,
				now: NOW,
				roomUrl: ROOM_URL,
				dismissOnExport: true,
			},
		});

		await wrapper.find('[data-cy="ticket-export-ics"]').trigger("click");

		expect(downloadMock).toHaveBeenCalledTimes(1);
		expect(wrapper.emitted("exported")).toHaveLength(1);
		expect(wrapper.emitted("dismiss")).toHaveLength(1);
		expect(toastStore.notifications).toHaveLength(1);
		expect(wrapper.find('[data-cy="screening-ticket"]').exists()).toBe(false);
	});
});
