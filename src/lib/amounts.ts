/**
 * Sign convention helpers — single source of truth.
 *
 * Storage quirk: LIABILITY (credit card) transactions are stored with INVERTED
 * sign in the DB. A ₹100 purchase arrives from the CSV as -100 (debit), import
 * flips it, DB row is +100. This makes balance-sheet math work as
 * `opening_balance + SUM(amount)` uniformly across account types.
 *
 * Do NOT migrate historical data to natural-sign storage — every consumer must
 * route through getNaturalAmount() for display, categorization, P&L, and any
 * user-facing signal. getStoredAmount() is for balance-sheet math only.
 */

export type AmountInput = {
	amount: number | string;
	account?: { type: string | null | undefined } | null;
	accounts?: { type: string | null | undefined } | null;
};

function toNumber(v: number | string): number {
	return typeof v === "string" ? parseFloat(v) : v;
}

function accountType(t: AmountInput): string | null {
	return t.account?.type ?? t.accounts?.type ?? null;
}

/**
 * Returns the amount in natural cash-flow sign: negative = outflow/expense,
 * positive = inflow/income, regardless of account type. Use this for UI,
 * AI categorization, P&L, and any user-facing number.
 */
export function getNaturalAmount(t: AmountInput): number {
	const raw = toNumber(t.amount);
	return accountType(t) === "LIABILITY" ? -raw : raw;
}

/**
 * Returns the raw stored amount. Only use for balance-sheet math where the
 * inversion is load-bearing (opening_balance + SUM(stored) yields the
 * "amount owed" balance for liabilities).
 */
export function getStoredAmount(t: AmountInput): number {
	return toNumber(t.amount);
}
