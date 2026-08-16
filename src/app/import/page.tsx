"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { supabase } from "@/lib/supabase";
import {
	getAccounts,
	bulkCreateTransactions,
	getUserSettings,
	getAccountBalance,
	createReconciliation,
	getAccountBalancesAsOf,
	getImportPreset,
	upsertImportPreset,
	getTransactionsForDuplicateCheck,
} from "@/lib/database";
import { formatCurrency } from "@/lib/utils";
import { getNaturalAmount } from "@/lib/amounts";
import {
	mapRowsToTransactions,
	computeHeaderSignature,
	detectMapping,
	extractReconcileEntries,
	checkReconciliation,
	findDuplicates,
	previousDayISO,
	type MappingConfig,
	type AmountMode,
	type ReconcileResult,
	type PreviewTransaction,
} from "@/lib/import-core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Navigation } from "@/components/navigation";

type CSVRow = Record<string, string>;

// MappingConfig and AmountMode are imported from src/lib/import-core (single
// source of truth, shared with the pure/tested parsing logic).

export default function ImportPage() {
	const router = useRouter();
	const [userId, setUserId] = useState<string | null>(null);
	const [authLoading, setAuthLoading] = useState(true);
	const [accounts, setAccounts] = useState<Array<{ id: string; name: string; type: string }>>([]);
	const [selectedAccountId, setSelectedAccountId] = useState<string>("");
	const [csvFile, setCsvFile] = useState<File | null>(null);
	const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
	const [csvData, setCsvData] = useState<CSVRow[]>([]);
	const [mapping, setMapping] = useState<MappingConfig>({
		date: null,
		description: null,
		amount: null,
		deposit: null,
		withdrawal: null,
		typeField: null,
		balance: null,
	});
	const [previewData, setPreviewData] = useState<Array<{ date: string; description: string; amount: number }>>([]);
	const [amountMode, setAmountMode] = useState<AmountMode>("single");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [success, setSuccess] = useState<string | null>(null);
	const [step, setStep] = useState<"upload" | "map" | "preview">("upload");
	const [currency, setCurrency] = useState<string>("USD");
	// Reconciliation state (optional, on import)
	const [currentBalance, setCurrentBalance] = useState<number | null>(null);
	const [existingBalanceAsOfStatement, setExistingBalanceAsOfStatement] = useState<number | null>(null);
	const [accountType, setAccountType] = useState<string>("ASSET");
	const [statementBalanceInput, setStatementBalanceInput] = useState<string>("");
	const [statementDateInput, setStatementDateInput] = useState<string>(() => new Date().toISOString().slice(0, 10));
	// Preset (A) + auto balance gate / duplicate guard (B)
	const [headerSignature, setHeaderSignature] = useState<string>("");
	const [presetApplied, setPresetApplied] = useState<boolean>(false);
	const [reconcileResult, setReconcileResult] = useState<ReconcileResult | null>(null);
	const [duplicates, setDuplicates] = useState<PreviewTransaction[]>([]);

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
					setError(`Error loading accounts: ${error.message}`);
				} else if (data) {
					setAccounts(data);
				}
			} catch (error: any) {
				console.error("Error in fetchAccounts:", error);
				setError("Failed to load accounts");
			}
		}

		fetchAccounts();
	}, [userId]);

	const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if (!file) return;

		if (!file.name.endsWith(".csv")) {
			setError("Please select a CSV file");
			return;
		}

		setCsvFile(file);
		setError(null);
		setSuccess(null);

		// Parse CSV file
		Papa.parse(file, {
			header: true,
			skipEmptyLines: true,
			complete: (results) => {
				if (results.errors.length > 0) {
					setError(`CSV parsing errors: ${results.errors.map((e) => e.message).join(", ")}`);
					return;
				}

				if (results.data.length === 0) {
					setError("CSV file is empty or has no valid data");
					return;
				}

				const headers = Object.keys(results.data[0] as CSVRow).filter((h) => h.trim() !== "");
				setCsvHeaders(headers);
				setCsvData(results.data as CSVRow[]);

				// Fingerprint the layout so we can recall a saved mapping for this bank.
				const signature = computeHeaderSignature(headers);
				setHeaderSignature(signature);

				// Auto-detect the mapping from the headers so first-time imports pre-fill
				// (Debit/Credit vs Withdrawal/Deposit, date, description, running balance).
				const detected = detectMapping(headers);
				setMapping(detected.mapping);
				setAmountMode(detected.amountMode);
				setPresetApplied(false);
				setReconcileResult(null);
				setDuplicates([]);
				setStep("map");

				// A saved preset (your remembered exact choice) overrides the auto-detection.
				if (selectedAccountId && signature) {
					getImportPreset(selectedAccountId, signature).then(({ data }) => {
						if (data && data.mapping) {
							setMapping({ ...detected.mapping, ...data.mapping });
							if (data.amount_mode) setAmountMode(data.amount_mode);
							setPresetApplied(true);
						}
					});
				}
			},
			error: (error) => {
				setError(`Failed to parse CSV: ${error.message}`);
			},
		});
	};

	const handleMappingChange = (field: keyof MappingConfig, csvHeader: string) => {
		setMapping((prev) => ({
			...prev,
			[field]: csvHeader,
		}));
	};

	const handlePreview = async () => {
		if (!mapping.date || !mapping.description) {
			setError("Please map Date and Description columns");
			return;
		}

		if (!selectedAccountId) {
			setError("Please select an account");
			return;
		}

		if (amountMode === "single" && !mapping.amount) {
			setError("Please map the Amount column");
			return;
		}

		if (amountMode === "split" && (!mapping.deposit || !mapping.withdrawal)) {
			setError("Please map both Deposit and Withdrawal columns");
			return;
		}

		if (amountMode === "drcr" && (!mapping.amount || !mapping.typeField)) {
			setError("Please map both Amount and Type (Dr/Cr) columns");
			return;
		}

		const selectedAccount = accounts.find((a) => a.id === selectedAccountId);

		// Row parsing, LIABILITY sign handling, and date normalization live in
		// src/lib/import-core.ts (pure + unit-tested — see import-core.test.ts).
		// This preserves the exact behavior that used to be inlined here.
		const { transactions: preview } = mapRowsToTransactions(
			csvData,
			mapping,
			amountMode,
			selectedAccount?.type ?? "ASSET"
		);

		if (preview.length === 0) {
			setError("No valid transactions found. Please check your mapping and data format.");
			return;
		}

		setPreviewData(preview);
		setStep("preview");

		const acctType = selectedAccount?.type ?? "ASSET";
		setAccountType(acctType);

		// Statement date is auto-derived = latest transaction date in the file.
		const sortedDates = preview.map((p) => p.date).sort();
		const earliest = sortedDates[0];
		const latest = sortedDates[sortedDates.length - 1];
		if (latest) setStatementDateInput(latest);

		// Current balance + manual-fallback figures (used only when no Balance column).
		const { data: acct } = await getAccountBalance(selectedAccountId);
		setCurrentBalance(acct ? acct.balance : null);
		const { data: acctAsOf } = await getAccountBalance(selectedAccountId, latest ?? statementDateInput);
		setExistingBalanceAsOfStatement(acctAsOf ? acctAsOf.balance : null);

		// --- Auto balance gate (Step B): zero-entry reconciliation from the Balance column ---
		const { entries } = extractReconcileEntries(csvData, mapping, amountMode, acctType);
		let existingBeforeStatement: number | null = null;
		if (earliest) {
			// Khaata's balance the day BEFORE the statement starts — the file's
			// implied opening must tie out to this (catches a skipped month).
			const { data: bal } = await getAccountBalance(selectedAccountId, previousDayISO(earliest));
			existingBeforeStatement = bal ? bal.balance : null;
		}
		setReconcileResult(checkReconciliation({ entries, existingBalance: existingBeforeStatement }));

		// --- Duplicate guard (Step B): block re-dropped / overlapping files ---
		let foundDupes: PreviewTransaction[] = [];
		if (earliest && latest) {
			const { data: existingTx } = await getTransactionsForDuplicateCheck(selectedAccountId, earliest, latest);
			if (existingTx) foundDupes = findDuplicates(preview, existingTx);
		}
		setDuplicates(foundDupes);

		setError(null);
	};

	const handleImport = async () => {
		if (!userId || !selectedAccountId) {
			setError("Please ensure you're signed in and have selected an account");
			return;
		}

		// Hard gates — the buttons are disabled for these too, but never import past them.
		if (reconcileResult?.blocked) {
			setError("Blocked by the balance gate — resolve the reconciliation issue before importing.");
			return;
		}
		if (duplicates.length > 0) {
			setError(`Blocked: ${duplicates.length} transaction(s) in this file already exist. Remove the overlap before importing.`);
			return;
		}

		setLoading(true);
		setError(null);
		setSuccess(null);

		try {
			const transactions = previewData.map((item) => ({
				accountId: selectedAccountId,
				date: item.date,
				description: item.description,
				amount: item.amount,
			}));

			const { data, error } = await bulkCreateTransactions({ transactions });

			if (error) {
				setError(`Error importing transactions: ${error.message}`);
				return;
			}

			// If user entered a statement balance, persist the reconciliation row.
			// The computed balance MUST be "balance as of the statement date" — not "current total."
			// We re-query after insert so txns with date <= statementDate (including freshly imported
			// ones) are counted, and txns after statementDate are excluded.
			const enteredStmt = parseFloat(statementBalanceInput);
			if (statementBalanceInput.trim() !== "" && !Number.isNaN(enteredStmt) && userId) {
				const { data: balances } = await getAccountBalancesAsOf(userId, statementDateInput);
				const computedAsOf = balances?.find((b) => b.id === selectedAccountId)?.balance;
				if (typeof computedAsOf === "number") {
					await createReconciliation({
						accountId: selectedAccountId,
						asOf: statementDateInput,
						statementBalance: enteredStmt,
						computedBalance: computedAsOf,
						note: "from import",
					});
				}
			}

			// Auto balance-gate reconciliation record (when a Balance column was used).
			// Records the closing figure vs. what Khaata computes, so within-tolerance
			// drift stays visible on the audit page rather than being swallowed.
			if (reconcileResult && reconcileResult.status !== "no_balance" && reconcileResult.closing !== null) {
				const { data: balances } = await getAccountBalancesAsOf(userId, statementDateInput);
				const computedAsOf = balances?.find((b) => b.id === selectedAccountId)?.balance;
				if (typeof computedAsOf === "number") {
					await createReconciliation({
						accountId: selectedAccountId,
						asOf: statementDateInput,
						statementBalance: reconcileResult.closing,
						computedBalance: computedAsOf,
						note: "from import (auto balance gate)",
					});
				}
			}

			// Remember this bank's column mapping for next time (best-effort; never fails the import).
			if (headerSignature) {
				const { error: presetError } = await upsertImportPreset({
					accountId: selectedAccountId,
					headerSignature,
					mapping,
					amountMode,
				});
				if (presetError) console.error("Failed to save import preset:", presetError.message);
			}

			setSuccess(`Successfully imported ${transactions.length} transaction(s)!`);

			// Reset form after successful import
			setTimeout(() => {
				setCsvFile(null);
				setCsvHeaders([]);
				setCsvData([]);
				setMapping({ date: null, description: null, amount: null, deposit: null, withdrawal: null, typeField: null, balance: null });
				setPreviewData([]);
				setSelectedAccountId("");
				setAmountMode("single");
				setStep("upload");
				setCurrentBalance(null);
				setExistingBalanceAsOfStatement(null);
				setStatementBalanceInput("");
				setReconcileResult(null);
				setDuplicates([]);
				setPresetApplied(false);
				setHeaderSignature("");
			}, 2000);
		} catch (error: any) {
			setError(`Failed to import: ${error.message || "An unexpected error occurred"}`);
		} finally {
			setLoading(false);
		}
	};

	const handleReset = () => {
		setCsvFile(null);
		setCsvHeaders([]);
		setCsvData([]);
		setMapping({ date: null, description: null, amount: null, deposit: null, withdrawal: null, typeField: null, balance: null });
		setAmountMode("single");
		setPreviewData([]);
		setSelectedAccountId("");
		setStep("upload");
		setError(null);
		setSuccess(null);
		setReconcileResult(null);
		setDuplicates([]);
		setPresetApplied(false);
		setHeaderSignature("");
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
				<div className="mx-auto max-w-4xl">
					<div className="mb-8">
						<h1 className="text-3xl font-bold">Import CSV Transactions</h1>
					</div>

					{error && <div className="mb-4 rounded-md bg-destructive/10 p-4 text-destructive">{error}</div>}

					{success && <div className="mb-4 rounded-md bg-green-500/10 p-4 text-green-500">{success}</div>}

					{step === "upload" && (
						<Card>
							<CardHeader>
								<CardTitle>Step 1: Upload CSV File</CardTitle>
								<CardDescription>
									Select a CSV file containing your bank transactions. The file should have columns for date, description, and amount.
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-6">
								<div className="space-y-2">
									<Label htmlFor="account">Select Account</Label>
									<Select value={selectedAccountId} onValueChange={setSelectedAccountId}>
										<SelectTrigger>
											<SelectValue placeholder="Select an account" />
										</SelectTrigger>
										<SelectContent>
											{accounts.map((account) => (
												<SelectItem key={account.id} value={account.id}>
													{account.name} ({account.type})
												</SelectItem>
											))}
										</SelectContent>
									</Select>
									{accounts.length === 0 && (
										<p className="text-sm text-muted-foreground">No accounts found. Please create an account first in the Setup page.</p>
									)}
									{selectedAccountId && (
										<p className="text-xs text-muted-foreground">
											{(() => {
												const account = accounts.find((a) => a.id === selectedAccountId);
												return account?.type === "LIABILITY"
													? "Liability accounts invert signs (charges increase the balance)."
													: "Asset accounts treat deposits as positive and withdrawals as negative.";
											})()}
										</p>
									)}
								</div>

								<div className="space-y-2">
									<Label htmlFor="csv-file">CSV File</Label>
									<Input id="csv-file" type="file" accept=".csv" onChange={handleFileSelect} disabled={!selectedAccountId || accounts.length === 0} />
									<p className="text-sm text-muted-foreground">Select a CSV file to import transactions into the selected account.</p>
								</div>
							</CardContent>
						</Card>
					)}

					{step === "map" && (
						<Card>
							<CardHeader>
								<CardTitle>Step 2: Map CSV Columns</CardTitle>
								<CardDescription>
									Map your CSV column headers to the database fields. Date should be in formats like YYYY-MM-DD, DD/MM/YYYY, or 01-Jan-2026. Amount
									can be a single signed column or split into deposits/withdrawals or Amount + Dr/Cr indicator.
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-6">
								<div className="space-y-2">
									<Label>Amount format</Label>
									<Select value={amountMode} onValueChange={(value) => setAmountMode(value as AmountMode)}>
										<SelectTrigger>
											<SelectValue placeholder="Select amount format" />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="single">Single amount (positive/negative)</SelectItem>
											<SelectItem value="split">Deposits and Withdrawals columns</SelectItem>
											<SelectItem value="drcr">Amount with Dr/Cr column</SelectItem>
										</SelectContent>
									</Select>
									<p className="text-sm text-muted-foreground">
										Choose how your CSV represents amounts. Withdrawals are treated as negative; for liability accounts, signs are inverted so charges
										increase the balance.
									</p>
								</div>

								<div className="space-y-2">
									<Label htmlFor="map-date">Date Column *</Label>
									<Select value={mapping.date || ""} onValueChange={(value) => handleMappingChange("date", value)}>
										<SelectTrigger>
											<SelectValue placeholder="Select CSV column for date" />
										</SelectTrigger>
										<SelectContent>
											{csvHeaders
												.filter((header) => header && header.trim() !== "")
												.map((header) => (
													<SelectItem key={header} value={header}>
														{header || "(Empty Column)"}
													</SelectItem>
												))}
										</SelectContent>
									</Select>
								</div>

								<div className="space-y-2">
									<Label htmlFor="map-description">Description Column *</Label>
									<Select value={mapping.description || ""} onValueChange={(value) => handleMappingChange("description", value)}>
										<SelectTrigger>
											<SelectValue placeholder="Select CSV column for description" />
										</SelectTrigger>
										<SelectContent>
											{csvHeaders
												.filter((header) => header && header.trim() !== "")
												.map((header) => (
													<SelectItem key={header} value={header}>
														{header || "(Empty Column)"}
													</SelectItem>
												))}
										</SelectContent>
									</Select>
								</div>

								{amountMode === "single" && (
									<div className="space-y-2">
										<Label htmlFor="map-amount">Amount Column *</Label>
										<Select value={mapping.amount || ""} onValueChange={(value) => handleMappingChange("amount", value)}>
											<SelectTrigger>
												<SelectValue placeholder="Select CSV column for amount" />
											</SelectTrigger>
											<SelectContent>
												{csvHeaders.map((header) => (
													<SelectItem key={header} value={header}>
														{header}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
										<p className="text-sm text-muted-foreground">Use when your file already has positive/negative amounts.</p>
									</div>
								)}

								{amountMode === "split" && (
									<div className="grid gap-4 md:grid-cols-2">
										<div className="space-y-2">
											<Label htmlFor="map-deposit">Deposit Column *</Label>
											<Select value={mapping.deposit || ""} onValueChange={(value) => handleMappingChange("deposit", value)}>
												<SelectTrigger>
													<SelectValue placeholder="Select CSV column for deposits" />
												</SelectTrigger>
												<SelectContent>
													{csvHeaders.map((header) => (
														<SelectItem key={header} value={header}>
															{header}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
										</div>
										<div className="space-y-2">
											<Label htmlFor="map-withdrawal">Withdrawal Column *</Label>
											<Select value={mapping.withdrawal || ""} onValueChange={(value) => handleMappingChange("withdrawal", value)}>
												<SelectTrigger>
													<SelectValue placeholder="Select CSV column for withdrawals" />
												</SelectTrigger>
												<SelectContent>
													{csvHeaders.map((header) => (
														<SelectItem key={header} value={header}>
															{header}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
										</div>
										<p className="text-sm text-muted-foreground md:col-span-2">
											Withdrawals are converted to negative values; deposits remain positive.
										</p>
									</div>
								)}

								{amountMode === "drcr" && (
									<div className="grid gap-4 md:grid-cols-2">
										<div className="space-y-2">
											<Label htmlFor="map-amount-drcr">Amount Column *</Label>
											<Select value={mapping.amount || ""} onValueChange={(value) => handleMappingChange("amount", value)}>
												<SelectTrigger>
													<SelectValue placeholder="Select CSV column for amount" />
												</SelectTrigger>
												<SelectContent>
													{csvHeaders.map((header) => (
														<SelectItem key={header} value={header}>
															{header}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
										</div>
										<div className="space-y-2">
											<Label htmlFor="map-type">Type Column (Dr/Cr) *</Label>
											<Select value={mapping.typeField || ""} onValueChange={(value) => handleMappingChange("typeField", value)}>
												<SelectTrigger>
													<SelectValue placeholder="Select CSV column for Dr/Cr" />
												</SelectTrigger>
												<SelectContent>
													{csvHeaders.map((header) => (
														<SelectItem key={header} value={header}>
															{header}
														</SelectItem>
													))}
												</SelectContent>
											</Select>
										</div>
										<p className="text-sm text-muted-foreground md:col-span-2">
											Supports Dr/Cr (or Dr./Cr.) values, case-insensitive. Dr defaults when empty and is treated as withdrawal (negative); Cr is
											treated as deposit (positive).
										</p>
									</div>
								)}

								<div className="space-y-2">
									<Label htmlFor="map-balance">Balance Column (running balance — enables auto-reconciliation)</Label>
									<Select
										value={mapping.balance || "__none__"}
										onValueChange={(value) => handleMappingChange("balance", value === "__none__" ? "" : value)}>
										<SelectTrigger>
											<SelectValue placeholder="Select running-balance column" />
										</SelectTrigger>
										<SelectContent>
											<SelectItem value="__none__">None (manual reconciliation)</SelectItem>
											{csvHeaders.map((header) => (
												<SelectItem key={header} value={header}>
													{header}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
									<p className="text-sm text-muted-foreground">
										Defaults to the last column. When set, every row&apos;s running balance is verified and the import is blocked if the statement
										doesn&apos;t reconcile.
									</p>
								</div>

								{presetApplied ? (
									<p className="text-sm text-green-600">
										✓ Loaded your saved column mapping for this bank — check it looks right, then preview.
									</p>
								) : (
									mapping.date && (
										<p className="text-sm text-blue-600">
											✓ Columns auto-detected from the file headers — please verify, then preview. Your exact choices are remembered after
											the first import.
										</p>
									)
								)}

								<div className="flex gap-4">
									<Button onClick={handlePreview} disabled={!mapping.date || !mapping.description}>
										Preview Data
									</Button>
									<Button variant="outline" onClick={handleReset}>
										Start Over
									</Button>
								</div>
							</CardContent>
						</Card>
					)}

					{step === "preview" && (
						<Card>
							<CardHeader>
								<CardTitle>Step 3: Preview & Import</CardTitle>
								<CardDescription>
									Review the mapped transactions below. If everything looks correct, click Import to add them to your account.
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-6">
								<div className="rounded-md border">
									<div className="max-h-[400px] overflow-auto">
										<table className="w-full text-sm">
											<thead className="bg-muted sticky top-0">
												<tr>
													<th className="p-3 text-left font-medium">Date</th>
													<th className="p-3 text-left font-medium">Description</th>
													<th className="p-3 text-right font-medium">Amount</th>
												</tr>
											</thead>
											<tbody>
												{previewData.map((row, index) => (
													<tr key={index} className="border-t">
														<td className="p-3">{row.date}</td>
														<td className="p-3">{row.description}</td>
														<td className="p-3 text-right">
															<span className={getNaturalAmount({ amount: row.amount, account: { type: accountType } }) >= 0 ? "text-green-500" : "text-red-500"}>{formatCurrency(getNaturalAmount({ amount: row.amount, account: { type: accountType } }), currency)}</span>
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
									<div className="border-t p-3 bg-muted">
										<p className="text-sm font-medium">Total transactions: {previewData.length}</p>
									</div>
								</div>

								{/* Auto balance gate (Step B) — shown when a Balance column is mapped */}
								{reconcileResult && reconcileResult.status !== "no_balance" && (
									<div
										className={`rounded-md border p-4 space-y-2 ${
											reconcileResult.blocked ? "border-red-500 bg-red-500/10" : "border-green-600 bg-green-500/10"
										}`}>
										<p className="font-medium text-sm">Balance gate (automatic)</p>
										<div className="grid grid-cols-2 gap-2 text-sm">
											<span className="text-muted-foreground">Opening balance in file</span>
											<span className="text-right font-mono">
												{reconcileResult.impliedOpening === null ? "—" : formatCurrency(reconcileResult.impliedOpening, currency)}
											</span>
											<span className="text-muted-foreground">Khaata balance before statement</span>
											<span className="text-right font-mono">
												{reconcileResult.existingBalance === null ? "—" : formatCurrency(reconcileResult.existingBalance, currency)}
											</span>
											<span className="text-muted-foreground">Closing balance in file (becomes new balance)</span>
											<span className="text-right font-mono">
												{reconcileResult.closing === null ? "—" : formatCurrency(reconcileResult.closing, currency)}
											</span>
										</div>
										{reconcileResult.status === "ok" && (
											<p className="text-sm text-green-600">
												✓ Reconciles
												{reconcileResult.openingDelta !== null && Math.abs(reconcileResult.openingDelta) > 0.005
													? ` within tolerance — ${formatCurrency(Math.abs(reconcileResult.openingDelta), currency)} difference recorded`
													: " exactly"}
												.
											</p>
										)}
										{reconcileResult.status === "row_break" && reconcileResult.perRowBreak && (
											<p className="text-sm text-red-600">
												⛔ Blocked — the running balance breaks at row {reconcileResult.perRowBreak.index + 1}: expected{" "}
												{formatCurrency(reconcileResult.perRowBreak.expected, currency)} but the file shows{" "}
												{formatCurrency(reconcileResult.perRowBreak.actual, currency)} (off by{" "}
												{formatCurrency(reconcileResult.perRowBreak.delta, currency)}). A row is likely missing, duplicated, or misparsed. Fix
												the file or mapping and preview again.
											</p>
										)}
										{reconcileResult.status === "opening_mismatch" && (
											<p className="text-sm text-red-600">
												⛔ Blocked — the file&apos;s opening balance doesn&apos;t match Khaata&apos;s balance before this statement (off by{" "}
												{formatCurrency(reconcileResult.openingDelta ?? 0, currency)}). A prior statement may be missing, or this
												account&apos;s opening balance is off. Import the gap-filling statement or correct the balance, then retry.
											</p>
										)}
									</div>
								)}

								{/* Duplicate guard (Step B) — blocks re-dropped / overlapping files */}
								{duplicates.length > 0 && (
									<div className="rounded-md border border-red-500 bg-red-500/10 p-4 space-y-2">
										<p className="text-sm text-red-600 font-medium">
											⛔ Blocked — {duplicates.length} transaction(s) in this file already exist in this account (same date, description,
											and amount). The month was likely already imported, or this file overlaps an existing one. Remove the overlap before
											importing.
										</p>
										<div className="max-h-32 overflow-auto text-xs font-mono text-muted-foreground">
											{duplicates.slice(0, 20).map((d, i) => (
												<div key={i}>
													{d.date} · {d.description} ·{" "}
													{formatCurrency(getNaturalAmount({ amount: d.amount, account: { type: accountType } }), currency)}
												</div>
											))}
											{duplicates.length > 20 && <div>…and {duplicates.length - 20} more</div>}
										</div>
									</div>
								)}

								{/* Manual reconciliation — fallback only when no Balance column is mapped */}
								{(!reconcileResult || reconcileResult.status === "no_balance") &&
									(() => {
									const storedNet = previewData.reduce((s, r) => s + r.amount, 0);
									const naturalNet = accountType === "LIABILITY" ? -storedNet : storedNet;
									// Imports dated on/before the statement date contribute to the expected AS-OF balance.
									const importsUpToStmt = previewData
										.filter((r) => r.date <= statementDateInput)
										.reduce((s, r) => s + r.amount, 0);
									const expectedAsOfStatement =
										existingBalanceAsOfStatement === null ? null : existingBalanceAsOfStatement + importsUpToStmt;
									const entered = parseFloat(statementBalanceInput);
									const hasEntered = statementBalanceInput.trim() !== "" && !Number.isNaN(entered);
									const delta = hasEntered && expectedAsOfStatement !== null ? entered - expectedAsOfStatement : null;
									const mismatch = delta !== null && Math.abs(delta) > 0.005;
									return (
										<div className="rounded-md border p-4 space-y-3 bg-muted/40">
											<p className="font-medium text-sm">Reconciliation check (optional but recommended)</p>
											<div className="grid grid-cols-2 gap-2 text-sm">
												<span className="text-muted-foreground">Current balance in khaata</span>
												<span className="text-right font-mono">{currentBalance === null ? "—" : formatCurrency(currentBalance, currency)}</span>
												<span className="text-muted-foreground">Net from this import (natural)</span>
												<span className="text-right font-mono">{formatCurrency(naturalNet, currency)}{naturalNet < 0 ? " (out)" : " (in)"}</span>
												<span className="text-muted-foreground">Expected balance on statement date</span>
												<span className="text-right font-mono">{expectedAsOfStatement === null ? "—" : formatCurrency(expectedAsOfStatement, currency)}</span>
											</div>
											<div className="grid grid-cols-2 gap-3">
												<div>
													<Label htmlFor="stmtBal" className="text-xs">Statement balance (as of)</Label>
													<Input id="stmtBal" type="number" step="0.01" placeholder="Leave blank to skip" value={statementBalanceInput} onChange={(e) => setStatementBalanceInput(e.target.value)} />
												</div>
												<div>
													<Label htmlFor="stmtDate" className="text-xs">Statement date</Label>
													<Input
														id="stmtDate"
														type="date"
														value={statementDateInput}
														onChange={async (e) => {
															const next = e.target.value;
															setStatementDateInput(next);
															if (selectedAccountId && next) {
																const { data: acctAsOf } = await getAccountBalance(selectedAccountId, next);
																setExistingBalanceAsOfStatement(acctAsOf ? acctAsOf.balance : null);
															}
														}}
													/>
												</div>
											</div>
											{hasEntered && delta !== null && (
												mismatch ? (
													<p className="text-sm text-red-600">
														⚠ Mismatch of {formatCurrency(delta, currency)} between statement ({formatCurrency(entered, currency)}) and expected ({formatCurrency(expectedAsOfStatement!, currency)}) on {statementDateInput}. Import will still proceed and the mismatch will be recorded. Spot-check the largest rows above before confirming.
													</p>
												) : (
													<p className="text-sm text-green-600">✓ Statement balance matches expected balance exactly.</p>
												)
											)}
										</div>
									);
								})()}

								<div className="flex gap-4">
									<Button
										onClick={handleImport}
										disabled={loading || previewData.length === 0 || !!reconcileResult?.blocked || duplicates.length > 0}>
										{loading
											? "Importing..."
											: reconcileResult?.blocked || duplicates.length > 0
											? "Blocked — resolve above"
											: `Import ${previewData.length} Transaction(s)`}
									</Button>
									<Button variant="outline" onClick={() => setStep("map")}>
										Back to Mapping
									</Button>
									<Button variant="outline" onClick={handleReset}>
										Start Over
									</Button>
								</div>
							</CardContent>
						</Card>
					)}
				</div>
			</div>
		</div>
	);
}
