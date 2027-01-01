import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	decodePrintableKey,
	fuzzyFilter,
	Key,
	matchesKey,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

import { resolveActiveLanguage, t, type FeynmanLanguage } from "../../metadata/i18n.mjs";

export type PickerItem<T = string> = {
	value: T;
	label: string;
	description?: string;
	badge?: string;
	group?: string;
	detail?: string;
	keywords?: string;
};

export type PickerOptions<T = string> = {
	title: string;
	subtitle?: string;
	items: PickerItem<T>[];
	initialValue?: T;
	searchable?: boolean;
	searchPlaceholder?: string;
	emptyMessage?: string;
	maxVisible?: number;
	lang?: FeynmanLanguage;
};

type DisplayRow<T> =
	| { kind: "header"; title: string }
	| { kind: "item"; item: PickerItem<T>; itemIndex: number };

const clip = (text: string, maxW: number): string =>
	maxW <= 0 ? "" : visibleWidth(text) <= maxW ? text : truncateToWidth(text, maxW, maxW <= 3 ? "" : "…");

const padEndVisible = (text: string, width: number): string => {
	const clipped = clip(text, width);
	return `${clipped}${" ".repeat(Math.max(0, width - visibleWidth(clipped)))}`;
};

function wrapLines(text: string, maxW: number, maxLines = 2): string[] {
	if (maxW <= 0) return [];
	const out: string[] = [];
	for (const paragraph of text.split("\n")) {
		const words = paragraph.trim().split(/\s+/).filter(Boolean);
		if (words.length === 0) continue;
		let line = "";
		for (let word of words) {
			if (visibleWidth(word) > maxW) {
				if (line) { out.push(line); line = ""; }
				word = clip(word, maxW);
			}
			const next = line ? `${line} ${word}` : word;
			if (line && visibleWidth(next) > maxW) {
				out.push(line);
				line = word;
			} else {
				line = next;
			}
			if (out.length >= maxLines) return out.slice(0, maxLines);
		}
		if (line) out.push(line);
		if (out.length >= maxLines) return out.slice(0, maxLines);
	}
	return out.slice(0, maxLines);
}

function buildRows<T>(items: PickerItem<T>[], grouped: boolean): DisplayRow<T>[] {
	const rows: DisplayRow<T>[] = [];
	let currentGroup: string | undefined;
	items.forEach((item, itemIndex) => {
		if (grouped && item.group && item.group !== currentGroup) {
			currentGroup = item.group;
			rows.push({ kind: "header", title: item.group });
		}
		rows.push({ kind: "item", item, itemIndex });
	});
	return rows;
}

function formatFallbackOption<T>(item: PickerItem<T>): string {
	const desc = item.description ? ` — ${item.description}` : "";
	const badge = item.badge ? ` [${item.badge}]` : "";
	return `${item.label}${desc}${badge}`;
}

export async function openFeynmanPicker<T = string>(
	ctx: ExtensionContext,
	options: PickerOptions<T>,
): Promise<T | undefined> {
	const lang = options.lang ?? resolveActiveLanguage();
	if (options.items.length === 0) return undefined;

	if (ctx.mode !== "tui" || typeof ctx.ui.custom !== "function") {
		const fallbackRows: Array<{ label: string; value?: T }> = [];
		let lastGroup: string | undefined;
		for (const item of options.items) {
			if (item.group && item.group !== lastGroup) {
				lastGroup = item.group;
				fallbackRows.push({ label: `--- ${item.group} ---` });
			}
			fallbackRows.push({ label: formatFallbackOption(item), value: item.value });
		}
		const selected = await ctx.ui.select(options.title, fallbackRows.map((row) => row.label));
		if (!selected || selected.startsWith("---")) return undefined;
		return fallbackRows.find((row) => row.label === selected)?.value;
	}

	const searchable = options.searchable !== false;
	const hasGroups = options.items.some((item) => Boolean(item.group));
	const maxVisible = options.maxVisible ?? 14;

	return ctx.ui.custom<T | undefined>(
		(tui, theme, keybindings, done) => {
			let query = "";
			let filtered = options.items;
			let selectedIndex = Math.max(
				0,
				options.initialValue === undefined
					? 0
					: options.items.findIndex((item) => item.value === options.initialValue),
			);
			let scrollOffset = 0;
			let cachedWidth: number | undefined;
			let cachedLines: string[] | undefined;

			const invalidate = () => {
				cachedWidth = undefined;
				cachedLines = undefined;
			};

			const applyFilter = () => {
				const trimmed = query.trim();
				filtered = trimmed
					? fuzzyFilter(
							options.items,
							trimmed,
							(item) => `${item.label} ${item.description ?? ""} ${item.badge ?? ""} ${item.group ?? ""} ${item.keywords ?? ""}`,
						)
					: options.items;
				selectedIndex = 0;
				scrollOffset = 0;
			};

			const getRows = () => buildRows(filtered, hasGroups && query.trim().length === 0);

			const ensureVisible = (rows: DisplayRow<T>[]) => {
				if (rows.length <= maxVisible) {
					scrollOffset = 0;
					return;
				}
				const selectedRow = rows.findIndex((row) => row.kind === "item" && row.itemIndex === selectedIndex);
				if (selectedRow === -1) return;
				if (selectedRow < scrollOffset) scrollOffset = selectedRow;
				// Include the preceding header when jumping upward so group context stays visible.
				if (selectedRow > 0 && rows[selectedRow - 1]?.kind === "header" && scrollOffset === selectedRow) {
					scrollOffset = selectedRow - 1;
				}
				if (selectedRow >= scrollOffset + maxVisible) scrollOffset = selectedRow - maxVisible + 1;
				scrollOffset = Math.max(0, Math.min(scrollOffset, rows.length - maxVisible));
			};

			return {
				render(width: number): string[] {
					if (cachedLines && cachedWidth === width) return cachedLines;
					cachedWidth = width;

					const boxW = Math.max(Math.min(width, 108), 1);
					if (boxW < 24) {
						const item = filtered[selectedIndex];
						cachedLines = [
							clip(options.title, width),
							clip(item ? `▸ ${item.label}` : options.emptyMessage ?? t("No matches", "Nenhum resultado", lang), width),
						];
						return cachedLines;
					}

					const innerW = boxW - 2;
					const contentW = innerW - 4;
					const b = (ch: string) => theme.fg("borderMuted", ch);
					const rowLine = (content: string) => `${b("│")}  ${padEndVisible(content, contentW)}  ${b("│")}`;
					const divider = () => `${b("├")}${b("─".repeat(innerW))}${b("┤")}`;
					const lines: string[] = [];

					const counter = filtered.length === options.items.length
						? `${options.items.length}`
						: `${filtered.length}/${options.items.length}`;
					const titleText = ` ${options.title} `;
					const countText = ` ${counter} `;
					const fill = Math.max(1, innerW - visibleWidth(titleText) - visibleWidth(countText));
					lines.push(
						b("╭─") +
							theme.fg("accent", theme.bold(clip(titleText, Math.max(0, innerW - 4)))) +
							b("─".repeat(Math.max(0, fill - 1))) +
							theme.fg("dim", countText) +
							b("╮"),
					);

					if (options.subtitle) {
						lines.push(rowLine(theme.fg("dim", clip(options.subtitle, contentW))));
					}

					if (searchable) {
						const placeholder = options.searchPlaceholder ?? t("Type to filter…", "Digite para filtrar…", lang);
						const promptPrefix = theme.fg("borderAccent", "⌕ ");
						const searchText = query
							? theme.fg("text", clip(query, Math.max(1, contentW - 3))) + theme.fg("accent", "▏")
							: theme.fg("dim", placeholder);
						lines.push(rowLine(`${promptPrefix}${searchText}`));
						lines.push(divider());
					} else if (options.subtitle) {
						lines.push(divider());
					}

					const rows = getRows();
					ensureVisible(rows);

					if (filtered.length === 0) {
						const empty = options.emptyMessage ?? t("No matching items.", "Nenhum item encontrado.", lang);
						lines.push(rowLine(theme.fg("dim", empty)));
					} else {
						const slice = rows.slice(scrollOffset, scrollOffset + maxVisible);
						const aboveCount = scrollOffset;
						const belowCount = Math.max(0, rows.length - (scrollOffset + slice.length));
						if (aboveCount > 0) {
							lines.push(rowLine(theme.fg("dim", t(`↑ ${aboveCount} more`, `↑ mais ${aboveCount}`, lang))));
						}

						const maxLabelW = Math.min(
							Math.max(14, Math.floor(contentW * 0.42)),
							Math.max(...filtered.map((item) => visibleWidth(item.label)), 14),
						);

						for (const row of slice) {
							if (row.kind === "header") {
								lines.push(rowLine(theme.fg("borderAccent", theme.bold(clip(row.title, contentW)))));
								continue;
							}
							const { item, itemIndex } = row;
							const isSelected = itemIndex === selectedIndex;
							const badgeStr = item.badge ? ` ${item.badge}` : "";
							const badgeW = visibleWidth(badgeStr);
							const pointer = isSelected ? theme.fg("accent", "▸ ") : "  ";
							const labelSpace = Math.min(maxLabelW, Math.max(8, contentW - 4 - badgeW));
							const descSpace = Math.max(0, contentW - 2 - labelSpace - 2 - badgeW);
							const labelRaw = padEndVisible(item.label, labelSpace);
							const descRaw = descSpace >= 6 && item.description ? clip(item.description, descSpace) : "";
							const gap = descSpace > 0 ? `  ${padEndVisible(descRaw, descSpace)}` : "";
							const trailingPad = " ".repeat(Math.max(0, contentW - 2 - labelSpace - (descSpace > 0 ? 2 + descSpace : 0) - badgeW));
							const styled = isSelected
								? theme.bg("selectedBg", `${pointer}${theme.fg("accent", theme.bold(labelRaw))}${descSpace > 0 ? `  ${theme.fg("text", padEndVisible(descRaw, descSpace))}` : ""}${trailingPad}${badgeStr ? theme.fg("borderAccent", badgeStr) : ""}`)
								: `${pointer}${theme.fg("text", labelRaw)}${gap ? theme.fg("dim", gap) : ""}${trailingPad}${badgeStr ? theme.fg("dim", badgeStr) : ""}`;
							lines.push(rowLine(styled));
						}

						if (belowCount > 0) {
							lines.push(rowLine(theme.fg("dim", t(`↓ ${belowCount} more`, `↓ mais ${belowCount}`, lang))));
						}
					}

					const activeItem = filtered[selectedIndex];
					const detailText = activeItem?.detail ?? activeItem?.description;
					if (detailText) {
						lines.push(divider());
						for (const dLine of wrapLines(detailText, contentW, 3)) {
							lines.push(rowLine(theme.fg("muted", dLine)));
						}
					}

					lines.push(divider());
					const hints = searchable
						? t(
								"↑↓ navigate · type filter · Enter select · Esc close",
								"↑↓ navegar · digite para filtrar · Enter escolher · Esc fechar",
								lang,
							)
						: t("↑↓ navigate · Enter select · Esc close", "↑↓ navegar · Enter escolher · Esc fechar", lang);
					lines.push(rowLine(theme.fg("dim", clip(hints, contentW))));
					lines.push(b(`╰${"─".repeat(innerW)}╯`));

					cachedLines = lines.map((line) => (visibleWidth(line) <= width ? line : truncateToWidth(line, width)));
					return cachedLines;
				},
				handleInput(data: string): void {
					if (keybindings.matches(data, "tui.select.cancel")) {
						done(undefined);
						return;
					}
					if (keybindings.matches(data, "tui.select.confirm")) {
						const choice = filtered[selectedIndex];
						done(choice ? choice.value : undefined);
						return;
					}
					if (keybindings.matches(data, "tui.select.up")) {
						if (filtered.length > 0) selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
					} else if (keybindings.matches(data, "tui.select.down")) {
						if (filtered.length > 0) selectedIndex = (selectedIndex + 1) % filtered.length;
					} else if (matchesKey(data, Key.pageUp) || keybindings.matches(data, "tui.select.pageUp")) {
						if (filtered.length > 0) selectedIndex = Math.max(0, selectedIndex - Math.max(1, maxVisible - 2));
					} else if (matchesKey(data, Key.pageDown) || keybindings.matches(data, "tui.select.pageDown")) {
						if (filtered.length > 0) selectedIndex = Math.min(filtered.length - 1, selectedIndex + Math.max(1, maxVisible - 2));
					} else if (matchesKey(data, Key.home)) {
						selectedIndex = 0;
					} else if (matchesKey(data, Key.end)) {
						selectedIndex = Math.max(0, filtered.length - 1);
					} else if (searchable && matchesKey(data, Key.backspace)) {
						if (query.length > 0) {
							query = Array.from(query).slice(0, -1).join("");
							applyFilter();
						}
					} else if (searchable && matchesKey(data, Key.ctrl("u"))) {
						if (query.length > 0) {
							query = "";
							applyFilter();
						}
					} else if (searchable) {
						const ch = decodePrintableKey(data) ?? (
							data.length > 0 && !data.includes("\x1b") && !/[\x00-\x1f\x7f]/.test(data)
								? data
								: undefined
						);
						if (ch && ch.length > 0) {
							query += ch;
							applyFilter();
						} else {
							return;
						}
					} else {
						return;
					}
					invalidate();
					tui.requestRender();
				},
				invalidate,
			};
		},
		{
			overlay: true,
			overlayOptions: {
				anchor: "center",
				width: "90%",
				minWidth: 34,
				maxHeight: "86%",
				margin: 1,
			},
			blocked: { kind: "question", message: options.title },
		},
	);
}
