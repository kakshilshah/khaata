import { NextRequest, NextResponse } from "next/server";
import { getUserSettings } from "@/lib/database";
import { getNaturalAmount } from "@/lib/amounts";
import {
  CATEGORIZATION_MODEL,
  CATEGORIZATION_TEMPERATURE,
  CATEGORIZATION_SYSTEM_PROMPT,
  buildCategorizationPrompt,
  type ExampleCategorizedTransaction,
} from "@/lib/categorization";
import { createClient } from "@supabase/supabase-js";

interface CategorizationRequest {
  transactions: Array<{
    id: string;
    date: string;
    description: string;
    amount: number;
    accountType?: string;
    accountName?: string;
  }>;
  categories: Array<{
    id: string;
    name: string;
    type: string;
    description?: string | null;
  }>;
  subcategories: Array<{
    id: string;
    name: string;
    category_id: string;
    description?: string | null;
  }>;
}

interface CategorizationResponse {
  transactionId: string;
  categoryId: string;
  subcategoryId: string | null;
}

export async function POST(request: NextRequest) {
  try {
    // For API routes, we'll get userId from the request body for simplicity
    // In production, you might want to use proper session handling
    const body = await request.json();
    const userId = body.userId;

    if (!userId) {
      return NextResponse.json({ error: "User ID required" }, { status: 401 });
    }

    // Get user settings (using service role to bypass RLS for this server-side call)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      console.error("Service role key or Supabase URL missing");
      return NextResponse.json(
        { error: "Server configuration missing SUPABASE_SERVICE_ROLE_KEY or URL." },
        { status: 500 }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const { data: settings, error: settingsError } = await supabaseAdmin
      .from("user_settings")
      .select("currency, openrouter_key")
      .eq("user_id", userId)
      .single();

    console.log("API Route - fetched settings via service role:", {
      hasSettings: !!settings,
      settingsError,
      openrouter_key:
        settings?.openrouter_key && typeof settings.openrouter_key === "string"
          ? `${settings.openrouter_key.substring(0, 8)}...`
          : settings?.openrouter_key,
      openrouter_key_type: typeof settings?.openrouter_key,
    });

    if (settingsError || !settings) {
      console.error("Error fetching user settings (service role):", settingsError);
      return NextResponse.json(
        { error: "Failed to fetch user settings" },
        { status: 500 }
      );
    }

    // Check if openrouter_key exists and is not empty (be permissive: any non-empty string)
    const openrouterKeyRaw = settings.openrouter_key;
    const openrouterKey =
      openrouterKeyRaw === null || openrouterKeyRaw === undefined
        ? ""
        : String(openrouterKeyRaw).trim();

    if (!openrouterKey) {
      console.error("API Route - OpenRouter key validation FAILED", {
        raw: openrouterKeyRaw,
        type: typeof openrouterKeyRaw,
      });
      return NextResponse.json(
        {
          error: "OpenRouter API key not configured. Please set it up in Settings.",
        },
        { status: 400 }
      );
    }

    console.log("API Route - OpenRouter key validation PASSED");

    // Parse request body (userId already extracted above)
    const requestData: CategorizationRequest = {
      transactions: body.transactions,
      categories: body.categories,
      subcategories: body.subcategories,
    };

    if (!requestData.transactions || !requestData.categories || !requestData.subcategories) {
      return NextResponse.json(
        { error: "Missing required fields: transactions, categories, subcategories" },
        { status: 400 }
      );
    }

    // Fetch sample of already-categorized (manually approved) transactions to use as examples
    let exampleTransactions: ExampleCategorizedTransaction[] = [];
    try {
      const { data: accounts, error: accountsError } = await supabaseAdmin
        .from("accounts")
        .select("id")
        .eq("user_id", userId);

      if (!accountsError && accounts && accounts.length > 0) {
        const accountIds = accounts.map((a: any) => a.id);

        const { data: categorizedData, error: categorizedError } = await supabaseAdmin
          .from("transactions")
          .select(
            `
            id,
            description,
            amount,
            category_id,
            subcategory_id,
            accounts!account_id(id, name, type),
            categories!category_id(id, name, type),
            subcategories!subcategory_id(id, name)
          `
          )
          .in("account_id", accountIds)
          .not("category_id", "is", null)
          .eq("auto_categorized", false)
          .order("date", { ascending: false })
          .limit(500);

        if (!categorizedError && categorizedData) {
          const examplesByCategory: Record<string, ExampleCategorizedTransaction[]> = {};

          for (const row of categorizedData as any[]) {
            const cat = row.categories;
            if (!cat) continue;
            const sub = row.subcategories;
            const categoryId = cat.id as string;

            if (!examplesByCategory[categoryId]) {
              examplesByCategory[categoryId] = [];
            }
            if (examplesByCategory[categoryId].length >= 3) {
              continue;
            }

            examplesByCategory[categoryId].push({
              description: row.description,
              amount: getNaturalAmount({ amount: row.amount, accounts: row.accounts }),
              categoryName: cat.name,
              categoryType: cat.type,
              subcategoryName: sub?.name ?? null,
            });
          }

          exampleTransactions = Object.values(examplesByCategory).flat();
        }
      }
    } catch (exampleError) {
      console.error("Error fetching example categorized transactions:", exampleError);
    }

    // Build the prompt for AI
    const prompt = buildCategorizationPrompt(
      requestData.transactions,
      requestData.categories,
      requestData.subcategories,
      exampleTransactions
    );

    // Call OpenRouter API
    const openrouterResponse = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openrouterKey}`,
        "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "Khaata Finance Tracker",
      },
      body: JSON.stringify({
        model: CATEGORIZATION_MODEL,
        messages: [
          {
            role: "system",
            content: CATEGORIZATION_SYSTEM_PROMPT,
          },
          {
            role: "user",
            content: prompt,
          },
        ],
        temperature: CATEGORIZATION_TEMPERATURE,
        response_format: { type: "json_object" },
      }),
    });

    if (!openrouterResponse.ok) {
      const errorData = await openrouterResponse.text();
      console.error("OpenRouter API error:", errorData);
      return NextResponse.json(
        { error: `OpenRouter API error: ${openrouterResponse.statusText}` },
        { status: openrouterResponse.status }
      );
    }

    const openrouterData = await openrouterResponse.json();
    const aiResponse = openrouterData.choices?.[0]?.message?.content;

    if (!aiResponse) {
      return NextResponse.json(
        { error: "No response from AI" },
        { status: 500 }
      );
    }

    // Parse AI response (accept short keys: tid, cid, scid)
    let rawCategorizations: Array<{ tid?: string; cid?: string; scid?: string | null; transactionId?: string; categoryId?: string; subcategoryId?: string | null }>;
    try {
      const parsed = JSON.parse(aiResponse);
      rawCategorizations = parsed.categorizations || parsed;
      if (!Array.isArray(rawCategorizations)) {
        throw new Error("Response is not an array");
      }
    } catch (parseError) {
      console.error("Failed to parse AI response:", aiResponse);
      return NextResponse.json(
        { error: "Invalid response format from AI" },
        { status: 500 }
      );
    }

    // Normalize short keys to CategorizationResponse shape
    const categorizations: CategorizationResponse[] = rawCategorizations.map((c) => ({
      transactionId: c.tid ?? c.transactionId ?? "",
      categoryId: c.cid ?? c.categoryId ?? "",
      subcategoryId: c.scid !== undefined ? c.scid : c.subcategoryId ?? null,
    }));

    // Validate categorizations
    const validCategorizations = categorizations.filter((cat) => {
      return (
        cat.transactionId &&
        cat.categoryId &&
        requestData.transactions.some((t) => t.id === cat.transactionId) &&
        requestData.categories.some((c) => c.id === cat.categoryId) &&
        (cat.subcategoryId === null ||
          requestData.subcategories.some((s) => s.id === cat.subcategoryId))
      );
    });

    return NextResponse.json({
      categorizations: validCategorizations,
    });
  } catch (error: any) {
    console.error("Error in autocategorize API:", error);
    return NextResponse.json(
      { error: error.message || "Internal server error" },
      { status: 500 }
    );
  }
}

