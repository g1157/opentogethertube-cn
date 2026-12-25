import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComputedRef, InjectionKey, Ref } from "vue";

export function cn(...inputs: ClassValue[]): string {
	return twMerge(clsx(inputs));
}

export type ValidationRule = (value: any) => boolean | string;

export interface UiFormFieldRegistration {
	validate: () => Promise<boolean>;
	reset: () => void;
	resetValidation: () => void;
}

export interface UiFormContext {
	register: (field: UiFormFieldRegistration) => () => void;
	notifyValidity: () => void;
}

export const UiFormKey: InjectionKey<UiFormContext> = Symbol("UiForm");

export interface UiDefaultsMap {
	VMenu?: Record<string, any>;
	VTooltip?: Record<string, any>;
	VDialog?: Record<string, any>;
	UiMenu?: Record<string, any>;
	UiTooltip?: Record<string, any>;
	UiDialog?: Record<string, any>;
	[key: string]: Record<string, any> | undefined;
}

export const UiDefaultsKey: InjectionKey<Ref<UiDefaultsMap> | ComputedRef<UiDefaultsMap>> =
	Symbol("UiDefaults");

export interface UiTabsContext {
	modelValue: Ref<any>;
	setValue: (val: any) => void;
	register: (explicitValue?: any) => any;
}

export const UiTabsKey: InjectionKey<UiTabsContext> = Symbol("UiTabs");

export interface UiWindowContext {
	modelValue: Ref<any>;
	register: () => number;
}

export const UiWindowKey: InjectionKey<UiWindowContext> = Symbol("UiWindow");

export interface UiBtnToggleContext {
	modelValue: Ref<any>;
	mandatory: Ref<boolean>;
	multiple: Ref<boolean>;
	disabled: Ref<boolean>;
	density: Ref<string | undefined>;
	variant: Ref<string | undefined>;
	color: Ref<string | undefined>;
	toggle: (val: any) => void;
}

export const UiBtnToggleKey: InjectionKey<UiBtnToggleContext> = Symbol("UiBtnToggle");

export interface UiChipGroupContext {
	modelValue: Ref<any>;
	multiple: Ref<boolean>;
	mandatory: Ref<boolean>;
	toggle: (val: any) => void;
}

export const UiChipGroupKey: InjectionKey<UiChipGroupContext> = Symbol("UiChipGroup");

export interface UiExpansionContext {
	openValues: Ref<any[]>;
	multiple: Ref<boolean>;
	toggle: (val: any) => void;
}

export const UiExpansionKey: InjectionKey<UiExpansionContext> = Symbol("UiExpansion");

export interface UiMenuContext {
	close: () => void;
	closeOnContentClick: Ref<boolean>;
}

export const UiMenuKey: InjectionKey<UiMenuContext> = Symbol("UiMenu");

/** Resolve a portal target prop (`attach` / `to`) into a valid DOM target or `undefined` (default `body`). */
export function resolvePortalTarget(
	attach: string | boolean | Element | null | undefined,
): string | HTMLElement | undefined {
	if (!attach || attach === true) {
		return undefined;
	}
	if (typeof attach === "string") {
		if (typeof document !== "undefined") {
			const el = document.querySelector<HTMLElement>(attach);
			if (el) {
				return el;
			}
		}
		return undefined;
	}
	if (attach instanceof HTMLElement) {
		return attach;
	}
	return undefined;
}

/** Map Vuetify/semantic color names to CSS custom properties. */
export function resolveColorVar(color?: string): string | undefined {
	if (!color) {
		return undefined;
	}
	switch (color) {
		case "primary":
			return "var(--primary)";
		case "secondary":
			return "var(--signal)";
		case "error":
		case "red":
		case "destructive":
			return "var(--destructive)";
		case "success":
		case "green":
			return "var(--success)";
		case "warning":
		case "amber":
		case "orange":
			return "var(--warning)";
		case "info":
		case "blue":
			return "var(--signal)";
		case "surface":
			return "var(--card)";
		case "background":
			return "var(--background)";
		case "grey":
		case "gray":
		case "muted":
			return "var(--muted-foreground)";
		case "white":
			return "#ffffff";
		default:
			return color;
	}
}

export function resolveForegroundVar(color?: string): string {
	switch (color) {
		case "primary":
			return "var(--primary-foreground)";
		case "error":
		case "red":
		case "destructive":
			return "var(--destructive-foreground)";
		case "secondary":
		case "info":
		case "success":
		case "warning":
			return "#0b0c0f";
		default:
			return "var(--foreground)";
	}
}

const NUMERIC_DIM_RE = /^\d+(?:\.\d+)?$/;

export function toCssDimension(value: string | number | undefined): string | undefined {
	if (value === undefined || value === null || value === "") {
		return undefined;
	}
	if (typeof value === "number") {
		return `${value}px`;
	}
	return NUMERIC_DIM_RE.test(value) ? `${value}px` : value;
}
