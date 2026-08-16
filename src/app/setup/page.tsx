"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { supabase } from "@/lib/supabase";
import {
	createAccount,
	createCategory,
	createSubcategory,
	updateAccount,
	updateCategory,
	updateSubcategory,
	getAccounts,
	getCategories,
	getAllSubcategoriesForUser,
	getUserSettings,
	updateUserSettings,
} from "@/lib/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Navigation } from "@/components/navigation";

// Account form schema - opening_balance_date is optional for edits
const accountSchema = z.object({
	name: z.string().min(1, "Account name is required"),
	type: z.enum(["ASSET", "LIABILITY"], {
		message: "Please select an account type",
	}),
	opening_balance: z
		.string()
		.min(1, "Opening balance is required")
		.refine((val) => !isNaN(parseFloat(val)), "Opening balance must be a valid number"),
	opening_balance_date: z.string().optional(),
	is_investment: z.boolean().optional(),
});

// Category form schema
const categorySchema = z.object({
	name: z.string().min(1, "Category name is required"),
	type: z.enum(["INCOME", "COGS", "EXPENSE", "TRANSFER"], {
		message: "Please select a category type",
	}),
	description: z.string().optional(),
});

// Subcategory form schema
const subcategorySchema = z.object({
	category_id: z.string().min(1, "Please select a category"),
	name: z.string().min(1, "Subcategory name is required"),
	description: z.string().optional(),
});

type AccountFormValues = z.infer<typeof accountSchema>;
type CategoryFormValues = z.infer<typeof categorySchema>;
type SubcategoryFormValues = z.infer<typeof subcategorySchema>;

export default function SetupPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [userEmail, setUserEmail] = useState<string | null>(null);
	const [loading, setLoading] = useState(false);
	const [success, setSuccess] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);
	const [categories, setCategories] = useState<Array<{ id: string; name: string; type: string; description?: string; created_at?: string }>>([]);
	const [categoriesLoading, setCategoriesLoading] = useState(false);
	const [accounts, setAccounts] = useState<Array<{ id: string; name: string; type: string; opening_balance: number; created_at: string; is_investment?: boolean }>>([]);
	const [accountsLoading, setAccountsLoading] = useState(false);
	const [subcategories, setSubcategories] = useState<
		Array<{
			id: string;
			name: string;
			category_id: string;
			description?: string;
			created_at?: string;
			categories: { id: string; name: string; type: string };
		}>
	>([]);
	const [subcategoriesLoading, setSubcategoriesLoading] = useState(false);
	const [currency, setCurrency] = useState<string>("USD");
	const [openrouterKey, setOpenrouterKey] = useState<string>("");
	const [currencyLoading, setCurrencyLoading] = useState(false);

	// Edit state
	const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
	const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
	const [editingSubcategoryId, setEditingSubcategoryId] = useState<string | null>(null);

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
					setUserEmail(null);
				} else {
					setUserId(user?.id || null);
					setUserEmail(user?.email || null);
				}
			} catch (error) {
				console.error("Error in getUser:", error);
				setUserId(null);
				setUserEmail(null);
			} finally {
				setAuthLoading(false);
			}
		}

		getUser();

		// Listen for auth state changes
		const {
			data: { subscription },
		} = supabase.auth.onAuthStateChange((_event, session) => {
			setUserId(session?.user?.id || null);
			setUserEmail(session?.user?.email || null);
			setAuthLoading(false);

			// Redirect to sign in if user is not authenticated
			if (!session?.user && !authLoading) {
				router.push("/signin");
			}
		});

		return () => {
			subscription.unsubscribe();
		};
	}, [router, authLoading]);

	const handleSignOut = async () => {
		try {
			await supabase.auth.signOut();
			router.push("/signin");
		} catch (error) {
			console.error("Error signing out:", error);
		}
	};

	// Account form
	const accountForm = useForm<AccountFormValues>({
		resolver: zodResolver(accountSchema),
		mode: "onSubmit",
		defaultValues: {
			name: "",
			type: undefined,
			opening_balance: "",
			opening_balance_date: "",
			is_investment: false,
		},
	});

	// Category form
	const categoryForm = useForm<CategoryFormValues>({
		resolver: zodResolver(categorySchema),
		mode: "onSubmit",
		defaultValues: {
			name: "",
			type: undefined,
			description: "",
		},
	});

	// Subcategory form
	const subcategoryForm = useForm<SubcategoryFormValues>({
		resolver: zodResolver(subcategorySchema),
		mode: "onSubmit",
		defaultValues: {
			category_id: "",
			name: "",
			description: "",
		},
	});

	// Fetch categories when user is available
	useEffect(() => {
		async function fetchCategories() {
			if (!userId) {
				setCategories([]);
				return;
			}

			setCategoriesLoading(true);
			try {
				const { data, error } = await getCategories(userId);
				if (error) {
					console.error("Error fetching categories:", error);
				} else if (data) {
					setCategories(data);
				}
			} catch (error) {
				console.error("Error in fetchCategories:", error);
			} finally {
				setCategoriesLoading(false);
			}
		}

		fetchCategories();
	}, [userId]);

	// Fetch accounts when user is available
	useEffect(() => {
		async function fetchAccounts() {
			if (!userId) {
				setAccounts([]);
				return;
			}

			setAccountsLoading(true);
			try {
				const { data, error } = await getAccounts(userId);
				if (error) {
					console.error("Error fetching accounts:", error);
				} else if (data) {
					setAccounts(data);
				}
			} catch (error) {
				console.error("Error in fetchAccounts:", error);
			} finally {
				setAccountsLoading(false);
			}
		}

		fetchAccounts();
	}, [userId]);

	// Fetch subcategories when user is available
	useEffect(() => {
		async function fetchSubcategories() {
			if (!userId) {
				setSubcategories([]);
				return;
			}

			setSubcategoriesLoading(true);
			try {
				const { data, error } = await getAllSubcategoriesForUser(userId);
				if (error) {
					console.error("Error fetching subcategories:", error);
				} else if (data) {
					setSubcategories(data);
				}
			} catch (error) {
				console.error("Error in fetchSubcategories:", error);
			} finally {
				setSubcategoriesLoading(false);
			}
		}

		fetchSubcategories();
	}, [userId]);

	// Fetch user settings when user is available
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
					setOpenrouterKey(data.openrouter_key || "");
				}
			} catch (error) {
				console.error("Error in fetchUserSettings:", error);
			}
		}

		fetchUserSettings();
	}, [userId]);

	// Refetch categories after creating a new one
	const handleCategoryCreated = () => {
		if (userId) {
			getCategories(userId).then(({ data }) => {
				if (data) {
					setCategories(data);
				}
			});
		}
	};

	// Handle edit account
	const handleEditAccount = (account: { id: string; name: string; type: string; opening_balance: number; is_investment?: boolean }) => {
		setEditingAccountId(account.id);
		// Use today's date as default for opening_balance_date when editing
		const today = new Date().toISOString().split("T")[0];
		accountForm.reset({
			name: account.name,
			type: account.type as "ASSET" | "LIABILITY",
			opening_balance: account.opening_balance.toString(),
			opening_balance_date: today,
			is_investment: !!account.is_investment,
		});
	};

	// Handle cancel edit account
	const handleCancelEditAccount = () => {
		setEditingAccountId(null);
		accountForm.reset();
		accountForm.clearErrors();
	};

	// Handle edit category
	const handleEditCategory = (category: { id: string; name: string; type: string; description?: string }) => {
		setEditingCategoryId(category.id);
		categoryForm.reset({
			name: category.name,
			type: category.type as "INCOME" | "COGS" | "EXPENSE" | "TRANSFER",
			description: category.description || "",
		});
	};

	// Handle cancel edit category
	const handleCancelEditCategory = () => {
		setEditingCategoryId(null);
		categoryForm.reset();
		categoryForm.clearErrors();
	};

	// Handle edit subcategory
	const handleEditSubcategory = (subcategory: { id: string; name: string; category_id: string; description?: string }) => {
		setEditingSubcategoryId(subcategory.id);
		subcategoryForm.reset({
			category_id: subcategory.category_id,
			name: subcategory.name,
			description: subcategory.description || "",
		});
	};

	// Handle cancel edit subcategory
	const handleCancelEditSubcategory = () => {
		setEditingSubcategoryId(null);
		subcategoryForm.reset();
		subcategoryForm.clearErrors();
	};

	const onAccountSubmit = async (values: AccountFormValues) => {
		if (!userId) {
			setSuccess("Error: Please sign in to create an account");
			return;
		}

		setLoading(true);
		setSuccess(null);

		try {
			// Only send is_investment when the DB column exists (accounts fetched via
			// select("*") carry it post-migration) or the user checked the box — so
			// pre-migration-002 databases keep working, and checking the box on a
			// pre-migration DB surfaces a clear "column not found" error.
			const investmentColumnExists = accounts.some((a) => "is_investment" in a);
			const investmentPatch = investmentColumnExists || values.is_investment ? { isInvestment: !!values.is_investment } : {};

			if (editingAccountId) {
				// Update existing account
				const { data, error } = await updateAccount(editingAccountId, {
					name: values.name,
					type: values.type,
					openingBalance: parseFloat(values.opening_balance),
					...investmentPatch,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Account updated successfully!");
					accountForm.reset();
					setEditingAccountId(null);
					// Refresh accounts list
					if (userId) {
						const { data: accountsData } = await getAccounts(userId);
						if (accountsData) {
							setAccounts(accountsData);
						}
					}
				}
			} else {
				// Create new account
				const { data, error } = await createAccount({
					userId,
					name: values.name,
					type: values.type,
					openingBalance: parseFloat(values.opening_balance),
					...investmentPatch,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Account created successfully!");
					accountForm.reset();
					// Refresh accounts list
					if (userId) {
						const { data: accountsData } = await getAccounts(userId);
						if (accountsData) {
							setAccounts(accountsData);
						}
					}
				}
			}
		} catch (error: any) {
			setSuccess(`Error: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setLoading(false);
		}
	};

	const onCategorySubmit = async (values: CategoryFormValues) => {
		if (!userId) {
			setSuccess("Error: Please sign in to create a category");
			return;
		}

		setLoading(true);
		setSuccess(null);

		try {
			if (editingCategoryId) {
				// Update existing category
				const { data, error } = await updateCategory(editingCategoryId, {
					name: values.name,
					type: values.type,
					description: values.description,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Category updated successfully!");
					categoryForm.reset();
					setEditingCategoryId(null);
					handleCategoryCreated();
				}
			} else {
				// Create new category
				const { data, error } = await createCategory({
					userId,
					name: values.name,
					type: values.type,
					description: values.description,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Category created successfully!");
					categoryForm.reset();
					handleCategoryCreated();
				}
			}
		} catch (error: any) {
			setSuccess(`Error: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setLoading(false);
		}
	};

	const onSubcategorySubmit = async (values: SubcategoryFormValues) => {
		if (!userId) {
			setSuccess("Error: Please sign in to create a subcategory");
			return;
		}

		setLoading(true);
		setSuccess(null);

		try {
			if (editingSubcategoryId) {
				// Update existing subcategory
				const { data, error } = await updateSubcategory(editingSubcategoryId, {
					name: values.name,
					categoryId: values.category_id,
					description: values.description,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Subcategory updated successfully!");
					subcategoryForm.reset();
					setEditingSubcategoryId(null);
					// Refresh subcategories list
					if (userId) {
						const { data: subcategoriesData } = await getAllSubcategoriesForUser(userId);
						if (subcategoriesData) {
							setSubcategories(subcategoriesData);
						}
					}
				}
			} else {
				// Create new subcategory
				const { data, error } = await createSubcategory({
					categoryId: values.category_id,
					name: values.name,
					description: values.description,
				});

				if (error) {
					setSuccess(`Error: ${error.message}`);
					return;
				}

				if (data) {
					setSuccess("Subcategory created successfully!");
					subcategoryForm.reset();
					// Refresh subcategories list
					if (userId) {
						const { data: subcategoriesData } = await getAllSubcategoriesForUser(userId);
						if (subcategoriesData) {
							setSubcategories(subcategoriesData);
						}
					}
				}
			}
		} catch (error: any) {
			setSuccess(`Error: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setLoading(false);
		}
	};

	const onCurrencySave = async () => {
		if (!userId) {
			setSuccess("Error: Please sign in to save settings");
			return;
		}

		setCurrencyLoading(true);
		setSuccess(null);

		try {
			const { data, error } = await updateUserSettings(userId, currency, openrouterKey);

			if (error) {
				setSuccess(`Error: ${error.message}`);
				return;
			}

			if (data) {
				setSuccess("Settings saved successfully!");
			}
		} catch (error: any) {
			setSuccess(`Error: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setCurrencyLoading(false);
		}
	};

	return (
		<div className="min-h-screen bg-background">
			<Navigation />
			<div className="p-8">
				<div className="mx-auto max-w-4xl">
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Setup</h1>
					</div>

					{success && (
						<div
							className={`mb-4 rounded-md p-4 ${
								success.startsWith("Error") ? "bg-destructive/10 text-destructive" : "bg-green-500/10 text-green-500"
							}`}>
							{success}
						</div>
					)}

					<Tabs defaultValue="accounts" className="space-y-6">
						<TabsList>
							<TabsTrigger value="accounts">Accounts</TabsTrigger>
							<TabsTrigger value="categories">Categories</TabsTrigger>
							<TabsTrigger value="subcategories">Subcategories</TabsTrigger>
							<TabsTrigger value="settings">Other Settings</TabsTrigger>
						</TabsList>

						<TabsContent value="accounts">
							<Card>
								<CardHeader>
									<CardTitle>{editingAccountId ? "Edit Account" : "Create Account"}</CardTitle>
									<CardDescription>
										{editingAccountId
											? "Update account details. This is required for accurate balance sheet calculations."
											: "Add a new account with an opening balance. This is required for accurate balance sheet calculations."}
									</CardDescription>
								</CardHeader>
								<CardContent>
									<Form {...accountForm}>
										<form onSubmit={accountForm.handleSubmit(onAccountSubmit)} className="space-y-6">
											<FormField
												control={accountForm.control}
												name="name"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Account Name</FormLabel>
														<FormControl>
															<Input placeholder="e.g., Chase Checking, Amex Gold" {...field} />
														</FormControl>
														<FormDescription>Enter a descriptive name for this account</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={accountForm.control}
												name="type"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Account Type</FormLabel>
														<Select onValueChange={field.onChange} value={field.value || ""}>
															<FormControl>
																<SelectTrigger>
																	<SelectValue placeholder="Select account type" />
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																<SelectItem value="ASSET">Asset</SelectItem>
																<SelectItem value="LIABILITY">Liability</SelectItem>
															</SelectContent>
														</Select>
														<FormDescription>Assets are what you own, liabilities are what you owe</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={accountForm.control}
												name="opening_balance"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Opening Balance</FormLabel>
														<FormControl>
															<Input type="number" step="0.01" placeholder="0.00" {...field} />
														</FormControl>
														<FormDescription>The balance of this account at the opening date</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={accountForm.control}
												name="opening_balance_date"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Opening Balance Date</FormLabel>
														<FormControl>
															<Input type="date" {...field} />
														</FormControl>
														<FormDescription>The date when this opening balance was recorded</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={accountForm.control}
												name="is_investment"
												render={({ field }) => (
													<FormItem>
														<div className="flex items-center gap-2">
															<FormControl>
																<input
																	type="checkbox"
																	id="is-investment"
																	checked={field.value || false}
																	onChange={(e) => field.onChange(e.target.checked)}
																	className="h-4 w-4 accent-primary"
																/>
															</FormControl>
															<FormLabel htmlFor="is-investment" className="!mt-0 cursor-pointer">
																Investment account
															</FormLabel>
														</div>
														<FormDescription>
															Balance is entered manually at month end (e.g., a Zerodha brokerage). The Monthly Recon report treats
															entered values as valuations and routes gains/losses to &ldquo;Stocks P&amp;L&rdquo;.
														</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											{!userId && !authLoading && (
												<div className="space-y-2">
													<p className="text-sm text-muted-foreground">Please sign in to create an account.</p>
													<Button type="button" variant="outline" onClick={() => router.push("/signin")}>
														Go to Sign In
													</Button>
												</div>
											)}
											{userId && (
												<div className="flex gap-2">
													<Button type="submit" disabled={loading || authLoading || !userId}>
														{loading
															? editingAccountId
																? "Updating..."
																: "Creating..."
															: authLoading
															? "Loading..."
															: editingAccountId
															? "Update Account"
															: "Create Account"}
													</Button>
													{editingAccountId && (
														<Button type="button" variant="outline" onClick={handleCancelEditAccount} disabled={loading}>
															Cancel
														</Button>
													)}
												</div>
											)}
										</form>
									</Form>
								</CardContent>
							</Card>

							<Card className="mt-6">
								<CardHeader>
									<CardTitle>Existing Accounts</CardTitle>
									<CardDescription>View all your accounts.</CardDescription>
								</CardHeader>
								<CardContent>
									{accountsLoading ? (
										<p className="text-sm text-muted-foreground">Loading accounts...</p>
									) : accounts.length === 0 ? (
										<p className="text-sm text-muted-foreground">No accounts created yet.</p>
									) : (
										<div className="overflow-x-auto">
											<table className="w-full border-collapse">
												<thead>
													<tr className="border-b">
														<th className="text-left p-2 font-semibold">Name</th>
														<th className="text-left p-2 font-semibold">Type</th>
														<th className="text-right p-2 font-semibold">Opening Balance</th>
														<th className="text-left p-2 font-semibold">Created</th>
														<th className="text-left p-2 font-semibold">Actions</th>
													</tr>
												</thead>
												<tbody>
													{accounts.map((account) => (
														<tr key={account.id} className="border-b">
															<td className="p-2">{account.name}</td>
															<td className="p-2">
																<span
																	className={`px-2 py-1 rounded text-xs ${
																		account.type === "ASSET" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"
																	}`}>
																	{account.type}
																</span>
																{account.is_investment && (
																	<span className="ml-1 px-2 py-1 rounded text-xs bg-blue-100 text-blue-800">INVESTMENT</span>
																)}
															</td>
															<td className="p-2 text-right">
																{new Intl.NumberFormat("en-US", {
																	style: "currency",
																	currency: currency,
																}).format(parseFloat(account.opening_balance.toString()))}
															</td>
															<td className="p-2 text-sm text-muted-foreground">{new Date(account.created_at).toLocaleDateString()}</td>
															<td className="p-2">
																<Button
																	type="button"
																	variant="outline"
																	size="sm"
																	onClick={() => handleEditAccount(account)}
																	disabled={editingAccountId === account.id || loading}>
																	Edit
																</Button>
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									)}
								</CardContent>
							</Card>
						</TabsContent>

						<TabsContent value="categories">
							<Card>
								<CardHeader>
									<CardTitle>{editingCategoryId ? "Edit Category" : "Create Category"}</CardTitle>
									<CardDescription>
										{editingCategoryId
											? "Update category details to organize your transactions for P&L reporting."
											: "Add a new category to organize your transactions for P&L reporting."}
									</CardDescription>
								</CardHeader>
								<CardContent>
									<Form {...categoryForm}>
										<form onSubmit={categoryForm.handleSubmit(onCategorySubmit)} className="space-y-6">
											<FormField
												control={categoryForm.control}
												name="name"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Category Name</FormLabel>
														<FormControl>
															<Input placeholder="e.g., Food, Utilities, Salary" {...field} />
														</FormControl>
														<FormDescription>Enter a descriptive name for this category</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={categoryForm.control}
												name="type"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Category Type</FormLabel>
														<Select onValueChange={field.onChange} value={field.value || ""}>
															<FormControl>
																<SelectTrigger>
																	<SelectValue placeholder="Select category type" />
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																<SelectItem value="INCOME">Income</SelectItem>
																<SelectItem value="COGS">Cost of Goods Sold</SelectItem>
																<SelectItem value="EXPENSE">Expense</SelectItem>
																<SelectItem value="TRANSFER">Transfer</SelectItem>
															</SelectContent>
														</Select>
														<FormDescription>
															Income: money coming in. COGS: direct costs. Expense: operating expenses. Transfer: balance sheet movements between
															accounts.
														</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={categoryForm.control}
												name="description"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Description</FormLabel>
														<FormControl>
															<Input placeholder="Optional description for this category" {...field} />
														</FormControl>
														<FormDescription>Add a description to help clarify what this category is for</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											{!userId && !authLoading && (
												<div className="space-y-2">
													<p className="text-sm text-muted-foreground">Please sign in to create a category.</p>
													<Button type="button" variant="outline" onClick={() => router.push("/signin")}>
														Go to Sign In
													</Button>
												</div>
											)}
											{userId && (
												<div className="flex gap-2">
													<Button type="submit" disabled={loading || authLoading || !userId}>
														{loading
															? editingCategoryId
																? "Updating..."
																: "Creating..."
															: authLoading
															? "Loading..."
															: editingCategoryId
															? "Update Category"
															: "Create Category"}
													</Button>
													{editingCategoryId && (
														<Button type="button" variant="outline" onClick={handleCancelEditCategory} disabled={loading}>
															Cancel
														</Button>
													)}
												</div>
											)}
										</form>
									</Form>
								</CardContent>
							</Card>

							<Card className="mt-6">
								<CardHeader>
									<CardTitle>Existing Categories</CardTitle>
									<CardDescription>View all your categories.</CardDescription>
								</CardHeader>
								<CardContent>
									{categoriesLoading ? (
										<p className="text-sm text-muted-foreground">Loading categories...</p>
									) : categories.length === 0 ? (
										<p className="text-sm text-muted-foreground">No categories created yet.</p>
									) : (
										<div className="overflow-x-auto">
											<table className="w-full border-collapse">
												<thead>
													<tr className="border-b">
														<th className="text-left p-2 font-semibold">Name</th>
														<th className="text-left p-2 font-semibold">Type</th>
														<th className="text-left p-2 font-semibold">Description</th>
														<th className="text-left p-2 font-semibold">Created</th>
														<th className="text-left p-2 font-semibold">Actions</th>
													</tr>
												</thead>
												<tbody>
													{categories.map((category) => (
														<tr key={category.id} className="border-b">
															<td className="p-2">{category.name}</td>
															<td className="p-2">
																<span
																	className={`px-2 py-1 rounded text-xs ${
																		category.type === "INCOME"
																			? "bg-blue-100 text-blue-800"
																			: category.type === "COGS"
																			? "bg-orange-100 text-orange-800"
																			: category.type === "EXPENSE"
																			? "bg-red-100 text-red-800"
																			: category.type === "TRANSFER"
																			? "bg-purple-100 text-purple-800"
																			: "bg-gray-100 text-gray-800"
																	}`}>
																	{category.type}
																</span>
															</td>
															<td className="p-2 text-sm text-muted-foreground">{category.description || "-"}</td>
															<td className="p-2 text-sm text-muted-foreground">
																{new Date(category.created_at || Date.now()).toLocaleDateString()}
															</td>
															<td className="p-2">
																<Button
																	type="button"
																	variant="outline"
																	size="sm"
																	onClick={() => handleEditCategory(category)}
																	disabled={editingCategoryId === category.id || loading}>
																	Edit
																</Button>
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									)}
								</CardContent>
							</Card>
						</TabsContent>

						<TabsContent value="subcategories">
							<Card>
								<CardHeader>
									<CardTitle>{editingSubcategoryId ? "Edit Subcategory" : "Create Subcategory"}</CardTitle>
									<CardDescription>
										{editingSubcategoryId
											? "Update subcategory details to further organize your transactions."
											: "Add a subcategory under an existing category to further organize your transactions."}
									</CardDescription>
								</CardHeader>
								<CardContent>
									<Form {...subcategoryForm}>
										<form onSubmit={subcategoryForm.handleSubmit(onSubcategorySubmit)} className="space-y-6">
											<FormField
												control={subcategoryForm.control}
												name="category_id"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Category</FormLabel>
														<Select onValueChange={field.onChange} value={field.value || ""} disabled={categoriesLoading || categories.length === 0}>
															<FormControl>
																<SelectTrigger>
																	<SelectValue
																		placeholder={
																			categoriesLoading
																				? "Loading categories..."
																				: categories.length === 0
																				? "No categories available. Create a category first."
																				: "Select a category"
																		}
																	/>
																</SelectTrigger>
															</FormControl>
															<SelectContent>
																{categories.map((category) => (
																	<SelectItem key={category.id} value={category.id}>
																		{category.name} ({category.type})
																	</SelectItem>
																))}
															</SelectContent>
														</Select>
														<FormDescription>
															{categories.length === 0
																? "You need to create at least one category before creating subcategories."
																: "Select the category this subcategory belongs to"}
														</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={subcategoryForm.control}
												name="name"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Subcategory Name</FormLabel>
														<FormControl>
															<Input placeholder="e.g., Groceries, Restaurants, Gas" {...field} />
														</FormControl>
														<FormDescription>Enter a descriptive name for this subcategory</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											<FormField
												control={subcategoryForm.control}
												name="description"
												render={({ field }) => (
													<FormItem>
														<FormLabel>Description</FormLabel>
														<FormControl>
															<Input placeholder="Optional description for this subcategory" {...field} />
														</FormControl>
														<FormDescription>Add a description to help clarify what this subcategory is for</FormDescription>
														<FormMessage />
													</FormItem>
												)}
											/>

											{!userId && !authLoading && (
												<div className="space-y-2">
													<p className="text-sm text-muted-foreground">Please sign in to create a subcategory.</p>
													<Button type="button" variant="outline" onClick={() => router.push("/signin")}>
														Go to Sign In
													</Button>
												</div>
											)}
											{userId && (
												<div className="flex gap-2">
													<Button type="submit" disabled={loading || authLoading || !userId || categories.length === 0}>
														{loading
															? editingSubcategoryId
																? "Updating..."
																: "Creating..."
															: authLoading
															? "Loading..."
															: editingSubcategoryId
															? "Update Subcategory"
															: "Create Subcategory"}
													</Button>
													{editingSubcategoryId && (
														<Button type="button" variant="outline" onClick={handleCancelEditSubcategory} disabled={loading}>
															Cancel
														</Button>
													)}
												</div>
											)}
										</form>
									</Form>
								</CardContent>
							</Card>

							<Card className="mt-6">
								<CardHeader>
									<CardTitle>Existing Subcategories</CardTitle>
									<CardDescription>View all your subcategories.</CardDescription>
								</CardHeader>
								<CardContent>
									{subcategoriesLoading ? (
										<p className="text-sm text-muted-foreground">Loading subcategories...</p>
									) : subcategories.length === 0 ? (
										<p className="text-sm text-muted-foreground">No subcategories created yet.</p>
									) : (
										<div className="overflow-x-auto">
											<table className="w-full border-collapse">
												<thead>
													<tr className="border-b">
														<th className="text-left p-2 font-semibold">Name</th>
														<th className="text-left p-2 font-semibold">Category</th>
														<th className="text-left p-2 font-semibold">Category Type</th>
														<th className="text-left p-2 font-semibold">Description</th>
														<th className="text-left p-2 font-semibold">Created</th>
														<th className="text-left p-2 font-semibold">Actions</th>
													</tr>
												</thead>
												<tbody>
													{subcategories.map((subcategory) => (
														<tr key={subcategory.id} className="border-b">
															<td className="p-2">{subcategory.name}</td>
															<td className="p-2">{subcategory.categories?.name || "N/A"}</td>
															<td className="p-2">
																{subcategory.categories && (
																	<span
																		className={`px-2 py-1 rounded text-xs ${
																			subcategory.categories.type === "INCOME"
																				? "bg-blue-100 text-blue-800"
																				: subcategory.categories.type === "COGS"
																				? "bg-orange-100 text-orange-800"
																				: subcategory.categories.type === "EXPENSE"
																				? "bg-red-100 text-red-800"
																				: subcategory.categories.type === "TRANSFER"
																				? "bg-purple-100 text-purple-800"
																				: "bg-gray-100 text-gray-800"
																		}`}>
																		{subcategory.categories.type}
																	</span>
																)}
															</td>
															<td className="p-2 text-sm text-muted-foreground">{subcategory.description || "-"}</td>
															<td className="p-2 text-sm text-muted-foreground">
																{new Date(subcategory.created_at || Date.now()).toLocaleDateString()}
															</td>
															<td className="p-2">
																<Button
																	type="button"
																	variant="outline"
																	size="sm"
																	onClick={() => handleEditSubcategory(subcategory)}
																	disabled={editingSubcategoryId === subcategory.id || loading}>
																	Edit
																</Button>
															</td>
														</tr>
													))}
												</tbody>
											</table>
										</div>
									)}
								</CardContent>
							</Card>
						</TabsContent>

						<TabsContent value="settings">
							<Card>
								<CardHeader>
									<CardTitle>Other Settings</CardTitle>
									<CardDescription>Configure your default currency and other preferences.</CardDescription>
								</CardHeader>
								<CardContent>
									<div className="space-y-6">
										<div className="space-y-2">
											<Label htmlFor="currency">Default Currency</Label>
											<Select value={currency} onValueChange={setCurrency}>
												<SelectTrigger id="currency" className="w-64">
													<SelectValue placeholder="Select currency" />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="USD">USD - US Dollar ($)</SelectItem>
													<SelectItem value="EUR">EUR - Euro (€)</SelectItem>
													<SelectItem value="GBP">GBP - British Pound (£)</SelectItem>
													<SelectItem value="INR">INR - Indian Rupee (₹)</SelectItem>
													<SelectItem value="JPY">JPY - Japanese Yen (¥)</SelectItem>
													<SelectItem value="CAD">CAD - Canadian Dollar (C$)</SelectItem>
													<SelectItem value="AUD">AUD - Australian Dollar (A$)</SelectItem>
													<SelectItem value="CHF">CHF - Swiss Franc (CHF)</SelectItem>
													<SelectItem value="CNY">CNY - Chinese Yuan (¥)</SelectItem>
													<SelectItem value="SGD">SGD - Singapore Dollar (S$)</SelectItem>
												</SelectContent>
											</Select>
											<p className="text-sm text-muted-foreground">
												This currency will be used for displaying amounts in reports and throughout the application.
											</p>
										</div>

										<div className="space-y-2">
											<Label htmlFor="openrouter_key">OpenRouter API Key</Label>
											<Input
												id="openrouter_key"
												type="password"
												placeholder="Enter your OpenRouter API key"
												value={openrouterKey}
												onChange={(e) => setOpenrouterKey(e.target.value)}
												className="w-64"
											/>
											<p className="text-sm text-muted-foreground">Your OpenRouter API key for AI-powered features. This will be stored securely.</p>
										</div>

										{!userId && !authLoading && (
											<div className="space-y-2">
												<p className="text-sm text-muted-foreground">Please sign in to save settings.</p>
												<Button type="button" variant="outline" onClick={() => router.push("/signin")}>
													Go to Sign In
												</Button>
											</div>
										)}
										{userId && (
											<Button onClick={onCurrencySave} disabled={currencyLoading || authLoading || !userId}>
												{currencyLoading ? "Saving..." : authLoading ? "Loading..." : "Save Settings"}
											</Button>
										)}
									</div>
								</CardContent>
							</Card>
						</TabsContent>
					</Tabs>
				</div>
			</div>
		</div>
	);
}
