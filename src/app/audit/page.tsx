"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Navigation } from "@/components/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatCurrency } from "@/lib/utils";
import { getNaturalAmount } from "@/lib/amounts";
import {
	getAccounts,
	getAllTransactions,
	getTransactionsCount,
	getUserSettings,
	getAccountBalancesAsOf,
	getAccountBalance,
	getReconciliations,
	getTransactionsForPL,
	recomputeReconciliations,
} from "@/lib/database";
import { Button } from "@/components/ui/button";

type AuditTxn = {
	id: string;
	date: string;
	description: string;
	amount: number;
	account_id: string;
	category_id: string | null;
	auto_categorized: boolean;
	accounts: { id: string; name: string; type: "ASSET" | "LIABILITY" } | null;
	categories: { id: string; name: string; type: string } | null;
};

type Finding = {
	severity: "critical" | "high" | "medium" | "low";
	check: string;
	message: string;
	detail?: string;
};

function fmtMoney(n: number, currency: string) {
	// formatCurrency already preserves sign
	return formatCurrency(n, currency);
}

export default function AuditPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [currency, setCurrency] = useState<string>("USD");

	const [accounts, setAccounts] = useState<Array<{ id: string; name: string; type: string; opening_balance: number; balance: number }>>([]);
	const [txns, setTxns] = useState<AuditTxn[]>([]);
	const [recons, setRecons] = useState<Array<{ id: string; account_id: string; as_of: string; statement_balance: number; computed_balance: number; delta: number; accounts: { id: string; name: string; type: string } | null }>>([]);
	const [plWindow, setPlWindow] = useState(() => {
		const now = new Date();
		return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
	});
	const [plChangeNetWorth, setPlChangeNetWorth] = useState<{ income: number; expenses: number; cogs: number; nwStart: number; nwEnd: number } | null>(null);
	const [txnTruncated, setTxnTruncated] = useState<{ total: number; loaded: number } | null>(null);
	const [driftFindings, setDriftFindings] = useState<Finding[]>([]);
	// Live drift per account, computed from authoritative DB sums (ignores stored r.delta).
	const [liveDriftByAcct, setLiveDriftByAcct] = useState<Map<string, { as_of: string; statement_balance: number; computed_balance: number; delta: number }>>(new Map());
	const [recomputing, setRecomputing] = useState(false);
	const [recomputeStatus, setRecomputeStatus] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState(0);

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

		async function run() {
			setLoading(true);
			setError(null);
			try {
				const today = new Date().toISOString().slice(0, 10);
				const [acctsRes, txnsRes, txnCountRes, reconsRes, balancesRes] = await Promise.all([
					getAccounts(userId!),
					getAllTransactions(userId!, { sortField: "date", sortDirection: "desc" }),
					getTransactionsCount(userId!),
					getReconciliations(userId!),
					getAccountBalancesAsOf(userId!, today),
				]);

				if (cancelled) return;

				if (acctsRes.error || txnsRes.error || reconsRes.error || balancesRes.error) {
					setError(acctsRes.error?.message || txnsRes.error?.message || reconsRes.error?.message || balancesRes.error?.message || "Load failed");
					return;
				}

				const totalCount = txnCountRes.data ?? 0;
				const loadedCount = (txnsRes.data || []).length;
				if (totalCount > loadedCount) {
					setTxnTruncated({ total: totalCount, loaded: loadedCount });
				} else {
					setTxnTruncated(null);
				}

				const balanceMap = new Map<string, { balance: number; opening_balance: number; type: string; name: string }>();
				for (const b of balancesRes.data || []) {
					balanceMap.set(b.id, { balance: b.balance, opening_balance: b.opening_balance, type: b.type, name: b.name });
				}
				setAccounts(
					(acctsRes.data || []).map((a: any) => ({
						id: a.id,
						name: a.name,
						type: a.type,
						opening_balance: parseFloat(a.opening_balance?.toString() ?? "0"),
						balance: balanceMap.get(a.id)?.balance ?? parseFloat(a.opening_balance?.toString() ?? "0"),
					}))
				);
				setTxns((txnsRes.data || []) as AuditTxn[]);
				setRecons((reconsRes.data as any) || []);

				// P&L vs Net Worth change over the chosen month
				const [yr, mo] = plWindow.split("-").map((v) => parseInt(v, 10));
				const lastDay = new Date(yr, mo, 0).getDate();
				const startStr = `${yr}-${String(mo).padStart(2, "0")}-01`;
				const endStr = `${yr}-${String(mo).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
				const prev = new Date(yr, mo - 1, 0);
				const prevStr = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-${String(prev.getDate()).padStart(2, "0")}`;

				const [plRes, startBalRes, endBalRes] = await Promise.all([
					getTransactionsForPL(userId!, startStr, endStr),
					getAccountBalancesAsOf(userId!, prevStr),
					getAccountBalancesAsOf(userId!, endStr),
				]);
				if (cancelled) return;

				// Authoritative per-account drift check at each account's most recent reconciliation.
				// Uses getAccountBalance(accountId, asOf) which queries the DB directly — not affected
				// by the 10k in-memory txn limit.
				const latestByAcct = new Map<string, { as_of: string; statement_balance: number }>();
				for (const r of reconsRes.data || []) {
					const prev = latestByAcct.get(r.account_id);
					if (!prev || new Date(r.as_of) > new Date(prev.as_of)) {
						latestByAcct.set(r.account_id, { as_of: r.as_of, statement_balance: r.statement_balance });
					}
				}
				const driftResults: Finding[] = [];
				const driftMap = new Map<string, { as_of: string; statement_balance: number; computed_balance: number; delta: number }>();
				await Promise.all(
					Array.from(latestByAcct.entries()).map(async ([acctId, r]) => {
						const { data: bal } = await getAccountBalance(acctId, r.as_of);
						if (!bal) return;
						const delta = r.statement_balance - bal.balance;
						driftMap.set(acctId, {
							as_of: r.as_of,
							statement_balance: r.statement_balance,
							computed_balance: bal.balance,
							delta,
						});
						if (Math.abs(delta) > 0.005) {
							driftResults.push({
								severity: "critical",
								check: "Account ↔ statement reconciliation",
								message: `${bal.name} drifted by ${formatCurrency(delta, currency)} as of ${r.as_of}`,
								detail: `statement=${formatCurrency(r.statement_balance, currency)}, computed=${formatCurrency(bal.balance, currency)}`,
							});
						}
					})
				);
				if (!cancelled) {
					setDriftFindings(driftResults);
					setLiveDriftByAcct(driftMap);
				}

				if (!plRes.error && !startBalRes.error && !endBalRes.error && plRes.data && startBalRes.data && endBalRes.data) {
					const nw = (list: any[]) => list.reduce((s, a) => s + (a.type === "ASSET" ? a.balance : -a.balance), 0);
					const income = plRes.data.filter((t: any) => t.categories?.type === "INCOME").reduce((s: number, t: any) => s + getNaturalAmount(t), 0);
					const expenses = plRes.data.filter((t: any) => t.categories?.type === "EXPENSE").reduce((s: number, t: any) => s - getNaturalAmount(t), 0);
					const cogs = plRes.data.filter((t: any) => t.categories?.type === "COGS").reduce((s: number, t: any) => s - getNaturalAmount(t), 0);
					setPlChangeNetWorth({ income, expenses, cogs, nwStart: nw(startBalRes.data), nwEnd: nw(endBalRes.data) });
				}
			} catch (e: any) {
				if (!cancelled) setError(e.message || "Audit load failed");
			} finally {
				if (!cancelled) setLoading(false);
			}
		}
		run();
		return () => {
			cancelled = true;
		};
	}, [userId, plWindow, reloadTick]);

	const handleRecompute = async () => {
		if (!userId || recomputing) return;
		setRecomputing(true);
		setRecomputeStatus(null);
		const { data, error: err } = await recomputeReconciliations(userId);
		setRecomputing(false);
		if (err) {
			setRecomputeStatus(`Failed: ${err.message}`);
		} else {
			setRecomputeStatus(`Updated ${data?.updated ?? 0} reconciliation row(s).`);
			setReloadTick((n) => n + 1);
		}
	};

	const findings: Finding[] = useMemo(() => {
		const out: Finding[] = [...driftFindings];

		// Check 3: P&L vs Net Worth change (for chosen month)
		if (plChangeNetWorth) {
			const nwChange = plChangeNetWorth.nwEnd - plChangeNetWorth.nwStart;
			const plNet = plChangeNetWorth.income - plChangeNetWorth.expenses - plChangeNetWorth.cogs;
			const tie = nwChange - plNet;
			if (Math.abs(tie) > 0.005) {
				out.push({
					severity: "critical",
					check: "P&L ↔ Balance Sheet tie",
					message: `Change in net worth (${fmtMoney(nwChange, currency)}) ≠ P&L net (${fmtMoney(plNet, currency)}) for ${plWindow}. Delta ${fmtMoney(tie, currency)}.`,
					detail: `Income ${fmtMoney(plChangeNetWorth.income, currency)}, COGS ${fmtMoney(plChangeNetWorth.cogs, currency)}, Expenses ${fmtMoney(plChangeNetWorth.expenses, currency)}. Transfers, uncategorized, or opening-balance changes can cause drift.`,
				});
			}
		}

		// Check 5: Uncategorized
		const uncat = txns.filter((t) => !t.category_id);
		if (uncat.length > 0) {
			out.push({
				severity: "medium",
				check: "Uncategorized transactions",
				message: `${uncat.length} transaction(s) have no category`,
			});
		}

		// Check 6: Duplicate suspects (same account, date, amount, description)
		const seen = new Map<string, AuditTxn[]>();
		for (const t of txns) {
			const key = `${t.account_id}|${t.date}|${parseFloat(t.amount.toString()).toFixed(2)}|${t.description.trim()}`;
			const list = seen.get(key) || [];
			list.push(t);
			seen.set(key, list);
		}
		const dupGroups = Array.from(seen.values()).filter((g) => g.length > 1);
		if (dupGroups.length > 0) {
			out.push({
				severity: "medium",
				check: "Duplicate suspects",
				message: `${dupGroups.length} group(s) of identical (account, date, amount, description) rows`,
				detail: dupGroups
					.slice(0, 5)
					.map((g) => `${g.length}× "${g[0].description}" on ${g[0].date} in ${g[0].accounts?.name}`)
					.join("; "),
			});
		}

		// Check 7: Future-dated
		const today = new Date().toISOString().slice(0, 10);
		const future = txns.filter((t) => t.date > today);
		if (future.length > 0) {
			out.push({
				severity: "low",
				check: "Future-dated transactions",
				message: `${future.length} transaction(s) dated after today`,
			});
		}

		// Check 9: Sign anomaly (INCOME negative, EXPENSE positive)
		const anomalies = txns.filter((t) => {
			const n = getNaturalAmount(t);
			if (!t.categories) return false;
			if (t.categories.type === "INCOME" && n < 0) return true;
			if (t.categories.type === "EXPENSE" && n > 0) return true;
			if (t.categories.type === "COGS" && n > 0) return true;
			return false;
		});
		if (anomalies.length > 0) {
			out.push({
				severity: "low",
				check: "Sign anomalies",
				message: `${anomalies.length} transaction(s) have a sign that disagrees with their category type`,
				detail: "INCOME with negative natural amount, or EXPENSE/COGS with positive natural amount. Probably miscategorized or a refund worth reviewing.",
			});
		}

		return out;
	}, [txns, plChangeNetWorth, plWindow, currency, driftFindings]);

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
					<h1 className="text-2xl font-semibold">Audit</h1>
					<p className="text-muted-foreground text-sm">Integrity checks across accounts, transactions, and reports.</p>
				</div>

				{error && <p className="text-red-600 text-sm">{error}</p>}
				{txnTruncated && (
					<div className="rounded-md border border-yellow-500 bg-yellow-50 dark:bg-yellow-950/30 p-3 text-sm">
						⚠ Only the {txnTruncated.loaded.toLocaleString()} most recent of your {txnTruncated.total.toLocaleString()} transactions were loaded for duplicate / sign-anomaly / future-date / uncategorized checks. Per-account reconciliation drift and P&amp;L-to-Balance-Sheet tie use authoritative DB sums and are NOT affected by this truncation.
					</div>
				)}

				<Card>
					<CardHeader>
						<CardTitle>P&amp;L ↔ Balance Sheet tie</CardTitle>
						<CardDescription>Change in net worth should equal P&amp;L net for the chosen month.</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="flex gap-2 items-end">
							<div>
								<Label htmlFor="plm" className="text-xs">Month</Label>
								<Input id="plm" type="month" value={plWindow} onChange={(e) => setPlWindow(e.target.value)} />
							</div>
						</div>
						{plChangeNetWorth && (
							<div className="grid grid-cols-2 gap-2 text-sm font-mono">
								<span className="text-muted-foreground">Income</span><span className="text-right">{formatCurrency(plChangeNetWorth.income, currency)}</span>
								<span className="text-muted-foreground">− Expenses</span><span className="text-right">{formatCurrency(plChangeNetWorth.expenses, currency)}</span>
								<span className="text-muted-foreground">− COGS</span><span className="text-right">{formatCurrency(plChangeNetWorth.cogs, currency)}</span>
								<span className="text-muted-foreground">P&amp;L net</span><span className="text-right font-semibold">{fmtMoney(plChangeNetWorth.income - plChangeNetWorth.expenses - plChangeNetWorth.cogs, currency)}</span>
								<span className="text-muted-foreground">Net worth change</span><span className="text-right font-semibold">{fmtMoney(plChangeNetWorth.nwEnd - plChangeNetWorth.nwStart, currency)}</span>
							</div>
						)}
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Account reconciliation status</CardTitle>
						<CardDescription>
							Latest statement-balance check per account. Drift shown is computed live from the DB. Recompute updates the stored <code>computed_balance</code>/<code>delta</code> on each reconciliation row (use after deleting or backdating transactions).
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="flex items-center gap-3">
							<Button variant="outline" size="sm" onClick={handleRecompute} disabled={recomputing}>
								{recomputing ? "Recomputing…" : "Recompute reconciliations"}
							</Button>
							{recomputeStatus && <span className="text-sm text-muted-foreground">{recomputeStatus}</span>}
						</div>
						<table className="w-full text-sm">
							<thead>
								<tr className="border-b">
									<th className="text-left p-2">Account</th>
									<th className="text-left p-2">Type</th>
									<th className="text-right p-2">Current balance</th>
									<th className="text-left p-2">Last reconciled</th>
									<th className="text-right p-2">Drift at that date</th>
								</tr>
							</thead>
							<tbody>
								{accounts.map((a) => {
									// Use authoritative live drift (computed against DB), NOT the stored r.delta
									// which may be stale for reconciliations persisted before the asOf fix.
									const r = liveDriftByAcct.get(a.id);
									return (
										<tr key={a.id} className="border-b">
											<td className="p-2">{a.name}</td>
											<td className="p-2 text-muted-foreground">{a.type}</td>
											<td className="p-2 text-right font-mono">{formatCurrency(a.balance, currency)}</td>
											<td className="p-2">{r ? r.as_of : <span className="text-muted-foreground">never</span>}</td>
											<td className={`p-2 text-right font-mono ${r ? (Math.abs(r.delta) < 0.005 ? "text-green-600" : "text-red-600") : ""}`}>
												{r ? fmtMoney(r.delta, currency) : "—"}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>Findings {loading ? "(loading…)" : `(${findings.length})`}</CardTitle>
						<CardDescription>Everything we flag for review. Empty = all green.</CardDescription>
					</CardHeader>
					<CardContent>
						{findings.length === 0 && !loading ? (
							<p className="text-sm text-green-600">✓ No integrity issues detected.</p>
						) : (
							<ul className="space-y-3">
								{findings.map((f, i) => (
									<li key={i} className="border-l-4 pl-3" style={{ borderColor: f.severity === "critical" ? "#dc2626" : f.severity === "high" ? "#ea580c" : f.severity === "medium" ? "#ca8a04" : "#6b7280" }}>
										<div className="text-xs uppercase tracking-wide text-muted-foreground">{f.severity} · {f.check}</div>
										<div className="text-sm font-medium">{f.message}</div>
										{f.detail && <div className="text-xs text-muted-foreground">{f.detail}</div>}
									</li>
								))}
							</ul>
						)}
					</CardContent>
				</Card>
			</div>
		</div>
	);
}
