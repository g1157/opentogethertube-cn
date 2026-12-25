import { beforeEach, describe, expect, it, vi } from "vitest";
import { Grants, parseIntoGrantMask } from "ott-common/permissions";
import { BufferGateMode, PlayerStatus, Role } from "ott-common/models/types";
import RoomSettingsForm from "@/components/RoomSettingsForm.vue";
import { flush, mountComponent } from "./component-test-utils";

const { API, preview } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
	preview: { enabled: false },
}));

vi.mock("@/common-http", () => ({ API }));
vi.mock("@/edge-preview", () => ({
	get isEdgePreview() {
		return preview.enabled;
	},
}));

const roomResponse = {
	name: "foo",
	title: "Foo",
	description: "Bar",
	isTemporary: false,
	visibility: "public",
	queueMode: "dj",
	queue: [],
	users: [],
	grants: [
		[0, 2182],
		[1, 2223],
		[2, 2223],
		[3, 2223],
		[4, 4095],
		[-1, 8388607],
	],
	autoSkipSegmentCategories: [],
	restoreQueueBehavior: "prompt",
	enableVoteSkip: false,
	bufferGateMode: BufferGateMode.Off,
	hasOwner: true,
};

function mountRoomSettings(canConfigure = true) {
	API.get.mockResolvedValue({ data: roomResponse });
	const result = mountComponent(RoomSettingsForm);
	result.roomStore.name = "foo";
	result.appStore.user = { username: "bar", loggedIn: true, discordLinked: false };
	result.usersStore.users = new Map([
		[
			"1",
			{
				id: "1",
				name: "bar",
				isLoggedIn: true,
				role: canConfigure ? Role.Owner : Role.UnregisteredUser,
				isYou: true,
				status: PlayerStatus.ready,
			},
		],
	]);
	result.usersStore.you = { id: "1" };
	if (!canConfigure) {
		result.roomStore.grants = new Grants();
		result.roomStore.grants.setRoleGrants(
			Role.UnregisteredUser,
			parseIntoGrantMask(["*"]) ^ parseIntoGrantMask(["configure-room"]),
		);
	}
	return result;
}

describe("RoomSettingsForm component", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		preview.enabled = false;
		API.patch.mockResolvedValue({ data: { success: true } });
	});

	it("makes the submit container sticky", async () => {
		const { wrapper } = mountRoomSettings();
		await flush();
		await flush();

		expect(wrapper.find(".room-settings .submit").exists()).toBe(true);
	});

	it("fills the form with data from the API", async () => {
		const { wrapper } = mountRoomSettings();
		await flush();
		await flush();

		expect(
			(wrapper.get('[data-cy="input-title"] input').element as HTMLInputElement).value,
		).toBe("Foo");
		expect(
			(wrapper.get('[data-cy="input-description"] input').element as HTMLInputElement).value,
		).toBe("Bar");
		expect(wrapper.get('[data-cy="select-visibility"]').text()).toContain("公开");
		expect(wrapper.get('[data-cy="select-queueMode"]').text()).toContain("DJ");
		expect(wrapper.get('[data-cy="select-buffer-gate"]').text()).toContain("关闭");
	});

	it("coalesces concurrent loads and keeps unsaved fields across tab reactivation", async () => {
		const { wrapper } = mountRoomSettings();
		const form = wrapper.vm as unknown as { loadRoomSettings: () => Promise<void> };
		await form.loadRoomSettings();
		await flush();
		expect(API.get).toHaveBeenCalledTimes(1);
		expect(wrapper.findAll(".setting-section h3").map(h => h.text())).toEqual([
			"基本信息",
			"播放与队列",
			"访问与权限",
		]);
		const field = wrapper.get('[data-cy="input-title"] input');
		await field.setValue("Draft");
		await form.loadRoomSettings();
		expect(API.get).toHaveBeenCalledTimes(1);
		expect((field.element as HTMLInputElement).value).toBe("Draft");
	});

	it("submits modified values", async () => {
		API.patch.mockResolvedValue({ data: { success: true } });
		const { wrapper } = mountRoomSettings();
		await flush();

		await wrapper.get('[data-cy="input-title"] input').setValue("Baz");
		await wrapper.get('[data-cy="save"]').trigger("click");
		await flush();

		expect(API.patch).toHaveBeenCalled();
		expect(API.patch.mock.calls.at(-1)![1]).not.toHaveProperty("grants");
	});

	it("hides and omits the unsupported buffer setting on the Cloudflare preview", async () => {
		preview.enabled = true;
		const { wrapper } = mountRoomSettings();
		await flush();
		await flush();
		expect(wrapper.find('[data-cy="select-buffer-gate"]').exists()).toBe(false);
		await wrapper.get('[data-cy="input-title"] input').setValue("Preview title");
		await wrapper.get('[data-cy="save"]').trigger("click");
		await flush();
		expect(API.patch).toHaveBeenCalled();
		expect(API.patch.mock.calls.at(-1)![1]).not.toHaveProperty("bufferGateMode");
	});

	it("disables inputs without permission", async () => {
		const { wrapper } = mountRoomSettings(false);
		await flush();

		expect(
			(wrapper.get('[data-cy="input-title"] input').element as HTMLInputElement).disabled,
		).toBe(true);
		expect(
			(wrapper.get('[data-cy="input-description"] input').element as HTMLInputElement)
				.disabled,
		).toBe(true);
		expect(
			(wrapper.get('[data-cy="select-visibility"] button').element as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(wrapper.get('[data-cy="select-queueMode"] button').element as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(wrapper.get('[data-cy="input-auto-skip"] button').element as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(wrapper.get('[data-cy="select-buffer-gate"] button').element as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(wrapper.find('[data-cy="room-settings-readonly-hint"]').exists()).toBe(true);
	});

	it("hides the read-only hint when the viewer can edit room settings", async () => {
		const { wrapper } = mountRoomSettings(true);
		await flush();
		expect(wrapper.find('[data-cy="room-settings-readonly-hint"]').exists()).toBe(false);
	});

	it("submits a changed buffer-gate setting through the existing save path", async () => {
		const { wrapper } = mountRoomSettings();
		await flush();
		await flush();
		const select = wrapper
			.findAllComponents({ name: "UiSelect" })
			.find(item => item.attributes("data-cy") === "select-buffer-gate")!;
		select.vm.$emit("update:modelValue", BufferGateMode.Pause);
		await flush();
		await wrapper.get('[data-cy="save"]').trigger("click");
		await flush();
		expect(API.patch).toHaveBeenCalledWith(
			"/room/foo",
			expect.objectContaining({ bufferGateMode: BufferGateMode.Pause }),
		);
	});

	it("opens the password dialog and reveals the password on request", async () => {
		const { wrapper } = mountRoomSettings();
		await flush();
		await flush();

		await wrapper.get('[data-cy="btn-set-password"]').trigger("click");
		await flush();
		const input = document.querySelector<HTMLInputElement>(
			'[data-cy="input-room-password"] input',
		)!;
		expect(input.type).toBe("password");

		const toggle = document.querySelector<HTMLElement>('[data-cy="btn-toggle-password"]')!;
		toggle.click();
		await flush();
		expect(input.type).toBe("text");
	});

	it("waits for explicit save instead of auto-saving and avoids invalid role=submit", async () => {
		vi.useFakeTimers();
		try {
			const { wrapper } = mountRoomSettings();
			await flush();
			await flush();

			expect(wrapper.find('[role="submit"]').exists()).toBe(false);
			await wrapper.get('[data-cy="input-title"] input').setValue("Changed title");
			await vi.advanceTimersByTimeAsync(2000);
			expect(API.patch).not.toHaveBeenCalled();

			await wrapper.get('[data-cy="save"]').trigger("click");
			await flush();
			expect(API.patch).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
	});
});
