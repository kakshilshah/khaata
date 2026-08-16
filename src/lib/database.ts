import { supabase } from "./supabase"
import type { MappingConfig, AmountMode } from "./import-core"

/**
 * Database operations for the finance tracker application
 */

export type AccountType = "ASSET" | "LIABILITY"
export type CategoryType = "INCOME" | "COGS" | "EXPENSE" | "TRANSFER"

export interface CreateAccountParams {
  userId: string
  name: string
  type: AccountType
  openingBalance: number
  /** Requires migrations/002_investment_accounts.sql. Omit (not false) to stay compatible pre-migration. */
  isInvestment?: boolean
}

export interface CreateCategoryParams {
  userId: string
  name: string
  type: CategoryType
  description?: string
}

export interface CreateSubcategoryParams {
  categoryId: string
  name: string
  description?: string
}

export interface CreateTransactionParams {
  accountId: string
  date: string
  description: string
  amount: number
  autoCategorized?: boolean
  categoryId?: string
}

export interface BulkCreateTransactionsParams {
  transactions: CreateTransactionParams[]
}

export interface DatabaseError {
  message: string
  code?: string
}

/**
 * Create a new account
 * @param params Account creation parameters
 * @returns The created account or an error
 */
export async function createAccount(
  params: CreateAccountParams
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const insertData: Record<string, unknown> = {
      user_id: params.userId,
      name: params.name,
      type: params.type,
      opening_balance: params.openingBalance,
    }
    // Only send the column when explicitly set, so inserts still work on
    // databases where migration 002 hasn't been run yet.
    if (params.isInvestment !== undefined) {
      insertData.is_investment = params.isInvestment
    }
    const { data, error } = await supabase
      .from("accounts")
      .insert(insertData)
      .select()
      .single()

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to create account",
      },
    }
  }
}

/**
 * Create a new category
 * @param params Category creation parameters
 * @returns The created category or an error
 */
export async function createCategory(
  params: CreateCategoryParams
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const { data, error } = await supabase
      .from("categories")
      .insert({
        user_id: params.userId,
        name: params.name,
        type: params.type,
        description: params.description || null,
      })
      .select()
      .single()

    if (error) {
      // Handle unique constraint violation (duplicate category name)
      if (error.code === "23505") {
        return {
          data: null,
          error: {
            message: `Category "${params.name}" already exists. Please use a different name.`,
            code: error.code,
          },
        }
      }

      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to create category",
      },
    }
  }
}

/**
 * Update an existing account
 * @param accountId The account ID
 * @param params Account update parameters
 * @returns The updated account or an error
 */
export async function updateAccount(
  accountId: string,
  params: { name?: string; type?: AccountType; openingBalance?: number; isInvestment?: boolean }
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const updateData: { name?: string; type?: AccountType; opening_balance?: number; is_investment?: boolean } = {}

    if (params.name !== undefined) {
      updateData.name = params.name
    }
    if (params.type !== undefined) {
      updateData.type = params.type
    }
    if (params.openingBalance !== undefined) {
      updateData.opening_balance = params.openingBalance
    }
    if (params.isInvestment !== undefined) {
      updateData.is_investment = params.isInvestment
    }

    const { data, error } = await supabase
      .from("accounts")
      .update(updateData)
      .eq("id", accountId)
      .select()
      .single()

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to update account",
      },
    }
  }
}

/**
 * Get all accounts for a user
 * @param userId The user ID
 * @returns List of accounts or an error
 */
export async function getAccounts(userId: string): Promise<{
  data: any[] | null
  error: DatabaseError | null
}> {
  try {
    const { data, error } = await supabase
      .from("accounts")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch accounts",
      },
    }
  }
}

/**
 * Create a new subcategory
 * @param params Subcategory creation parameters
 * @returns The created subcategory or an error
 */
export async function createSubcategory(
  params: CreateSubcategoryParams
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const { data, error } = await supabase
      .from("subcategories")
      .insert({
        category_id: params.categoryId,
        name: params.name,
        description: params.description || null,
      })
      .select()
      .single()

    if (error) {
      // Handle unique constraint violation (duplicate subcategory name per category)
      if (error.code === "23505") {
        return {
          data: null,
          error: {
            message: `Subcategory "${params.name}" already exists for this category. Please use a different name.`,
            code: error.code,
          },
        }
      }

      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to create subcategory",
      },
    }
  }
}

/**
 * Update an existing category
 * @param categoryId The category ID
 * @param params Category update parameters
 * @returns The updated category or an error
 */
export async function updateCategory(
  categoryId: string,
  params: { name?: string; type?: CategoryType; description?: string }
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const updateData: { name?: string; type?: CategoryType; description?: string | null } = {}
    
    if (params.name !== undefined) {
      updateData.name = params.name
    }
    if (params.type !== undefined) {
      updateData.type = params.type
    }
    if (params.description !== undefined) {
      updateData.description = params.description || null
    }

    const { data, error } = await supabase
      .from("categories")
      .update(updateData)
      .eq("id", categoryId)
      .select()
      .single()

    if (error) {
      // Handle unique constraint violation (duplicate category name)
      if (error.code === "23505") {
        return {
          data: null,
          error: {
            message: `Category "${params.name}" already exists. Please use a different name.`,
            code: error.code,
          },
        }
      }

      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to update category",
      },
    }
  }
}

/**
 * Get all categories for a user
 * @param userId The user ID
 * @returns List of categories or an error
 */
export async function getCategories(userId: string): Promise<{
  data: any[] | null
  error: DatabaseError | null
}> {
  try {
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch categories",
      },
    }
  }
}

/**
 * Bulk create transactions
 * @param params Transactions creation parameters
 * @returns The created transactions or an error
 */
export async function bulkCreateTransactions(
  params: BulkCreateTransactionsParams
): Promise<{ data: any[] | null; error: DatabaseError | null }> {
  try {
    if (!params.transactions || params.transactions.length === 0) {
      return {
        data: null,
        error: {
          message: "No transactions to insert",
        },
      }
    }

    const { data, error } = await supabase
      .from("transactions")
      .insert(
        params.transactions.map((t) => ({
          account_id: t.accountId,
          date: t.date,
          description: t.description,
          amount: t.amount,
          auto_categorized: t.autoCategorized || false,
          category_id: t.categoryId ?? null,
        }))
      )
      .select()

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to create transactions",
      },
    }
  }
}

/**
 * Get all transactions for a user with related account, category, and subcategory info
 * @param userId The user ID
 * @returns List of transactions or an error
 */
export interface GetTransactionsOptions {
  limit?: number
  offset?: number
  accountId?: string
  categoryId?: string
  dateFrom?: string
  dateTo?: string
  description?: string
  categorized?: boolean // true = has category or subcategory, false = has neither
  autoCategorized?: boolean // true = auto_categorized = true, false = auto_categorized = false
  sortField?: "date" | "description" | "account" | "amount" | "category"
  sortDirection?: "asc" | "desc"
}

export async function getTransactions(
  userId: string,
  options?: GetTransactionsOptions
): Promise<{
  data: any[] | null
  error: DatabaseError | null
}> {
  try {
    // First get all accounts for the user
    const { data: accounts, error: accountsError } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)

    if (accountsError) {
      return {
        data: null,
        error: {
          message: accountsError.message,
          code: accountsError.code,
        },
      }
    }

    if (!accounts || accounts.length === 0) {
      return { data: [], error: null }
    }

    const accountIds = accounts.map((a) => a.id)

    // Get transactions with related data
    // Use explicit foreign key references for relationships
    let query = supabase
      .from("transactions")
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)
      .in("account_id", accountIds)

    // Apply filters
    if (options?.accountId) {
      query = query.eq("account_id", options.accountId)
    }

    if (options?.categoryId) {
      query = query.eq("category_id", options.categoryId)
    }

    if (options?.dateFrom) {
      query = query.gte("date", options.dateFrom)
    }

    if (options?.dateTo) {
      query = query.lte("date", options.dateTo)
    }

    if (options?.description) {
      query = query.ilike("description", `%${options.description}%`)
    }

    // Filter by categorized/uncategorized
    if (options?.categorized === true) {
      // Has either category or subcategory
      query = query.or("category_id.not.is.null,subcategory_id.not.is.null")
    } else if (options?.categorized === false) {
      // Has neither category nor subcategory
      query = query.is("category_id", null).is("subcategory_id", null)
    }

    // Filter by autoCategorized
    if (options?.autoCategorized === true) {
      query = query.eq("auto_categorized", true)
    } else if (options?.autoCategorized === false) {
      query = query.eq("auto_categorized", false)
    }

    // Apply sorting
    const sortField = options?.sortField || "date"
    const sortDirection = options?.sortDirection || "desc"
    
    if (sortField === "date") {
      query = query.order("date", { ascending: sortDirection === "asc" })
      query = query.order("created_at", { ascending: sortDirection === "asc" })
    } else if (sortField === "description") {
      query = query.order("description", { ascending: sortDirection === "asc" })
    } else if (sortField === "amount") {
      query = query.order("amount", { ascending: sortDirection === "asc" })
    } else if (sortField === "account") {
      // For account sorting, we'll need to sort by account_id
      query = query.order("account_id", { ascending: sortDirection === "asc" })
    } else if (sortField === "category") {
      query = query.order("category_id", { ascending: sortDirection === "asc" })
    }

    // Apply pagination if provided
    if (options?.limit !== undefined && options?.offset !== undefined) {
      query = query.range(options.offset, options.offset + options.limit - 1)
    } else if (options?.limit !== undefined) {
      query = query.limit(options.limit)
    }

    const { data, error } = await query

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch transactions",
      },
    }
  }
}

/**
 * Get the total count of transactions for a user with optional filters
 * @param userId The user ID
 * @param options Filter options (same as getTransactions)
 * @returns The total count or an error
 */
export async function getTransactionsCount(
  userId: string,
  options?: Omit<GetTransactionsOptions, "limit" | "offset" | "sortField" | "sortDirection">
): Promise<{
  data: number | null
  error: DatabaseError | null
}> {
  try {
    // First get all accounts for the user
    const { data: accounts, error: accountsError } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)

    if (accountsError) {
      return {
        data: null,
        error: {
          message: accountsError.message,
          code: accountsError.code,
        },
      }
    }

    if (!accounts || accounts.length === 0) {
      return { data: 0, error: null }
    }

    const accountIds = accounts.map((a) => a.id)

    // Build query with same filters as getTransactions
    let query = supabase
      .from("transactions")
      .select("*", { count: "exact", head: true })
      .in("account_id", accountIds)

    // Apply filters
    if (options?.accountId) {
      query = query.eq("account_id", options.accountId)
    }

    if (options?.categoryId) {
      query = query.eq("category_id", options.categoryId)
    }

    if (options?.dateFrom) {
      query = query.gte("date", options.dateFrom)
    }

    if (options?.dateTo) {
      query = query.lte("date", options.dateTo)
    }

    if (options?.description) {
      query = query.ilike("description", `%${options.description}%`)
    }

    // Filter by categorized/uncategorized
    if (options?.categorized === true) {
      // Has either category or subcategory
      query = query.or("category_id.not.is.null,subcategory_id.not.is.null")
    } else if (options?.categorized === false) {
      // Has neither category nor subcategory
      query = query.is("category_id", null).is("subcategory_id", null)
    }

    // Filter by autoCategorized
    if (options?.autoCategorized === true) {
      query = query.eq("auto_categorized", true)
    } else if (options?.autoCategorized === false) {
      query = query.eq("auto_categorized", false)
    }

    const { count, error } = await query

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data: count || 0, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch transaction count",
      },
    }
  }
}

/**
 * Update an existing subcategory
 * @param subcategoryId The subcategory ID
 * @param params Subcategory update parameters
 * @returns The updated subcategory or an error
 */
export async function updateSubcategory(
  subcategoryId: string,
  params: { name?: string; categoryId?: string; description?: string }
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const updateData: { name?: string; category_id?: string; description?: string | null } = {}
    
    if (params.name !== undefined) {
      updateData.name = params.name
    }
    if (params.categoryId !== undefined) {
      updateData.category_id = params.categoryId
    }
    if (params.description !== undefined) {
      updateData.description = params.description || null
    }

    const { data, error } = await supabase
      .from("subcategories")
      .update(updateData)
      .eq("id", subcategoryId)
      .select()
      .single()

    if (error) {
      // Handle unique constraint violation (duplicate subcategory name per category)
      if (error.code === "23505") {
        return {
          data: null,
          error: {
            message: `Subcategory "${params.name}" already exists for this category. Please use a different name.`,
            code: error.code,
          },
        }
      }

      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to update subcategory",
      },
    }
  }
}

/**
 * Get subcategories for a specific category
 * @param categoryId The category ID
 * @returns List of subcategories or an error
 */
export async function getSubcategories(categoryId: string): Promise<{
  data: any[] | null
  error: DatabaseError | null
}> {
  try {
    const { data, error } = await supabase
      .from("subcategories")
      .select("*")
      .eq("category_id", categoryId)
      .order("name", { ascending: true })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch subcategories",
      },
    }
  }
}

/**
 * Get all subcategories for a user with their category information
 * @param userId The user ID
 * @returns List of subcategories with category info or an error
 */
export async function getAllSubcategoriesForUser(userId: string): Promise<{
  data: Array<{
    id: string
    name: string
    category_id: string
    description?: string
    created_at: string
    updated_at: string
    categories: {
      id: string
      name: string
      type: string
    }
  }> | null
  error: DatabaseError | null
}> {
  try {
    // First get all categories for the user
    const { data: categories, error: categoriesError } = await supabase
      .from("categories")
      .select("id")
      .eq("user_id", userId)

    if (categoriesError) {
      return {
        data: null,
        error: {
          message: categoriesError.message,
          code: categoriesError.code,
        },
      }
    }

    if (!categories || categories.length === 0) {
      return { data: [], error: null }
    }

    const categoryIds = categories.map((c) => c.id)

    // Get all subcategories for these categories with category info
    const { data, error } = await supabase
      .from("subcategories")
      .select(`
        *,
        categories!category_id(id, name, type)
      `)
      .in("category_id", categoryIds)
      .order("created_at", { ascending: false })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch subcategories",
      },
    }
  }
}

/**
 * Update a transaction's category and/or subcategory
 * @param transactionId The transaction ID
 * @param categoryId The category ID (optional, can be null to clear)
 * @param subcategoryId The subcategory ID (optional, can be null to clear)
 * @param autoCategorized Optional: set to false when manually approving an AI-categorized transaction
 * @returns The updated transaction or an error
 */
export async function updateTransactionCategory(
  transactionId: string,
  categoryId: string | null,
  subcategoryId: string | null,
  autoCategorized?: boolean
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const updateData: { category_id?: string | null; subcategory_id?: string | null; auto_categorized?: boolean } = {}

    if (categoryId !== undefined) {
      updateData.category_id = categoryId
    }

    // If category is being cleared or changed, clear subcategory.
    // Clearing category must also clear auto_categorized so the row does not linger
    // in the "auto" queue as uncategorized-but-flagged.
    // If category is set, only update subcategory if provided.
    if (categoryId === null) {
      updateData.subcategory_id = null
      updateData.auto_categorized = false
    } else if (subcategoryId !== undefined) {
      updateData.subcategory_id = subcategoryId
    }

    // When manually updating a transaction, set autoCategorized to false.
    // Explicit caller value wins over the implicit clear above.
    if (autoCategorized !== undefined) {
      updateData.auto_categorized = autoCategorized
    }

    const { data, error } = await supabase
      .from("transactions")
      .update(updateData)
      .eq("id", transactionId)
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)
      .single()

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to update transaction",
      },
    }
  }
}

/**
 * Bulk update transactions' category and/or subcategory
 * @param transactionIds Array of transaction IDs to update
 * @param categoryId The category ID (optional, can be null to clear)
 * @param subcategoryId The subcategory ID (optional, can be null to clear)
 * @param autoCategorized Optional: set to false when manually approving AI-categorized transactions
 * @returns The updated transactions or an error
 */
export async function bulkUpdateTransactionCategory(
  transactionIds: string[],
  categoryId: string | null,
  subcategoryId: string | null,
  autoCategorized?: boolean
): Promise<{ data: any[] | null; error: DatabaseError | null }> {
  try {
    if (!transactionIds || transactionIds.length === 0) {
      return {
        data: null,
        error: {
          message: "No transactions to update",
        },
      }
    }

    const updateData: { category_id?: string | null; subcategory_id?: string | null; auto_categorized?: boolean } = {}

    if (categoryId !== undefined) {
      updateData.category_id = categoryId
    }

    // Clearing category must also clear auto_categorized (see single-update variant above).
    if (categoryId === null) {
      updateData.subcategory_id = null
      updateData.auto_categorized = false
    } else if (subcategoryId !== undefined) {
      updateData.subcategory_id = subcategoryId
    }

    // When manually updating transactions, set autoCategorized to false.
    // Explicit caller value wins over the implicit clear above.
    if (autoCategorized !== undefined) {
      updateData.auto_categorized = autoCategorized
    }

    const { data, error } = await supabase
      .from("transactions")
      .update(updateData)
      .in("id", transactionIds)
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to bulk update transactions",
      },
    }
  }
}

/**
 * Approve a single transaction (set auto_categorized to false)
 * @param transactionId The transaction ID
 * @returns The updated transaction or an error
 */
export async function approveTransaction(
  transactionId: string
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    const { data, error } = await supabase
      .from("transactions")
      .update({ auto_categorized: false })
      .eq("id", transactionId)
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)
      .single()

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to approve transaction",
      },
    }
  }
}

/**
 * Bulk approve transactions (set auto_categorized to false)
 * @param transactionIds Array of transaction IDs to approve
 * @returns The updated transactions or an error
 */
export async function bulkApproveTransactions(
  transactionIds: string[]
): Promise<{ data: any[] | null; error: DatabaseError | null }> {
  try {
    if (!transactionIds || transactionIds.length === 0) {
      return {
        data: null,
        error: {
          message: "No transactions to approve",
        },
      }
    }

    const { data, error } = await supabase
      .from("transactions")
      .update({ auto_categorized: false })
      .in("id", transactionIds)
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to bulk approve transactions",
      },
    }
  }
}

/**
 * Bulk auto-categorize transactions (set categories and auto_categorized = true)
 * @param categorizations Array of objects with transactionId, categoryId, and optional subcategoryId
 * @returns The updated transactions or an error
 */
export async function bulkAutoCategorizeTransactions(
  categorizations: Array<{
    transactionId: string
    categoryId: string
    subcategoryId: string | null
  }>
): Promise<{ data: any[] | null; error: DatabaseError | null }> {
  try {
    if (!categorizations || categorizations.length === 0) {
      return {
        data: null,
        error: {
          message: "No categorizations to apply",
        },
      }
    }

    // Update each transaction individually to handle different category/subcategory combinations
    const updatePromises = categorizations.map(async (cat) => {
      const updateData: { category_id: string; subcategory_id?: string | null; auto_categorized: boolean } = {
        category_id: cat.categoryId,
        auto_categorized: true,
      }

      if (cat.subcategoryId !== null && cat.subcategoryId !== undefined) {
        updateData.subcategory_id = cat.subcategoryId
      } else {
        updateData.subcategory_id = null
      }

      const { data, error } = await supabase
        .from("transactions")
        .update(updateData)
        .eq("id", cat.transactionId)
        .select(`
          *,
          accounts!account_id(id, name, type),
          categories!category_id(id, name, type),
          subcategories!subcategory_id(id, name)
        `)
        .single()

      if (error) {
        console.error(`Error updating transaction ${cat.transactionId}:`, error)
        return null
      }

      return data
    })

    const results = await Promise.all(updatePromises)
    const successfulUpdates = results.filter((r) => r !== null)

    if (successfulUpdates.length === 0) {
      return {
        data: null,
        error: {
          message: "Failed to update any transactions",
        },
      }
    }

    return { data: successfulUpdates, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to bulk auto-categorize transactions",
      },
    }
  }
}

/**
 * Get transactions for P&L report (excludes TRANSFER category types)
 * @param userId The user ID
 * @param startDate Start date of the month (YYYY-MM-DD)
 * @param endDate End date of the month (YYYY-MM-DD)
 * @returns List of transactions with category info or an error
 */
export async function getTransactionsForPL(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  data: any[] | null
  error: DatabaseError | null
}> {
  try {
    // First get all accounts for the user
    const { data: accounts, error: accountsError } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)

    if (accountsError) {
      return {
        data: null,
        error: {
          message: accountsError.message,
          code: accountsError.code,
        },
      }
    }

    if (!accounts || accounts.length === 0) {
      return { data: [], error: null }
    }

    const accountIds = accounts.map((a) => a.id)

    // Get transactions with category info, excluding TRANSFER types and autoCategorized transactions
    const { data, error } = await supabase
      .from("transactions")
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)
      .in("account_id", accountIds)
      .gte("date", startDate)
      .lte("date", endDate)
      .not("category_id", "is", null)
      .eq("auto_categorized", false)
      .order("date", { ascending: true })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    // Filter out TRANSFER category types in application code
    // (Supabase doesn't support filtering on joined table fields easily)
    const filteredData = data?.filter(
      (t) => t.categories && t.categories.type !== "TRANSFER"
    ) || []

    return { data: filteredData, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch transactions for P&L",
      },
    }
  }
}

/**
 * Get all transactions for reconciliation (including transfers, uncategorized, and auto-categorized)
 * This helps identify the gap between Balance Sheet changes and P&L
 * @param userId The user ID
 * @param startDate The start date (YYYY-MM-DD)
 * @param endDate The end date (YYYY-MM-DD)
 * @returns All transactions with their category info or an error
 */
export async function getTransactionsForReconciliation(
  userId: string,
  startDate: string,
  endDate: string
): Promise<{
  data: {
    transfers: any[]
    uncategorized: any[]
    autoCategorized: any[]
    all: any[]
  } | null
  error: DatabaseError | null
}> {
  try {
    // First get all accounts for the user
    const { data: accounts, error: accountsError } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)

    if (accountsError) {
      return {
        data: null,
        error: {
          message: accountsError.message,
          code: accountsError.code,
        },
      }
    }

    if (!accounts || accounts.length === 0) {
      return { 
        data: { transfers: [], uncategorized: [], autoCategorized: [], all: [] }, 
        error: null 
      }
    }

    const accountIds = accounts.map((a) => a.id)

    // Get ALL transactions in the date range (no filters)
    const { data, error } = await supabase
      .from("transactions")
      .select(`
        *,
        accounts!account_id(id, name, type),
        categories!category_id(id, name, type),
        subcategories!subcategory_id(id, name)
      `)
      .in("account_id", accountIds)
      .gte("date", startDate)
      .lte("date", endDate)
      .order("date", { ascending: true })

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    const allTransactions = data || []

    // Categorize transactions — mutually exclusive buckets so sums can be added
    // without double-counting. A TRANSFER auto-categorized row must not appear
    // in both `transfers` and `autoCategorized`; likewise uncategorized stands alone.
    const transfers = allTransactions.filter(
      (t) => t.categories && t.categories.type === "TRANSFER"
    )

    const uncategorized = allTransactions.filter(
      (t) => !t.category_id
    )

    const autoCategorized = allTransactions.filter(
      (t) =>
        t.auto_categorized === true &&
        t.category_id !== null &&
        t.categories?.type !== "TRANSFER"
    )

    return { 
      data: { 
        transfers, 
        uncategorized, 
        autoCategorized, 
        all: allTransactions 
      }, 
      error: null 
    }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch transactions for reconciliation",
      },
    }
  }
}

/**
 * Get account balances as of a specific date
 * @param userId The user ID
 * @param asOfDate The date to calculate balances as of (YYYY-MM-DD)
 * @returns List of accounts with their balances or an error
 */
export async function getAccountBalancesAsOf(
  userId: string,
  asOfDate: string
): Promise<{
  data: Array<{
    id: string
    name: string
    type: AccountType
    opening_balance: number
    balance: number
  }> | null
  error: DatabaseError | null
}> {
  try {
    // Get all accounts for the user
    const { data: accounts, error: accountsError } = await supabase
      .from("accounts")
      .select("id, name, type, opening_balance")
      .eq("user_id", userId)

    if (accountsError) {
      return {
        data: null,
        error: {
          message: accountsError.message,
          code: accountsError.code,
        },
      }
    }

    if (!accounts || accounts.length === 0) {
      return { data: [], error: null }
    }

    // For each account, calculate balance = opening_balance + sum of transactions up to asOfDate.
    // Uses paginating helper to avoid the 1000-row Supabase cap.
    const accountBalances = await Promise.all(
      accounts.map(async (account) => {
        const sum = await sumAccountTransactions(account.id, asOfDate)
        if (sum.error) {
          throw new Error(sum.error.message)
        }
        const transactionSum = sum.data ?? 0
        const balance = parseFloat(account.opening_balance.toString()) + transactionSum

        return {
          id: account.id,
          name: account.name,
          type: account.type as AccountType,
          opening_balance: parseFloat(account.opening_balance.toString()),
          balance,
        }
      })
    )

    return { data: accountBalances, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to fetch account balances",
      },
    }
  }
}

/**
 * Get user settings (currency, etc.)
 * @param userId The user ID
 * @returns User settings or an error
 */
export async function getUserSettings(userId: string): Promise<{
  data: { currency: string; openrouter_key?: string } | null
  error: DatabaseError | null
}> {
  try {
    const { data, error } = await supabase
      .from("user_settings")
      .select("currency, openrouter_key")
      .eq("user_id", userId)
      .single()

    if (error) {
      // If no settings exist, return default
      if (error.code === "PGRST116") {
        return {
          data: { currency: "USD", openrouter_key: undefined },
          error: null,
        }
      }
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    // Log for debugging - show exactly what we got from database
    console.log("getUserSettings - Raw Supabase response:", {
      hasData: !!data,
      dataKeys: data ? Object.keys(data) : [],
      openrouter_key_raw: data?.openrouter_key,
      openrouter_key_type: typeof data?.openrouter_key,
      openrouter_key_length: data?.openrouter_key ? data.openrouter_key.length : 0,
      openrouter_key_preview: data?.openrouter_key && typeof data.openrouter_key === "string" 
        ? `${data.openrouter_key.substring(0, 20)}...` 
        : data?.openrouter_key
    });
    
    // Ensure openrouter_key is properly returned
    const settingsData = data || { currency: "USD", openrouter_key: null }
    
    return { 
      data: {
        currency: settingsData.currency || "USD",
        // Return the value as-is from database (could be string, null, or undefined)
        openrouter_key: settingsData.openrouter_key
      }, 
      error: null 
    }
  } catch (error: any) {
    return {
      data: { currency: "USD", openrouter_key: undefined },
      error: null, // Return default on error
    }
  }
}

/**
 * Update or create user settings
 * @param userId The user ID
 * @param currency The currency code (e.g., 'USD', 'EUR', 'INR')
 * @param openrouterKey Optional OpenRouter API key
 * @returns The updated settings or an error
 */
export async function updateUserSettings(
  userId: string,
  currency: string,
  openrouterKey?: string
): Promise<{ data: any | null; error: DatabaseError | null }> {
  try {
    // Try to update existing settings
    const { data: existing, error: selectError } = await supabase
      .from("user_settings")
      .select("id")
      .eq("user_id", userId)
      .single()

    const settingsData: { user_id: string; currency: string; openrouter_key?: string | null } = {
      user_id: userId,
      currency,
    }
    if (openrouterKey !== undefined) {
      settingsData.openrouter_key = openrouterKey || null
    }

    if (selectError && selectError.code === "PGRST116") {
      // No existing settings, create new
      const { data, error } = await supabase
        .from("user_settings")
        .insert(settingsData)
        .select()
        .single()

      if (error) {
        return {
          data: null,
          error: {
            message: error.message,
            code: error.code,
          },
        }
      }

      return { data, error: null }
    } else if (selectError) {
      return {
        data: null,
        error: {
          message: selectError.message,
          code: selectError.code,
        },
      }
    } else {
      // Update existing settings
      const updateData: { currency: string; openrouter_key?: string | null } = { currency }
      if (openrouterKey !== undefined) {
        updateData.openrouter_key = openrouterKey || null
      }
      const { data, error } = await supabase
        .from("user_settings")
        .update(updateData)
        .eq("user_id", userId)
        .select()
        .single()

      if (error) {
        return {
          data: null,
          error: {
            message: error.message,
            code: error.code,
          },
        }
      }

      return { data, error: null }
    }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to update user settings",
      },
    }
  }
}

/**
 * Delete a transaction
 * @param transactionId The transaction ID to delete
 * @returns Success status or an error
 */
export async function deleteTransaction(
  transactionId: string
): Promise<{ data: boolean | null; error: DatabaseError | null }> {
  try {
    const { error } = await supabase
      .from("transactions")
      .delete()
      .eq("id", transactionId)

    if (error) {
      return {
        data: null,
        error: {
          message: error.message,
          code: error.code,
        },
      }
    }

    return { data: true, error: null }
  } catch (error: any) {
    return {
      data: null,
      error: {
        message: error.message || "Failed to delete transaction",
      },
    }
  }
}

// ============================================
// Reconciliations
// ============================================

/**
 * Computed balance for a single account = opening_balance + SUM(stored amount of txns up to asOf).
 * If asOf is omitted, all transactions are included (current balance).
 *
 * Integrity note: this function is authoritative for reconciliation. If asOf is provided the caller
 * is asserting "balance on this date" — transactions strictly after asOf MUST be excluded.
 */
export async function getAccountBalance(
  accountId: string,
  asOf?: string,
): Promise<{ data: { balance: number; opening_balance: number; type: string; name: string; as_of: string | null } | null; error: { message: string } | null }> {
  try {
    const { data: account, error: accountErr } = await supabase
      .from("accounts")
      .select("id, name, type, opening_balance")
      .eq("id", accountId)
      .single()

    if (accountErr || !account) {
      return { data: null, error: { message: accountErr?.message || "Account not found" } }
    }

    const sum = await sumAccountTransactions(accountId, asOf)
    if (sum.error) {
      return { data: null, error: sum.error }
    }
    const opening = parseFloat(account.opening_balance.toString())
    return {
      data: {
        balance: opening + (sum.data ?? 0),
        opening_balance: opening,
        type: account.type,
        name: account.name,
        as_of: asOf ?? null,
      },
      error: null,
    }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to compute balance" } }
  }
}

/**
 * Sum stored `amount` across all transactions for an account (optionally up to a date),
 * paginating past Supabase's default 1000-row cap. Authoritative for balance math.
 */
async function sumAccountTransactions(
  accountId: string,
  asOf?: string,
): Promise<{ data: number | null; error: { message: string } | null }> {
  try {
    const pageSize = 1000
    let total = 0
    let offset = 0
    for (let i = 0; i < 100; i++) {
      let q = supabase
        .from("transactions")
        .select("amount")
        .eq("account_id", accountId)
        .range(offset, offset + pageSize - 1)
      if (asOf) q = q.lte("date", asOf)
      const { data, error } = await q
      if (error) return { data: null, error: { message: error.message } }
      const page = data || []
      for (const t of page) total += parseFloat(t.amount.toString())
      if (page.length < pageSize) break
      offset += pageSize
    }
    return { data: total, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to sum transactions" } }
  }
}

export async function createReconciliation(params: {
  accountId: string
  asOf: string
  statementBalance: number
  computedBalance: number
  note?: string | null
}): Promise<{ data: any; error: { message: string } | null }> {
  try {
    const delta = params.statementBalance - params.computedBalance
    const { data, error } = await supabase
      .from("reconciliations")
      .insert({
        account_id: params.accountId,
        as_of: params.asOf,
        statement_balance: params.statementBalance,
        computed_balance: params.computedBalance,
        delta,
        note: params.note ?? null,
      })
      .select()
      .single()

    if (error) {
      return { data: null, error: { message: error.message } }
    }
    return { data, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to save reconciliation" } }
  }
}

/**
 * Replace the reconciliation entry for an account at a specific date (the
 * Monthly Recon report writes one entry per account per month-end).
 *
 * Implemented as delete-then-insert: the reconciliations table has SELECT /
 * INSERT / DELETE RLS policies but no UPDATE policy, so an update would
 * silently match zero rows. Passing statementBalance = null just deletes.
 */
export async function upsertReconciliation(params: {
  accountId: string
  asOf: string
  statementBalance: number | null
  computedBalance: number
  note?: string | null
}): Promise<{ data: any; error: { message: string } | null }> {
  try {
    const { error: delErr } = await supabase
      .from("reconciliations")
      .delete()
      .eq("account_id", params.accountId)
      .eq("as_of", params.asOf)
    if (delErr) {
      return { data: null, error: { message: delErr.message } }
    }
    if (params.statementBalance === null) {
      return { data: null, error: null }
    }
    return createReconciliation({
      accountId: params.accountId,
      asOf: params.asOf,
      statementBalance: params.statementBalance,
      computedBalance: params.computedBalance,
      note: params.note ?? null,
    })
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to save reconciliation" } }
  }
}

// ---------------------------------------------------------------------------
// Import presets — remember a bank's column mapping per account so re-imports
// need no re-mapping. See migrations/001_import_presets.sql.
// ---------------------------------------------------------------------------

export interface ImportPresetRecord {
  id: string
  account_id: string
  header_signature: string
  mapping: MappingConfig
  amount_mode: AmountMode
}

/** Fetch the saved mapping preset for an account + CSV header signature, if any. */
export async function getImportPreset(
  accountId: string,
  headerSignature: string,
): Promise<{ data: ImportPresetRecord | null; error: { message: string } | null }> {
  try {
    if (!accountId || !headerSignature) return { data: null, error: null }
    const { data, error } = await supabase
      .from("import_presets")
      .select("id, account_id, header_signature, mapping, amount_mode")
      .eq("account_id", accountId)
      .eq("header_signature", headerSignature)
      .maybeSingle()
    if (error) return { data: null, error: { message: error.message } }
    return { data: (data as ImportPresetRecord) ?? null, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to fetch import preset" } }
  }
}

/** Create or update the mapping preset for an account + CSV header signature. */
export async function upsertImportPreset(params: {
  accountId: string
  headerSignature: string
  mapping: MappingConfig
  amountMode: AmountMode
}): Promise<{ data: any; error: { message: string } | null }> {
  try {
    if (!params.accountId || !params.headerSignature) {
      return { data: null, error: { message: "Cannot save a preset without an account and CSV headers" } }
    }
    const { data, error } = await supabase
      .from("import_presets")
      .upsert(
        {
          account_id: params.accountId,
          header_signature: params.headerSignature,
          mapping: params.mapping,
          amount_mode: params.amountMode,
        },
        { onConflict: "account_id,header_signature" },
      )
      .select()
      .single()
    if (error) return { data: null, error: { message: error.message } }
    return { data, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to save import preset" } }
  }
}

/**
 * Fetch existing transactions for an account within a date range (inclusive),
 * as { date, description, amount } in STORED sign — for duplicate detection.
 * Paginates past Supabase's 1000-row cap.
 */
export async function getTransactionsForDuplicateCheck(
  accountId: string,
  dateFrom: string,
  dateTo: string,
): Promise<{ data: { date: string; description: string; amount: number }[] | null; error: { message: string } | null }> {
  try {
    const pageSize = 1000
    const all: { date: string; description: string; amount: number }[] = []
    let offset = 0
    for (let i = 0; i < 100; i++) {
      const { data, error } = await supabase
        .from("transactions")
        .select("date, description, amount")
        .eq("account_id", accountId)
        .gte("date", dateFrom)
        .lte("date", dateTo)
        .range(offset, offset + pageSize - 1)
      if (error) return { data: null, error: { message: error.message } }
      const page = data || []
      for (const t of page) {
        all.push({ date: t.date, description: t.description, amount: parseFloat(t.amount.toString()) })
      }
      if (page.length < pageSize) break
      offset += pageSize
    }
    return { data: all, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to fetch transactions for duplicate check" } }
  }
}

/**
 * Fetch ALL transactions for a user, paginating past Supabase's default 1000-row cap.
 * Use this for audit / integrity checks that must see the full dataset.
 */
export async function getAllTransactions(
  userId: string,
  options?: Omit<GetTransactionsOptions, "limit" | "offset">,
): Promise<{ data: any[] | null; error: DatabaseError | null }> {
  try {
    const pageSize = 1000
    const all: any[] = []
    let offset = 0
    // Hard upper bound just in case (covers 100k rows at 1k/page).
    for (let i = 0; i < 100; i++) {
      const { data, error } = await getTransactions(userId, {
        ...options,
        limit: pageSize,
        offset,
      })
      if (error) return { data: null, error }
      const page = data || []
      all.push(...page)
      if (page.length < pageSize) break
      offset += pageSize
    }
    return { data: all, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to fetch all transactions" } }
  }
}

/**
 * Recompute `computed_balance` and `delta` for every reconciliation belonging to the user,
 * using the authoritative `getAccountBalance(accountId, as_of)` — same source audit checks use.
 * Use after deletes or backdated imports that may have invalidated stored deltas.
 */
export async function recomputeReconciliations(
  userId: string,
): Promise<{ data: { updated: number } | null; error: { message: string } | null }> {
  try {
    const { data: userAccounts, error: acctErr } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)
    if (acctErr) return { data: null, error: { message: acctErr.message } }
    const accountIds = (userAccounts || []).map((a) => a.id)
    if (accountIds.length === 0) return { data: { updated: 0 }, error: null }

    const { data: recs, error: recErr } = await supabase
      .from("reconciliations")
      .select("id, account_id, as_of, statement_balance")
      .in("account_id", accountIds)
    if (recErr) return { data: null, error: { message: recErr.message } }
    if (!recs || recs.length === 0) return { data: { updated: 0 }, error: null }

    let updated = 0
    for (const r of recs) {
      const { data: bal } = await getAccountBalance(r.account_id, r.as_of)
      if (!bal) continue
      const stmt = parseFloat(r.statement_balance.toString())
      const computed = bal.balance
      const delta = stmt - computed
      const { error: upErr } = await supabase
        .from("reconciliations")
        .update({ computed_balance: computed, delta })
        .eq("id", r.id)
      if (!upErr) updated += 1
    }
    return { data: { updated }, error: null }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to recompute reconciliations" } }
  }
}

export async function getReconciliations(userId: string): Promise<{
  data: Array<{
    id: string
    account_id: string
    as_of: string
    statement_balance: number
    computed_balance: number
    delta: number
    note: string | null
    created_at: string
    accounts: { id: string; name: string; type: string } | null
  }> | null
  error: { message: string } | null
}> {
  try {
    const { data: userAccounts, error: acctErr } = await supabase
      .from("accounts")
      .select("id")
      .eq("user_id", userId)

    if (acctErr) {
      return { data: null, error: { message: acctErr.message } }
    }

    const accountIds = (userAccounts || []).map((a) => a.id)
    if (accountIds.length === 0) {
      return { data: [], error: null }
    }

    const { data, error } = await supabase
      .from("reconciliations")
      .select(`*, accounts!account_id(id, name, type)`)
      .in("account_id", accountIds)
      .order("as_of", { ascending: false })

    if (error) {
      return { data: null, error: { message: error.message } }
    }

    return {
      data: (data || []).map((r: any) => ({
        ...r,
        statement_balance: parseFloat(r.statement_balance.toString()),
        computed_balance: parseFloat(r.computed_balance.toString()),
        delta: parseFloat(r.delta.toString()),
      })),
      error: null,
    }
  } catch (e: any) {
    return { data: null, error: { message: e.message || "Failed to fetch reconciliations" } }
  }
}

