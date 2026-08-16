/** Shared money formatting for the report tabs (whole-rupee tables). */

export function moneyFormatter(currency: string): (n: number) => string {
	const locale = currency === "INR" ? "en-IN" : "en-US";
	const fmt = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 });
	return (n: number) => fmt.format(n);
}

export function currencySymbol(currency: string): string {
	return moneyFormatter(currency)(0).replace(/[\d.,\s-]/g, "");
}

/** Cell formatter honoring the ₹'000s toggle (matches the Excel's rounded style). */
export function cellFormatter(currency: string, inThousands: boolean): (n: number) => string {
	const money = moneyFormatter(currency);
	if (!inThousands) return money;
	return (n: number) => {
		if (n === 0) return "0";
		const thousands = n / 1000;
		return Math.abs(n) < 10000 ? thousands.toFixed(1) : thousands.toFixed(0);
	};
}
