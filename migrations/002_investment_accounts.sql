-- ============================================================================
-- Migration 002: investment accounts
-- ============================================================================
-- Purpose: mark accounts (e.g. a Zerodha brokerage) whose real value is entered
-- manually at month end instead of derived purely from transactions. The
-- Monthly Recon report treats a statement balance on such an account as a
-- VALUATION: it becomes the account's effective month-end balance and the gap
-- versus contributions flows into the "Stocks P&L" attribution bucket.
--
-- SAFETY: additive only. One nullable-defaulted column; touches no existing
-- row values, policies, or indexes. Idempotent — safe to run more than once.
-- Run this in the Supabase SQL editor. The app degrades gracefully if this
-- migration has not been run (all accounts treated as non-investment).
-- ============================================================================

ALTER TABLE accounts
    ADD COLUMN IF NOT EXISTS is_investment BOOLEAN NOT NULL DEFAULT FALSE;
