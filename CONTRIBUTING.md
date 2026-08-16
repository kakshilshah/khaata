# Contributing to Khaata

Thanks for your interest. Khaata is a small, focused project, and contributions are very welcome.

## The golden rule: never share real financial data

This is the most important one. When you open an issue or a PR:

- **Never attach a real bank statement or real transactions.** Use fake data, or the included `sample.csv`.
- If you are reporting a CSV that does not import correctly, share only the **header row** and a couple of **made-up rows** in the same shape. Change the amounts, names, and reference numbers.

## Where help is most useful

1. **New bank CSV formats.** If your bank's export does not auto-detect, that is a great contribution. Share the (anonymized) header row and how the columns map. See `src/lib/import-core.ts` for the detection logic.
2. **Categorization improvements.** Better handling of UPI / NEFT / IMPS strings and Indian merchants. The AI prompt lives in `src/lib/categorization.ts`.
3. **Bug fixes and small features** from the roadmap in the README.

## Development setup

Follow the [Quick start](README.md#quick-start) in the README to get running locally against your own Supabase project.

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # run the test suite (Vitest)
```

The core logic (CSV import, reconciliation math, sign conventions, the AI prompt) is in `src/lib/` and is unit-tested. If you change any of it, please keep the tests passing and add new ones where it makes sense.

## Pull requests

- Keep PRs focused on one thing.
- Run `npm test` and make sure the app builds (`npm run build`) before you push.
- Describe what changed and why. Screenshots help for UI changes (use sample data only).

## Questions

Open an issue. Happy to help.
