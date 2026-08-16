/**
 * Pure computation for the Reports page's Monthly Recon and Expense Matrix tabs.
 *
 * Mirrors the user's manual Accounting.xlsx workflow: for each month, every
 * account's Start/End balance and the net-worth change attributed to buckets
 * (Incoming, Expense, COGS, Transfers-net, Stocks P&L) with the residual as
 * Error — plus a MATCH verdict within tolerance.
 *
 * Sign conventions (see src/lib/amounts.ts): balances chain stored amounts
 * (`opening_balance + SUM(stored)`), attribution uses natural amounts. Net worth
 * = assets − liabilities, so its month change equals the natural-amount sum of
 * the month's transactions plus any investment valuation movement (Stocks P&L).
 * Consequently Error is exactly the uncategorized transactions' total — the UI
 * leans on that to explain a broken MATCH.
 */

import { getNaturalAmount } from "./amounts";

export const MATCH_TOLERANCE = 100;

export interface ReconAccount {
	id: string;
	name: string;
	type: "ASSET" | "LIABILITY";
	opening_balance: number | string;
	/** Balance entered monthly (brokerage); statement values are valuations, not recon checks. */
	is_investment?: boolean;
}

export interface ReconTransaction {
	id: string;
	account_id: string;
	date: string; // YYYY-MM-DD
	amount: number | string; // stored sign
	description?: string;
	accounts?: { id?: string; name?: string; type: string | null } | null;
	categories?: { id?: string; name: string; type: string } | null;
}

/** A user-asserted balance for an account at a date (from the reconciliations table). */
export interface StatementEntry {
	account_id: string;
	as_of: string; // YYYY-MM-DD
	statement_balance: number | string;
}

export interface MonthAccountRow {
	accountId: string;
	accountName: string;
	accountType: "ASSET" | "LIABILITY";
	isInvestment: boolean;
	/** Effective balance at month start (investment valuations carried forward). */
	startBalance: number;
	/** Effective balance at month end (statement valuation overrides for investments). */
	endBalance: number;
	/** Pure transaction-derived balance at month end — what the bank statement is checked against. */
	computedEndBalance: number;
	diff: number; // endBalance - startBalance
	statementBalance: number | null;
	/** statement − computed. Null when no statement or for investments (valuation, not a check). */
	reconDelta: number | null;
	reconOk: boolean | null;
}

export interface MonthBlock {
	month: string; // YYYY-MM
	monthEnd: string; // YYYY-MM-DD
	rows: MonthAccountRow[];
	/** Net worth (assets − liabilities) at month start/end, effective balances. */
	totalStart: number;
	totalEnd: number;
	totalDiff: number;
	attribution: {
		incoming: number;
		expense: number;
		cogs: number;
		transfersNet: number;
		/**
		 * Net flow of the "Zerodha Transfer" category — money moved to/from the
		 * off-book broker. Split out of transfersNet because it is single-sided by
		 * design and will NOT net to zero, unlike own-account transfers.
		 */
		zerodhaNet: number;
		stocksPL: number;
		/**
		 * Net TRANSFER flow per investment account (positive = money pulled OUT of
		 * the investment into other accounts, e.g. stock sales funding the month).
		 * Informational: these legs are already inside transfersNet, which still
		 * nets to ~0 when both legs are recorded.
		 */
		investmentFlows: { accountId: string; accountName: string; net: number }[];
		/** Residual = totalDiff − sum(buckets). Equals the uncategorized total. */
		error: number;
	};
	match: boolean;
	uncategorized: { count: number; total: number };
	hasActivity: boolean;
}

function toNum(v: number | string): number {
	return typeof v === "string" ? parseFloat(v) : v;
}

function round2(n: number): number {
	// Guard against float dust; Math.round handles the -0 case acceptably.
	return Math.round(n * 100) / 100;
}

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

export function lastDayOfMonthISO(year: number, month: number): string {
	const last = new Date(year, month, 0).getDate();
	return `${year}-${pad2(month)}-${pad2(last)}`;
}

export function buildMonthlyRecon(params: {
	year: number;
	accounts: ReconAccount[];
	transactions: ReconTransaction[];
	statements?: StatementEntry[];
	tolerance?: number;
}): MonthBlock[] {
	const { year, accounts, transactions } = params;
	const statements = params.statements ?? [];
	const tolerance = params.tolerance ?? MATCH_TOLERANCE;
	const yearStr = String(year);
	const prevYearEnd = `${year - 1}-12-31`;

	// --- Index transactions: pre-year sums and per-month sums per account -----
	const preYearSum = new Map<string, number>();
	const monthSum = new Map<string, number[]>(); // accountId -> 12 stored-amount sums
	const monthTxns: ReconTransaction[][] = Array.from({ length: 12 }, () => []);

	for (const t of transactions) {
		const date = t.date ?? "";
		if (!/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
		const ty = date.slice(0, 4);
		if (ty > yearStr) continue;
		const amt = toNum(t.amount);
		if (!Number.isFinite(amt)) continue;
		if (ty < yearStr) {
			preYearSum.set(t.account_id, (preYearSum.get(t.account_id) ?? 0) + amt);
			continue;
		}
		const mi = parseInt(date.slice(5, 7), 10) - 1;
		if (mi < 0 || mi > 11) continue;
		let sums = monthSum.get(t.account_id);
		if (!sums) {
			sums = new Array(12).fill(0);
			monthSum.set(t.account_id, sums);
		}
		sums[mi] += amt;
		monthTxns[mi]!.push(t);
	}

	// --- Index statement entries by account + as_of ---------------------------
	const stmtByKey = new Map<string, number>();
	for (const s of statements) {
		const bal = toNum(s.statement_balance);
		if (Number.isFinite(bal)) stmtByKey.set(`${s.account_id}|${s.as_of}`, bal);
	}

	// --- Seed per-account running balances at the start of the year ----------
	// computedStart: pure opening + all stored txns before Jan 1.
	// effStart: same, except investments resume from their latest pre-year
	// valuation plus any contributions after that valuation date.
	const computedStart = new Map<string, number>();
	const effStart = new Map<string, number>();
	for (const a of accounts) {
		const base = toNum(a.opening_balance) + (preYearSum.get(a.id) ?? 0);
		computedStart.set(a.id, base);
		let eff = base;
		if (a.is_investment) {
			let latest: StatementEntry | null = null;
			for (const s of statements) {
				if (s.account_id !== a.id || s.as_of > prevYearEnd) continue;
				if (!latest || s.as_of > latest.as_of) latest = s;
			}
			if (latest) {
				let after = 0;
				for (const t of transactions) {
					if (t.account_id !== a.id) continue;
					if (t.date > latest.as_of && t.date <= prevYearEnd) after += toNum(t.amount);
				}
				eff = toNum(latest.statement_balance) + after;
			}
		}
		effStart.set(a.id, eff);
	}

	// --- Walk the 12 months ---------------------------------------------------
	const blocks: MonthBlock[] = [];
	for (let mi = 0; mi < 12; mi++) {
		const monthEnd = lastDayOfMonthISO(year, mi + 1);
		const rows: MonthAccountRow[] = [];
		let totalStart = 0;
		let totalEnd = 0;
		let stocksPL = 0;
		let hasStatement = false;

		for (const a of accounts) {
			const sign = a.type === "LIABILITY" ? -1 : 1;
			const txnDelta = monthSum.get(a.id)?.[mi] ?? 0;
			const cStart = computedStart.get(a.id)!;
			const eStart = effStart.get(a.id)!;
			const computedEnd = cStart + txnDelta;
			const stmtBal = stmtByKey.get(`${a.id}|${monthEnd}`);
			if (stmtBal !== undefined) hasStatement = true;

			let endEff: number;
			const statementBalance: number | null = stmtBal ?? null;
			let reconDelta: number | null = null;
			let reconOk: boolean | null = null;
			if (a.is_investment) {
				const carried = eStart + txnDelta;
				endEff = stmtBal !== undefined ? stmtBal : carried;
				stocksPL += endEff - carried;
			} else {
				endEff = computedEnd;
				if (stmtBal !== undefined) {
					reconDelta = round2(stmtBal - computedEnd);
					reconOk = Math.abs(reconDelta) <= tolerance;
				}
			}

			rows.push({
				accountId: a.id,
				accountName: a.name,
				accountType: a.type,
				isInvestment: !!a.is_investment,
				startBalance: round2(eStart),
				endBalance: round2(endEff),
				computedEndBalance: round2(computedEnd),
				diff: round2(endEff - eStart),
				statementBalance,
				reconDelta,
				reconOk,
			});

			totalStart += sign * eStart;
			totalEnd += sign * endEff;
			computedStart.set(a.id, computedEnd);
			effStart.set(a.id, endEff);
		}

		// Attribution: natural amounts of the month's transactions by category type.
		let incoming = 0;
		let expense = 0;
		let cogs = 0;
		let transfersNet = 0;
		let zerodhaNet = 0;
		let uncatCount = 0;
		let uncatTotal = 0;
		const investmentTransferByAccount = new Map<string, number>();
		for (const t of monthTxns[mi]!) {
			const natural = getNaturalAmount(t);
			switch (t.categories?.type) {
				case "INCOME":
					incoming += natural;
					break;
				case "EXPENSE":
					expense += natural;
					break;
				case "COGS":
					cogs += natural;
					break;
				case "TRANSFER":
					// Off-book broker moves are shown on their own line, not in transfersNet.
					if (t.categories?.name === "Zerodha Transfer") {
						zerodhaNet += natural;
					} else {
						transfersNet += natural;
						investmentTransferByAccount.set(
							t.account_id,
							(investmentTransferByAccount.get(t.account_id) ?? 0) + natural,
						);
					}
					break;
				default:
					uncatCount += 1;
					uncatTotal += natural;
			}
		}

		// Per-investment-account transfer flow: money leaving the investment
		// (a stock sale funding the month) is natural-negative on that account,
		// so negate to present "From Zerodha" as a positive draw.
		const investmentFlows = accounts
			.filter((a) => a.is_investment)
			.map((a) => ({
				accountId: a.id,
				accountName: a.name,
				net: round2(-(investmentTransferByAccount.get(a.id) ?? 0)),
			}))
			.filter((f) => Math.abs(f.net) >= 0.005);

		const totalDiff = totalEnd - totalStart;
		const error = totalDiff - (incoming + expense + cogs + transfersNet + zerodhaNet + stocksPL);

		blocks.push({
			month: `${year}-${pad2(mi + 1)}`,
			monthEnd,
			rows,
			totalStart: round2(totalStart),
			totalEnd: round2(totalEnd),
			totalDiff: round2(totalDiff),
			attribution: {
				incoming: round2(incoming),
				expense: round2(expense),
				cogs: round2(cogs),
				transfersNet: round2(transfersNet),
				zerodhaNet: round2(zerodhaNet),
				stocksPL: round2(stocksPL),
				investmentFlows,
				error: round2(error),
			},
			match: Math.abs(error) <= tolerance,
			uncategorized: { count: uncatCount, total: round2(uncatTotal) },
			hasActivity: monthTxns[mi]!.length > 0 || hasStatement,
		});
	}

	return blocks;
}

// ---------------------------------------------------------------------------
// Expense matrix (Excel "Expense Summary" tab)
// ---------------------------------------------------------------------------

export interface ExpenseMatrix {
	/** EXPENSE category names, ordered by yearly total descending. */
	categories: string[];
	/** One row per month of the year; values align with `categories`. */
	months: { month: string; values: number[]; total: number }[];
	totals: number[];
	grandTotal: number;
	/** Yearly grand total / months with non-zero expense totals. */
	average: number;
	/** Category share of grand total (0..1); zeros when the grand total is 0. */
	percents: number[];
}

export function buildExpenseMatrix(params: {
	year: number;
	transactions: ReconTransaction[];
}): ExpenseMatrix {
	const { year, transactions } = params;
	const yearStr = String(year);

	// category name -> per-month cost (outflow positive, refunds reduce)
	const byCategory = new Map<string, number[]>();
	for (const t of transactions) {
		if (t.categories?.type !== "EXPENSE") continue;
		const date = t.date ?? "";
		if (date.slice(0, 4) !== yearStr) continue;
		const mi = parseInt(date.slice(5, 7), 10) - 1;
		if (mi < 0 || mi > 11) continue;
		const cost = -getNaturalAmount(t);
		let values = byCategory.get(t.categories.name);
		if (!values) {
			values = new Array(12).fill(0);
			byCategory.set(t.categories.name, values);
		}
		values[mi] += cost;
	}

	const categories = [...byCategory.keys()].sort((a, b) => {
		const totalA = byCategory.get(a)!.reduce((s, v) => s + v, 0);
		const totalB = byCategory.get(b)!.reduce((s, v) => s + v, 0);
		return totalB - totalA;
	});

	const totals = categories.map((c) => round2(byCategory.get(c)!.reduce((s, v) => s + v, 0)));
	const grandTotal = round2(totals.reduce((s, v) => s + v, 0));

	const months = Array.from({ length: 12 }, (_, mi) => {
		const values = categories.map((c) => round2(byCategory.get(c)![mi]!));
		return {
			month: `${year}-${pad2(mi + 1)}`,
			values,
			total: round2(values.reduce((s, v) => s + v, 0)),
		};
	});
	const monthsWithData = months.filter((row) => row.total !== 0).length;

	return {
		categories,
		months,
		totals,
		grandTotal,
		average: monthsWithData > 0 ? round2(grandTotal / monthsWithData) : 0,
		percents: totals.map((t) => (grandTotal !== 0 ? t / grandTotal : 0)),
	};
}
