"use client";

import { useEffect, useMemo, useState } from "react";
import { getAllTransactions } from "@/lib/database";
import { buildExpenseMatrix } from "@/lib/reports-core";
import type { ReconTransaction } from "@/lib/reports-core";
import { getNaturalAmount } from "@/lib/amounts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ExpensePie } from "./expense-pie";
import type { PieSlice } from "./expense-pie";
import { cellFormatter, currencySymbol, moneyFormatter } from "./format";

/**
 * The Excel "Expense Summary" + "Chart" tabs: a month × category cost matrix
 * for one year with Total / Average / Percent rows, plus a donut of the split.
 *
 * Color slots are assigned by ALL-TIME category totals (stable across year
 * switches — color follows the entity, never its rank within a year); rank 9+
 * folds into a gray "Other".
 */

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function ExpenseMatrix({ userId, currency }: { userId: string; currency: string }) {
	const [transactions, setTransactions] = useState<ReconTransaction[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [year, setYear] = useState<number | null>(null);
	const [inThousands, setInThousands] = useState(false);

	useEffect(() => {
		let cancelled = false;
		async function load() {
			setLoading(true);
			setError(null);
			try {
				const { data, error } = await getAllTransactions(userId);
				if (cancelled) return;
				if (error) {
					setError(`Error loading transactions: ${error.message}`);
				} else {
					setTransactions((data as ReconTransaction[]) ?? []);
				}
			} catch (e) {
				if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load transactions");
			} finally {
				if (!cancelled) setLoading(false);
			}
		}
		load();
		return () => {
			cancelled = true;
		};
	}, [userId]);

	// Years that have any expense activity, newest first.
	const years = useMemo(() => {
		const set = new Set<number>();
		for (const t of transactions) {
			if (t.categories?.type === "EXPENSE") {
				const y = parseInt((t.date ?? "").slice(0, 4), 10);
				if (Number.isFinite(y)) set.add(y);
			}
		}
		return [...set].sort((a, b) => b - a);
	}, [transactions]);

	const activeYear = year ?? years[0] ?? new Date().getFullYear();

	const matrix = useMemo(() => buildExpenseMatrix({ year: activeYear, transactions }), [activeYear, transactions]);

	// Stable color slots: rank categories by all-time expense cost so switching
	// the year never repaints a category.
	const slotByCategory = useMemo(() => {
		const totals = new Map<string, number>();
		for (const t of transactions) {
			if (t.categories?.type !== "EXPENSE") continue;
			totals.set(t.categories.name, (totals.get(t.categories.name) ?? 0) - getNaturalAmount(t));
		}
		const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
		const map = new Map<string, number | "other">();
		ranked.forEach((name, i) => map.set(name, i < 8 ? i : "other"));
		return map;
	}, [transactions]);

	const pieSlices = useMemo<PieSlice[]>(() => {
		const slices: PieSlice[] = [];
		let other = 0;
		matrix.categories.forEach((name, ci) => {
			const value = Math.max(matrix.totals[ci] ?? 0, 0);
			const slot = slotByCategory.get(name) ?? "other";
			if (slot === "other") other += value;
			else slices.push({ name, value, slot });
		});
		// Order by slot so donut adjacency stays the validated palette adjacency.
		slices.sort((a, b) => (a.slot as number) - (b.slot as number));
		if (other > 0) slices.push({ name: "Other", value: other, slot: "other" });
		return slices;
	}, [matrix, slotByCategory]);

	const symbol = currencySymbol(currency);
	const formatMoney = useMemo(() => moneyFormatter(currency), [currency]);
	const fmtCell = useMemo(() => cellFormatter(currency, inThousands), [currency, inThousands]);

	return (
		<Card>
			<CardHeader>
				<div className="flex flex-wrap items-center justify-between gap-4">
					<div>
						<CardTitle>Expense Summary</CardTitle>
						<CardDescription>
							Month × category costs for the year{inThousands ? ` (amounts in ${symbol}'000s)` : ""} — mirrors your
							Accounting sheet
						</CardDescription>
					</div>
					<div className="flex items-center gap-3">
						<Button variant="outline" size="sm" onClick={() => setInThousands((v) => !v)}>
							{inThousands ? "Exact amounts" : `${symbol}'000s`}
						</Button>
						<div className="flex items-center gap-2">
							<Label htmlFor="matrix-year">Year:</Label>
							<select
								id="matrix-year"
								className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
								value={activeYear}
								onChange={(e) => setYear(parseInt(e.target.value, 10))}>
								{(years.length > 0 ? years : [activeYear]).map((y) => (
									<option key={y} value={y}>
										{y}
									</option>
								))}
							</select>
						</div>
					</div>
				</div>
			</CardHeader>
			<CardContent>
				{error && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{error}</div>}
				{loading ? (
					<div className="flex items-center justify-center p-8">
						<p className="text-muted-foreground">Loading expense data...</p>
					</div>
				) : matrix.categories.length === 0 ? (
					<p className="text-muted-foreground text-center py-8">
						No categorized expenses found for {activeYear}. Categorize transactions to populate this report.
					</p>
				) : (
					<div className="space-y-8">
						{/* Donut (Excel "Chart" tab) */}
						<ExpensePie slices={pieSlices} formatValue={(n) => formatMoney(n)} title={`${activeYear}`} />

						{/* Matrix (Excel "Expense Summary" tab) */}
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-sm">
								<thead>
									<tr className="border-b">
										<th className="text-left p-2 font-semibold">Month</th>
										{matrix.categories.map((c) => (
											<th key={c} className="text-right p-2 font-semibold whitespace-nowrap">
												{c}
											</th>
										))}
										<th className="text-right p-2 font-semibold border-l">Total</th>
									</tr>
								</thead>
								<tbody>
									{matrix.months.map((row, mi) => (
										<tr key={row.month} className="border-b hover:bg-muted/50">
											<td className="p-2 whitespace-nowrap">
												{MONTH_LABELS[mi]} {activeYear}
											</td>
											{row.values.map((v, ci) => (
												<td key={ci} className={`p-2 text-right tabular-nums ${v === 0 ? "text-muted-foreground/50" : ""}`}>
													{fmtCell(v)}
												</td>
											))}
											<td className="p-2 text-right tabular-nums font-medium border-l">{fmtCell(row.total)}</td>
										</tr>
									))}
								</tbody>
								<tfoot>
									<tr className="border-t-2 font-semibold">
										<td className="p-2">Total</td>
										{matrix.totals.map((t, ci) => (
											<td key={ci} className="p-2 text-right tabular-nums">
												{fmtCell(t)}
											</td>
										))}
										<td className="p-2 text-right tabular-nums border-l">{fmtCell(matrix.grandTotal)}</td>
									</tr>
									<tr className="text-muted-foreground">
										<td className="p-2">Average / month</td>
										<td className="p-2 text-right tabular-nums" colSpan={matrix.categories.length}></td>
										<td className="p-2 text-right tabular-nums border-l">{fmtCell(matrix.average)}</td>
									</tr>
									<tr className="text-muted-foreground border-t">
										<td className="p-2">Percent</td>
										{matrix.percents.map((p, ci) => (
											<td key={ci} className="p-2 text-right tabular-nums">
												{(p * 100).toFixed(1)}%
											</td>
										))}
										<td className="p-2 text-right tabular-nums border-l">100%</td>
									</tr>
								</tfoot>
							</table>
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
