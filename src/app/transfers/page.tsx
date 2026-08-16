"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Navigation } from "@/components/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getNaturalAmount } from "@/lib/amounts";
import { getAllTransactions, getTransactionsCount, getUserSettings } from "@/lib/database";

type TransferTxn = {
	id: string;
	date: string;
	description: string;
	amount: number;
	accounts: { id: string; name: string; type: "ASSET" | "LIABILITY" } | null;
	categories: { id: string; name: string; type: string } | null;
};

function monthKey(dateStr: string) {
	return dateStr.slice(0, 7); // YYYY-MM
}

export default function TransfersPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [currency, setCurrency] = useState<string>("USD");
	const [txns, setTxns] = useState<TransferTxn[]>([]);
	const [year, setYear] = useState<string>(() => String(new Date().getFullYear()));
	const [yearPinned, setYearPinned] = useState(false);

	// If the default (current) year has no transfers but earlier years do, jump to
	// the most recent year that has data — unless the user picked a year manually.
	useEffect(() => {
		if (yearPinned || txns.length === 0) return;
		const yrs = Array.from(new Set(txns.map((t) => t.date.slice(0, 4)))).sort();
		if (yrs.length && !yrs.includes(year)) setYear(yrs[yrs.length - 1]!);
	}, [txns, year, yearPinned]);
	const [txnTruncated, setTxnTruncated] = useState<{ total: number; loaded: number } | null>(null);

	useEffect(() => {
		supabase.auth.getUser().then(({ data: { user } }) => {
			setUserId(user?.id ?? null);
			setAuthLoading(false);
			if (!user) router.push("/signin");
		});
	}, [router]);

	useEffect(() => {
		if (!userId) return;
		getUserSettings(userId).then(({ data }) => {
			if (data) setCurrency(data.currency);
		});
	}, [userId]);

	useEffect(() => {
		if (!userId) return;
		let cancelled = false;
		setLoading(true);
		setError(null);
		Promise.all([
			getAllTransactions(userId, { sortField: "date", sortDirection: "desc" }),
			getTransactionsCount(userId),
		])
			.then(([txnsRes, countRes]) => {
				if (cancelled) return;
				if (txnsRes.error) {
					setError(txnsRes.error.message);
					return;
				}
				const loaded = txnsRes.data || [];
				const total = countRes.data ?? 0;
				setTxnTruncated(total > loaded.length ? { total, loaded: loaded.length } : null);
				const onlyTransfers = loaded.filter((t: any) => t.categories?.type === "TRANSFER");
				setTxns(onlyTransfers as TransferTxn[]);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [userId]);

	const byMonth = useMemo(() => {
		const map = new Map<string, TransferTxn[]>();
		for (const t of txns) {
			if (!t.date.startsWith(year)) continue;
			const k = monthKey(t.date);
			const list = map.get(k) || [];
			list.push(t);
			map.set(k, list);
		}
		return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1));
	}, [txns, year]);

	// Pairing heuristic, two passes: first cross-account legs whose natural amounts cancel within
	// ±2 days (real own-account transfers), then same-account opposite legs within ±3 days (e.g. an
	// EMI purchase and its conversion-credit reversal — a wash on one card). "Zerodha Transfer" legs
	// are intentionally single-sided (the broker side is off-book) so they are excluded entirely.
	const orphans = useMemo(() => {
		const rows = txns
			.filter((t) => t.categories?.name !== "Zerodha Transfer")
			.map((t) => ({ t, nat: getNaturalAmount(t) }));
		const used = new Set<string>();
		const tryPair = (sameAccount: boolean, windowDays: number) => {
			for (const a of rows) {
				if (used.has(a.t.id)) continue;
				const match = rows.find((b) => {
					if (b.t.id === a.t.id || used.has(b.t.id)) return false;
					if ((b.t.accounts?.id === a.t.accounts?.id) !== sameAccount) return false;
					if (Math.abs(a.nat + b.nat) > 0.005) return false;
					const da = new Date(a.t.date).getTime();
					const db = new Date(b.t.date).getTime();
					if (Math.abs(da - db) > windowDays * 86400000) return false;
					return true;
				});
				if (match) {
					used.add(a.t.id);
					used.add(match.t.id);
				}
			}
		};
		tryPair(false, 2); // real cross-account transfers first
		tryPair(true, 3); // then same-account washes (EMI purchase + reversal)
		return rows.filter((a) => !used.has(a.t.id)).map((a) => a.t);
	}, [txns]);

	if (authLoading || !userId) {
		return (
			<div className="min-h-screen flex items-center justify-center">
				<p className="text-muted-foreground">Loading…</p>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-background">
			<Navigation />
			<div className="container mx-auto p-6 space-y-6">
				<div>
					<h1 className="text-2xl font-semibold">Excluded Transfers Review</h1>
					<p className="text-muted-foreground text-sm">All transactions categorized as TRANSFER are excluded from P&amp;L. Review monthly to ensure every transfer is legitimate and paired.</p>
				</div>

				<div className="flex gap-2 items-end max-w-xs">
					<div className="flex-1">
						<Label htmlFor="y" className="text-xs">Year</Label>
						<Input id="y" type="number" value={year} onChange={(e) => { setYear(e.target.value); setYearPinned(true); }} />
					</div>
				</div>

				{error && <p className="text-red-600 text-sm">{error}</p>}
				{txnTruncated && (
					<div className="rounded-md border border-yellow-500 bg-yellow-50 dark:bg-yellow-950/30 p-3 text-sm">
						⚠ Only the {txnTruncated.loaded.toLocaleString()} most recent of your {txnTruncated.total.toLocaleString()} transactions were loaded. Transfer orphan pairing may mark a row as unpaired if its counterpart is outside this window.
					</div>
				)}

				<Card>
					<CardHeader>
						<CardTitle>Unpaired transfers</CardTitle>
						<CardDescription>
							A transfer between your own accounts should appear twice — once as an outflow, once as an equal inflow on another account within a couple of days.
							Rows below could not be paired and may be miscategorized (or a legitimate single-leg like a bank fee / reward).
						</CardDescription>
					</CardHeader>
					<CardContent>
						{loading ? (
							<p className="text-sm text-muted-foreground">Loading…</p>
						) : orphans.length === 0 ? (
							<p className="text-sm text-green-600">✓ Every transfer has a matching counterpart.</p>
						) : (
							<table className="w-full text-sm">
								<thead>
									<tr className="border-b">
										<th className="p-2 text-left">Date</th>
										<th className="p-2 text-left">Account</th>
										<th className="p-2 text-left">Description</th>
										<th className="p-2 text-right">Amount (natural)</th>
									</tr>
								</thead>
								<tbody>
									{orphans.map((t) => {
										const n = getNaturalAmount(t);
										return (
											<tr key={t.id} className="border-b">
												<td className="p-2">{formatDate(t.date)}</td>
												<td className="p-2">{t.accounts?.name}</td>
												<td className="p-2">{t.description}</td>
												<td className={`p-2 text-right font-mono ${n >= 0 ? "text-green-600" : "text-red-600"}`}>
													{n >= 0 ? "+" : ""}{formatCurrency(n, currency)}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						)}
					</CardContent>
				</Card>

				{byMonth.map(([month, list]) => {
					// Zerodha transfers move to/from an off-book broker, so they are single-sided by
					// design — exclude them from the "should net to zero" check, but still show them.
					const pairable = list.filter((t) => t.categories?.name !== "Zerodha Transfer");
					const zerodha = list.filter((t) => t.categories?.name === "Zerodha Transfer");
					const zerodhaNet = zerodha.reduce((s, t) => s + getNaturalAmount(t), 0);
					const totalOut = pairable.reduce((s, t) => {
						const n = getNaturalAmount(t);
						return n < 0 ? s + n : s;
					}, 0);
					const totalIn = pairable.reduce((s, t) => {
						const n = getNaturalAmount(t);
						return n > 0 ? s + n : s;
					}, 0);
					const net = totalIn + totalOut;
					return (
						<Card key={month}>
							<CardHeader>
								<CardTitle>{month}</CardTitle>
								<CardDescription>
									{list.length} transfer row(s). Outflows {formatCurrency(totalOut, currency)}, inflows {formatCurrency(totalIn, currency)}, net {formatCurrency(net, currency)}
									{Math.abs(net) > 0.005 && <span className="text-red-600"> · non-zero net — legs may not have matching counterparts this month</span>}
									{zerodha.length > 0 && <span className="text-muted-foreground"> · plus {zerodha.length} Zerodha transfer(s) ({formatCurrency(zerodhaNet, currency)}) — excluded from pairing</span>}
								</CardDescription>
							</CardHeader>
							<CardContent>
								<table className="w-full text-sm">
									<thead>
										<tr className="border-b">
											<th className="p-2 text-left">Date</th>
											<th className="p-2 text-left">Account</th>
											<th className="p-2 text-left">Description</th>
											<th className="p-2 text-left">Category</th>
											<th className="p-2 text-right">Amount (natural)</th>
										</tr>
									</thead>
									<tbody>
										{list.map((t) => {
											const n = getNaturalAmount(t);
											return (
												<tr key={t.id} className="border-b">
													<td className="p-2">{formatDate(t.date)}</td>
													<td className="p-2">{t.accounts?.name}</td>
													<td className="p-2">{t.description}</td>
													<td className="p-2 text-muted-foreground">{t.categories?.name}</td>
													<td className={`p-2 text-right font-mono ${n >= 0 ? "text-green-600" : "text-red-600"}`}>
														{n >= 0 ? "+" : ""}{formatCurrency(n, currency)}
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</CardContent>
						</Card>
					);
				})}

				{byMonth.length === 0 && !loading && (
					<p className="text-sm text-muted-foreground">No TRANSFER-categorized transactions in {year}.</p>
				)}
			</div>
		</div>
	);
}
