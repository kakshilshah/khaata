/**
 * Auto-categorization — single source of truth for the AI model config, system
 * prompt, and prompt builder. Imported by BOTH the live client path
 * (src/app/transactions/page.tsx) and the server route
 * (src/app/api/autocategorize/route.ts) so the two cannot drift.
 *
 * Pure module: no client- or server-only imports, safe in both contexts.
 *
 * Context that shapes the prompt: descriptions are raw Indian bank-statement
 * lines (UPI/NEFT/IMPS/MMT/ACH/BIL). The payee is embedded in the string and
 * usually truncated to ~8-10 chars and/or uppercased. Amounts are in INR using
 * natural cash-flow sign (negative = debit/outflow, positive = credit/inflow)
 * across both ASSET and LIABILITY accounts — see src/lib/amounts.ts.
 */

// OpenRouter model slug. Sonnet markedly outperforms Haiku at parsing the
// cryptic UPI/NEFT strings and applying real-world merchant knowledge.
export const CATEGORIZATION_MODEL = "anthropic/claude-sonnet-5";

// Low temperature for consistent, repeatable categorization.
export const CATEGORIZATION_TEMPERATURE = 0.1;

// NOTE: deliberately NOT setting max_tokens. An explicit high ceiling (e.g.
// 32000) combined with the slower Sonnet model let large bulk selections run
// long enough that OpenRouter's response got cut off in transit — the body
// arrived shorter than its declared Content-Length and fetch threw. Omitting it
// lets the model stop at its natural completion (a small, fast, complete JSON),
// which is the request shape that worked before. If very large selections ever
// truncate, chunk the transactions into smaller requests rather than capping here.

export const CATEGORIZATION_SYSTEM_PROMPT =
  "You are a transaction categorization assistant for an Indian personal & small-business finance tracker. " +
  "Transaction descriptions are RAW Indian bank-statement lines (UPI / NEFT / IMPS / MMT / ACH / BIL formats). " +
  "The merchant or payee name is embedded inside the string and is usually TRUNCATED to ~8-10 characters and/or uppercased " +
  "(e.g. 'Starbuck' = Starbucks, 'Cleartri' = Cleartrip, 'MAKEMYTR' = MakeMyTrip, 'IRCTC' = Indian Railways, 'Apollo' = Apollo Pharmacy, " +
  "'ZERODHA BR' = Zerodha broking). Always extract the payee from the string first, then use real-world knowledge of Indian merchants and services to categorize. " +
  "Amounts are in INR with natural cash-flow sign: negative = debit/expense/outflow, positive = credit/income/inflow — true for both ASSET and LIABILITY (credit-card) accounts. " +
  "Return ONLY valid JSON, with no prose and no code fences.";

export interface CategorizationCategory {
  id: string;
  name: string;
  type: string;
  description?: string | null;
}

export interface CategorizationSubcategory {
  id: string;
  name: string;
  category_id: string;
  description?: string | null;
}

export interface CategorizationTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  accountType?: string;
  accountName?: string;
}

export interface ExampleCategorizedTransaction {
  description: string;
  amount: number;
  categoryName: string;
  categoryType: string;
  subcategoryName?: string | null;
}

/**
 * Build the user-message prompt. Uses the categories'/subcategories' real UUIDs
 * as cid/scid so the model echoes them straight back; the caller validates that
 * returned IDs exist before applying them.
 */
export function buildCategorizationPrompt(
  transactions: CategorizationTransaction[],
  categories: CategorizationCategory[],
  subcategories: CategorizationSubcategory[],
  examples?: ExampleCategorizedTransaction[]
): string {
  // Compact catalog: "cid <id> <NAME> <TYPE> <description>" with subcategories
  // indented as "scid <id> <name>".
  const categoriesText = categories
    .map((cat) => {
      const catSubcategories = subcategories.filter((s) => s.category_id === cat.id);
      const subcatsText = catSubcategories
        .map((sub) => `  scid ${sub.id} ${sub.name}${sub.description ? ` — ${sub.description}` : ""}`)
        .join("\n");
      return `cid ${cat.id} ${cat.name} ${cat.type}${cat.description ? ` — ${cat.description}` : ""}${
        catSubcategories.length > 0 ? "\n" + subcatsText : ""
      }`;
    })
    .join("\n\n");

  // Compact transactions: "tid <id> | <date> | <description> | <amount> | <accountType>"
  const transactionsText = transactions
    .map((t) => {
      const acct = t.accountType ? ` | ${t.accountType}` : "";
      return `tid ${t.id} | ${t.date} | ${t.description} | ${Number(t.amount).toFixed(2)}${acct}`;
    })
    .join("\n");

  // Few-shot section: how THIS user has actually categorized similar transactions.
  let examplesSection = "";
  if (examples && examples.length > 0) {
    const byCategory: Record<string, ExampleCategorizedTransaction[]> = {};
    for (const ex of examples) {
      const key = `${ex.categoryName} (${ex.categoryType})`;
      (byCategory[key] ??= []).push(ex);
    }

    const lines: string[] = [];
    for (const [key, exs] of Object.entries(byCategory)) {
      lines.push(`${key}:`);
      for (const ex of exs) {
        lines.push(
          `  "${ex.description}" ${ex.amount}${ex.subcategoryName ? ` -> ${ex.subcategoryName}` : ""}`
        );
      }
    }

    examplesSection =
      `\nEXAMPLES — how this user has categorized real transactions (strongest signal; prefer consistency with these):\n` +
      `${lines.join("\n")}\n`;
  }

  return `Categorize each transaction below. Match every transaction (tid) to exactly one category (cid), and to one subcategory (scid) only when one clearly applies. Use ONLY the cid/scid values from the catalog — never invent names or IDs.

CATEGORIES (format: "cid <id> <NAME> <TYPE> — <description>"; subcategories indented as "scid <id> <name>"):
${categoriesText}

TRANSACTIONS (format: "tid <id> | <date> | <description> | <amount-in-INR> | <accountType>"):
${transactionsText}
${examplesSection}
HOW TO CATEGORIZE:
1. Read each description as a raw Indian bank line. Extract the payee/merchant — it is embedded and often truncated (~8-10 chars) or uppercased. Identify it using real-world knowledge before deciding.
2. SIGN/TYPE RULE (strict): a POSITIVE amount is income/inflow → use only an INCOME or TRANSFER category. A NEGATIVE amount is an expense/outflow → use only an EXPENSE, COGS, or TRANSFER category. Never put a credit in an expense/COGS category, and never put a debit in an income category.
3. TRANSFER means money moving between the user's own accounts and credit-card bill payments (e.g. "CC BillPay", "INFINITY PAYMENT RECEIVED"). Money moving to OR from a broker is also a TRANSFER, never income: both funding the broker AND payouts/withdrawals received back (e.g. "ZERODHA", "ZERODHA BROKING", "ZERODHA PAYOUT") go to the "Zerodha Transfer" category.
4. Prefer a specific category whenever the payee is recognizable. Use a miscellaneous ("Misc") EXPENSE category ONLY for a DEBIT with no recognizable payee or purpose that is also small (about ₹200 or less). NEVER use Misc for a credit/positive amount.
5. Subcategory: include an scid only when one clearly fits; otherwise use null.
6. The EXAMPLES above reflect how THIS user categorizes — when in doubt, match their pattern.

Return JSON only, in exactly this shape:
{"categorizations":[{"tid":"<id>","cid":"<id>","scid":<scid-or-null>}, ...]}`;
}
