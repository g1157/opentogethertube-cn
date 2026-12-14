/** A clockwise CSS quarter turn maps local right to screen down and local up to screen right. */
export function playerCoordinates(element: HTMLElement) {
	const rotated = !!element.closest(".player-rotated");
	return {
		rotated,
		x: (event: PointerEvent) => (rotated ? event.clientY : event.clientX),
		y: (event: PointerEvent) => (rotated ? -event.clientX : event.clientY),
		left: (rect: DOMRect) => (rotated ? rect.top : rect.left),
		width: (rect: DOMRect) => (rotated ? rect.height : rect.width),
		height: (rect: DOMRect) => (rotated ? rect.width : rect.height),
	};
}
