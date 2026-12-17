// OMP provides this module when loading its extension entry. Stock Pi does not import it.
declare module "@oh-my-pi/pi-tui/text/width" {
	export function visibleWidth(text: string): number;
	export function truncate(text: string, width: number, ellipsis?: string): string;
}
