<div align="center">

# Khaata

### Simple, self-hosted bookkeeping that uses AI to read your Indian bank statements.

Import your bank CSV, let AI make sense of the cryptic UPI / NEFT / IMPS lines and categorize them, then get a clean monthly reconciliation. Your data stays in your own database.

[**🔗 Live demo**](https://khaata-demo.vercel.app) &nbsp;·&nbsp; [Features](#features) &nbsp;·&nbsp; [Quick start](#quick-start) &nbsp;·&nbsp; [Deploy](#deploy)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Next.js](https://img.shields.io/badge/Next.js-16-black)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3ecf8e)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)

</div>

> **Try it now:** [khaata-demo.vercel.app](https://khaata-demo.vercel.app). The login is pre-filled (`demo@demo.com`), so just click **Sign In**. It comes loaded with a year of sample data.

## Why Khaata exists

I just wanted a simple way to keep my books.

Everything I tried was either too heavy (enterprise accounting tools with a real learning curve) or fell apart on the hard part: Indian bank statements. Every bank exports a different CSV, and every line is a cryptic string where the payee is truncated and buried, like `UPI/SWIGGY/...` or `NEFT-...-ACME TECHNOLOGIES-SALARY`. Sorting that by hand every month is exhausting.

So I built the thing I wanted. Import your statement, let AI read the messy lines and categorize them, and get a monthly reconciliation that proves your books balance. No subscription, and your data never leaves your own database.

## Features

- 🧠 **AI auto-categorization (the core).** This is the part that makes Khaata worth using. Your raw bank lines go to an AI model (via [OpenRouter](https://openrouter.ai), so you can use OpenAI, Claude, or others with one key) that works out the payee and picks a category for you. It also learns from how you have categorized before, so it keeps getting better.
- 📥 **Safe CSV import.** Khaata auto-detects your bank's columns and remembers the layout for next time. Before saving anything, it checks the import against your statement's running balance, so a bad file or a half-pasted export is caught instead of quietly corrupting your books.
- 📊 **Auto reconciliation.** An auto-generated monthly balance sheet. Every rupee of change is explained by a category, with a green **MATCH** badge when everything adds up.
- 📈 **Clear reports.** See where your money goes with an expense breakdown by category and month.
- 🇮🇳 **Built for India.** Understands UPI / NEFT / IMPS, credit-card EMI conversions, broker (Zerodha) flows, and shows everything in ₹.
- 🔒 **Self-hosted and private.** Your data lives in your own Supabase project, locked to your account. Khaata sends your data nowhere.

## Screenshots

| Transactions | Monthly reconciliation |
| --- | --- |
| ![Transactions](docs/screenshots/transactions.png) | ![Monthly reconciliation](docs/screenshots/monthly-recon.png) |

| Expense breakdown | CSV import |
| --- | --- |
| ![Expense breakdown](docs/screenshots/expense-matrix.png) | ![CSV import](docs/screenshots/import.png) |

<sub>All screenshots use sample data (see `sample.csv`).</sub>

**Want to click around?** Open the [live demo](https://khaata-demo.vercel.app). The login is pre-filled, so you are one click away.

## Tech stack

Next.js 16, React 19, TypeScript, Supabase (Postgres + Auth), Tailwind, Vitest. The important logic (CSV import, reconciliation math, the AI prompt) lives in small, unit-tested modules under `src/lib/`.

## Quick start

### 1. Prerequisites

- Node.js 20+
- A free [Supabase](https://supabase.com) project (this is your database and login)
- An [OpenRouter](https://openrouter.ai) API key for the AI categorization. Optional to start, since you can also categorize by hand. One OpenRouter key gives you OpenAI, Claude, and other models.

### 2. Clone and install

```bash
git clone https://github.com/kakshilshah/khaata.git
cd khaata
npm install
```

### 3. Set up the database

In your Supabase project's **SQL Editor**, run these three files in order:

1. `schema.sql`
2. `migrations/001_import_presets.sql`
3. `migrations/002_investment_accounts.sql`

### 4. Add your keys

Copy the example file and fill it in:

```bash
cp .env.example .env.local
```

You need these values (all from Supabase → **Project Settings → API**):

| Variable | What it is |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The public "anon" key (safe in the browser) |
| `SUPABASE_SERVICE_ROLE_KEY` | The secret server key. Keep this private. |
| `NEXT_PUBLIC_APP_URL` | Your app URL. Optional. Defaults to `http://localhost:3000`. |

**Your AI key does not go in this file.** After you sign in, you paste your OpenRouter key inside the app (**Setup → OpenRouter API Key**). It is stored per user, so everyone brings their own key.

### 5. Run

```bash
npm run dev        # http://localhost:3000
```

Then, in the app:

1. **Sign up.**
2. **Setup:** paste your OpenRouter key and add your accounts (bank, credit card, etc.).
3. **Import** a CSV (try the included `sample.csv`).
4. **Auto-categorize**, then open **Reports**.

Run the tests with `npm test`.

## CSV import notes

Khaata reads your CSV headers and guesses the column mapping, so most Indian bank exports work on the first try. You confirm the guess once and it is saved for that bank. It supports single-amount, split Withdrawal/Deposit, and Debit/Credit formats. The balance check means an import only goes through when the numbers reconcile against the statement's closing balance.

## Deploy

Khaata is a standard Next.js app.

- **Vercel** (recommended): import the repo, add the same variables from your `.env.local` in Project Settings, and deploy. The live demo runs here.
- **Netlify** also works via the Next.js runtime. Add the env vars in Site settings.

Set `NEXT_PUBLIC_APP_URL` to your deployed URL. Your Supabase project is the backend in every environment.

## Roadmap

- More bank formats supported out of the box
- Pick any AI model (OpenRouter or a local model)
- Excel export of the reconciliation
- Budgets and alerts

## Contributing

Contributions are very welcome. New bank CSV formats and categorization improvements help the most. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, and never attach real statement data to an issue.

## License

[MIT](LICENSE). Not financial advice. Always check your own numbers.
