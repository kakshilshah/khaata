/**
 * import-core — pure, framework-free CSV import + reconciliation logic.
 *
 * This module is the single source of truth for how a raw bank-statement CSV row
 * becomes a stored transaction, and how a file is reconciled against the account
 * balance. It is deliberately free of React and Supabase imports so the integrity
 * math can be unit-tested in isolation.
 *
 * Extracted (behavior-preserving) from src/app/import/page.tsx. Sign conventions
 * mirror src/lib/amounts.ts: LIABILITY accounts store amounts sign-inverted.
 */

/**
 * A stable, order- and case-insensitive fingerprint of a CSV's column headers.
 * Used to recall the saved import mapping for a given bank format. Empty and
 * whitespace-only headers are ignored; the rest are trimmed, lowercased, sorted,
 * and joined so the same file layout always yields the same signature.
 */
export function computeHeaderSignature(headers: string[]): string {
  return headers
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== "")
    .sort()
    .join("|");
}

export type AmountMode = "single" | "split" | "drcr";

/**
 * Guess the column mapping and amount mode from a CSV's headers, so first-time
 * imports pre-fill before any saved preset exists. Recognizes the common Indian
 * bank-statement column names (Transaction Date/Particulars/Narration/Details,
 * Debit/Credit, Withdrawal/Deposit, Balance). Unrecognized columns are left
 * unmapped for the user to set. A saved preset, when present, overrides this.
 */
export function detectMapping(headers: string[]): { mapping: MappingConfig; amountMode: AmountMode } {
  const hs = headers.filter((h) => h && h.trim() !== "");
  const lc = (h: string) => h.toLowerCase();
  const firstMatch = (re: RegExp): string | null => hs.find((h) => re.test(lc(h))) ?? null;

  // Date: prefer a "transaction date", never a "value date/dt".
  let date: string | null = null;
  let bestDateScore = -Infinity;
  for (const h of hs) {
    const l = lc(h);
    if (!/date|\bdt\b/.test(l)) continue;
    let score = 0;
    if (l.includes("transaction")) score += 2;
    if (l.includes("value")) score -= 2;
    if (score > bestDateScore) {
      bestDateScore = score;
      date = h;
    }
  }

  const description = firstMatch(/particular|narration|detail|remark|description/);
  const withdrawal = firstMatch(/withdrawal|debit/);
  const deposit = firstMatch(/deposit|credit/);
  const balance = firstMatch(/balance/);
  const typeField = firstMatch(/dr\.?\/?cr|(^|\s)type(\s|$)/);
  // A single "amount" column, only if it isn't already a split/balance column.
  const amount = hs.find((h) => /amount|amt/.test(lc(h)) && h !== withdrawal && h !== deposit && h !== balance) ?? null;

  let amountMode: AmountMode = "single";
  if (withdrawal && deposit) amountMode = "split";
  else if (amount && typeField) amountMode = "drcr";

  return {
    mapping: {
      date,
      description,
      amount: amountMode === "single" ? amount : null,
      deposit,
      withdrawal,
      typeField,
      balance,
    },
    amountMode,
  };
}

/**
 * Which CSV column supplies each field. `balance` is the running-balance column
 * (optional) used by reconciliation. All are column names, or null when unmapped.
 */
export interface MappingConfig {
  date: string | null;
  description: string | null;
  amount: string | null;
  deposit: string | null;
  withdrawal: string | null;
  typeField: string | null;
  balance: string | null;
}

/** A parsed, ready-to-store transaction (amount already in stored sign). */
export interface PreviewTransaction {
  date: string;
  description: string;
  amount: number;
}

/**
 * Parse a raw amount cell into a number, or null when it is blank/unparseable.
 * Strips `$` and thousands commas, and treats parenthesized values as negative
 * (e.g. "(500)" -> -500). Behavior-identical to the original parseAmountValue.
 */
export function parseAmount(value: string | null | undefined): number | null {
  if (!value) return null;
  const normalized = value.trim();
  if (!normalized) return null;
  // Support currency symbols, commas, and parentheses for negatives
  const cleaned = normalized.replace(/[$,]/g, "").replace(/^\((.*)\)$/, "-$1");
  const parsed = parseFloat(cleaned);
  return Number.isNaN(parsed) ? null : parsed;
}

const MONTH_MAP: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function expandTwoDigitYear(yearPart: string): string {
  if (yearPart.length !== 2) return yearPart;
  const yearNum = parseInt(yearPart, 10);
  return (yearNum <= 50 ? 2000 + yearNum : 1900 + yearNum).toString();
}

/**
 * Parse a raw date cell into a normalized ISO `YYYY-MM-DD` string, or null when
 * it cannot be understood (caller skips such rows).
 *
 * Handles: ISO (YYYY-MM-DD), slash/dash numeric dates with day/month
 * disambiguation, and textual months (01-Jan-2026, 1-Jan-26, "15 Mar 2026").
 * For ambiguous numeric dates where both parts are <= 12, DD/MM is preferred
 * (Indian-bank bias). Behavior-identical to the original inline parser.
 */
export function parseDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;

  let parsedDate: Date | null = null;
  const dateMatch = dateStr.match(/^(\d{4}|\d{2})[-\/](\d{1,2})[-\/](\d{2,4})/);
  if (dateMatch) {
    const parts = dateStr.split(/[-\/]/);
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        // YYYY-MM-DD format
        parsedDate = new Date(`${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`);
      } else {
        // Could be MM/DD/YYYY, DD/MM/YYYY, MM/DD/YY, or DD/MM/YY
        const firstPart = parseInt(parts[0], 10);
        const secondPart = parseInt(parts[1], 10);
        const fullYear = expandTwoDigitYear(parts[2]);

        // If first part > 12, it must be DD/MM. If second part > 12, it must be
        // MM/DD. Otherwise ambiguous: try DD/MM first (international/Indian), then
        // fall back to MM/DD.
        if (firstPart > 12) {
          parsedDate = new Date(`${fullYear}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`);
        } else if (secondPart > 12) {
          parsedDate = new Date(`${fullYear}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}`);
        } else {
          parsedDate = new Date(`${fullYear}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`);
          if (isNaN(parsedDate.getTime())) {
            parsedDate = new Date(`${fullYear}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}`);
          }
        }
      }
    }
  }

  // If numeric parsing failed, try formats like "01-Jan-2026" or "1-Jan-26"
  if (!parsedDate || isNaN(parsedDate.getTime())) {
    const textMatch = dateStr
      .trim()
      .match(/^(\d{1,2})[-\/\s](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[-\/\s](\d{4}|\d{2})\b/i);

    if (textMatch) {
      const day = textMatch[1].padStart(2, "0");
      const monthKey = textMatch[2].toLowerCase().slice(0, 3);
      const fullYear = expandTwoDigitYear(textMatch[3]);
      const month = MONTH_MAP[monthKey];
      if (month) {
        parsedDate = new Date(`${fullYear}-${month}-${day}`);
      }
    }
  }

  if (!parsedDate || isNaN(parsedDate.getTime())) {
    return null;
  }

  return parsedDate.toISOString().split("T")[0];
}

/**
 * Apply the account's storage sign convention to a natural-signed amount.
 * LIABILITY accounts store amounts inverted (see src/lib/amounts.ts).
 */
export function applyAccountSign(value: number, accountType: string): number {
  return accountType === "LIABILITY" ? -value : value;
}

/**
 * Derive the natural (pre-sign) amount for one row given the amount mode.
 * Returns null when the row carries no usable amount (caller skips it).
 */
function rowAmount(row: Record<string, string>, mapping: MappingConfig, amountMode: AmountMode): number | null {
  if (amountMode === "single") {
    return parseAmount(mapping.amount ? row[mapping.amount] : null);
  }

  if (amountMode === "split") {
    const deposit = parseAmount(mapping.deposit ? row[mapping.deposit] : null);
    const withdrawal = parseAmount(mapping.withdrawal ? row[mapping.withdrawal] : null);
    if (deposit === null && withdrawal === null) return null;
    return (deposit ?? 0) - (withdrawal ?? 0);
  }

  // drcr
  const parsedAmount = parseAmount(mapping.amount ? row[mapping.amount] : null);
  if (parsedAmount === null) return null;
  const typeStr = mapping.typeField ? row[mapping.typeField] : "";
  const normalizedType = (typeStr || "").toString().trim().toLowerCase().replace(/\./g, "");
  const isCredit = normalizedType === "cr" || normalizedType === "credit";
  // Everything else (Dr, empty, or unrecognized) is treated as a debit.
  return isCredit ? parsedAmount : -parsedAmount;
}

/**
 * Map raw CSV rows to stored transactions using the column mapping and amount
 * mode. Rows are skipped (and counted) when they lack a date or description,
 * have no usable amount, or carry an unparseable date. Amounts come out in the
 * account's stored sign convention. Behavior-identical to the handlePreview loop.
 */
export function mapRowsToTransactions(
  rows: Record<string, string>[],
  mapping: MappingConfig,
  amountMode: AmountMode,
  accountType: string
): { transactions: PreviewTransaction[]; skipped: number } {
  const transactions: PreviewTransaction[] = [];
  let skipped = 0;

  for (const row of rows) {
    const dateStr = mapping.date ? row[mapping.date] : undefined;
    const description = mapping.description ? row[mapping.description] : undefined;

    if (!dateStr || !description) {
      skipped++;
      continue;
    }

    const amount = rowAmount(row, mapping, amountMode);
    if (amount === null) {
      skipped++;
      continue;
    }

    const isoDate = parseDate(dateStr);
    if (!isoDate) {
      skipped++;
      continue;
    }

    transactions.push({
      date: isoDate,
      description: description.trim(),
      amount: applyAccountSign(amount, accountType),
    });
  }

  return { transactions, skipped };
}

// ---------------------------------------------------------------------------
// Reconciliation — the balance gate.
//
// Khaata's balance identity is `opening + SUM(stored)`, and a bank's running
// balance column satisfies the same identity row-to-row: for every row,
//   balance[i] == balance[i-1] + stored[i]
// This holds uniformly for ASSET and LIABILITY accounts because liability
// amounts are stored sign-inverted (see src/lib/amounts.ts). A break in that
// chain means a missing, duplicated, or misparsed row — a structural error, not
// rounding — so the per-row check stays tight while the opening tie-in (which
// compares the file's implied opening against Khaata's stored balance) uses a
// real-world tolerance for rounding drift.
// ---------------------------------------------------------------------------

/**
 * The calendar day before an ISO `YYYY-MM-DD` date, as ISO. Used to fetch the
 * account balance strictly before a statement's first transaction. Computed in
 * UTC so it never shifts by a day across timezones.
 */
export function previousDayISO(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().split("T")[0];
}

/** Net opening/closing tolerance in ₹ — slack for real-world rounding drift. */
export const DEFAULT_NET_TOLERANCE = 100;

/** Per-row running-balance tolerance in ₹ — tight; only absorbs paisa rounding. */
export const PER_ROW_EPSILON = 1;

export interface ReconcileEntry {
  /** Original row index in the file (for pointing at the offending row). */
  index: number;
  /** Parsed ISO date, or null when the row's date could not be parsed. */
  date: string | null;
  /** Amount in stored sign convention. */
  stored: number;
  /** Running balance value from the file's Balance column. */
  balance: number;
}

export interface PerRowBreak {
  index: number;
  expected: number;
  actual: number;
  delta: number;
}

export type ReconcileStatus = "ok" | "no_balance" | "row_break" | "opening_mismatch";

export interface ReconcileResult {
  status: ReconcileStatus;
  /** The first row whose running balance did not add up, if any. */
  perRowBreak: PerRowBreak | null;
  /** balance[0] - stored[0]: the account balance implied just before row 0. */
  impliedOpening: number | null;
  /** balance of the last row: becomes the account's balance after import. */
  closing: number | null;
  existingBalance: number | null;
  /** impliedOpening - existingBalance; recorded even when within tolerance. */
  openingDelta: number | null;
  /** True when the import must be blocked. */
  blocked: boolean;
}

/**
 * Pull {stored, balance} pairs from raw rows for reconciliation. Only rows whose
 * Balance column parses are included. Returns no entries when the Balance column
 * is unmapped (caller then falls back to optional manual reconciliation).
 */
export function extractReconcileEntries(
  rows: Record<string, string>[],
  mapping: MappingConfig,
  amountMode: AmountMode,
  accountType: string
): { entries: ReconcileEntry[] } {
  if (!mapping.balance) return { entries: [] };
  const balanceCol = mapping.balance;

  const entries: ReconcileEntry[] = [];
  rows.forEach((row, index) => {
    const balance = parseAmount(row[balanceCol]);
    if (balance === null) return;
    const natural = rowAmount(row, mapping, amountMode);
    const stored = natural === null ? NaN : applyAccountSign(natural, accountType);
    const date = mapping.date ? parseDate(row[mapping.date]) : null;
    entries.push({ index, date, stored, balance });
  });

  return { entries };
}

/**
 * Verify the running balance is internally self-consistent row-to-row. Returns
 * the first break (with the exact row index) or ok. A non-finite stored amount
 * (a balance row we could not parse an amount for) is treated as a break.
 */
export function reconcilePerRow(
  entries: ReconcileEntry[],
  epsilon: number = PER_ROW_EPSILON
): { ok: boolean; firstBreak: PerRowBreak | null } {
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const cur = entries[i];
    if (!Number.isFinite(cur.stored) || !Number.isFinite(prev.balance) || !Number.isFinite(cur.balance)) {
      return { ok: false, firstBreak: { index: cur.index, expected: NaN, actual: cur.balance, delta: NaN } };
    }
    const expected = prev.balance + cur.stored;
    const delta = cur.balance - expected;
    if (Math.abs(delta) > epsilon) {
      return { ok: false, firstBreak: { index: cur.index, expected, actual: cur.balance, delta } };
    }
  }
  return { ok: true, firstBreak: null };
}

/**
 * Order-agnostic running-balance check. Bank statements come oldest-first or
 * newest-first; the balance chain is self-consistent in exactly one direction.
 * Returns the entries re-oriented oldest-first (so opening/closing are read from
 * the correct ends), or — if neither direction is consistent — the original
 * order with the first forward break (a genuine structural error).
 */
export function reconcileChain(
  entries: ReconcileEntry[],
  epsilon: number = PER_ROW_EPSILON
): { ok: boolean; firstBreak: PerRowBreak | null; ascending: ReconcileEntry[] } {
  const forward = reconcilePerRow(entries, epsilon);
  if (forward.ok) return { ok: true, firstBreak: null, ascending: entries };

  const reversed = [...entries].reverse();
  const backward = reconcilePerRow(reversed, epsilon);
  if (backward.ok) return { ok: true, firstBreak: null, ascending: reversed };

  return { ok: false, firstBreak: forward.firstBreak, ascending: entries };
}

/**
 * Full balance gate for one file. Blocks when the running balance breaks
 * (structural error) or when the file's implied opening balance does not tie out
 * against Khaata's stored balance beyond the net tolerance (e.g. a skipped
 * month). Within-tolerance opening deltas pass but are still reported so drift
 * stays visible. When there is no Balance column, nothing is blocked here.
 */
export function checkReconciliation(params: {
  entries: ReconcileEntry[];
  existingBalance: number | null;
  netTolerance?: number;
  epsilon?: number;
}): ReconcileResult {
  const { entries, existingBalance, netTolerance = DEFAULT_NET_TOLERANCE, epsilon = PER_ROW_EPSILON } = params;
  const existing = existingBalance ?? null;

  if (entries.length === 0) {
    return {
      status: "no_balance",
      perRowBreak: null,
      impliedOpening: null,
      closing: null,
      existingBalance: existing,
      openingDelta: null,
      blocked: false,
    };
  }

  // Orient oldest-first so opening/closing are read from the correct ends,
  // regardless of whether the statement was exported newest- or oldest-first.
  const chain = reconcileChain(entries, epsilon);
  const ascending = chain.ascending;
  const first = ascending[0];
  const last = ascending[ascending.length - 1];
  const impliedOpening = Number.isFinite(first.stored) ? first.balance - first.stored : null;
  const closing = last.balance;
  const openingDelta = existing !== null && impliedOpening !== null ? impliedOpening - existing : null;

  if (!chain.ok) {
    return {
      status: "row_break",
      perRowBreak: chain.firstBreak,
      impliedOpening,
      closing,
      existingBalance: existing,
      openingDelta,
      blocked: true,
    };
  }

  if (openingDelta !== null && Math.abs(openingDelta) > netTolerance) {
    return {
      status: "opening_mismatch",
      perRowBreak: null,
      impliedOpening,
      closing,
      existingBalance: existing,
      openingDelta,
      blocked: true,
    };
  }

  return {
    status: "ok",
    perRowBreak: null,
    impliedOpening,
    closing,
    existingBalance: existing,
    openingDelta,
    blocked: false,
  };
}

/** Normalized identity key for duplicate detection. */
function transactionKey(t: { date: string; description: string; amount: number }): string {
  return `${t.date}|${t.description.trim().toLowerCase()}|${t.amount.toFixed(2)}`;
}

/**
 * Return the incoming transactions that already exist in `existing`, matched on
 * (date, normalized description, amount). Used to block re-dropped or overlapping
 * files so a month cannot be silently double-counted.
 */
export function findDuplicates(
  incoming: PreviewTransaction[],
  existing: { date: string; description: string; amount: number }[]
): PreviewTransaction[] {
  const existingKeys = new Set(existing.map(transactionKey));
  return incoming.filter((t) => existingKeys.has(transactionKey(t)));
}
