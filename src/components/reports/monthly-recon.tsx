"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
	bulkCreateTransactions,
	getAccounts,
	getAllTransactions,
	getReconciliations,
	upsertReconciliation,
} from "@/lib/database";
import { buildMonthlyRecon, MATCH_TOLERANCE } from "@/lib/reports-core";
import type { MonthBlock, ReconAccount, ReconTransaction, StatementEntry } from "@/lib/reports-core";
import { getNaturalAmount } from "@/lib/amounts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/utils";
import { cellFormatter, currencySymbol, moneyFormatter } from "./format";

/**
 * The Excel "Balance Sheet" tab, auto-generated: per month, every account's
 * Start/End/Difference and the month's net-worth change attributed to
 * Incoming / Expense / COGS / From-investment draws / Transfers / Stocks P&L,
 * with the residual as Error and a MATCH badge within ₹100 tolerance.
 *
 * Bank balances need no manual entry — imports are balance-gated, so computed
 * balances ARE the bank's. Only investment accounts (Zerodha) take a manual
 * month-end valuation; its gap versus contributions flows to Stocks P&L.
 * Transfers must net to ~0; the Transfers row opens a detail popup that pairs
 * legs and can mirror an unpaired leg into an investment account.
 */

const MONTH_LABELS = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];

const ZERODHA_CATEGORY = "Zerodha Transfer";

// Each attribution row maps to a bucket the detail popup can list. Ordinary
// transfers exclude Zerodha (own-account moves should net to 0); Zerodha is its
// own bucket (single-sided by design). Stocks P&L has no transactions to list.
type BucketKey = "incoming" | "expense" | "cogs" | "transfers" | "zerodha";

const BUCKET_META: Record<BucketKey, { label: string; match: (t: ReconTransaction) => boolean }> = {
	incoming: { label: "Incoming", match: (t) => t.categories?.type === "INCOME" },
	expense: { label: "Expense", match: (t) => t.categories?.type === "EXPENSE" },
	cogs: { label: "COGS", match: (t) => t.categories?.type === "COGS" },
	transfers: {
		label: "Transfers",
		match: (t) => t.categories?.type === "TRANSFER" && t.categories?.name !== ZERODHA_CATEGORY,
	},
	zerodha: {
		label: "Zerodha Transfers",
		match: (t) => t.categories?.type === "TRANSFER" && t.categories?.name === ZERODHA_CATEGORY,
	},
};

export function MonthlyRecon({ userId, currency }: { userId: string; currency: string }) {
	const [accounts, setAccounts] = useState<ReconAccount[]>([]);
	const [transactions, setTransactions] = useState<ReconTransaction[]>([]);
	const [statements, setStatements] = useState<StatementEntry[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [year, setYear] = useState<number | null>(null);
	const [inThousands, setInThousands] = useState(false);
	const [showEmpty, setShowEmpty] = useState(false);
	const [savingKey, setSavingKey] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [popup, setPopup] = useState<{ month: string; bucket: BucketKey } | null>(null);
	const [mirroringId, setMirroringId] = useState<string | null>(null);

	const loadAll = useCallback(
		async (initial: boolean) => {
			if (initial) setLoading(true);
			setError(null);
			try {
				const [acctRes, txnRes, recRes] = await Promise.all([
					getAccounts(userId),
					getAllTransactions(userId),
					getReconciliations(userId),
				]);
				const problem = acctRes.error || txnRes.error || recRes.error;
				if (problem) {
					setError(`Error loading data: ${problem.message}`);
					return;
				}
				setAccounts((acctRes.data as ReconAccount[]) ?? []);
				setTransactions((txnRes.data as ReconTransaction[]) ?? []);
				setStatements(
					(recRes.data ?? []).map((r) => ({
						account_id: r.account_id,
						as_of: r.as_of,
						statement_balance: r.statement_balance,
					})),
				);
			} catch (e) {
				setError(e instanceof Error ? e.message : "Failed to load data");
			} finally {
				if (initial) setLoading(false);
			}
		},
		[userId],
	);

	useEffect(() => {
		loadAll(true);
	}, [loadAll]);

	// Years with any transaction, newest first.
	const years = useMemo(() => {
		const set = new Set<number>();
		for (const t of transactions) {
			const y = parseInt((t.date ?? "").slice(0, 4), 10);
			if (Number.isFinite(y)) set.add(y);
		}
		return [...set].sort((a, b) => b - a);
	}, [transactions]);

	const activeYear = year ?? years[0] ?? new Date().getFullYear();

	const blocks = useMemo(
		() => buildMonthlyRecon({ year: activeYear, accounts, transactions, statements }),
		[activeYear, accounts, transactions, statements],
	);

	// The month's transactions, grouped, for the detail popup (any bucket).
	const txnsByMonth = useMemo(() => {
		const map = new Map<string, ReconTransaction[]>();
		for (const t of transactions) {
			const key = (t.date ?? "").slice(0, 7);
			if (!key.startsWith(String(activeYear))) continue;
			if (!map.has(key)) map.set(key, []);
			map.get(key)!.push(t);
		}
		return map;
	}, [transactions, activeYear]);

	const visibleBlocks = showEmpty ? blocks : blocks.filter((b) => b.hasActivity);
	const investmentAccounts = accounts.filter((a) => a.is_investment);
	const hasInvestments = investmentAccounts.length > 0;

	const symbol = currencySymbol(currency);
	const formatMoney = useMemo(() => moneyFormatter(currency), [currency]);
	const fmt = useMemo(() => cellFormatter(currency, inThousands), [currency, inThousands]);

	async function saveStatement(accountId: string, monthEnd: string, computedEnd: number, raw: string) {
		const trimmed = raw.trim();
		const existing = statements.find((s) => s.account_id === accountId && s.as_of === monthEnd);
		const parsed = trimmed === "" ? null : parseFloat(trimmed.replace(/,/g, ""));
		if (parsed !== null && !Number.isFinite(parsed)) return;
		const existingBal = existing ? parseFloat(existing.statement_balance.toString()) : null;
		if (parsed === existingBal) return; // no change

		const key = `${accountId}|${monthEnd}`;
		setSavingKey(key);
		setSaveError(null);
		try {
			const { error } = await upsertReconciliation({
				accountId,
				asOf: monthEnd,
				statementBalance: parsed,
				computedBalance: computedEnd,
				note: "Monthly Recon valuation",
			});
			if (error) {
				setSaveError(`Could not save value: ${error.message}`);
				return;
			}
			setStatements((prev) => {
				const rest = prev.filter((s) => !(s.account_id === accountId && s.as_of === monthEnd));
				return parsed === null ? rest : [...rest, { account_id: accountId, as_of: monthEnd, statement_balance: parsed }];
			});
		} catch (e) {
			setSaveError(`Could not save value: ${e instanceof Error ? e.message : "unexpected error"}`);
		} finally {
			setSavingKey(null);
		}
	}

	// Create the missing leg of a one-legged transfer inside an investment
	// account (e.g. the Zerodha side of a stock-sale payout the bank CSV shows).
	async function mirrorLeg(t: ReconTransaction, target: ReconAccount) {
		setMirroringId(t.id);
		setSaveError(null);
		try {
			const mirrorNatural = -getNaturalAmount(t);
			const stored = target.type === "LIABILITY" ? -mirrorNatural : mirrorNatural;
			const { error } = await bulkCreateTransactions({
				transactions: [
					{
						accountId: target.id,
						date: t.date,
						description: `Mirror: ${t.description ?? "transfer"}`,
						amount: stored,
						categoryId: t.categories?.id,
					},
				],
			});
			if (error) {
				setSaveError(`Could not create mirror leg: ${error.message}`);
				return;
			}
			await loadAll(false); // pull the new leg into balances + pairing
		} catch (e) {
			setSaveError(`Could not create mirror leg: ${e instanceof Error ? e.message : "unexpected error"}`);
		} finally {
			setMirroringId(null);
		}
	}

	return (
		<Card>
			<CardHeader>
				<div className="flex flex-wrap items-center justify-between gap-4">
					<div>
						<CardTitle>Monthly Reconciliation</CardTitle>
						<CardDescription>
							Per month: account balances and the net-worth change explained by category buckets
							{inThousands ? ` (amounts in ${symbol}'000s)` : ""}
						</CardDescription>
					</div>
					<div className="flex flex-wrap items-center gap-3">
						<Button variant="outline" size="sm" onClick={() => setShowEmpty((v) => !v)}>
							{showEmpty ? "Hide empty months" : "Show empty months"}
						</Button>
						<Button variant="outline" size="sm" onClick={() => setInThousands((v) => !v)}>
							{inThousands ? "Exact amounts" : `${symbol}'000s`}
						</Button>
						<div className="flex items-center gap-2">
							<Label htmlFor="recon-year">Year:</Label>
							<select
								id="recon-year"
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
				{saveError && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{saveError}</div>}

				{loading ? (
					<div className="flex items-center justify-center p-8">
						<p className="text-muted-foreground">Loading reconciliation data...</p>
					</div>
				) : accounts.length === 0 ? (
					<p className="text-muted-foreground text-center py-8">No accounts found. Create accounts in Setup first.</p>
				) : visibleBlocks.length === 0 ? (
					<p className="text-muted-foreground text-center py-8">
						No activity in {activeYear}. Use &ldquo;Show empty months&rdquo; to see carried balances.
					</p>
				) : (
					<div className="space-y-6">
						{visibleBlocks.map((block) => (
							<MonthBlockView
								key={block.month}
								block={block}
								fmt={fmt}
								formatMoney={formatMoney}
								hasInvestments={hasInvestments}
								savingKey={savingKey}
								onSaveStatement={saveStatement}
								onOpenBucket={(bucket) => setPopup({ month: block.month, bucket })}
							/>
						))}
					</div>
				)}

				{popup && (
					<BucketPopup
						bucket={popup.bucket}
						monthLabel={`${MONTH_LABELS[parseInt(popup.month.slice(5, 7), 10) - 1]} ${popup.month.slice(0, 4)}`}
						txns={(txnsByMonth.get(popup.month) ?? []).filter(BUCKET_META[popup.bucket].match)}
						investmentAccounts={investmentAccounts}
						formatMoney={formatMoney}
						mirroringId={mirroringId}
						onMirror={mirrorLeg}
						onClose={() => setPopup(null)}
					/>
				)}
			</CardContent>
		</Card>
	);
}

function MonthBlockView({
	block,
	fmt,
	formatMoney,
	hasInvestments,
	savingKey,
	onSaveStatement,
	onOpenBucket,
}: {
	block: MonthBlock;
	fmt: (n: number) => string;
	formatMoney: (n: number) => string;
	hasInvestments: boolean;
	savingKey: string | null;
	onSaveStatement: (accountId: string, monthEnd: string, computedEnd: number, raw: string) => void;
	onOpenBucket: (bucket: BucketKey) => void;
}) {
	const monthIndex = parseInt(block.month.slice(5, 7), 10) - 1;
	const transfersClean = Math.abs(block.attribution.transfersNet) < 1;
	const showStocks = hasInvestments || Math.abs(block.attribution.stocksPL) >= 0.005;

	return (
		<div className="border rounded-lg">
			{/* Month header */}
			<div className="flex flex-wrap items-center justify-between gap-2 border-b p-4 bg-muted/50">
				<h3 className="text-lg font-semibold">
					{MONTH_LABELS[monthIndex]} {block.month.slice(0, 4)}
				</h3>
				<div className="flex items-center gap-4">
					<p className="text-sm">
						<span className="text-muted-foreground">Net worth: </span>
						<span className="font-bold">{formatMoney(block.totalEnd)}</span>
					</p>
					{block.match ? (
						<span className="px-2 py-1 rounded text-xs font-semibold bg-green-100 text-green-800">MATCH</span>
					) : (
						<span className="px-2 py-1 rounded text-xs font-semibold bg-yellow-100 text-yellow-800">
							OFF BY {formatMoney(block.attribution.error)}
						</span>
					)}
				</div>
			</div>

			<div className="grid grid-cols-1 lg:grid-cols-[1fr_280px]">
				{/* Accounts table */}
				<div className="overflow-x-auto p-4">
					<table className="w-full border-collapse text-sm">
						<thead>
							<tr className="border-b text-muted-foreground">
								<th className="text-left p-2 font-medium">Account</th>
								<th className="text-right p-2 font-medium">Start</th>
								<th className="text-right p-2 font-medium">End</th>
								<th className="text-right p-2 font-medium">Diff</th>
								{hasInvestments && <th className="text-right p-2 font-medium">Month-end value</th>}
							</tr>
						</thead>
						<tbody>
							{block.rows.map((row) => {
								const cellKey = `${row.accountId}|${block.monthEnd}`;
								return (
									<tr key={row.accountId} className="border-b last:border-0">
										<td className="p-2 whitespace-nowrap">
											{row.accountName}
											{row.accountType === "LIABILITY" && (
												<span className="ml-1 text-xs text-muted-foreground">(owed)</span>
											)}
											{row.isInvestment && <span className="ml-1 text-xs text-blue-600">(investment)</span>}
										</td>
										<td className="p-2 text-right tabular-nums">{fmt(row.startBalance)}</td>
										<td className="p-2 text-right tabular-nums">{fmt(row.endBalance)}</td>
										<td
											className={`p-2 text-right tabular-nums ${
												row.diff > 0 ? "text-green-600" : row.diff < 0 ? "text-red-600" : "text-muted-foreground"
											}`}>
											{fmt(row.diff)}
										</td>
										{hasInvestments && (
											<td className="p-2 text-right">
												{row.isInvestment ? (
													<span className="inline-flex items-center gap-1.5">
														<Input
															key={`${cellKey}|${row.statementBalance ?? ""}`}
															type="text"
															inputMode="decimal"
															defaultValue={row.statementBalance ?? ""}
															placeholder="e.g. holdings value"
															disabled={savingKey === cellKey}
															className="h-8 w-36 text-right tabular-nums"
															onBlur={(e) =>
																onSaveStatement(row.accountId, block.monthEnd, row.computedEndBalance, e.target.value)
															}
															onKeyDown={(e) => {
																if (e.key === "Enter") (e.target as HTMLInputElement).blur();
															}}
														/>
														{savingKey === cellKey ? (
															<span className="text-xs text-muted-foreground">…</span>
														) : row.statementBalance !== null ? (
															<span
																className="text-xs text-blue-600"
																title="Valuation applied as End balance; gap vs contributions goes to Stocks P&L">
																VAL
															</span>
														) : null}
													</span>
												) : null}
											</td>
										)}
									</tr>
								);
							})}
						</tbody>
						<tfoot>
							<tr className="border-t-2 font-semibold">
								<td className="p-2">Total (net worth)</td>
								<td className="p-2 text-right tabular-nums">{fmt(block.totalStart)}</td>
								<td className="p-2 text-right tabular-nums">{fmt(block.totalEnd)}</td>
								<td
									className={`p-2 text-right tabular-nums ${
										block.totalDiff > 0 ? "text-green-600" : block.totalDiff < 0 ? "text-red-600" : ""
									}`}>
									{fmt(block.totalDiff)}
								</td>
								{hasInvestments && <td></td>}
							</tr>
						</tfoot>
					</table>
				</div>

				{/* Attribution panel */}
				<div className="border-t lg:border-t-0 lg:border-l p-4 space-y-2 text-sm">
					<p className="font-semibold text-muted-foreground mb-3">Change explained by</p>
					<AttributionRow label="Incoming" value={block.attribution.incoming} fmt={fmt} onClick={() => onOpenBucket("incoming")} />
					<AttributionRow label="Expense" value={block.attribution.expense} fmt={fmt} onClick={() => onOpenBucket("expense")} />
					<AttributionRow label="COGS" value={block.attribution.cogs} fmt={fmt} onClick={() => onOpenBucket("cogs")} />
					{block.attribution.investmentFlows.map((f) => (
						<div key={f.accountId} className="flex items-center justify-between">
							<span className="text-blue-700 dark:text-blue-400">
								{f.net >= 0 ? `From ${f.accountName}` : `To ${f.accountName}`}
							</span>
							<span className="tabular-nums text-blue-700 dark:text-blue-400">{fmt(Math.abs(f.net))}</span>
						</div>
					))}
					<div className="flex items-center justify-between">
						<button
							type="button"
							onClick={() => onOpenBucket("transfers")}
							className={`underline decoration-dotted underline-offset-2 cursor-pointer text-left ${
								transfersClean ? "text-muted-foreground" : "text-yellow-700 font-medium"
							}`}
							title="Click for the month's transfer legs and pairing">
							Transfers (net){transfersClean ? "" : " ⚠"}
						</button>
						<span className={`tabular-nums ${transfersClean ? "text-muted-foreground" : "text-yellow-700 font-medium"}`}>
							{fmt(block.attribution.transfersNet)}
						</span>
					</div>
					{Math.abs(block.attribution.zerodhaNet) >= 0.005 && (
						<div className="flex items-center justify-between">
							<button
								type="button"
								onClick={() => onOpenBucket("zerodha")}
								className="underline decoration-dotted underline-offset-2 cursor-pointer text-left text-blue-700 dark:text-blue-400"
								title="Broker moves to/from Zerodha — single-sided by design, need not net to zero">
								Zerodha Transfers
							</button>
							<span className="tabular-nums text-blue-700 dark:text-blue-400">{fmt(block.attribution.zerodhaNet)}</span>
						</div>
					)}
					{showStocks && <AttributionRow label="Stocks P&L" value={block.attribution.stocksPL} fmt={fmt} />}
					<div className="flex items-center justify-between">
						<span className={block.match ? "text-muted-foreground" : "text-yellow-700 font-medium"}>Error</span>
						<span className={`tabular-nums ${block.match ? "text-muted-foreground" : "text-yellow-700 font-medium"}`}>
							{fmt(block.attribution.error)}
						</span>
					</div>
					{block.uncategorized.count > 0 && (
						<p className="text-xs text-muted-foreground">
							= {block.uncategorized.count} uncategorized transaction{block.uncategorized.count !== 1 ? "s" : ""} totalling{" "}
							{formatMoney(block.uncategorized.total)}
						</p>
					)}
					<div className="flex items-center justify-between border-t pt-2 font-semibold">
						<span>Total</span>
						<span className="tabular-nums">{fmt(block.totalDiff)}</span>
					</div>
					<p className="text-xs text-muted-foreground pt-1">MATCH when |Error| ≤ {formatMoney(MATCH_TOLERANCE)}</p>
				</div>
			</div>
		</div>
	);
}

function AttributionRow({
	label,
	value,
	fmt,
	onClick,
}: {
	label: string;
	value: number;
	fmt: (n: number) => string;
	onClick?: () => void;
}) {
	return (
		<div className="flex items-center justify-between">
			{onClick ? (
				<button
					type="button"
					onClick={onClick}
					className="underline decoration-dotted underline-offset-2 cursor-pointer text-left"
					title="Click for the transactions behind this figure">
					{label}
				</button>
			) : (
				<span>{label}</span>
			)}
			<span className={`tabular-nums ${value > 0 ? "text-green-600" : value < 0 ? "text-red-600" : "text-muted-foreground"}`}>
				{fmt(value)}
			</span>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Transfers detail popup
// ---------------------------------------------------------------------------

function dayDiff(a: string, b: string): number {
	return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / 86400000;
}

/**
 * Pair transfer legs in two passes: first cross-account legs whose natural
 * amounts cancel (±0.005) within ±2 days (real own-account transfers), then any
 * remaining same-account opposite legs within ±3 days (e.g. an EMI purchase and
 * its conversion-credit reversal — a wash that lives on one card).
 */
function pairTransfers(txns: ReconTransaction[]): { paired: [ReconTransaction, ReconTransaction][]; unpaired: ReconTransaction[] } {
	const used = new Set<string>();
	const paired: [ReconTransaction, ReconTransaction][] = [];
	const pass = (sameAccount: boolean, window: number) => {
		for (let i = 0; i < txns.length; i++) {
			const a = txns[i]!;
			if (used.has(a.id)) continue;
			for (let j = i + 1; j < txns.length; j++) {
				const b = txns[j]!;
				if (used.has(b.id)) continue;
				if ((a.account_id === b.account_id) !== sameAccount) continue;
				if (Math.abs(getNaturalAmount(a) + getNaturalAmount(b)) < 0.005 && dayDiff(a.date, b.date) <= window) {
					used.add(a.id);
					used.add(b.id);
					paired.push([a, b]);
					break;
				}
			}
		}
	};
	pass(false, 2); // real cross-account transfers first
	pass(true, 3); // then same-account washes (EMI purchase + reversal)
	return { paired, unpaired: txns.filter((t) => !used.has(t.id)) };
}

/** Flat transaction list for non-pairing buckets (Incoming / Expense / COGS / Zerodha). */
function TxnList({ txns, formatMoney }: { txns: ReconTransaction[]; formatMoney: (n: number) => string }) {
	return (
		<div className="space-y-2">
			{txns.map((t) => (
				<div key={t.id} className="border rounded-md p-3 text-sm">
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0">
							<p className="font-medium truncate">{t.description || "(no description)"}</p>
							<p className="text-xs text-muted-foreground">
								{formatDate(t.date)} • {t.accounts?.name} • {t.categories?.name}
							</p>
						</div>
						<p className={`font-semibold tabular-nums shrink-0 ${getNaturalAmount(t) < 0 ? "text-red-600" : "text-green-600"}`}>
							{formatMoney(getNaturalAmount(t))}
						</p>
					</div>
				</div>
			))}
		</div>
	);
}

function BucketPopup({
	bucket,
	monthLabel,
	txns,
	investmentAccounts,
	formatMoney,
	mirroringId,
	onMirror,
	onClose,
}: {
	bucket: BucketKey;
	monthLabel: string;
	txns: ReconTransaction[];
	investmentAccounts: ReconAccount[];
	formatMoney: (n: number) => string;
	mirroringId: string | null;
	onMirror: (t: ReconTransaction, target: ReconAccount) => void;
	onClose: () => void;
}) {
	const label = BUCKET_META[bucket].label;
	const isTransfers = bucket === "transfers";
	const total = txns.reduce((s, t) => s + getNaturalAmount(t), 0);
	const { paired, unpaired } = useMemo(
		() => (isTransfers ? pairTransfers(txns) : { paired: [], unpaired: [] }),
		[isTransfers, txns],
	);

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
			<div
				className="bg-background border rounded-lg shadow-lg max-w-2xl w-full max-h-[80vh] overflow-y-auto p-6 space-y-4"
				onClick={(e) => e.stopPropagation()}>
				<div className="flex items-center justify-between">
					<h3 className="text-lg font-semibold">{label} — {monthLabel}</h3>
					<Button variant="outline" size="sm" onClick={onClose}>
						Close
					</Button>
				</div>

				<p className="text-sm">
					<span className="text-muted-foreground">{isTransfers ? "Net: " : "Total: "}</span>
					<span
						className={`font-bold ${
							isTransfers
								? Math.abs(total) < 1
									? "text-green-600"
									: "text-yellow-700"
								: total < 0
									? "text-red-600"
									: "text-green-600"
						}`}>
						{formatMoney(total)}
					</span>
					{isTransfers && (
						<span className="text-muted-foreground">
							{" "}
							— transfers between your own accounts should net to 0. A non-zero net means a leg is missing (not imported)
							or something is miscategorized as a transfer.
						</span>
					)}
					{bucket === "zerodha" && (
						<span className="text-muted-foreground">
							{" "}
							— moves to/from your Zerodha broker (not tracked here). Each leg is single-sided by design, so this need not
							net to zero.
						</span>
					)}
					<span className="text-muted-foreground">
						{" "}
						· {txns.length} transaction{txns.length !== 1 ? "s" : ""}
					</span>
				</p>

				{txns.length === 0 && <p className="text-sm text-muted-foreground py-4">No transactions this month.</p>}

				{!isTransfers && txns.length > 0 && <TxnList txns={txns} formatMoney={formatMoney} />}

				{isTransfers && unpaired.length > 0 && (
					<div className="space-y-2">
						<h4 className="font-semibold text-sm text-yellow-700">Unpaired legs ({unpaired.length})</h4>
						{unpaired.map((t) => (
							<div key={t.id} className="border border-yellow-300 bg-yellow-50 dark:bg-yellow-950/20 rounded-md p-3 text-sm">
								<div className="flex items-center justify-between gap-2">
									<div className="min-w-0">
										<p className="font-medium truncate">{t.description || "(no description)"}</p>
										<p className="text-xs text-muted-foreground">
											{formatDate(t.date)} • {t.accounts?.name} • {t.categories?.name}
										</p>
									</div>
									<p className="font-semibold tabular-nums shrink-0">{formatMoney(getNaturalAmount(t))}</p>
								</div>
								{investmentAccounts.filter((a) => a.id !== t.account_id).length > 0 && (
									<div className="mt-2 flex flex-wrap gap-2">
										{investmentAccounts
											.filter((a) => a.id !== t.account_id)
											.map((a) => (
												<Button
													key={a.id}
													variant="outline"
													size="sm"
													disabled={mirroringId !== null}
													onClick={() => onMirror(t, a)}>
													{mirroringId === t.id ? "Creating…" : `Create matching leg in ${a.name}`}
												</Button>
											))}
									</div>
								)}
							</div>
						))}
					</div>
				)}

				{paired.length > 0 && (
					<div className="space-y-2">
						<h4 className="font-semibold text-sm text-muted-foreground">Paired ({paired.length})</h4>
						{paired.map(([a, b]) => {
							const from = getNaturalAmount(a) < 0 ? a : b;
							const to = from === a ? b : a;
							return (
								<div key={a.id} className="border rounded-md p-3 text-sm text-muted-foreground">
									<div className="flex items-center justify-between gap-2">
										<span className="truncate">
											{from.accounts?.name} → {to.accounts?.name}
											{": "}
											{from.description || to.description || "transfer"}
										</span>
										<span className="tabular-nums shrink-0">{formatMoney(Math.abs(getNaturalAmount(a)))}</span>
									</div>
									<p className="text-xs">{formatDate(a.date)}</p>
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
}
