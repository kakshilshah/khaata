import { describe, it, expect } from "vitest";
import {
  parseAmount,
  parseDate,
  mapRowsToTransactions,
  computeHeaderSignature,
  detectMapping,
  previousDayISO,
  extractReconcileEntries,
  reconcilePerRow,
  reconcileChain,
  checkReconciliation,
  findDuplicates,
  DEFAULT_NET_TOLERANCE,
} from "./import-core";
import type { MappingConfig, ReconcileEntry } from "./import-core";

// Characterization tests: these lock in the EXACT behavior of the amount parser
// currently living in src/app/import/page.tsx (parseAmountValue), so the
// extraction is provably behavior-preserving on production data.
describe("parseAmount", () => {
  it("returns null for empty, whitespace, null, and undefined", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
  });

  it("parses a plain number", () => {
    expect(parseAmount("100")).toBe(100);
    expect(parseAmount("-45.5")).toBe(-45.5);
  });

  it("strips thousands commas", () => {
    expect(parseAmount("1,234.56")).toBe(1234.56);
    expect(parseAmount("12,34,567.00")).toBe(1234567); // Indian grouping
  });

  it("strips a $ currency symbol", () => {
    expect(parseAmount("$1,000")).toBe(1000);
  });

  it("treats parentheses as negative", () => {
    expect(parseAmount("(500)")).toBe(-500);
    expect(parseAmount("(1,234.56)")).toBe(-1234.56);
  });

  it("returns null for non-numeric junk", () => {
    expect(parseAmount("abc")).toBeNull();
  });

  it("preserves the current limitation: a bare rupee symbol is NOT stripped and fails to parse", () => {
    // Documents present behavior (only $ and , are stripped). Flagged for a
    // possible later hardening pass — NOT changed here, to preserve behavior.
    expect(parseAmount("₹500")).toBeNull();
  });
});

// Characterization tests for the date parser. parseDate returns a normalized
// ISO `YYYY-MM-DD` string (what the current code stores) or null (skip the row).
describe("parseDate", () => {
  it("parses ISO YYYY-MM-DD", () => {
    expect(parseDate("2026-01-15")).toBe("2026-01-15");
  });

  it("parses DD/MM/YYYY when the first part is unambiguously a day (>12)", () => {
    expect(parseDate("15/01/2026")).toBe("2026-01-15");
    expect(parseDate("15-01-2026")).toBe("2026-01-15"); // dash separators too
  });

  it("parses MM/DD/YYYY when the second part is unambiguously a day (>12)", () => {
    expect(parseDate("01/15/2026")).toBe("2026-01-15");
  });

  it("prefers DD/MM over MM/DD for ambiguous dates (Indian-format bias)", () => {
    // 05/06/2026 -> 5 June, NOT 6 May. This is load-bearing for Indian banks.
    expect(parseDate("05/06/2026")).toBe("2026-06-05");
  });

  it("expands 2-digit years: <=50 -> 2000s, >50 -> 1900s", () => {
    expect(parseDate("15/01/26")).toBe("2026-01-15");
    expect(parseDate("15/01/75")).toBe("1975-01-15");
  });

  it("parses textual months like 01-Jan-2026 and 1-Jan-26 and '15 Mar 2026'", () => {
    expect(parseDate("01-Jan-2026")).toBe("2026-01-01");
    expect(parseDate("1-Jan-26")).toBe("2026-01-01");
    expect(parseDate("15 Mar 2026")).toBe("2026-03-15");
  });

  it("returns null for unparseable input", () => {
    expect(parseDate("not a date")).toBeNull();
    expect(parseDate("")).toBeNull();
  });
});

// Characterization tests for the full row -> transaction mapping, ported from
// the handlePreview loop in src/app/import/page.tsx.
describe("mapRowsToTransactions", () => {
  const baseMapping: MappingConfig = {
    date: "Date",
    description: "Narration",
    amount: "Amount",
    deposit: "Deposit",
    withdrawal: "Withdrawal",
    typeField: "DrCr",
    balance: null,
  };

  it("single mode, ASSET account: passes signed amounts through unchanged", () => {
    const rows = [
      { Date: "15/01/2026", Narration: "Salary", Amount: "50000" },
      { Date: "16/01/2026", Narration: "Rent", Amount: "-20000" },
    ];
    const { transactions } = mapRowsToTransactions(rows, { ...baseMapping }, "single", "ASSET");
    expect(transactions).toEqual([
      { date: "2026-01-15", description: "Salary", amount: 50000 },
      { date: "2026-01-16", description: "Rent", amount: -20000 },
    ]);
  });

  it("single mode, LIABILITY account: inverts the sign (stored convention)", () => {
    const rows = [{ Date: "15/01/2026", Narration: "Card purchase", Amount: "-1500" }];
    const { transactions } = mapRowsToTransactions(rows, { ...baseMapping }, "single", "LIABILITY");
    // -1500 outflow becomes +1500 stored for a liability
    expect(transactions).toEqual([{ date: "2026-01-15", description: "Card purchase", amount: 1500 }]);
  });

  it("split mode: deposit positive, withdrawal negative, both empty skips the row", () => {
    const rows = [
      { Date: "15/01/2026", Narration: "Credit", Deposit: "1000", Withdrawal: "" },
      { Date: "16/01/2026", Narration: "Debit", Deposit: "", Withdrawal: "400" },
      { Date: "17/01/2026", Narration: "Blank", Deposit: "", Withdrawal: "" },
    ];
    const { transactions, skipped } = mapRowsToTransactions(rows, { ...baseMapping }, "split", "ASSET");
    expect(transactions).toEqual([
      { date: "2026-01-15", description: "Credit", amount: 1000 },
      { date: "2026-01-16", description: "Debit", amount: -400 },
    ]);
    expect(skipped).toBe(1);
  });

  it("drcr mode: Cr -> positive, Dr -> negative, empty/unknown -> debit (negative), dots tolerated", () => {
    const rows = [
      { Date: "15/01/2026", Narration: "In", Amount: "1000", DrCr: "Cr" },
      { Date: "16/01/2026", Narration: "Out", Amount: "400", DrCr: "Dr." },
      { Date: "17/01/2026", Narration: "NoType", Amount: "50", DrCr: "" },
      { Date: "18/01/2026", Narration: "Weird", Amount: "60", DrCr: "XYZ" },
    ];
    const { transactions } = mapRowsToTransactions(rows, { ...baseMapping }, "drcr", "ASSET");
    expect(transactions).toEqual([
      { date: "2026-01-15", description: "In", amount: 1000 },
      { date: "2026-01-16", description: "Out", amount: -400 },
      { date: "2026-01-17", description: "NoType", amount: -50 },
      { date: "2026-01-18", description: "Weird", amount: -60 },
    ]);
  });

  it("skips rows missing date or description, and rows with an unparseable date, and trims description", () => {
    const rows = [
      { Date: "", Narration: "No date", Amount: "10" },
      { Date: "15/01/2026", Narration: "", Amount: "10" },
      { Date: "garbage", Narration: "Bad date", Amount: "10" },
      { Date: "15/01/2026", Narration: "  Spaced  ", Amount: "10" },
    ];
    const { transactions, skipped } = mapRowsToTransactions(rows, { ...baseMapping }, "single", "ASSET");
    expect(transactions).toEqual([{ date: "2026-01-15", description: "Spaced", amount: 10 }]);
    expect(skipped).toBe(3);
  });
});

// A stable fingerprint of a CSV's columns, used to recall the saved mapping for
// a given bank format regardless of column order or header casing.
describe("computeHeaderSignature", () => {
  it("is independent of column order", () => {
    const a = computeHeaderSignature(["Date", "Narration", "Amount", "Balance"]);
    const b = computeHeaderSignature(["Balance", "Amount", "Date", "Narration"]);
    expect(a).toBe(b);
  });

  it("normalizes case and surrounding whitespace", () => {
    const a = computeHeaderSignature(["Date", "Amount"]);
    const b = computeHeaderSignature([" DATE ", "amount"]);
    expect(a).toBe(b);
  });

  it("ignores empty / whitespace-only columns", () => {
    const a = computeHeaderSignature(["Date", "Amount"]);
    const b = computeHeaderSignature(["Date", "", "  ", "Amount"]);
    expect(a).toBe(b);
  });

  it("differs when the actual set of columns differs", () => {
    const a = computeHeaderSignature(["Date", "Amount"]);
    const b = computeHeaderSignature(["Date", "Amount", "Balance"]);
    expect(a).not.toBe(b);
  });

  it("returns an empty string when there are no usable headers", () => {
    expect(computeHeaderSignature(["", "   "])).toBe("");
    expect(computeHeaderSignature([])).toBe("");
  });
});

// Header-based auto-detection: fills the mapping from recognizable column names
// so first-time imports pre-fill. Cases are the real layouts of the user's banks.
describe("detectMapping", () => {
  it("detects IDFC savings (Transaction Date / Particulars / Debit / Credit / Balance)", () => {
    const { mapping, amountMode } = detectMapping([
      "Transaction Date",
      "Value Date",
      "Particulars",
      "Cheque No.",
      "Debit",
      "Credit",
      "Balance",
    ]);
    expect(amountMode).toBe("split");
    expect(mapping.date).toBe("Transaction Date"); // not "Value Date"
    expect(mapping.description).toBe("Particulars");
    expect(mapping.withdrawal).toBe("Debit");
    expect(mapping.deposit).toBe("Credit");
    expect(mapping.balance).toBe("Balance");
  });

  it("detects HDFC (Date / Narration / Withdrawal Amt. / Deposit Amt. / Closing Balance)", () => {
    const { mapping, amountMode } = detectMapping([
      "Date",
      "Narration",
      "Chq./Ref.No.",
      "Value Dt",
      "Withdrawal Amt.",
      "Deposit Amt.",
      "Closing Balance",
    ]);
    expect(amountMode).toBe("split");
    expect(mapping.date).toBe("Date"); // "Date", not "Value Dt"
    expect(mapping.description).toBe("Narration");
    expect(mapping.withdrawal).toBe("Withdrawal Amt.");
    expect(mapping.deposit).toBe("Deposit Amt.");
    expect(mapping.balance).toBe("Closing Balance");
  });

  it("detects ICICI savings (Transaction Remarks / Withdrawal Amount(INR) / Balance(INR))", () => {
    const { mapping, amountMode } = detectMapping([
      "S No.",
      "Value Date",
      "Transaction Date",
      "Cheque Number",
      "Transaction Remarks",
      "Withdrawal Amount(INR)",
      "Deposit Amount(INR)",
      "Balance(INR)",
    ]);
    expect(amountMode).toBe("split");
    expect(mapping.date).toBe("Transaction Date");
    expect(mapping.description).toBe("Transaction Remarks");
    expect(mapping.withdrawal).toBe("Withdrawal Amount(INR)");
    expect(mapping.deposit).toBe("Deposit Amount(INR)");
    expect(mapping.balance).toBe("Balance(INR)");
  });

  it("detects a credit-card file (Details / Debit (INR) / Credit (INR)) with NO balance column", () => {
    const { mapping, amountMode } = detectMapping([
      "Transaction Date",
      "Details",
      "Debit (INR)",
      "Credit (INR)",
    ]);
    expect(amountMode).toBe("split");
    expect(mapping.date).toBe("Transaction Date");
    expect(mapping.description).toBe("Details");
    expect(mapping.withdrawal).toBe("Debit (INR)");
    expect(mapping.deposit).toBe("Credit (INR)");
    expect(mapping.balance).toBeNull(); // cards have no running balance
  });

  it("ignores junk/empty columns and leaves nothing mapped when nothing is recognizable", () => {
    const { mapping, amountMode } = detectMapping(["_1", "foo", "bar"]);
    expect(amountMode).toBe("single");
    expect(mapping.date).toBeNull();
    expect(mapping.description).toBeNull();
    expect(mapping.balance).toBeNull();
  });
});

describe("previousDayISO", () => {
  it("returns the calendar day before an ISO date", () => {
    expect(previousDayISO("2026-01-15")).toBe("2026-01-14");
  });
  it("rolls back across month and year boundaries", () => {
    expect(previousDayISO("2026-03-01")).toBe("2026-02-28");
    expect(previousDayISO("2026-01-01")).toBe("2025-12-31");
  });
  it("handles leap years", () => {
    expect(previousDayISO("2028-03-01")).toBe("2028-02-29");
  });
});

// Reconciliation: the balance-gate math. Mirrors Khaata's balance identity
// balance[i] = balance[i-1] + stored[i] (uniform across ASSET/LIABILITY because
// liability amounts are stored sign-inverted — see src/lib/amounts.ts).
describe("extractReconcileEntries", () => {
  const mapping: MappingConfig = {
    date: "Date",
    description: "Narration",
    amount: "Amount",
    deposit: null,
    withdrawal: null,
    typeField: null,
    balance: "Balance",
  };

  it("pairs each row's stored amount with its running balance (ASSET)", () => {
    const rows = [
      { Date: "15/01/2026", Narration: "Open dep", Amount: "1000", Balance: "1000" },
      { Date: "16/01/2026", Narration: "Rent", Amount: "-400", Balance: "600" },
    ];
    const { entries } = extractReconcileEntries(rows, mapping, "single", "ASSET");
    expect(entries).toEqual([
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 600 },
    ]);
  });

  it("inverts stored sign for LIABILITY so the balance identity still holds", () => {
    const rows = [{ Date: "15/01/2026", Narration: "Purchase", Amount: "-1500", Balance: "1500" }];
    const { entries } = extractReconcileEntries(rows, mapping, "single", "LIABILITY");
    // -1500 natural outflow -> +1500 stored; card outstanding balance is 1500
    expect(entries[0]).toEqual({ index: 0, date: "2026-01-15", stored: 1500, balance: 1500 });
  });

  it("reports no entries when the balance column is unmapped", () => {
    const rows = [{ Date: "15/01/2026", Narration: "x", Amount: "10", Balance: "10" }];
    const { entries } = extractReconcileEntries(rows, { ...mapping, balance: null }, "single", "ASSET");
    expect(entries).toEqual([]);
  });
});

describe("reconcilePerRow", () => {
  it("passes a self-consistent running balance", () => {
    const entries: ReconcileEntry[] = [
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 600 },
      { index: 2, date: "2026-01-17", stored: 250, balance: 850 },
    ];
    expect(reconcilePerRow(entries).ok).toBe(true);
    expect(reconcilePerRow(entries).firstBreak).toBeNull();
  });

  it("flags the exact row where the running balance breaks (a missing/extra row)", () => {
    const entries: ReconcileEntry[] = [
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 600 },
      { index: 2, date: "2026-01-17", stored: 250, balance: 999 }, // should be 850
    ];
    const result = reconcilePerRow(entries);
    expect(result.ok).toBe(false);
    expect(result.firstBreak).toMatchObject({ index: 2, expected: 850, actual: 999 });
  });

  it("tolerates sub-rupee rounding noise per row", () => {
    const entries: ReconcileEntry[] = [
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 600.004 },
    ];
    expect(reconcilePerRow(entries).ok).toBe(true);
  });
});

describe("reconcileChain", () => {
  const ascending: ReconcileEntry[] = [
    { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
    { index: 1, date: "2026-01-16", stored: -400, balance: 600 },
    { index: 2, date: "2026-01-17", stored: 250, balance: 850 },
  ];

  it("accepts an oldest-first file and keeps its order", () => {
    const r = reconcileChain(ascending);
    expect(r.ok).toBe(true);
    expect(r.ascending.map((e) => e.balance)).toEqual([1000, 600, 850]);
  });

  it("accepts a newest-first (descending) file and re-orients it oldest-first", () => {
    const descending = [...ascending].reverse();
    const r = reconcileChain(descending);
    expect(r.ok).toBe(true);
    // Re-oriented so the oldest row is first, closing is last.
    expect(r.ascending.map((e) => e.balance)).toEqual([1000, 600, 850]);
  });

  it("fails when neither direction is self-consistent", () => {
    const broken: ReconcileEntry[] = [
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 700 },
    ];
    expect(reconcileChain(broken).ok).toBe(false);
  });
});

describe("checkReconciliation", () => {
  const clean: ReconcileEntry[] = [
    { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
    { index: 1, date: "2026-01-16", stored: -400, balance: 600 },
  ];

  it("handles a newest-first file: opening/closing taken from the right ends", () => {
    const descending = [
      { index: 0, date: "2026-01-16", stored: -400, balance: 600 },
      { index: 1, date: "2026-01-15", stored: 1000, balance: 1000 },
    ];
    const r = checkReconciliation({ entries: descending, existingBalance: 0 });
    expect(r.status).toBe("ok");
    expect(r.impliedOpening).toBe(0); // oldest row: 1000 - 1000
    expect(r.closing).toBe(600); // newest row balance
  });

  it("passes and does not block when per-row is clean and opening ties out", () => {
    // impliedOpening = 1000 - 1000 = 0; existing balance before statement = 0
    const r = checkReconciliation({ entries: clean, existingBalance: 0 });
    expect(r.status).toBe("ok");
    expect(r.blocked).toBe(false);
    expect(r.closing).toBe(600);
    expect(r.impliedOpening).toBe(0);
    expect(r.openingDelta).toBe(0);
  });

  it("blocks on a per-row break regardless of totals", () => {
    const broken: ReconcileEntry[] = [
      { index: 0, date: "2026-01-15", stored: 1000, balance: 1000 },
      { index: 1, date: "2026-01-16", stored: -400, balance: 700 },
    ];
    const r = checkReconciliation({ entries: broken, existingBalance: 0 });
    expect(r.status).toBe("row_break");
    expect(r.blocked).toBe(true);
    expect(r.perRowBreak?.index).toBe(1);
  });

  it("blocks when the opening balance does not tie out beyond tolerance (skipped month)", () => {
    // impliedOpening = 0 but Khaata thinks the account was at 5000 -> gap
    const r = checkReconciliation({ entries: clean, existingBalance: 5000 });
    expect(r.status).toBe("opening_mismatch");
    expect(r.blocked).toBe(true);
    expect(r.openingDelta).toBe(-5000);
  });

  it("passes within tolerance but still reports the small delta", () => {
    const r = checkReconciliation({ entries: clean, existingBalance: 40 });
    expect(r.status).toBe("ok");
    expect(r.blocked).toBe(false);
    expect(r.openingDelta).toBe(-40); // recorded, not swallowed
  });

  it("does not block when there is no balance column (falls back to manual)", () => {
    const r = checkReconciliation({ entries: [], existingBalance: 0 });
    expect(r.status).toBe("no_balance");
    expect(r.blocked).toBe(false);
  });

  it("uses a default net tolerance of ₹100", () => {
    expect(DEFAULT_NET_TOLERANCE).toBe(100);
    expect(checkReconciliation({ entries: clean, existingBalance: 100 }).blocked).toBe(false);
    expect(checkReconciliation({ entries: clean, existingBalance: 101 }).blocked).toBe(true);
  });
});

describe("findDuplicates", () => {
  const incoming = [
    { date: "2026-01-15", description: "UPI/Netflix", amount: -499 },
    { date: "2026-01-16", description: "Salary", amount: 50000 },
  ];

  it("flags incoming transactions that already exist (date + description + amount)", () => {
    const existing = [{ date: "2026-01-15", description: "UPI/Netflix", amount: -499 }];
    const dupes = findDuplicates(incoming, existing);
    expect(dupes).toEqual([{ date: "2026-01-15", description: "UPI/Netflix", amount: -499 }]);
  });

  it("matches case- and whitespace-insensitively on description", () => {
    const existing = [{ date: "2026-01-15", description: "  upi/netflix ", amount: -499 }];
    expect(findDuplicates(incoming, existing)).toHaveLength(1);
  });

  it("returns nothing when there is no overlap", () => {
    const existing = [{ date: "2026-02-01", description: "Something else", amount: -1 }];
    expect(findDuplicates(incoming, existing)).toEqual([]);
  });
});
