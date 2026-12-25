import { computed, reactive, ref } from "vue";

const width = ref(typeof window !== "undefined" ? window.innerWidth : 1280);
const height = ref(typeof window !== "undefined" ? window.innerHeight : 720);

let listening = false;

export function updateDisplay(): void {
	if (typeof window === "undefined") {
		return;
	}
	width.value = window.innerWidth;
	height.value = window.innerHeight;
}

function ensureListener(): void {
	if (listening || typeof window === "undefined") {
		return;
	}
	listening = true;
	window.addEventListener("resize", updateDisplay, { passive: true });
}

const xs = computed(() => width.value < 600);
const sm = computed(() => width.value >= 600 && width.value < 960);
const md = computed(() => width.value >= 960 && width.value < 1280);
const lg = computed(() => width.value >= 1280 && width.value < 1920);
const xl = computed(() => width.value >= 1920);
const smAndDown = computed(() => width.value < 960);
const smAndUp = computed(() => width.value >= 600);
const mdAndDown = computed(() => width.value < 1280);
const mdAndUp = computed(() => width.value >= 960);
const lgAndDown = computed(() => width.value < 1920);
const lgAndUp = computed(() => width.value >= 1280);
const mobile = computed(() => width.value < 960);
const name = computed(() => {
	if (width.value < 600) {
		return "xs";
	}
	if (width.value < 960) {
		return "sm";
	}
	if (width.value < 1280) {
		return "md";
	}
	if (width.value < 1920) {
		return "lg";
	}
	return "xl";
});

/** Reactive global display object mirroring Vuetify breakpoint semantics without Vuetify. */
export const displayState = reactive({
	width,
	height,
	xs,
	sm,
	md,
	lg,
	xl,
	smAndDown,
	smAndUp,
	mdAndDown,
	mdAndUp,
	lgAndDown,
	lgAndUp,
	mobile,
	name,
	update: updateDisplay,
});

export function useDisplay() {
	ensureListener();
	return {
		width,
		height,
		xs,
		sm,
		md,
		lg,
		xl,
		smAndDown,
		smAndUp,
		mdAndDown,
		mdAndUp,
		lgAndDown,
		lgAndUp,
		mobile,
		name,
		update: updateDisplay,
	};
}
