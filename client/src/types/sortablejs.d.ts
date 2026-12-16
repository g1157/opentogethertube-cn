declare module "sortablejs" {
	export interface SortableEvent {
		oldIndex?: number;
		newIndex?: number;
		item: HTMLElement;
		from: HTMLElement;
		to: HTMLElement;
	}

	export interface SortableOptions {
		animation?: number;
		handle?: string;
		disabled?: boolean;
		onMove?: (event: SortableEvent, originalEvent: Event) => boolean | void;
		onEnd?: (event: SortableEvent) => void;
	}

	export default class Sortable {
		constructor(el: HTMLElement, options?: SortableOptions);
		static create(el: HTMLElement, options?: SortableOptions): Sortable;
		option(name: string, value: unknown): void;
		destroy(): void;
	}
}
