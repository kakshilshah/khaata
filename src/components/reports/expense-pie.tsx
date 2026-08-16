"use client";

import { useState } from "react";

/**
 * Dependency-free SVG donut of the year's expense split (the Excel "Chart" tab).
 *
 * Color/mark rules follow the dataviz method: fixed categorical slot order
 * (validated for adjacent-pair CVD safety in light and dark), slices ordered by
 * slot so adjacency stays the validated one, 2px surface gaps between fills,
 * direct labels on large slices with all text in ink tokens (never series
 * colors), a full legend, and a hover tooltip. The matrix table beside this
 * chart is the accessible table view.
 */

// Validated categorical palette (see docs in the reports design spec). Slot
// order is the CVD-safety mechanism — never reordered or cycled. "Other" wears
// the muted ink, never a ninth hue.
const SERIES_LIGHT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
const SERIES_DARK = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];
const OTHER_COLOR = "#898781";

export interface PieSlice {
	name: string;
	value: number; // >= 0
	/** Categorical slot 0-7 (stable per category across years), or "other". */
	slot: number | "other";
}

function sliceColor(slot: number | "other", dark: boolean): string {
	if (slot === "other") return OTHER_COLOR;
	return (dark ? SERIES_DARK : SERIES_LIGHT)[slot] ?? OTHER_COLOR;
}

function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
	return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
}

function donutPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
	const large = a1 - a0 > Math.PI ? 1 : 0;
	const [x0, y0] = polar(cx, cy, r1, a0);
	const [x1, y1] = polar(cx, cy, r1, a1);
	const [x2, y2] = polar(cx, cy, r0, a1);
	const [x3, y3] = polar(cx, cy, r0, a0);
	return `M ${x0} ${y0} A ${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`;
}

export function ExpensePie({
	slices,
	formatValue,
	title,
}: {
	slices: PieSlice[];
	formatValue: (n: number) => string;
	title: string;
}) {
	const [hovered, setHovered] = useState<number | null>(null);
	const total = slices.reduce((s, d) => s + d.value, 0);
	const visible = slices.filter((d) => d.value > 0);
	if (total <= 0 || visible.length === 0) {
		return <p className="text-sm text-muted-foreground py-8 text-center">No expenses to chart.</p>;
	}

	const cx = 130;
	const cy = 130;
	const r0 = 62;
	const r1 = 104;
	const labelR = r1 + 12;
	// Cumulative angles via prefix sums (no reassignment during render — React
	// Compiler safe). Clamp just below 2π so a lone slice doesn't degenerate.
	const prefix = visible.map((d) => d.value).reduce<number[]>((acc, v) => [...acc, (acc[acc.length - 1] ?? 0) + v], []);
	const arcs = visible.map((d, i) => {
		const a0 = -Math.PI / 2 + ((prefix[i]! - d.value) / total) * Math.PI * 2;
		const a1 = -Math.PI / 2 + (prefix[i]! / total) * Math.PI * 2;
		return {
			...d,
			a0,
			a1: Math.min(a1, a0 + Math.PI * 2 - 0.0001),
			mid: (a0 + a1) / 2,
			share: d.value / total,
		};
	});

	return (
		<div className="flex flex-col sm:flex-row items-center gap-6">
			<svg
				viewBox="0 0 260 260"
				className="w-56 h-56 shrink-0"
				role="img"
				aria-label={`${title}: expense split donut chart`}>
				{arcs.map((d, i) => (
					<path
						key={d.name}
						d={donutPath(cx, cy, r0, r1, d.a0, d.a1)}
						className="stroke-card dark:hidden transition-opacity"
						style={{ fill: sliceColor(d.slot, false), opacity: hovered === null || hovered === i ? 1 : 0.45 }}
						strokeWidth={2}
						onMouseEnter={() => setHovered(i)}
						onMouseLeave={() => setHovered(null)}>
						<title>{`${d.name}: ${formatValue(d.value)} (${(d.share * 100).toFixed(1)}%)`}</title>
					</path>
				))}
				{arcs.map((d, i) => (
					<path
						key={`d-${d.name}`}
						d={donutPath(cx, cy, r0, r1, d.a0, d.a1)}
						className="stroke-card hidden dark:block transition-opacity"
						style={{ fill: sliceColor(d.slot, true), opacity: hovered === null || hovered === i ? 1 : 0.45 }}
						strokeWidth={2}
						onMouseEnter={() => setHovered(i)}
						onMouseLeave={() => setHovered(null)}>
						<title>{`${d.name}: ${formatValue(d.value)} (${(d.share * 100).toFixed(1)}%)`}</title>
					</path>
				))}
				{/* Direct labels on large slices — ink tokens, never series color */}
				{arcs
					.filter((d) => d.share >= 0.08)
					.map((d) => {
						const [lx, ly] = polar(cx, cy, labelR, d.mid);
						const anchor = Math.cos(d.mid) >= 0 ? "start" : "end";
						return (
							<text
								key={`l-${d.name}`}
								x={lx}
								y={ly}
								textAnchor={anchor}
								dominantBaseline="middle"
								className="fill-muted-foreground"
								fontSize={10}>
								{`${d.name} ${(d.share * 100).toFixed(0)}%`}
							</text>
						);
					})}
				{/* Center total (hero figure, primary ink) */}
				<text x={cx} y={cy - 8} textAnchor="middle" className="fill-muted-foreground" fontSize={10}>
					{title}
				</text>
				<text x={cx} y={cy + 10} textAnchor="middle" className="fill-foreground font-semibold" fontSize={14}>
					{formatValue(total)}
				</text>
			</svg>

			{/* Legend: identity never rides on color alone */}
			<div className="flex flex-col gap-1.5 text-sm min-w-0">
				{arcs.map((d, i) => (
					<div
						key={d.name}
						className="flex items-center gap-2 cursor-default"
						onMouseEnter={() => setHovered(i)}
						onMouseLeave={() => setHovered(null)}>
						<span className="h-2.5 w-2.5 rounded-[3px] shrink-0 dark:hidden" style={{ background: sliceColor(d.slot, false) }} />
						<span className="h-2.5 w-2.5 rounded-[3px] shrink-0 hidden dark:inline-block" style={{ background: sliceColor(d.slot, true) }} />
						<span className={`truncate ${hovered === i ? "font-medium" : ""}`}>{d.name}</span>
						<span className="ml-auto tabular-nums text-muted-foreground">{formatValue(d.value)}</span>
						<span className="tabular-nums text-muted-foreground w-12 text-right">{(d.share * 100).toFixed(1)}%</span>
					</div>
				))}
			</div>
		</div>
	);
}
