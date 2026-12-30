import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth } from "@earendil-works/pi-tui";

/** Draw a box in Pi's border colour around a popup. The box adds two rows and four columns. */
export function framed<T extends Component>(popup: T, theme: Theme): T {
	const component: Component = popup;
	const { render, handleMouse } = component;
	component.render = (width) => {
		const inner = Math.max(1, width - 4);
		const border = (text: string) => theme.fg("border", text);
		const rule = "─".repeat(inner + 2);
		const rows = render.call(popup, inner).map(line => `${border("│")} ${truncateToWidth(line, inner, "…", true)} ${border("│")}`);
		return [border(`┌${rule}┐`), ...rows, border(`└${rule}┘`)];
	};
	// The popup counts rows and columns from inside the box.
	if (handleMouse) component.handleMouse = (event) => handleMouse.call(popup, { ...event, x: event.x - 2, y: event.y - 1 });
	return popup;
}
