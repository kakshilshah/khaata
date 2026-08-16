"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { getTransactionsForPL, getAccountBalancesAsOf, getUserSettings, getTransactionsForReconciliation } from "@/lib/database";
import { formatCurrency } from "@/lib/utils";
import { getNaturalAmount } from "@/lib/amounts";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Navigation } from "@/components/navigation";
import { MonthlyRecon } from "@/components/reports/monthly-recon";
import { ExpenseMatrix } from "@/components/reports/expense-matrix";

interface PLTransaction {
	id: string;
	date: string;
	description: string;
	amount: number;
	accounts: {
		id: string;
		name: string;
		type: "ASSET" | "LIABILITY";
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

interface AccountBalance {
	id: string;
	name: string;
	type: "ASSET" | "LIABILITY";
	opening_balance: number;
	balance: number;
}

export default function ReportsPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);

	// P&L state
	const [plMonth, setPlMonth] = useState(() => {
		const now = new Date();
		return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
	});
	const [plTransactions, setPlTransactions] = useState<PLTransaction[]>([]);
	const [plLoading, setPlLoading] = useState(false);
	const [plError, setPlError] = useState<string | null>(null);

	// Reconciliation state
	const [reconciliationData, setReconciliationData] = useState<{
		transfers: PLTransaction[];
		uncategorized: PLTransaction[];
		autoCategorized: PLTransaction[];
	} | null>(null);
	const [reconciliationLoading, setReconciliationLoading] = useState(false);
	const [reconciliationBsChange, setReconciliationBsChange] = useState<number | null>(null);
	const [reconciliationBsChangeError, setReconciliationBsChangeError] = useState<string | null>(null);

	// Balance Sheet state
	const [bsDate, setBsDate] = useState(() => {
		const now = new Date();
		return now.toISOString().split("T")[0];
	});
	const [bsBalances, setBsBalances] = useState<AccountBalance[]>([]);
	const [bsLoading, setBsLoading] = useState(false);
	const [bsError, setBsError] = useState<string | null>(null);

	// Currency settings
	const [currency, setCurrency] = useState<string>("USD");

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

	// Fetch P&L data when month changes
	useEffect(() => {
		async function fetchPLData() {
			if (!userId || !plMonth) {
				setPlTransactions([]);
				return;
			}

			setPlLoading(true);
			setPlError(null);

			try {
				// Calculate start and end dates for the month
				const [yearStr, monthStrRaw] = plMonth.split("-");
				const year = Number(yearStr);
				let month = Number(monthStrRaw);
				// Clamp month into valid 1–12 range to avoid invalid dates like 2026-00-01
				if (!Number.isFinite(month) || month < 1) month = 1;
				if (month > 12) month = 12;

				const lastDayOfMonth = new Date(year, month, 0).getDate(); // Last day of the month
				const monthStr = String(month).padStart(2, "0");
				const startDateStr = `${year}-${monthStr}-01`;
				const endDateStr = `${year}-${monthStr}-${String(lastDayOfMonth).padStart(2, "0")}`;

				const { data, error } = await getTransactionsForPL(userId, startDateStr, endDateStr);

				if (error) {
					setPlError(`Error loading P&L data: ${error.message}`);
					setPlTransactions([]);
				} else if (data) {
					setPlTransactions(data);
				}
			} catch (error: any) {
				setPlError(`Failed to load P&L data: ${error.message || "An unexpected error occurred"}`);
				setPlTransactions([]);
			} finally {
				setPlLoading(false);
			}
		}

		fetchPLData();
	}, [userId, plMonth]);

	// Fetch reconciliation data when month changes
	useEffect(() => {
		async function fetchReconciliationData() {
			if (!userId || !plMonth) {
				setReconciliationData(null);
				setReconciliationBsChange(null);
				setReconciliationBsChangeError(null);
				return;
			}

			setReconciliationLoading(true);
			setReconciliationBsChange(null);
			setReconciliationBsChangeError(null);

			try {
				// Calculate start and end dates for the month
				const [yearStr, monthStrRaw] = plMonth.split("-");
				const year = Number(yearStr);
				let month = Number(monthStrRaw);
				// Clamp month into valid 1–12 range to avoid invalid dates like 2026-00-01
				if (!Number.isFinite(month) || month < 1) month = 1;
				if (month > 12) month = 12;

				const lastDayOfMonth = new Date(year, month, 0).getDate(); // Last day of the month
				const monthStr = String(month).padStart(2, "0");
				const startDateStr = `${year}-${monthStr}-01`;
				const endDateStr = `${year}-${monthStr}-${String(lastDayOfMonth).padStart(2, "0")}`;

				const { data, error } = await getTransactionsForReconciliation(userId, startDateStr, endDateStr);

				if (error) {
					console.error("Error loading reconciliation data:", error);
					setReconciliationData(null);
				} else if (data) {
					setReconciliationData({
						transfers: data.transfers,
						uncategorized: data.uncategorized,
						autoCategorized: data.autoCategorized,
					});
				}

				// Also calculate the actual Balance Sheet change over the same period
				try {
					// We want the change from the day before the month starts to the end of the month
					const prevDate = new Date(year, month - 1, 0); // Last day of the previous month
					const prevYear = prevDate.getFullYear();
					const prevMonthStr = String(prevDate.getMonth() + 1).padStart(2, "0");
					const prevDayStr = String(prevDate.getDate()).padStart(2, "0");
					const prevDateStr = `${prevYear}-${prevMonthStr}-${prevDayStr}`;

					const [startBalancesResult, endBalancesResult] = await Promise.all([
						getAccountBalancesAsOf(userId, prevDateStr),
						getAccountBalancesAsOf(userId, endDateStr),
					]);

					if (startBalancesResult.error || endBalancesResult.error) {
						console.error("Error loading Balance Sheet data for reconciliation:", {
							startError: startBalancesResult.error,
							endError: endBalancesResult.error,
						});
						setReconciliationBsChangeError("Error loading Balance Sheet data for reconciliation.");
						setReconciliationBsChange(null);
					} else if (startBalancesResult.data && endBalancesResult.data) {
						const calcEquity = (balances: AccountBalance[]): number => {
							const assets = balances.filter((a) => a.type === "ASSET").reduce((sum, a) => sum + a.balance, 0);
							const liabilities = balances.filter((a) => a.type === "LIABILITY").reduce((sum, a) => sum + a.balance, 0);
							return assets - liabilities;
						};

						const equityStart = calcEquity(startBalancesResult.data);
						const equityEnd = calcEquity(endBalancesResult.data);

						setReconciliationBsChange(equityEnd - equityStart);
					} else {
						// No accounts or balances; treat as zero change
						setReconciliationBsChange(0);
					}
				} catch (balanceError) {
					console.error("Failed to calculate actual Balance Sheet change:", balanceError);
					setReconciliationBsChangeError("Failed to calculate actual Balance Sheet change.");
					setReconciliationBsChange(null);
				}
			} catch (error: any) {
				console.error("Failed to load reconciliation data:", error);
				setReconciliationData(null);
				setReconciliationBsChange(null);
				setReconciliationBsChangeError("Failed to load reconciliation data.");
			} finally {
				setReconciliationLoading(false);
			}
		}

		fetchReconciliationData();
	}, [userId, plMonth]);

	// Fetch Balance Sheet data when date changes
	useEffect(() => {
		async function fetchBSData() {
			if (!userId || !bsDate) {
				setBsBalances([]);
				return;
			}

			setBsLoading(true);
			setBsError(null);

			try {
				const { data, error } = await getAccountBalancesAsOf(userId, bsDate);

				if (error) {
					setBsError(`Error loading Balance Sheet data: ${error.message}`);
					setBsBalances([]);
				} else if (data) {
					setBsBalances(data);
				}
			} catch (error: any) {
				setBsError(`Failed to load Balance Sheet data: ${error.message || "An unexpected error occurred"}`);
				setBsBalances([]);
			} finally {
				setBsLoading(false);
			}
		}

		fetchBSData();
	}, [userId, bsDate]);

	// Calculate P&L metrics
	const plMetrics = (() => {
		// Natural cash-flow sign (handles LIABILITY storage inversion).
		const getAdjustedAmount = (t: PLTransaction): number => getNaturalAmount(t);

		// Split transactions by category type first
		const incomeTransactions = plTransactions.filter((t) => t.categories?.type === "INCOME");
		const cogsTransactions = plTransactions.filter((t) => t.categories?.type === "COGS");
		const expenseTransactions = plTransactions.filter((t) => t.categories?.type === "EXPENSE");

		// Income keeps its natural sign (inflows should already be positive after adjustment)
		const income = incomeTransactions.reduce((sum, t) => sum + getAdjustedAmount(t), 0);

		// For COGS and Expenses, treat withdrawals as positive costs and
		// positive entries as refunds that reduce the cost.
		// adjusted < 0  -> cost > 0
		// adjusted > 0  -> refund (cost < 0)
		const rawCogs = cogsTransactions.reduce((sum, t) => {
			const adjusted = getAdjustedAmount(t);
			return sum - adjusted;
		}, 0);

		const rawExpenses = expenseTransactions.reduce((sum, t) => {
			const adjusted = getAdjustedAmount(t);
			return sum - adjusted;
		}, 0);

		// Display COGS/Expenses as non-negative totals in the summary cards
		const cogs = Math.max(rawCogs, 0);
		const expenses = Math.max(rawExpenses, 0);

		// Net Profit should be: Income - (net COGS) - (net Expenses), where
		// net COGS/Expenses already include the effect of refunds.
		const grossProfit = income - rawCogs;
		const netProfit = income - rawCogs - rawExpenses;

		// Group by category type, then category, then subcategory (if exists)
		// Structure: { [categoryType]: { [categoryName]: { [subcategoryName]: { amount, transactions } } } }
		// If subcategory is null, we still group it but will handle display differently
		const grouped: Record<string, Record<string, Record<string, { amount: number; transactions: PLTransaction[] }>>> = {};

		plTransactions.forEach((t) => {
			if (!t.categories) return;
			const categoryType = t.categories.type;
			const catName = t.categories.name;
			// Only use subcategory if it exists, otherwise use empty string as marker
			const subcatName = t.subcategories?.name || "";

			if (!grouped[categoryType]) {
				grouped[categoryType] = {};
			}
			if (!grouped[categoryType][catName]) {
				grouped[categoryType][catName] = {};
			}
			if (!grouped[categoryType][catName][subcatName]) {
				grouped[categoryType][catName][subcatName] = { amount: 0, transactions: [] };
			}

			const adjusted = getAdjustedAmount(t);

			let displayAmount = adjusted;
			if (categoryType === "COGS" || categoryType === "EXPENSE") {
				// Same logic as rawCogs/rawExpenses:
				// withdrawals increase cost, positive entries (refunds) reduce it.
				displayAmount = -adjusted;
			}

			grouped[categoryType][catName][subcatName].amount += displayAmount;
			grouped[categoryType][catName][subcatName].transactions.push(t);
		});

		return {
			income,
			cogs,
			expenses,
			grossProfit,
			netProfit,
			grouped,
		};
	})();

	// Calculate Balance Sheet metrics
	const bsMetrics = (() => {
		const assets = bsBalances.filter((a) => a.type === "ASSET").reduce((sum, a) => sum + a.balance, 0);

		const liabilities = bsBalances.filter((a) => a.type === "LIABILITY").reduce((sum, a) => sum + a.balance, 0);

		const equity = assets - liabilities;

		return {
			assets,
			liabilities,
			equity,
		};
	})();

	// Currency formatting helper (using utility function)
	const formatCurrencyWithUserCurrency = (amount: number): string => {
		return formatCurrency(amount, currency);
	};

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
						<h1 className="text-3xl font-bold">Reports</h1>
					</div>

					<Tabs defaultValue="recon" className="w-full">
						<TabsList>
							<TabsTrigger value="recon">Monthly Recon</TabsTrigger>
							<TabsTrigger value="matrix">Expense Matrix</TabsTrigger>
							<TabsTrigger value="pl">Profit & Loss</TabsTrigger>
							<TabsTrigger value="bs">Balance Sheet</TabsTrigger>
						</TabsList>

						<TabsContent value="recon" className="mt-6">
							{userId && <MonthlyRecon userId={userId} currency={currency} />}
						</TabsContent>

						<TabsContent value="matrix" className="mt-6">
							{userId && <ExpenseMatrix userId={userId} currency={currency} />}
						</TabsContent>

						<TabsContent value="pl" className="mt-6">
							<Card>
								<CardHeader>
									<div className="flex items-center justify-between">
										<div>
											<CardTitle>Profit & Loss Statement</CardTitle>
											<CardDescription>View your income, expenses, and profit for the selected month</CardDescription>
										</div>
										<div className="flex items-center gap-4">
											<div className="flex items-center gap-2">
												<Label htmlFor="pl-month">Month:</Label>
												<Input id="pl-month" type="month" value={plMonth} onChange={(e) => setPlMonth(e.target.value)} className="w-40" />
											</div>
										</div>
									</div>
								</CardHeader>
								<CardContent>
									{plError && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{plError}</div>}

									{plLoading ? (
										<div className="flex items-center justify-center p-8">
											<p className="text-muted-foreground">Loading P&L data...</p>
										</div>
									) : (
										<div className="space-y-6">
											{/* Summary Metrics */}
											<div className="grid grid-cols-2 md:grid-cols-5 gap-4">
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Total Income</p>
													<p className="text-2xl font-bold text-green-500">{formatCurrencyWithUserCurrency(plMetrics.income)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Total COGS</p>
													<p className="text-2xl font-bold text-red-500">{formatCurrencyWithUserCurrency(plMetrics.cogs)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Gross Profit</p>
													<p className="text-2xl font-bold">{formatCurrencyWithUserCurrency(plMetrics.grossProfit)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Operating Expenses</p>
													<p className="text-2xl font-bold text-red-500">{formatCurrencyWithUserCurrency(plMetrics.expenses)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Net Profit</p>
													<p className={`text-2xl font-bold ${plMetrics.netProfit >= 0 ? "text-green-500" : "text-red-500"}`}>
														{formatCurrencyWithUserCurrency(plMetrics.netProfit)}
													</p>
												</div>
											</div>

											{/* Detailed Breakdown by Category Type */}
											<div className="space-y-6">
												<h3 className="text-lg font-semibold">Breakdown by Category Type</h3>
												{Object.keys(plMetrics.grouped).length === 0 ? (
													<p className="text-muted-foreground text-center py-8">
														No transactions found for this month. Make sure transactions are categorized.
													</p>
												) : (
													// Define the order of category types
													(["INCOME", "COGS", "EXPENSE", "TRANSFER"] as const)
														.map((categoryType) => {
															const categories = plMetrics.grouped[categoryType];
															if (!categories || Object.keys(categories).length === 0) {
																return null;
															}

															// Calculate total for this category type
															const typeTotal = Object.values(categories).reduce(
																(sum, category) => sum + Object.values(category).reduce((catSum, subcat) => catSum + subcat.amount, 0),
																0
															);

															// Get display name for category type
															const typeDisplayName: Record<string, string> = {
																INCOME: "Income",
																COGS: "Cost of Goods Sold",
																EXPENSE: "Expenses",
																TRANSFER: "Transfers",
															};

															return (
																<div key={categoryType} className="border rounded-lg p-4 space-y-4">
																	<div className="flex items-center justify-between pb-3 border-b">
																		<h4 className="text-lg font-semibold">{typeDisplayName[categoryType]}</h4>
																		<p className="text-lg font-bold">{formatCurrencyWithUserCurrency(typeTotal)}</p>
																	</div>
																	<div className="space-y-3">
																		{Object.entries(categories).map(([categoryName, subcategories]) => {
																			const categoryTotal = Object.values(subcategories).reduce((sum, sub) => sum + sub.amount, 0);

																			// Filter out empty string subcategories (no subcategory) and check if we have actual subcategories
																			const actualSubcategories = Object.entries(subcategories).filter(([subcatName]) => subcatName !== "");
																			const noSubcategoryAmount = subcategories[""]?.amount || 0;

																			// If there are no actual subcategories, just show the category
																			// If there are subcategories, show them nested
																			if (actualSubcategories.length === 0) {
																				// No subcategories, just show category with total
																				return (
																					<div key={categoryName} className="ml-4 border-l-2 pl-4">
																						<div className="flex items-center justify-between">
																							<h5 className="font-medium">{categoryName}</h5>
																							<p className="font-semibold">{formatCurrencyWithUserCurrency(categoryTotal)}</p>
																						</div>
																					</div>
																				);
																			} else {
																				// Has subcategories, show them nested
																				// Transactions without subcategories are already included in category total
																				return (
																					<div key={categoryName} className="ml-4 border-l-2 pl-4 space-y-2">
																						<div className="flex items-center justify-between">
																							<h5 className="font-medium">{categoryName}</h5>
																							<p className="font-semibold">{formatCurrencyWithUserCurrency(categoryTotal)}</p>
																						</div>
																						<div className="ml-4 space-y-1">
																							{/* Show actual subcategories */}
																							{actualSubcategories.map(([subcatName, data]) => (
																								<div key={subcatName} className="flex items-center justify-between text-sm">
																									<span className="text-muted-foreground">{subcatName}</span>
																									<span>{formatCurrencyWithUserCurrency(data.amount)}</span>
																								</div>
																							))}
																						</div>
																					</div>
																				);
																			}
																		})}
																	</div>
																</div>
															);
														})
														.filter(Boolean)
												)}
											</div>

											{/* Reconciliation Section */}
											<div className="space-y-6 mt-8 pt-8 border-t">
												<h3 className="text-lg font-semibold">Reconciliation</h3>
												<p className="text-sm text-muted-foreground">
													This section shows transactions that affect your Balance Sheet but are excluded from P&L calculations.
												</p>

												{reconciliationLoading ? (
													<p className="text-muted-foreground text-center py-4">Loading reconciliation data...</p>
												) : reconciliationData ? (
													<div className="space-y-4">
														{/* Helper function to calculate total for transactions */}
														{(() => {
															// Natural-sign helper (undoes LIABILITY storage inversion)
															const adj = getNaturalAmount;

															const transferTotal = reconciliationData.transfers.reduce((sum, t) => sum + adj(t), 0);
															const uncategorizedTotal = reconciliationData.uncategorized.reduce((sum, t) => sum + adj(t), 0);
															const autoCategorizedTotal = reconciliationData.autoCategorized.reduce((sum, t) => sum + adj(t), 0);

															const excludedTotal = transferTotal + uncategorizedTotal + autoCategorizedTotal;
															const netProfit = plMetrics.netProfit;
															const expectedBalanceChange = netProfit + excludedTotal;
															const actualBalanceChange = reconciliationBsChange;
															// Signed delta. Magnitude-only comparison would silently accept sign flips.
															const balanceErrorValue =
																actualBalanceChange === null ? null : expectedBalanceChange - actualBalanceChange;

															return (
																<>
																	<div className="grid grid-cols-2 md:grid-cols-4 gap-4">
																		<div className="p-4 rounded-lg border bg-card">
																			<p className="text-sm text-muted-foreground mb-1">Transfers</p>
																			<p className="text-xl font-bold">{formatCurrencyWithUserCurrency(transferTotal)}</p>
																			<p className="text-xs text-muted-foreground mt-1">
																				{reconciliationData.transfers.length} transaction{reconciliationData.transfers.length !== 1 ? "s" : ""}
																			</p>
																		</div>
																		<div className="p-4 rounded-lg border bg-card">
																			<p className="text-sm text-muted-foreground mb-1">Uncategorized</p>
																			<p className="text-xl font-bold">{formatCurrencyWithUserCurrency(uncategorizedTotal)}</p>
																			<p className="text-xs text-muted-foreground mt-1">
																				{reconciliationData.uncategorized.length} transaction
																				{reconciliationData.uncategorized.length !== 1 ? "s" : ""}
																			</p>
																		</div>
																		<div className="p-4 rounded-lg border bg-card">
																			<p className="text-sm text-muted-foreground mb-1">Auto-Categorized</p>
																			<p className="text-xl font-bold">{formatCurrencyWithUserCurrency(autoCategorizedTotal)}</p>
																			<p className="text-xs text-muted-foreground mt-1">
																				{reconciliationData.autoCategorized.length} transaction
																				{reconciliationData.autoCategorized.length !== 1 ? "s" : ""}
																			</p>
																		</div>
																		<div className="p-4 rounded-lg border bg-card">
																			<p className="text-sm text-muted-foreground mb-1">Total Excluded</p>
																			<p className="text-xl font-bold">{formatCurrencyWithUserCurrency(excludedTotal)}</p>
																			<p className="text-xs text-muted-foreground mt-1">From P&L</p>
																		</div>
																	</div>

																	<div className="border rounded-lg p-4 bg-muted/50">
																		<div className="space-y-2">
																			<div className="flex items-center justify-between">
																				<p className="text-sm font-medium">Net Profit (P&L)</p>
																				<p className="text-sm font-bold">{formatCurrencyWithUserCurrency(netProfit)}</p>
																			</div>
																			<div className="flex items-center justify-between">
																				<p className="text-sm font-medium">+ Excluded Transactions</p>
																				<p className="text-sm font-bold">{formatCurrencyWithUserCurrency(excludedTotal)}</p>
																			</div>
																			<div className="border-t pt-2 flex items-center justify-between">
																				<p className="font-semibold">Expected Balance Sheet Change</p>
																				<p className={`font-bold ${expectedBalanceChange >= 0 ? "text-green-500" : "text-red-500"}`}>
																					{formatCurrencyWithUserCurrency(expectedBalanceChange)}
																				</p>
																			</div>
																			<p className="text-xs text-muted-foreground mt-2">
																				This should match the change in your account balances for this month.
																			</p>
																		</div>
																	</div>

																	{/* Detailed breakdown */}
																	{(reconciliationData.transfers.length > 0 ||
																		reconciliationData.uncategorized.length > 0 ||
																		reconciliationData.autoCategorized.length > 0) && (
																		<div className="space-y-4">
																			{reconciliationData.transfers.length > 0 && (
																				<div className="border rounded-lg p-4">
																					<h4 className="font-semibold mb-3">Transfer Transactions</h4>
																					<div className="space-y-2 max-h-60 overflow-y-auto">
																						{reconciliationData.transfers.map((t) => (
																							<div key={t.id} className="flex items-center justify-between text-sm py-1 border-b last:border-0">
																								<div className="flex-1">
																									<p className="font-medium">{t.description}</p>
																									<p className="text-xs text-muted-foreground">
																										{t.date} • {t.accounts?.name} • {t.categories?.name}
																									</p>
																								</div>
																								<p className="font-semibold ml-4">{formatCurrencyWithUserCurrency(adj(t))}</p>
																							</div>
																						))}
																					</div>
																				</div>
																			)}

																			{reconciliationData.uncategorized.length > 0 && (
																				<div className="border rounded-lg p-4">
																					<h4 className="font-semibold mb-3">Uncategorized Transactions</h4>
																					<div className="space-y-2 max-h-60 overflow-y-auto">
																						{reconciliationData.uncategorized.map((t) => (
																							<div key={t.id} className="flex items-center justify-between text-sm py-1 border-b last:border-0">
																								<div className="flex-1">
																									<p className="font-medium">{t.description}</p>
																									<p className="text-xs text-muted-foreground">
																										{t.date} • {t.accounts?.name}
																									</p>
																								</div>
																								<p className="font-semibold ml-4">{formatCurrencyWithUserCurrency(adj(t))}</p>
																							</div>
																						))}
																					</div>
																				</div>
																			)}

																			{reconciliationData.autoCategorized.length > 0 && (
																				<div className="border rounded-lg p-4">
																					<h4 className="font-semibold mb-3">Auto-Categorized Transactions (Needs Approval)</h4>
																					<div className="space-y-2 max-h-60 overflow-y-auto">
																						{reconciliationData.autoCategorized.map((t) => (
																							<div key={t.id} className="flex items-center justify-between text-sm py-1 border-b last:border-0">
																								<div className="flex-1">
																									<p className="font-medium">{t.description}</p>
																									<p className="text-xs text-muted-foreground">
																										{t.date} • {t.accounts?.name} • {t.categories?.name}
																									</p>
																								</div>
																								<p className="font-semibold ml-4">{formatCurrencyWithUserCurrency(adj(t))}</p>
																							</div>
																						))}
																					</div>
																				</div>
																			)}

																			{/* Actual vs Expected Balance Sheet Change */}
																			<div className="mt-4 border rounded-lg p-4 bg-background/60">
																				<div className="space-y-2">
																					<div className="flex items-center justify-between">
																						<p className="text-sm font-medium">Expected Balance Sheet Change</p>
																						<p className={`text-sm font-bold ${expectedBalanceChange >= 0 ? "text-green-500" : "text-red-500"}`}>
																							{formatCurrencyWithUserCurrency(expectedBalanceChange)}
																						</p>
																					</div>
																					<div className="flex items-center justify-between">
																						<p className="text-sm font-medium">Actual Balance Sheet Change</p>
																						{reconciliationBsChangeError ? (
																							<p className="text-sm font-bold text-destructive">Error</p>
																						) : actualBalanceChange === null ? (
																							<p className="text-sm text-muted-foreground">Calculating...</p>
																						) : (
																							<p className={`text-sm font-bold ${actualBalanceChange >= 0 ? "text-green-500" : "text-red-500"}`}>
																								{formatCurrencyWithUserCurrency(actualBalanceChange)}
																							</p>
																						)}
																					</div>
																					<div className="flex items-center justify-between">
																						<p className="text-sm font-medium">Error</p>
																						{reconciliationBsChangeError || balanceErrorValue === null ? (
																							<p className="text-sm text-muted-foreground">-</p>
																						) : (
																							<p
																								className={`text-sm font-bold ${
																									Math.abs(balanceErrorValue) < 0.005 ? "text-muted-foreground" : "text-yellow-500"
																								}`}>
																								{formatCurrencyWithUserCurrency(balanceErrorValue)}
																							</p>
																						)}
																					</div>
																				</div>
																			</div>
																		</div>
																	)}
																</>
															);
														})()}
													</div>
												) : (
													<p className="text-muted-foreground text-center py-4">No reconciliation data available.</p>
												)}
											</div>
										</div>
									)}
								</CardContent>
							</Card>
						</TabsContent>

						<TabsContent value="bs" className="mt-6">
							<Card>
								<CardHeader>
									<div className="flex items-center justify-between">
										<div>
											<CardTitle>Balance Sheet</CardTitle>
											<CardDescription>View your assets, liabilities, and equity as of the selected date</CardDescription>
										</div>
										<div className="flex items-center gap-4">
											<div className="flex items-center gap-2">
												<Label htmlFor="bs-date">As of:</Label>
												<Input id="bs-date" type="date" value={bsDate} onChange={(e) => setBsDate(e.target.value)} className="w-40" />
											</div>
										</div>
									</div>
								</CardHeader>
								<CardContent>
									{bsError && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{bsError}</div>}

									{bsLoading ? (
										<div className="flex items-center justify-center p-8">
											<p className="text-muted-foreground">Loading Balance Sheet data...</p>
										</div>
									) : (
										<div className="space-y-6">
											{/* Summary Metrics */}
											<div className="grid grid-cols-3 gap-4">
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Total Assets</p>
													<p className="text-2xl font-bold text-green-500">{formatCurrencyWithUserCurrency(bsMetrics.assets)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Total Liabilities</p>
													<p className="text-2xl font-bold text-red-500">{formatCurrencyWithUserCurrency(bsMetrics.liabilities)}</p>
												</div>
												<div className="p-4 rounded-lg border bg-card">
													<p className="text-sm text-muted-foreground mb-1">Equity</p>
													<p className={`text-2xl font-bold ${bsMetrics.equity >= 0 ? "text-green-500" : "text-red-500"}`}>
														{formatCurrencyWithUserCurrency(bsMetrics.equity)}
													</p>
												</div>
											</div>

											{/* Assets Section */}
											<div className="space-y-4">
												<h3 className="text-lg font-semibold">Assets</h3>
												{bsBalances.filter((a) => a.type === "ASSET").length === 0 ? (
													<p className="text-muted-foreground text-center py-4">No asset accounts found.</p>
												) : (
													<div className="border rounded-lg">
														<div className="divide-y">
															{bsBalances
																.filter((a) => a.type === "ASSET")
																.map((account) => (
																	<div key={account.id} className="p-4 flex items-center justify-between hover:bg-muted/50">
																		<div>
																			<p className="font-medium">{account.name}</p>
																			<p className="text-sm text-muted-foreground">
																				Opening: {formatCurrencyWithUserCurrency(account.opening_balance)} + Transactions
																			</p>
																		</div>
																		<p className="text-lg font-bold text-green-500">{formatCurrencyWithUserCurrency(account.balance)}</p>
																	</div>
																))}
														</div>
														<div className="border-t p-4 bg-muted">
															<div className="flex items-center justify-between">
																<p className="font-semibold">Total Assets</p>
																<p className="text-lg font-bold text-green-500">{formatCurrencyWithUserCurrency(bsMetrics.assets)}</p>
															</div>
														</div>
													</div>
												)}
											</div>

											{/* Liabilities Section */}
											<div className="space-y-4">
												<h3 className="text-lg font-semibold">Liabilities</h3>
												{bsBalances.filter((a) => a.type === "LIABILITY").length === 0 ? (
													<p className="text-muted-foreground text-center py-4">No liability accounts found.</p>
												) : (
													<div className="border rounded-lg">
														<div className="divide-y">
															{bsBalances
																.filter((a) => a.type === "LIABILITY")
																.map((account) => (
																	<div key={account.id} className="p-4 flex items-center justify-between hover:bg-muted/50">
																		<div>
																			<p className="font-medium">{account.name}</p>
																			<p className="text-sm text-muted-foreground">
																				Opening: {formatCurrencyWithUserCurrency(account.opening_balance)} + Transactions
																			</p>
																		</div>
																		<p className="text-lg font-bold text-red-500">{formatCurrencyWithUserCurrency(account.balance)}</p>
																	</div>
																))}
														</div>
														<div className="border-t p-4 bg-muted">
															<div className="flex items-center justify-between">
																<p className="font-semibold">Total Liabilities</p>
																<p className="text-lg font-bold text-red-500">{formatCurrencyWithUserCurrency(bsMetrics.liabilities)}</p>
															</div>
														</div>
													</div>
												)}
											</div>

											{/* Equity Summary */}
											<div className="border rounded-lg p-4 bg-muted">
												<div className="flex items-center justify-between">
													<p className="font-semibold">Equity (Assets - Liabilities)</p>
													<p className={`text-xl font-bold ${bsMetrics.equity >= 0 ? "text-green-500" : "text-red-500"}`}>
														{formatCurrencyWithUserCurrency(bsMetrics.equity)}
													</p>
												</div>
											</div>
										</div>
									)}
								</CardContent>
							</Card>
						</TabsContent>
					</Tabs>
				</div>
			</div>
		</div>
	);
}
