"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import {
	getTransactions,
	getTransactionsCount,
	getCategories,
	getSubcategories,
	updateTransactionCategory,
	bulkUpdateTransactionCategory,
	approveTransaction,
	bulkApproveTransactions,
	bulkAutoCategorizeTransactions,
	getAllSubcategoriesForUser,
	getUserSettings,
	getAccounts,
	deleteTransaction,
} from "@/lib/database";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getNaturalAmount } from "@/lib/amounts";
import {
	CATEGORIZATION_MODEL,
	CATEGORIZATION_TEMPERATURE,
	CATEGORIZATION_SYSTEM_PROMPT,
	buildCategorizationPrompt,
	type ExampleCategorizedTransaction,
} from "@/lib/categorization";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Navigation } from "@/components/navigation";

interface Transaction {
	id: string;
	date: string;
	description: string;
	amount: number;
	category_id: string | null;
	subcategory_id: string | null;
	auto_categorized: boolean;
	accounts: {
		id: string;
		name: string;
		type: string;
	} | null;
	categories: {
		id: string;
		name: string;
		type: string;
	} | null;
	subcategories: {
		id: string;
		name: string;
	} | null;
}


type SortField = "date" | "description" | "account" | "amount" | "category";
type SortDirection = "asc" | "desc";

export default function TransactionsPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);
	const [transactions, setTransactions] = useState<Transaction[]>([]);
	const [categories, setCategories] = useState<Array<{ id: string; name: string; type: string }>>([]);
	const [accounts, setAccounts] = useState<Array<{ id: string; name: string; type: string }>>([]);
	const [subcategoriesMap, setSubcategoriesMap] = useState<Record<string, Array<{ id: string; name: string }>>>({});
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [updatingTransactionId, setUpdatingTransactionId] = useState<string | null>(null);
	const [currency, setCurrency] = useState<string>("USD");

	// Sorting state
	const [sortField, setSortField] = useState<SortField>("date");
	const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

	// Filtering state (input values - not applied until button is clicked)
	const [filterAccount, setFilterAccount] = useState<string>("all");
	const [filterCategory, setFilterCategory] = useState<string>("all");
	const [filterDateFrom, setFilterDateFrom] = useState<string>("");
	const [filterDateTo, setFilterDateTo] = useState<string>("");
	const [filterDescription, setFilterDescription] = useState<string>("");

	// Applied filter state (used for API calls)
	const [appliedFilterAccount, setAppliedFilterAccount] = useState<string>("all");
	const [appliedFilterCategory, setAppliedFilterCategory] = useState<string>("all");
	const [appliedFilterDateFrom, setAppliedFilterDateFrom] = useState<string>("");
	const [appliedFilterDateTo, setAppliedFilterDateTo] = useState<string>("");
	const [appliedFilterDescription, setAppliedFilterDescription] = useState<string>("");

	const [showFilters, setShowFilters] = useState<boolean>(false);
	// Real installs land on "uncategorized" (the post-import workflow). The demo has
	// everything pre-categorized, so it lands on "categorized" to show the data.
	const [activeTab, setActiveTab] = useState<"categorized" | "uncategorized" | "autocategorized">(
		process.env.NEXT_PUBLIC_DEMO_EMAIL && process.env.NEXT_PUBLIC_DEMO_PASSWORD ? "categorized" : "uncategorized",
	);
	const [approvingTransactionId, setApprovingTransactionId] = useState<string | null>(null);
	const [bulkApproving, setBulkApproving] = useState(false);
	const [autoCategorizing, setAutoCategorizing] = useState(false);
	const [deletingTransactionId, setDeletingTransactionId] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

	// Pagination state
	const [currentPage, setCurrentPage] = useState<number>(1);
	const [pageSize] = useState<number>(100);
	const [totalCount, setTotalCount] = useState<number>(0);

	// Bulk selection state
	const [selectedTransactions, setSelectedTransactions] = useState<Set<string>>(new Set());
	const [bulkUpdating, setBulkUpdating] = useState(false);
	const [bulkCategoryId, setBulkCategoryId] = useState<string | null>(null);
	const [bulkSubcategoryId, setBulkSubcategoryId] = useState<string | null>(null);

	// Get current user and listen for auth changes
	useEffect(() => {
		async function getUser() {
			try {
				const {
					data: { user },
					error,
				} = await supabase.auth.getUser();
				if (error) {
					console.error("Error getting user:", error);
					setUserId(null);
				} else {
					setUserId(user?.id || null);
				}
			} catch (error) {
				console.error("Error in getUser:", error);
				setUserId(null);
			} finally {
				setAuthLoading(false);
			}
		}

		getUser();

		const {
			data: { subscription },
		} = supabase.auth.onAuthStateChange((_event, session) => {
			setUserId(session?.user?.id || null);
			setAuthLoading(false);

			if (!session?.user && !authLoading) {
				router.push("/signin");
			}
		});

		return () => {
			subscription.unsubscribe();
		};
	}, [router, authLoading]);

	// Fetch user settings (currency) when user is available
	useEffect(() => {
		async function fetchUserSettings() {
			if (!userId) {
				setCurrency("USD");
				return;
			}

			try {
				const { data, error } = await getUserSettings(userId);
				if (error) {
					console.error("Error fetching user settings:", error);
				} else if (data) {
					setCurrency(data.currency);
				}
			} catch (error) {
				console.error("Error in fetchUserSettings:", error);
			}
		}

		fetchUserSettings();
	}, [userId]);

	// Fetch accounts when user is available
	useEffect(() => {
		async function fetchAccounts() {
			if (!userId) {
				setAccounts([]);
				return;
			}

			try {
				const { data, error } = await getAccounts(userId);
				if (error) {
					console.error("Error fetching accounts:", error);
				} else if (data) {
					setAccounts(data);
				}
			} catch (error: any) {
				console.error("Error in fetchAccounts:", error);
			}
		}

		fetchAccounts();
	}, [userId]);

	// Fetch categories when user is available
	useEffect(() => {
		async function fetchCategories() {
			if (!userId) {
				setCategories([]);
				return;
			}

			try {
				const { data, error } = await getCategories(userId);
				if (error) {
					console.error("Error fetching categories:", error);
					setError(`Error loading categories: ${error.message}`);
				} else if (data) {
					setCategories(data);
					// Pre-fetch subcategories for all categories
					const subcategories: Record<string, Array<{ id: string; name: string }>> = {};
					for (const category of data) {
						const { data: subs, error: subsError } = await getSubcategories(category.id);
						if (!subsError && subs) {
							subcategories[category.id] = subs;
						}
					}
					setSubcategoriesMap(subcategories);
				}
			} catch (error: any) {
				console.error("Error in fetchCategories:", error);
				setError("Failed to load categories");
			}
		}

		fetchCategories();
	}, [userId]);

	// Handle applying filters
	const handleApplyFilters = () => {
		setAppliedFilterAccount(filterAccount);
		setAppliedFilterCategory(filterCategory);
		setAppliedFilterDateFrom(filterDateFrom);
		setAppliedFilterDateTo(filterDateTo);
		setAppliedFilterDescription(filterDescription);
		setCurrentPage(1); // Reset to first page when applying filters
	};

	// Handle clearing filters
	const handleClearFilters = () => {
		setFilterAccount("all");
		setFilterCategory("all");
		setFilterDateFrom("");
		setFilterDateTo("");
		setFilterDescription("");
		setAppliedFilterAccount("all");
		setAppliedFilterCategory("all");
		setAppliedFilterDateFrom("");
		setAppliedFilterDateTo("");
		setAppliedFilterDescription("");
		setCurrentPage(1);
	};

	// Build filter options from applied state
	const filterOptions = useMemo(() => {
		const options: any = {
			accountId: appliedFilterAccount !== "all" ? appliedFilterAccount : undefined,
			categoryId: appliedFilterCategory !== "all" ? appliedFilterCategory : undefined,
			dateFrom: appliedFilterDateFrom || undefined,
			dateTo: appliedFilterDateTo || undefined,
			description: appliedFilterDescription || undefined,
			sortField: sortField,
			sortDirection: sortDirection,
		};

		// Handle tab-based filtering
		if (activeTab === "categorized") {
			options.categorized = true;
			options.autoCategorized = false; // Only show manually approved categorized transactions
		} else if (activeTab === "uncategorized") {
			options.categorized = false;
		} else if (activeTab === "autocategorized") {
			options.autoCategorized = true; // Show only AI-categorized transactions
		}

		return options;
	}, [
		appliedFilterAccount,
		appliedFilterCategory,
		appliedFilterDateFrom,
		appliedFilterDateTo,
		appliedFilterDescription,
		activeTab,
		sortField,
		sortDirection,
	]);

	// Reset to page 1 when applied filters or tab/sort change
	useEffect(() => {
		setCurrentPage(1);
	}, [
		appliedFilterAccount,
		appliedFilterCategory,
		appliedFilterDateFrom,
		appliedFilterDateTo,
		appliedFilterDescription,
		activeTab,
		sortField,
		sortDirection,
	]);

	// Fetch total count when user or filters change
	useEffect(() => {
		async function fetchCount() {
			if (!userId) {
				setTotalCount(0);
				return;
			}

			try {
				const { data, error } = await getTransactionsCount(userId, filterOptions);
				if (error) {
					console.error("Error fetching transaction count:", error);
				} else if (data !== null) {
					setTotalCount(data);
				}
			} catch (error: any) {
				console.error("Error in fetchCount:", error);
			}
		}

		fetchCount();
	}, [userId, filterOptions]);

	// Fetch transactions when user, page, or filters change
	useEffect(() => {
		async function fetchTransactions() {
			if (!userId) {
				setTransactions([]);
				return;
			}

			setLoading(true);
			setError(null);

			try {
				const offset = (currentPage - 1) * pageSize;
				const { data, error } = await getTransactions(userId, {
					...filterOptions,
					limit: pageSize,
					offset: offset,
				});
				if (error) {
					console.error("Error fetching transactions:", error);
					setError(`Error loading transactions: ${error.message}`);
				} else if (data) {
					setTransactions(data);
				}
			} catch (error: any) {
				console.error("Error in fetchTransactions:", error);
				setError("Failed to load transactions");
			} finally {
				setLoading(false);
			}
		}

		fetchTransactions();
	}, [userId, currentPage, pageSize, filterOptions]);

	// Handle category change
	const handleCategoryChange = async (transactionId: string, categoryId: string | null) => {
		setUpdatingTransactionId(transactionId);

		try {
			// If category is being set, fetch its subcategories if not already loaded
			if (categoryId && !subcategoriesMap[categoryId]) {
				const { data: subs, error: subsError } = await getSubcategories(categoryId);
				if (!subsError && subs) {
					setSubcategoriesMap((prev) => ({
						...prev,
						[categoryId]: subs,
					}));
				}
			}

			// Update transaction - clear subcategory if category is cleared
			// In autocategorized tab, keep auto_categorized as true until user clicks approve
			// In other tabs, set autoCategorized to false when manually updating
			const shouldKeepAutoCategorized = activeTab === "autocategorized";
			const { data, error } = await updateTransactionCategory(
				transactionId,
				categoryId,
				categoryId ? null : null, // Clear subcategory when category changes
				shouldKeepAutoCategorized ? undefined : false, // Keep auto_categorized true in autocategorized tab, false otherwise
			);

			if (error) {
				setError(`Error updating transaction: ${error.message}`);
				return;
			}

			// Update local state
			// In autocategorized tab, update the transaction but keep it in the list
			// In other tabs, update normally
			setTransactions((prev) =>
				prev.map((t) => {
					if (t.id === transactionId) {
						return {
							...t,
							categories: data?.categories || null,
							subcategories: null, // Clear subcategory when category changes
							category_id: categoryId,
							subcategory_id: null,
							auto_categorized: shouldKeepAutoCategorized ? t.auto_categorized : false, // Keep auto_categorized in autocategorized tab
						};
					}
					return t;
				}),
			);
		} catch (error: any) {
			setError(`Failed to update category: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setUpdatingTransactionId(null);
		}
	};

	// Handle subcategory change
	const handleSubcategoryChange = async (transactionId: string, subcategoryId: string | null) => {
		setUpdatingTransactionId(transactionId);

		try {
			const transaction = transactions.find((t) => t.id === transactionId);
			if (!transaction) {
				setError("Transaction not found");
				return;
			}

			// In autocategorized tab, keep auto_categorized as true until user clicks approve
			// In other tabs, set autoCategorized to false when manually updating
			const shouldKeepAutoCategorized = activeTab === "autocategorized";
			const { data, error } = await updateTransactionCategory(
				transactionId,
				transaction.category_id,
				subcategoryId,
				shouldKeepAutoCategorized ? undefined : false, // Keep auto_categorized true in autocategorized tab, false otherwise
			);

			if (error) {
				setError(`Error updating transaction: ${error.message}`);
				return;
			}

			// Update local state
			// In autocategorized tab, update the transaction but keep it in the list
			// In other tabs, update normally
			setTransactions((prev) =>
				prev.map((t) => {
					if (t.id === transactionId) {
						return {
							...t,
							subcategories: data?.subcategories || null,
							subcategory_id: subcategoryId,
							auto_categorized: shouldKeepAutoCategorized ? t.auto_categorized : false, // Keep auto_categorized in autocategorized tab
						};
					}
					return t;
				}),
			);
		} catch (error: any) {
			setError(`Failed to update subcategory: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setUpdatingTransactionId(null);
		}
	};

	// Handle bulk update
	const handleBulkUpdate = async () => {
		if (selectedTransactions.size === 0) {
			setError("Please select at least one transaction");
			return;
		}

		setBulkUpdating(true);
		setError(null);

		try {
			const transactionIds = Array.from(selectedTransactions);
			// In autocategorized tab, keep auto_categorized as true until user clicks approve
			// In other tabs, set autoCategorized to false when manually updating
			const shouldKeepAutoCategorized = activeTab === "autocategorized";
			const { data, error } = await bulkUpdateTransactionCategory(
				transactionIds,
				bulkCategoryId,
				bulkSubcategoryId,
				shouldKeepAutoCategorized ? undefined : false, // Keep auto_categorized true in autocategorized tab, false otherwise
			);

			if (error) {
				setError(`Error updating transactions: ${error.message}`);
				return;
			}

			// Update local state
			// In autocategorized tab, update transactions but keep them in the list
			// In other tabs, update normally
			if (data) {
				const updatedMap = new Map(data.map((t: Transaction) => [t.id, t]));
				setTransactions((prev) =>
					prev.map((t) => {
						const updated = updatedMap.get(t.id);
						if (updated) {
							return {
								...updated,
								auto_categorized: shouldKeepAutoCategorized ? t.auto_categorized : false, // Keep auto_categorized in autocategorized tab
							};
						}
						return t;
					}),
				);
			}

			// Clear selection and bulk update fields
			setSelectedTransactions(new Set());
			setBulkCategoryId(null);
			setBulkSubcategoryId(null);
		} catch (error: any) {
			setError(`Failed to bulk update: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setBulkUpdating(false);
		}
	};

	// Handle approve transaction
	const handleApproveTransaction = async (transactionId: string) => {
		setApprovingTransactionId(transactionId);
		setError(null);

		try {
			const { data, error } = await approveTransaction(transactionId);

			if (error) {
				setError(`Error approving transaction: ${error.message}`);
				return;
			}

			// Update local state - remove from list if in AutoCategorized tab
			if (data) {
				setTransactions((prev) => prev.filter((t) => t.id !== transactionId));
			}
		} catch (error: any) {
			setError(`Failed to approve transaction: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setApprovingTransactionId(null);
		}
	};

	// Handle delete transaction
	const handleDeleteTransaction = async (transactionId: string) => {
		setDeletingTransactionId(transactionId);
		setError(null);
		setConfirmDeleteId(null);

		try {
			const { data, error } = await deleteTransaction(transactionId);

			if (error) {
				setError(`Error deleting transaction: ${error.message}`);
				return;
			}

			// Update local state - remove from list
			if (data) {
				setTransactions((prev) => prev.filter((t) => t.id !== transactionId));
				// Also remove from selected transactions if it was selected
				setSelectedTransactions((prev) => {
					const newSet = new Set(prev);
					newSet.delete(transactionId);
					return newSet;
				});
			}
		} catch (error: any) {
			setError(`Failed to delete transaction: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setDeletingTransactionId(null);
		}
	};

	// Handle bulk approve
	const handleBulkApprove = async () => {
		if (selectedTransactions.size === 0) {
			setError("Please select at least one transaction");
			return;
		}

		setBulkApproving(true);
		setError(null);

		try {
			const transactionIds = Array.from(selectedTransactions);
			const { data, error } = await bulkApproveTransactions(transactionIds);

			if (error) {
				setError(`Error approving transactions: ${error.message}`);
				return;
			}

			// Update local state - remove approved transactions from list
			if (data) {
				const approvedIds = new Set(data.map((t: Transaction) => t.id));
				setTransactions((prev) => prev.filter((t) => !approvedIds.has(t.id)));
			}

			// Clear selection
			setSelectedTransactions(new Set());
		} catch (error: any) {
			setError(`Failed to bulk approve: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setBulkApproving(false);
		}
	};

	// Handle auto categorize
	const handleAutoCategorize = async () => {
		if (selectedTransactions.size === 0) {
			setError("Please select at least one transaction");
			return;
		}

		setAutoCategorizing(true);
		setError(null);

		try {
			// Check if openrouter_key exists
			if (!userId) {
				setError("User not authenticated");
				return;
			}

			const { data: settings, error: settingsError } = await getUserSettings(userId);

			if (settingsError || !settings) {
				setError("Failed to fetch user settings");
				return;
			}

			console.log("Client-side OpenRouter key check:", {
				hasKey: !!settings.openrouter_key,
				keyType: typeof settings.openrouter_key,
				keyValue:
					settings.openrouter_key && typeof settings.openrouter_key === "string"
						? `${settings.openrouter_key.substring(0, 10)}...`
						: settings.openrouter_key,
				fullSettings: settings,
			});

			// Permissive check: any non-empty value is acceptable
			const openrouterKeyRaw = settings.openrouter_key;
			const openrouterKey = openrouterKeyRaw === null || openrouterKeyRaw === undefined ? "" : String(openrouterKeyRaw).trim();

			if (!openrouterKey) {
				setError("OpenRouter API key not configured. Please set it up in the Setup page.");
				return;
			}

			// Collect selected transaction data
			const selectedTransactionIds = Array.from(selectedTransactions);
			const selectedTransactionData = transactions
				.filter((t) => selectedTransactionIds.includes(t.id))
				.map((t) => ({
					id: t.id,
					date: t.date,
					description: t.description,
					// Send natural cash-flow sign to the AI (undoes LIABILITY storage inversion)
					amount: getNaturalAmount(t),
					accountType: t.accounts?.type ?? "ASSET",
					accountName: t.accounts?.name ?? "",
				}));

			// Fetch all categories with descriptions
			const { data: allCategories, error: categoriesError } = await getCategories(userId);

			if (categoriesError || !allCategories) {
				setError("Failed to fetch categories");
				return;
			}

			// Fetch all subcategories with descriptions
			const { data: allSubcategories, error: subcategoriesError } = await getAllSubcategoriesForUser(userId);

			if (subcategoriesError || !allSubcategories) {
				setError("Failed to fetch subcategories");
				return;
			}

			// Fetch examples of already-categorized (manually approved) transactions to use as few-shot examples
			let exampleTransactions: ExampleCategorizedTransaction[] = [];
			try {
				const { data: categorizedSamples, error: categorizedError } = await getTransactions(userId, {
					categorized: true,
					autoCategorized: false,
					limit: 500,
					sortField: "date",
					sortDirection: "desc",
				});

				if (!categorizedError && categorizedSamples) {
					const examplesByCategory: Record<string, ExampleCategorizedTransaction[]> = {};

					for (const t of categorizedSamples as any[]) {
						if (!t.categories) continue;
						const categoryId = t.categories.id as string;

						if (!examplesByCategory[categoryId]) {
							examplesByCategory[categoryId] = [];
						}
						if (examplesByCategory[categoryId].length >= 3) {
							continue;
						}

						examplesByCategory[categoryId].push({
							description: t.description,
							amount: getNaturalAmount(t),
							categoryName: t.categories.name,
							categoryType: t.categories.type,
							subcategoryName: t.subcategories?.name ?? null,
						});
					}

					exampleTransactions = Object.values(examplesByCategory).flat();
				}
			} catch (exampleError) {
				console.error("Error fetching example categorized transactions (client-side):", exampleError);
			}

			// Build prompt for OpenRouter (shared builder — see src/lib/categorization.ts)
			const prompt = buildCategorizationPrompt(selectedTransactionData, allCategories, allSubcategories, exampleTransactions);

			// Call OpenRouter directly from client
			const openrouterResponse = await fetch("https://openrouter.ai/api/v1/chat/completions", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${openrouterKey}`,
					"HTTP-Referer": typeof window !== "undefined" ? window.location.origin : "",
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
				const text = await openrouterResponse.text();
				setError(`OpenRouter error: ${openrouterResponse.status} ${openrouterResponse.statusText} - ${text}`);
				return;
			}

			const openrouterData = await openrouterResponse.json();
			const aiResponse = openrouterData.choices?.[0]?.message?.content;

			if (!aiResponse) {
				setError("No response from AI");
				return;
			}

			let rawCategorizations: Array<{ tid?: string; cid?: string; scid?: string | null; transactionId?: string; categoryId?: string; subcategoryId?: string | null }>;
			try {
				const parsed = extractJsonContent(aiResponse);
				if (!parsed) {
					throw new Error("Could not extract JSON from AI response");
				}
				rawCategorizations = parsed.categorizations || parsed;
				if (!Array.isArray(rawCategorizations)) {
					throw new Error("Invalid response format");
				}
			} catch (err: any) {
				setError(`Invalid AI response format: ${err.message || "parse error"}`);
				return;
			}

			// Normalize short keys (tid, cid, scid) to long keys for bulkAutoCategorizeTransactions
			const categorizations = rawCategorizations
				.map((c) => ({
					transactionId: c.tid ?? c.transactionId,
					categoryId: c.cid ?? c.categoryId,
					subcategoryId: c.scid !== undefined ? c.scid : c.subcategoryId ?? null,
				}))
				.filter((c): c is { transactionId: string; categoryId: string; subcategoryId: string | null } => !!c.transactionId && !!c.categoryId);

			// Apply categorizations
			const { data: updatedTransactions, error: updateError } = await bulkAutoCategorizeTransactions(categorizations);

			if (updateError) {
				setError(`Error applying categorizations: ${updateError.message}`);
				return;
			}

			// Update local state
			if (updatedTransactions) {
				const updatedMap = new Map(updatedTransactions.map((t: Transaction) => [t.id, t]));
				setTransactions((prev) =>
					prev.map((t) => {
						const updated = updatedMap.get(t.id);
						return updated || t;
					}),
				);
			}

			// Clear selection
			setSelectedTransactions(new Set());

			// Show success message (could be enhanced with a toast notification)
			setError(null);
		} catch (error: any) {
			setError(`Failed to auto-categorize: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setAutoCategorizing(false);
		}
	};

	// Extract JSON from AI response that might include code fences or extra text
	const extractJsonContent = (content: string) => {
		// 1) Try direct parse
		try {
			return JSON.parse(content);
		} catch (err) {
			// continue
		}

		// 2) Try ```json ... ```
		const start = content.indexOf("```json");
		if (start !== -1) {
			const end = content.indexOf("```", start + 6);
			if (end !== -1) {
				const inner = content.substring(start + 7, end).trim();
				try {
					return JSON.parse(inner);
				} catch (err) {
					// continue
				}
			}
		}

		// 3) Regex fallback to first {...}
		const match = content.match(/\{[\s\S]*\}/);
		if (match) {
			try {
				return JSON.parse(match[0]);
			} catch (err) {
				// continue
			}
		}

		return null;
	};

	// Handle sort
	const handleSort = (field: SortField) => {
		if (sortField === field) {
			setSortDirection(sortDirection === "asc" ? "desc" : "asc");
		} else {
			setSortField(field);
			setSortDirection("asc");
		}
	};

	// Toggle transaction selection
	const toggleTransactionSelection = (transactionId: string) => {
		setSelectedTransactions((prev) => {
			const newSet = new Set(prev);
			if (newSet.has(transactionId)) {
				newSet.delete(transactionId);
			} else {
				newSet.add(transactionId);
			}
			return newSet;
		});
	};

	// Toggle all transactions selection
	const toggleAllTransactions = () => {
		if (selectedTransactions.size === transactions.length) {
			setSelectedTransactions(new Set());
		} else {
			setSelectedTransactions(new Set(transactions.map((t) => t.id)));
		}
	};

	// Transactions are already filtered and sorted server-side
	const filteredAndSortedTransactions = transactions;

	// Update bulk subcategory options when bulk category changes
	useEffect(() => {
		if (bulkCategoryId && subcategoriesMap[bulkCategoryId]) {
			// Subcategories already loaded
		} else if (bulkCategoryId) {
			// Fetch subcategories for the selected category
			getSubcategories(bulkCategoryId).then(({ data, error }) => {
				if (!error && data) {
					setSubcategoriesMap((prev) => ({
						...prev,
						[bulkCategoryId]: data,
					}));
				}
			});
		}
		// Clear subcategory when category is cleared
		if (!bulkCategoryId) {
			setBulkSubcategoryId(null);
		}
	}, [bulkCategoryId, subcategoriesMap]);

	if (authLoading) {
		return (
			<div className="min-h-screen bg-background p-8 flex items-center justify-center">
				<p className="text-muted-foreground">Loading...</p>
			</div>
		);
	}

	return (
		<div className="min-h-screen bg-background">
			<Navigation />
			<div className="p-8">
				<div className="mx-auto max-w-7xl">
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Transactions</h1>
					</div>

					{error && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{error}</div>}

					{/* Delete Confirmation Dialog */}
					{confirmDeleteId && (
						<div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
							<Card className="w-full max-w-md">
								<CardHeader>
									<CardTitle>Confirm Delete</CardTitle>
									<CardDescription>Are you sure you want to delete this transaction? This action cannot be undone.</CardDescription>
								</CardHeader>
								<CardContent>
									<div className="flex gap-2 justify-end">
										<Button variant="outline" onClick={() => setConfirmDeleteId(null)} disabled={deletingTransactionId !== null}>
											Cancel
										</Button>
										<Button variant="destructive" onClick={() => handleDeleteTransaction(confirmDeleteId)} disabled={deletingTransactionId !== null}>
											{deletingTransactionId ? "Deleting..." : "Delete"}
										</Button>
									</div>
								</CardContent>
							</Card>
						</div>
					)}

					<Card>
						<CardHeader>
							<div className="flex items-center justify-between">
								<CardTitle>All Transactions</CardTitle>
								<Button variant="outline" onClick={() => setShowFilters(!showFilters)}>
									{showFilters ? "Hide Filters" : "Show Filters"}
								</Button>
							</div>
							<CardDescription>View and categorize your transactions. Changes are saved immediately.</CardDescription>
						</CardHeader>
						<CardContent>
							{loading ? (
								<div className="flex items-center justify-center p-8">
									<p className="text-muted-foreground">Loading transactions...</p>
								</div>
							) : (
								<div className="space-y-4">
									{/* Transactions Table with Tabs */}
									<Tabs
										value={activeTab}
										onValueChange={(value) => setActiveTab(value as "categorized" | "uncategorized" | "autocategorized")}
										className="w-full">
										<TabsList className="mb-4 w-full flex">
											<TabsTrigger value="uncategorized">Uncategorized</TabsTrigger>
											<TabsTrigger value="autocategorized">AutoCategorized</TabsTrigger>
											<TabsTrigger value="categorized">Categorized</TabsTrigger>
										</TabsList>

										{transactions.length === 0 && (
											<div className="flex items-center justify-center p-8">
												<p className="text-muted-foreground">No transactions found. Import some transactions to get started.</p>
											</div>
										)}

										{/* Filters and Sorting */}
										{showFilters && (
											<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-4 border rounded-md bg-muted/50 mt-4">
												<div className="space-y-2">
													<Label htmlFor="filter-description">Search Description</Label>
													<Input
														id="filter-description"
														placeholder="Search..."
														value={filterDescription}
														onChange={(e) => setFilterDescription(e.target.value)}
													/>
												</div>
												<div className="space-y-2">
													<Label htmlFor="filter-account">Account</Label>
													<Select value={filterAccount} onValueChange={setFilterAccount}>
														<SelectTrigger id="filter-account">
															<SelectValue placeholder="All accounts" />
														</SelectTrigger>
														<SelectContent>
															<SelectItem value="all">All accounts</SelectItem>
															{accounts.map((account) => (
																<SelectItem key={account.id} value={account.id}>
																	{account.name}
																</SelectItem>
															))}
														</SelectContent>
													</Select>
												</div>
												<div className="space-y-2">
													<Label htmlFor="filter-category">Category</Label>
													<Select value={filterCategory} onValueChange={setFilterCategory}>
														<SelectTrigger id="filter-category">
															<SelectValue placeholder="All categories" />
														</SelectTrigger>
														<SelectContent>
															<SelectItem value="all">All categories</SelectItem>
															{categories.map((category) => (
																<SelectItem key={category.id} value={category.id}>
																	{category.name} ({category.type})
																</SelectItem>
															))}
														</SelectContent>
													</Select>
												</div>
												<div className="space-y-2">
													<Label htmlFor="sort-field">Sort By</Label>
													<Select value={sortField} onValueChange={(value) => handleSort(value as SortField)}>
														<SelectTrigger id="sort-field">
															<SelectValue />
														</SelectTrigger>
														<SelectContent>
															<SelectItem value="date">Date</SelectItem>
															<SelectItem value="description">Description</SelectItem>
															<SelectItem value="account">Account</SelectItem>
															<SelectItem value="amount">Amount</SelectItem>
															<SelectItem value="category">Category</SelectItem>
														</SelectContent>
													</Select>
												</div>
												<div className="space-y-2">
													<Label htmlFor="sort-direction">Direction</Label>
													<Select value={sortDirection} onValueChange={(value) => setSortDirection(value as SortDirection)}>
														<SelectTrigger id="sort-direction">
															<SelectValue />
														</SelectTrigger>
														<SelectContent>
															<SelectItem value="asc">Ascending</SelectItem>
															<SelectItem value="desc">Descending</SelectItem>
														</SelectContent>
													</Select>
												</div>
												<div className="space-y-2">
													<Label htmlFor="filter-date-from">Date From</Label>
													<Input id="filter-date-from" type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)} />
												</div>
												<div className="space-y-2">
													<Label htmlFor="filter-date-to">Date To</Label>
													<Input id="filter-date-to" type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)} />
												</div>
												<div className="flex items-end gap-2">
													<Button onClick={handleApplyFilters}>Apply Filters</Button>
													<Button variant="outline" onClick={handleClearFilters}>
														Clear Filters
													</Button>
												</div>
											</div>
										)}

										{/* Bulk Update/Approve Section */}
										{selectedTransactions.size > 0 && (
											<Card className="border-primary mt-4">
												<CardHeader>
													<CardTitle className="text-lg">
														{activeTab === "autocategorized" ? "Bulk Approve" : "Bulk Update"} ({selectedTransactions.size} selected)
													</CardTitle>
												</CardHeader>
												<CardContent>
													{activeTab === "autocategorized" ? (
														<div className="flex gap-2">
															<Button onClick={handleBulkApprove} disabled={bulkApproving}>
																{bulkApproving ? "Approving..." : "Approve Selected"}
															</Button>
															<Button variant="outline" onClick={() => setSelectedTransactions(new Set())}>
																Clear Selection
															</Button>
														</div>
													) : (
														<div className="space-y-4">
															{/* AutoCategorize Button */}
															<div className="flex items-center gap-2 pb-4 border-b">
																<Button onClick={handleAutoCategorize} disabled={autoCategorizing || bulkUpdating} variant="default">
																	{autoCategorizing ? "Categorizing with AI..." : "AutoCategorize with AI"}
																</Button>
																<p className="text-sm text-muted-foreground">
																	AI will analyze and categorize {selectedTransactions.size} selected transaction
																	{selectedTransactions.size !== 1 ? "s" : ""}
																</p>
															</div>

															{/* Manual Bulk Update */}
															<div className="flex flex-wrap gap-4 items-end">
																<div className="space-y-2 flex-1 min-w-[200px]">
																	<Label htmlFor="bulk-category">Category</Label>
																	<Select
																		value={bulkCategoryId || "__none__"}
																		onValueChange={(value) => setBulkCategoryId(value === "__none__" ? null : value)}>
																		<SelectTrigger id="bulk-category">
																			<SelectValue placeholder="Select category" />
																		</SelectTrigger>
																		<SelectContent>
																			<SelectItem value="__none__">None</SelectItem>
																			{categories.map((category) => (
																				<SelectItem key={category.id} value={category.id}>
																					{category.name} ({category.type})
																				</SelectItem>
																			))}
																		</SelectContent>
																	</Select>
																</div>
																<div className="space-y-2 flex-1 min-w-[200px]">
																	<Label htmlFor="bulk-subcategory">Subcategory</Label>
																	<Select
																		value={bulkSubcategoryId || "__none__"}
																		onValueChange={(value) => setBulkSubcategoryId(value === "__none__" ? null : value)}
																		disabled={!bulkCategoryId}>
																		<SelectTrigger id="bulk-subcategory">
																			<SelectValue placeholder="Select subcategory" />
																		</SelectTrigger>
																		<SelectContent>
																			<SelectItem value="__none__">None</SelectItem>
																			{bulkCategoryId &&
																				subcategoriesMap[bulkCategoryId]?.map((subcategory) => (
																					<SelectItem key={subcategory.id} value={subcategory.id}>
																						{subcategory.name}
																					</SelectItem>
																				))}
																		</SelectContent>
																	</Select>
																</div>
																<div className="flex gap-2">
																	<Button onClick={handleBulkUpdate} disabled={bulkUpdating || autoCategorizing}>
																		{bulkUpdating ? "Updating..." : "Update Selected"}
																	</Button>
																	<Button variant="outline" onClick={() => setSelectedTransactions(new Set())}>
																		Clear Selection
																	</Button>
																</div>
															</div>
														</div>
													)}
												</CardContent>
											</Card>
										)}

										<TabsContent value="uncategorized" className="mt-4">
											{filteredAndSortedTransactions.length === 0 ? (
												<div className="flex items-center justify-center p-8 border rounded-md">
													<p className="text-muted-foreground">No uncategorized transactions found.</p>
												</div>
											) : (
												<div className="rounded-md border">
													<div className="max-h-[600px] overflow-auto">
														<table className="w-full text-sm">
															<thead className="bg-muted sticky top-0">
																<tr>
																	<th className="p-3 text-left font-medium w-12">
																		<input
																			type="checkbox"
																			checked={
																				selectedTransactions.size === filteredAndSortedTransactions.length && filteredAndSortedTransactions.length > 0
																			}
																			onChange={toggleAllTransactions}
																			className="cursor-pointer"
																		/>
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("date")}>
																		Date {sortField === "date" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th
																		className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80"
																		onClick={() => handleSort("description")}>
																		Description {sortField === "description" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("account")}>
																		Account {sortField === "account" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-right font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("amount")}>
																		Amount {sortField === "amount" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("category")}>
																		Category {sortField === "category" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium">Subcategory</th>
																	<th className="p-3 text-left font-medium">Actions</th>
																</tr>
															</thead>
															<tbody>
																{filteredAndSortedTransactions.map((transaction) => {
																	const isUpdating = updatingTransactionId === transaction.id;
																	const isSelected = selectedTransactions.has(transaction.id);
																	const availableSubcategories = transaction.category_id ? subcategoriesMap[transaction.category_id] || [] : [];

																	return (
																		<tr key={transaction.id} className={`border-t hover:bg-muted/50 ${isSelected ? "bg-primary/5" : ""}`}>
																			<td className="p-3">
																				<input
																					type="checkbox"
																					checked={isSelected}
																					onChange={() => toggleTransactionSelection(transaction.id)}
																					className="cursor-pointer"
																				/>
																			</td>
																			<td className="p-3">{formatDate(transaction.date)}</td>
																			<td className="p-3">{transaction.description}</td>
																			<td className="p-3">{transaction.accounts?.name || "Unknown"}</td>
																			<td className="p-3 text-right">
																				<span className={getNaturalAmount(transaction) >= 0 ? "text-green-500" : "text-red-500"}>
																					{formatCurrency(getNaturalAmount(transaction), currency)}
																				</span>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.category_id || "__none__"}
																					onValueChange={(value) => handleCategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select category" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{categories.map((category) => (
																							<SelectItem key={category.id} value={category.id}>
																								{category.name} ({category.type})
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.subcategory_id || "__none__"}
																					onValueChange={(value) => handleSubcategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating || !transaction.category_id}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select subcategory" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{availableSubcategories.map((subcategory) => (
																							<SelectItem key={subcategory.id} value={subcategory.id}>
																								{subcategory.name}
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				<Button
																					size="sm"
																					variant="destructive"
																					onClick={() => setConfirmDeleteId(transaction.id)}
																					disabled={isUpdating || deletingTransactionId === transaction.id}>
																					{deletingTransactionId === transaction.id ? "Deleting..." : "Delete"}
																				</Button>
																			</td>
																		</tr>
																	);
																})}
															</tbody>
														</table>
													</div>
													<div className="border-t p-3 bg-muted">
														<div className="flex items-center justify-between">
															<p className="text-sm font-medium">
																Showing {filteredAndSortedTransactions.length} of {transactions.length} on this page
																{totalCount > 0 && ` (${totalCount} total)`}
																{selectedTransactions.size > 0 && ` (${selectedTransactions.size} selected)`}
															</p>
															<div className="flex items-center gap-2">
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
																	disabled={currentPage === 1 || loading}>
																	Previous
																</Button>
																<span className="text-sm text-muted-foreground">
																	Page {currentPage} of {Math.ceil(totalCount / pageSize) || 1}
																</span>
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => prev + 1)}
																	disabled={currentPage >= Math.ceil(totalCount / pageSize) || loading}>
																	Next
																</Button>
															</div>
														</div>
													</div>
												</div>
											)}
										</TabsContent>
										<TabsContent value="autocategorized" className="mt-4">
											{filteredAndSortedTransactions.length === 0 ? (
												<div className="flex items-center justify-center p-8 border rounded-md">
													<p className="text-muted-foreground">No AI-categorized transactions found.</p>
												</div>
											) : (
												<div className="rounded-md border">
													<div className="max-h-[600px] overflow-auto">
														<table className="w-full text-sm">
															<thead className="bg-muted sticky top-0">
																<tr>
																	<th className="p-3 text-left font-medium w-12">
																		<input
																			type="checkbox"
																			checked={
																				selectedTransactions.size === filteredAndSortedTransactions.length && filteredAndSortedTransactions.length > 0
																			}
																			onChange={toggleAllTransactions}
																			className="cursor-pointer"
																		/>
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("date")}>
																		Date {sortField === "date" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th
																		className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80"
																		onClick={() => handleSort("description")}>
																		Description {sortField === "description" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("account")}>
																		Account {sortField === "account" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-right font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("amount")}>
																		Amount {sortField === "amount" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("category")}>
																		Category {sortField === "category" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium">Subcategory</th>
																	<th className="p-3 text-left font-medium">Actions</th>
																</tr>
															</thead>
															<tbody>
																{filteredAndSortedTransactions.map((transaction) => {
																	const isUpdating = updatingTransactionId === transaction.id;
																	const isApproving = approvingTransactionId === transaction.id;
																	const isSelected = selectedTransactions.has(transaction.id);
																	const availableSubcategories = transaction.category_id ? subcategoriesMap[transaction.category_id] || [] : [];

																	return (
																		<tr key={transaction.id} className={`border-t hover:bg-muted/50 ${isSelected ? "bg-primary/5" : ""}`}>
																			<td className="p-3">
																				<input
																					type="checkbox"
																					checked={isSelected}
																					onChange={() => toggleTransactionSelection(transaction.id)}
																					className="cursor-pointer"
																				/>
																			</td>
																			<td className="p-3">{formatDate(transaction.date)}</td>
																			<td className="p-3">{transaction.description}</td>
																			<td className="p-3">{transaction.accounts?.name || "Unknown"}</td>
																			<td className="p-3 text-right">
																				<span className={getNaturalAmount(transaction) >= 0 ? "text-green-500" : "text-red-500"}>
																					{formatCurrency(getNaturalAmount(transaction), currency)}
																				</span>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.category_id || "__none__"}
																					onValueChange={(value) => handleCategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating || isApproving}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select category" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{categories.map((category) => (
																							<SelectItem key={category.id} value={category.id}>
																								{category.name} ({category.type})
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.subcategory_id || "__none__"}
																					onValueChange={(value) => handleSubcategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating || isApproving || !transaction.category_id}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select subcategory" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{availableSubcategories.map((subcategory) => (
																							<SelectItem key={subcategory.id} value={subcategory.id}>
																								{subcategory.name}
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				<div className="flex gap-2">
																					<Button
																						size="sm"
																						onClick={() => handleApproveTransaction(transaction.id)}
																						disabled={isApproving || isUpdating}>
																						{isApproving ? "Approving..." : "Approve"}
																					</Button>
																					<Button
																						size="sm"
																						variant="destructive"
																						onClick={() => setConfirmDeleteId(transaction.id)}
																						disabled={isApproving || isUpdating || deletingTransactionId === transaction.id}>
																						{deletingTransactionId === transaction.id ? "Deleting..." : "Delete"}
																					</Button>
																				</div>
																			</td>
																		</tr>
																	);
																})}
															</tbody>
														</table>
													</div>
													<div className="border-t p-3 bg-muted">
														<div className="flex items-center justify-between">
															<p className="text-sm font-medium">
																Showing {filteredAndSortedTransactions.length} of {transactions.length} on this page
																{totalCount > 0 && ` (${totalCount} total)`}
																{selectedTransactions.size > 0 && ` (${selectedTransactions.size} selected)`}
															</p>
															<div className="flex items-center gap-2">
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
																	disabled={currentPage === 1 || loading}>
																	Previous
																</Button>
																<span className="text-sm text-muted-foreground">
																	Page {currentPage} of {Math.ceil(totalCount / pageSize) || 1}
																</span>
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => prev + 1)}
																	disabled={currentPage >= Math.ceil(totalCount / pageSize) || loading}>
																	Next
																</Button>
															</div>
														</div>
													</div>
												</div>
											)}
										</TabsContent>
										<TabsContent value="categorized" className="mt-4">
											{filteredAndSortedTransactions.length === 0 ? (
												<div className="flex items-center justify-center p-8 border rounded-md">
													<p className="text-muted-foreground">No categorized transactions found.</p>
												</div>
											) : (
												<div className="rounded-md border">
													<div className="max-h-[600px] overflow-auto">
														<table className="w-full text-sm">
															<thead className="bg-muted sticky top-0">
																<tr>
																	<th className="p-3 text-left font-medium w-12">
																		<input
																			type="checkbox"
																			checked={
																				selectedTransactions.size === filteredAndSortedTransactions.length && filteredAndSortedTransactions.length > 0
																			}
																			onChange={toggleAllTransactions}
																			className="cursor-pointer"
																		/>
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("date")}>
																		Date {sortField === "date" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th
																		className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80"
																		onClick={() => handleSort("description")}>
																		Description {sortField === "description" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("account")}>
																		Account {sortField === "account" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-right font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("amount")}>
																		Amount {sortField === "amount" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium cursor-pointer hover:bg-muted/80" onClick={() => handleSort("category")}>
																		Category {sortField === "category" && (sortDirection === "asc" ? "↑" : "↓")}
																	</th>
																	<th className="p-3 text-left font-medium">Subcategory</th>
																	<th className="p-3 text-left font-medium">Status</th>
																	<th className="p-3 text-left font-medium">Actions</th>
																</tr>
															</thead>
															<tbody>
																{filteredAndSortedTransactions.map((transaction) => {
																	const isUpdating = updatingTransactionId === transaction.id;
																	const isSelected = selectedTransactions.has(transaction.id);
																	const availableSubcategories = transaction.category_id ? subcategoriesMap[transaction.category_id] || [] : [];

																	return (
																		<tr key={transaction.id} className={`border-t hover:bg-muted/50 ${isSelected ? "bg-primary/5" : ""}`}>
																			<td className="p-3">
																				<input
																					type="checkbox"
																					checked={isSelected}
																					onChange={() => toggleTransactionSelection(transaction.id)}
																					className="cursor-pointer"
																				/>
																			</td>
																			<td className="p-3">{formatDate(transaction.date)}</td>
																			<td className="p-3">{transaction.description}</td>
																			<td className="p-3">{transaction.accounts?.name || "Unknown"}</td>
																			<td className="p-3 text-right">
																				<span className={getNaturalAmount(transaction) >= 0 ? "text-green-500" : "text-red-500"}>
																					{formatCurrency(getNaturalAmount(transaction), currency)}
																				</span>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.category_id || "__none__"}
																					onValueChange={(value) => handleCategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select category" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{categories.map((category) => (
																							<SelectItem key={category.id} value={category.id}>
																								{category.name} ({category.type})
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				<Select
																					value={transaction.subcategory_id || "__none__"}
																					onValueChange={(value) => handleSubcategoryChange(transaction.id, value === "__none__" ? null : value)}
																					disabled={isUpdating || !transaction.category_id}>
																					<SelectTrigger className="w-[180px]">
																						<SelectValue placeholder="Select subcategory" />
																					</SelectTrigger>
																					<SelectContent>
																						<SelectItem value="__none__">None</SelectItem>
																						{availableSubcategories.map((subcategory) => (
																							<SelectItem key={subcategory.id} value={subcategory.id}>
																								{subcategory.name}
																							</SelectItem>
																						))}
																					</SelectContent>
																				</Select>
																			</td>
																			<td className="p-3">
																				{transaction.auto_categorized ? (
																					<span className="inline-flex items-center px-2 py-1 rounded-md text-xs font-medium bg-yellow-500/20 text-yellow-500">
																						AI - Needs Approval
																					</span>
																				) : (
																					<span className="inline-flex items-center px-2 py-1 rounded-md text-xs font-medium bg-green-500/20 text-green-500">
																						Approved
																					</span>
																				)}
																			</td>
																			<td className="p-3">
																				<Button
																					size="sm"
																					variant="destructive"
																					onClick={() => setConfirmDeleteId(transaction.id)}
																					disabled={isUpdating || deletingTransactionId === transaction.id}>
																					{deletingTransactionId === transaction.id ? "Deleting..." : "Delete"}
																				</Button>
																			</td>
																		</tr>
																	);
																})}
															</tbody>
														</table>
													</div>
													<div className="border-t p-3 bg-muted">
														<div className="flex items-center justify-between">
															<p className="text-sm font-medium">
																Showing {filteredAndSortedTransactions.length} of {transactions.length} on this page
																{totalCount > 0 && ` (${totalCount} total)`}
																{selectedTransactions.size > 0 && ` (${selectedTransactions.size} selected)`}
															</p>
															<div className="flex items-center gap-2">
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
																	disabled={currentPage === 1 || loading}>
																	Previous
																</Button>
																<span className="text-sm text-muted-foreground">
																	Page {currentPage} of {Math.ceil(totalCount / pageSize) || 1}
																</span>
																<Button
																	variant="outline"
																	size="sm"
																	onClick={() => setCurrentPage((prev) => prev + 1)}
																	disabled={currentPage >= Math.ceil(totalCount / pageSize) || loading}>
																	Next
																</Button>
															</div>
														</div>
													</div>
												</div>
											)}
										</TabsContent>
									</Tabs>
								</div>
							)}
						</CardContent>
					</Card>
				</div>
			</div>
		</div>
	);
}
