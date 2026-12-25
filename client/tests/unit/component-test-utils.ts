import { mount, type MountingOptions } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import type { Component } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { createPinia, setActivePinia } from "pinia";
import { afterEach } from "vitest";
import OttUiPlugin from "@/plugins/ui";
import { i18n } from "@/i18n";
import { routes } from "@/router";
import {
	useAppStore,
	useBlocksStore,
	useEventsStore,
	useMiscStore,
	useNotesStore,
	useRoomStore,
	useSettingsStore,
	useToastStore,
	useUsersStore,
} from "@/store";
import { OttRoomConnectionMock, connectionInjectKey } from "@/plugins/connection";
import { OttSfx, sfxInjectKey } from "@/plugins/sfx";

const wrappers: VueWrapper[] = [];

export function mountComponent(component: Component, options: MountingOptions<any> = {}) {
	if (!window.AudioContext) {
		window.AudioContext = class {
			createGain() {
				return { connect: () => undefined, gain: { value: 1 } };
			}
		} as unknown as typeof AudioContext;
	}
	if (!window.ResizeObserver) {
		window.ResizeObserver = class {
			observe() {
				return undefined;
			}
			unobserve() {
				return undefined;
			}
			disconnect() {
				return undefined;
			}
		} as unknown as typeof ResizeObserver;
	}
	if (!window.IntersectionObserver) {
		window.IntersectionObserver = class {
			observe() {
				return undefined;
			}
			unobserve() {
				return undefined;
			}
			disconnect() {
				return undefined;
			}
			takeRecords() {
				return [];
			}
		} as unknown as typeof IntersectionObserver;
	}
	if (!window.visualViewport) {
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: {
				width: 1024,
				height: 768,
				offsetLeft: 0,
				offsetTop: 0,
				addEventListener: () => undefined,
				removeEventListener: () => undefined,
			},
		});
	}

	const pinia = createPinia();
	setActivePinia(pinia);
	const appStore = useAppStore(pinia);
	const blocksStore = useBlocksStore(pinia);
	const eventsStore = useEventsStore(pinia);
	const miscStore = useMiscStore(pinia);
	const notesStore = useNotesStore(pinia);
	const roomStore = useRoomStore(pinia);
	const settingsStore = useSettingsStore(pinia);
	const toastStore = useToastStore(pinia);
	const usersStore = useUsersStore(pinia);
	const connection = new OttRoomConnectionMock();
	const router = createRouter({
		routes,
		history: createMemoryHistory(),
	});
	const sfx = new OttSfx();
	const root = document.createElement("div");
	document.body.appendChild(root);

	const wrapper = mount(component as any, {
		attachTo: root,
		...options,
		global: {
			...options.global,
			plugins: [OttUiPlugin, pinia, i18n, router, ...(options.global?.plugins ?? [])],
			provide: {
				[connectionInjectKey as symbol]: connection,
				[sfxInjectKey as symbol]: sfx,
				...options.global?.provide,
			},
		},
	});
	wrappers.push(wrapper);

	return {
		wrapper,
		pinia,
		connection,
		router,
		appStore,
		blocksStore,
		eventsStore,
		miscStore,
		notesStore,
		roomStore,
		settingsStore,
		toastStore,
		usersStore,
	};
}

export async function flush() {
	await Promise.resolve();
	await Promise.resolve();
}

// Shared test helpers own cleanup for every spec that mounts a component.
// eslint-disable-next-line vitest/require-top-level-describe
afterEach(() => {
	for (const wrapper of wrappers.splice(0)) {
		try {
			wrapper.unmount();
		} catch {
			// A test's own afterEach may have already cleared document.body before unmount.
		}
	}
	document.body.innerHTML = "";
});
