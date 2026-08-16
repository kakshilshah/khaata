import { describe, it, expect } from "vitest";
import {
	lastDayOfMonthISO,
	buildMonthlyRecon,
	buildExpenseMatrix,
	MATCH_TOLERANCE,
} from "./reports-core";
import type { ReconAccount, ReconTransaction, StatementEntry } from "./reports-core";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function asset(id: string, name: string, opening = 0, extra: Partial<ReconAccount> = {}): ReconAccount {
	return { id, name, type: "ASSET", opening_balance: opening, ...extra };
}

function liability(id: string, name: string, opening = 0): ReconAccount {
	return { id, name, type: "LIABILITY", opening_balance: opening };
}

let txnSeq = 0;
function txn(
	accountId: string,
	accountType: "ASSET" | "LIABILITY",
	date: string,
	amount: number | string,
	categoryType?: string,
	categoryName?: string,
): ReconTransaction {
	return {
		id: `t${++txnSeq}`,
		account_id: accountId,
		date,
		amount,
		accounts: { id: accountId, type: accountType },
		categories: categoryType ? { name: categoryName ?? categoryType, type: categoryType } : null,
	};
}

function stmt(accountId: string, asOf: string, balance: number): StatementEntry {
	return { account_id: accountId, as_of: asOf, statement_balance: balance };
}

// ---------------------------------------------------------------------------
// lastDayOfMonthISO
// ---------------------------------------------------------------------------

describe("lastDayOfMonthISO", () => {
	it("handles leap and non-leap February", () => {
		expect(lastDayOfMonthISO(2024, 2)).toBe("2024-02-29");
		expect(lastDayOfMonthISO(2026, 2)).toBe("2026-02-28");
	});

	it("handles 30/31-day months and December", () => {
		expect(lastDayOfMonthISO(2026, 4)).toBe("2026-04-30");
		expect(lastDayOfMonthISO(2026, 12)).toBe("2026-12-31");
	});
});

// ---------------------------------------------------------------------------
// buildMonthlyRecon — balances
// ---------------------------------------------------------------------------

describe("buildMonthlyRecon: balances", () => {
	it("returns 12 month blocks for the year", () => {
		const blocks = buildMonthlyRecon({ year: 2026, accounts: [asset("a", "Bank")], transactions: [] });
		expect(blocks).toHaveLength(12);
		expect(blocks[0]!.month).toBe("2026-01");
		expect(blocks[11]!.month).toBe("2026-12");
		expect(blocks[0]!.monthEnd).toBe("2026-01-31");
	});

	it("computes start/end/diff per account from opening balance + transactions", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [
			txn("a", "ASSET", "2026-01-10", 500, "INCOME"),
			txn("a", "ASSET", "2026-01-15", -200, "EXPENSE"),
		];
		const [jan, feb] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		const row = jan!.rows[0]!;
		expect(row.startBalance).toBeCloseTo(1000, 2);
		expect(row.endBalance).toBeCloseTo(1300, 2);
		expect(row.diff).toBeCloseTo(300, 2);
		// Feb carries forward with no activity
		expect(feb!.rows[0]!.startBalance).toBeCloseTo(1300, 2);
		expect(feb!.rows[0]!.endBalance).toBeCloseTo(1300, 2);
		expect(feb!.hasActivity).toBe(false);
		expect(jan!.hasActivity).toBe(true);
	});

	it("rolls transactions before the year into the January start balance", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [txn("a", "ASSET", "2025-12-31", 100, "INCOME")];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.rows[0]!.startBalance).toBeCloseTo(1100, 2);
	});

	it("ignores transactions after the year", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [txn("a", "ASSET", "2027-01-01", 999, "INCOME")];
		const [jan, , , , , , , , , , , dec] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.rows[0]!.startBalance).toBeCloseTo(1000, 2);
		expect(dec!.rows[0]!.endBalance).toBeCloseTo(1000, 2);
	});

	it("parses string amounts (Supabase numerics)", () => {
		const accounts = [asset("a", "Bank", 0)];
		const transactions = [txn("a", "ASSET", "2026-01-10", "250.50", "INCOME")];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.rows[0]!.endBalance).toBeCloseTo(250.5, 2);
	});

	it("computes net worth totals as assets minus liabilities", () => {
		const accounts = [asset("a", "Bank", 1000), liability("c", "Card", 0)];
		// ₹100 card purchase: stored +100 on LIABILITY (owed grows), natural -100.
		const transactions = [txn("c", "LIABILITY", "2026-01-05", 100, "EXPENSE")];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.totalStart).toBeCloseTo(1000, 2); // 1000 - 0
		expect(jan!.totalEnd).toBeCloseTo(900, 2); // 1000 - 100
		expect(jan!.totalDiff).toBeCloseTo(-100, 2);
		// The liability row itself shows its own balance (amount owed) growing
		const cardRow = jan!.rows.find((r) => r.accountId === "c")!;
		expect(cardRow.endBalance).toBeCloseTo(100, 2);
	});
});

// ---------------------------------------------------------------------------
// buildMonthlyRecon — attribution and MATCH
// ---------------------------------------------------------------------------

describe("buildMonthlyRecon: attribution", () => {
	it("buckets categorized transactions by category type in natural sign", () => {
		const accounts = [asset("a", "Bank", 0), liability("c", "Card", 0)];
		const transactions = [
			txn("a", "ASSET", "2026-01-01", 50000, "INCOME"),
			txn("a", "ASSET", "2026-01-02", -8000, "EXPENSE"),
			txn("c", "LIABILITY", "2026-01-03", 2000, "EXPENSE"), // stored +2000, natural -2000
			txn("a", "ASSET", "2026-01-04", -3000, "COGS"),
		];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.incoming).toBeCloseTo(50000, 2);
		expect(jan!.attribution.expense).toBeCloseTo(-10000, 2);
		expect(jan!.attribution.cogs).toBeCloseTo(-3000, 2);
		expect(jan!.attribution.error).toBeCloseTo(0, 2);
		expect(jan!.match).toBe(true);
	});

	it("nets paired transfers to zero and keeps MATCH", () => {
		const accounts = [asset("a", "Bank A", 0), asset("b", "Bank B", 0)];
		const transactions = [
			txn("a", "ASSET", "2026-01-10", -5000, "TRANSFER"),
			txn("b", "ASSET", "2026-01-10", 5000, "TRANSFER"),
		];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.transfersNet).toBeCloseTo(0, 2);
		expect(jan!.attribution.error).toBeCloseTo(0, 2);
		expect(jan!.match).toBe(true);
	});

	it("shows one-legged transfers in transfersNet, not error", () => {
		const accounts = [asset("a", "Bank A", 10000)];
		const transactions = [txn("a", "ASSET", "2026-01-10", -5000, "TRANSFER")];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.transfersNet).toBeCloseTo(-5000, 2);
		expect(jan!.attribution.error).toBeCloseTo(0, 2);
		expect(jan!.match).toBe(true);
	});

	it("routes uncategorized transactions into error and breaks MATCH beyond tolerance", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [txn("a", "ASSET", "2026-01-10", -300)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.error).toBeCloseTo(-300, 2);
		expect(jan!.uncategorized.count).toBe(1);
		expect(jan!.uncategorized.total).toBeCloseTo(-300, 2);
		expect(jan!.match).toBe(false);
	});

	it("keeps MATCH when the residual is within tolerance", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [txn("a", "ASSET", "2026-01-10", -50)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.error).toBeCloseTo(-50, 2);
		expect(jan!.match).toBe(true);
		expect(MATCH_TOLERANCE).toBe(100);
	});
});

// ---------------------------------------------------------------------------
// buildMonthlyRecon — statement balances (bank recon + investment overrides)
// ---------------------------------------------------------------------------

describe("buildMonthlyRecon: statement balances", () => {
	it("marks a bank account reconciled when statement matches computed within tolerance", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const transactions = [txn("a", "ASSET", "2026-01-10", 500, "INCOME")];
		const statements = [stmt("a", "2026-01-31", 1450)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions, statements });
		const row = jan!.rows[0]!;
		expect(row.statementBalance).toBeCloseTo(1450, 2);
		expect(row.reconDelta).toBeCloseTo(-50, 2);
		expect(row.reconOk).toBe(true);
	});

	it("flags a bank account when statement is off beyond tolerance", () => {
		const accounts = [asset("a", "Bank", 1000)];
		const statements = [stmt("a", "2026-01-31", 2000)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions: [], statements });
		const row = jan!.rows[0]!;
		expect(row.reconDelta).toBeCloseTo(1000, 2);
		expect(row.reconOk).toBe(false);
	});

	it("treats an investment month-end value as the effective balance and attributes the delta to Stocks P&L", () => {
		const accounts = [
			asset("bank", "Bank", 100000),
			asset("z", "Zerodha", 0, { is_investment: true }),
		];
		const transactions = [
			txn("bank", "ASSET", "2026-01-05", -10000, "TRANSFER"),
			txn("z", "ASSET", "2026-01-05", 10000, "TRANSFER"),
		];
		const statements = [stmt("z", "2026-01-31", 12000)];
		const [jan, feb] = buildMonthlyRecon({ year: 2026, accounts, transactions, statements });
		const zRow = jan!.rows.find((r) => r.accountId === "z")!;
		expect(zRow.computedEndBalance).toBeCloseTo(10000, 2);
		expect(zRow.endBalance).toBeCloseTo(12000, 2);
		expect(jan!.attribution.stocksPL).toBeCloseTo(2000, 2);
		expect(jan!.attribution.error).toBeCloseTo(0, 2);
		expect(jan!.match).toBe(true);
		expect(jan!.totalDiff).toBeCloseTo(2000, 2); // net worth grew only by the P&L
		// Investment entries are valuations, not recon checks
		expect(zRow.reconOk).toBeNull();
		// Feb carries the override forward with no further P&L
		const zFeb = feb!.rows.find((r) => r.accountId === "z")!;
		expect(zFeb.startBalance).toBeCloseTo(12000, 2);
		expect(zFeb.endBalance).toBeCloseTo(12000, 2);
		expect(feb!.attribution.stocksPL).toBeCloseTo(0, 2);
	});

	it("reports money pulled out of an investment as a positive From-flow", () => {
		// Sell stocks: Zerodha leg -68000, bank leg +68000 (both TRANSFER)
		const accounts = [
			asset("bank", "Bank", 0),
			asset("z", "Zerodha", 100000, { is_investment: true }),
		];
		const transactions = [
			txn("z", "ASSET", "2026-01-10", -68000, "TRANSFER"),
			txn("bank", "ASSET", "2026-01-10", 68000, "TRANSFER"),
		];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.investmentFlows).toEqual([{ accountId: "z", accountName: "Zerodha", net: 68000 }]);
		expect(jan!.attribution.transfersNet).toBeCloseTo(0, 2);
		expect(jan!.match).toBe(true);
	});

	it("reports contributions into an investment as a negative To-flow", () => {
		const accounts = [
			asset("bank", "Bank", 100000),
			asset("z", "Zerodha", 0, { is_investment: true }),
		];
		const transactions = [
			txn("bank", "ASSET", "2026-01-05", -10000, "TRANSFER"),
			txn("z", "ASSET", "2026-01-05", 10000, "TRANSFER"),
		];
		const [jan, feb] = buildMonthlyRecon({ year: 2026, accounts, transactions });
		expect(jan!.attribution.investmentFlows).toEqual([{ accountId: "z", accountName: "Zerodha", net: -10000 }]);
		// Months with no investment transfer activity report no flows
		expect(feb!.attribution.investmentFlows).toEqual([]);
	});

	it("uses the latest pre-year valuation as an investment's starting point", () => {
		const accounts = [asset("z", "Zerodha", 0, { is_investment: true })];
		const statements = [stmt("z", "2025-12-31", 5000)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions: [], statements });
		expect(jan!.rows[0]!.startBalance).toBeCloseTo(5000, 2);
		expect(jan!.attribution.stocksPL).toBeCloseTo(0, 2);
	});

	it("computes negative Stocks P&L when the valuation drops", () => {
		const accounts = [asset("z", "Zerodha", 20000, { is_investment: true })];
		const statements = [stmt("z", "2026-01-31", 15000)];
		const [jan] = buildMonthlyRecon({ year: 2026, accounts, transactions: [], statements });
		expect(jan!.attribution.stocksPL).toBeCloseTo(-5000, 2);
		expect(jan!.match).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// buildExpenseMatrix
// ---------------------------------------------------------------------------

describe("buildExpenseMatrix", () => {
	it("builds a month x category cost matrix from EXPENSE transactions only", () => {
		const transactions = [
			txn("a", "ASSET", "2026-01-05", -2000, "EXPENSE", "Food"),
			txn("a", "ASSET", "2026-01-20", -3000, "EXPENSE", "Rent"),
			txn("a", "ASSET", "2026-02-05", -1000, "EXPENSE", "Food"),
			txn("a", "ASSET", "2026-01-08", 500, "EXPENSE", "Food"), // refund reduces cost
			txn("a", "ASSET", "2026-01-09", 99999, "INCOME", "Salary"), // excluded
			txn("a", "ASSET", "2026-01-09", -700, "COGS", "Materials"), // excluded
			txn("a", "ASSET", "2026-01-10", -50), // uncategorized: excluded
		];
		const m = buildExpenseMatrix({ year: 2026, transactions });
		expect(m.categories).toEqual(["Rent", "Food"]); // ordered by yearly total desc
		expect(m.months).toHaveLength(12);
		expect(m.months[0]!.month).toBe("2026-01");
		expect(m.months[0]!.values).toEqual([3000, 1500]); // Rent 3000, Food 2000-500
		expect(m.months[0]!.total).toBeCloseTo(4500, 2);
		expect(m.months[1]!.values).toEqual([0, 1000]);
		expect(m.months[2]!.total).toBe(0);
		expect(m.totals).toEqual([3000, 2500]);
		expect(m.grandTotal).toBeCloseTo(5500, 2);
		// January and February have expenses; empty months do not dilute the average.
		expect(m.average).toBeCloseTo(5500 / 2, 2);
		expect(m.percents[0]).toBeCloseTo(3000 / 5500, 4);
		expect(m.percents[1]).toBeCloseTo(2500 / 5500, 4);
	});

	it("handles liability-account expenses in natural sign", () => {
		// Card purchase stored +2000 on LIABILITY = ₹2000 cost
		const transactions = [txn("c", "LIABILITY", "2026-03-05", 2000, "EXPENSE", "Shopping")];
		const m = buildExpenseMatrix({ year: 2026, transactions });
		expect(m.months[2]!.values).toEqual([2000]);
		expect(m.grandTotal).toBeCloseTo(2000, 2);
	});

	it("ignores transactions outside the year and returns an empty shape when nothing matches", () => {
		const transactions = [txn("a", "ASSET", "2025-06-05", -2000, "EXPENSE", "Food")];
		const m = buildExpenseMatrix({ year: 2026, transactions });
		expect(m.categories).toEqual([]);
		expect(m.grandTotal).toBe(0);
		expect(m.average).toBe(0);
		expect(m.months.every((row) => row.total === 0)).toBe(true);
	});
});
