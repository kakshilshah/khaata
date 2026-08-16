-- Personal Finance Tracker Database Schema
-- PostgreSQL CREATE TABLE statements for Supabase

-- Enable UUID extension (if not already enabled)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- Table: accounts
-- ============================================
CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('ASSET', 'LIABILITY')),
    opening_balance NUMERIC(15, 2) NOT NULL DEFAULT 0,
    -- Investment accounts (e.g. brokerage): month-end value entered manually;
    -- the Monthly Recon report routes valuation gaps to "Stocks P&L".
    -- Full runnable migration: migrations/002_investment_accounts.sql
    is_investment BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for faster user lookups
CREATE INDEX idx_accounts_user_id ON accounts(user_id);
CREATE INDEX idx_accounts_type ON accounts(type);

-- ============================================
-- Table: categories
-- ============================================
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('INCOME', 'COGS', 'EXPENSE', 'TRANSFER')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Ensure unique category names per user
    UNIQUE(user_id, name)
);

-- Index for faster user lookups
CREATE INDEX idx_categories_user_id ON categories(user_id);
CREATE INDEX idx_categories_type ON categories(type);

-- ============================================
-- Table: subcategories
-- ============================================
CREATE TABLE subcategories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Ensure unique subcategory names per category
    UNIQUE(category_id, name)
);

-- Index for faster category lookups
CREATE INDEX idx_subcategories_category_id ON subcategories(category_id);

-- ============================================
-- Table: transactions
-- ============================================
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    description TEXT NOT NULL,
    amount NUMERIC(15, 2) NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    subcategory_id UUID REFERENCES subcategories(id) ON DELETE SET NULL,
    auto_categorized BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes for faster queries
CREATE INDEX idx_transactions_account_id ON transactions(account_id);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_category_id ON transactions(category_id);
CREATE INDEX idx_transactions_subcategory_id ON transactions(subcategory_id);
-- Composite index for date range queries
CREATE INDEX idx_transactions_account_date ON transactions(account_id, date);

-- ============================================
-- Function: Update updated_at timestamp
-- ============================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Triggers to automatically update updated_at
CREATE TRIGGER update_accounts_updated_at BEFORE UPDATE ON accounts
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_categories_updated_at BEFORE UPDATE ON categories
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_subcategories_updated_at BEFORE UPDATE ON subcategories
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_transactions_updated_at BEFORE UPDATE ON transactions
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================
-- Row Level Security (RLS) Policies
-- ============================================
-- Enable RLS on all tables
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- Policy: Users can only see their own accounts
CREATE POLICY "Users can view own accounts" ON accounts
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own accounts" ON accounts
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own accounts" ON accounts
    FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own accounts" ON accounts
    FOR DELETE USING (auth.uid() = user_id);

-- Policy: Users can only see their own categories
CREATE POLICY "Users can view own categories" ON categories
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own categories" ON categories
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own categories" ON categories
    FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own categories" ON categories
    FOR DELETE USING (auth.uid() = user_id);

-- Policy: Users can only see subcategories of their own categories
CREATE POLICY "Users can view own subcategories" ON subcategories
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = subcategories.category_id
            AND categories.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can insert own subcategories" ON subcategories
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = subcategories.category_id
            AND categories.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can update own subcategories" ON subcategories
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = subcategories.category_id
            AND categories.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can delete own subcategories" ON subcategories
    FOR DELETE USING (
        EXISTS (
            SELECT 1 FROM categories
            WHERE categories.id = subcategories.category_id
            AND categories.user_id = auth.uid()
        )
    );

-- Policy: Users can only see transactions of their own accounts
CREATE POLICY "Users can view own transactions" ON transactions
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = transactions.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can insert own transactions" ON transactions
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = transactions.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can update own transactions" ON transactions
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = transactions.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can delete own transactions" ON transactions
    FOR DELETE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = transactions.account_id
            AND accounts.user_id = auth.uid()
        )
    );

-- ============================================
-- Table: user_settings
-- ============================================
CREATE TABLE user_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    currency TEXT NOT NULL DEFAULT 'USD',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Ensure one settings record per user
    UNIQUE(user_id)
);

-- Index for faster user lookups
CREATE INDEX idx_user_settings_user_id ON user_settings(user_id);

-- Trigger to automatically update updated_at
CREATE TRIGGER update_user_settings_updated_at BEFORE UPDATE ON user_settings
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================
-- Row Level Security (RLS) Policies for user_settings
-- ============================================
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

-- Policy: Users can only see their own settings
CREATE POLICY "Users can view own settings" ON user_settings
    FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own settings" ON user_settings
    FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own settings" ON user_settings
    FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own settings" ON user_settings
    FOR DELETE USING (auth.uid() = user_id);

-- ============================================
-- ALTER statements for new fields
-- ============================================

-- Add description field to categories
ALTER TABLE categories ADD COLUMN IF NOT EXISTS description TEXT;

-- Add description field to subcategories
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS description TEXT;

-- Add openrouter_key field to user_settings
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS openrouter_key TEXT;

-- Add auto_categorized field to transactions
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS auto_categorized BOOLEAN NOT NULL DEFAULT false;

-- ============================================
-- Table: reconciliations
-- Records a user-asserted statement balance for an account at a point in time,
-- plus the balance wavetally computed at that same moment. Used by the audit
-- report to detect drift between wavetally and real-world account statements.
-- ============================================
CREATE TABLE IF NOT EXISTS reconciliations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    as_of DATE NOT NULL,
    statement_balance NUMERIC(15, 2) NOT NULL,
    computed_balance NUMERIC(15, 2) NOT NULL,
    delta NUMERIC(15, 2) NOT NULL,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reconciliations_account_id ON reconciliations(account_id);
CREATE INDEX IF NOT EXISTS idx_reconciliations_account_asof ON reconciliations(account_id, as_of DESC);

ALTER TABLE reconciliations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own reconciliations" ON reconciliations
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = reconciliations.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can insert own reconciliations" ON reconciliations
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = reconciliations.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can delete own reconciliations" ON reconciliations
    FOR DELETE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = reconciliations.account_id
            AND accounts.user_id = auth.uid()
        )
    );

-- ============================================
-- Table: import_presets
-- Remembers, per account, how a bank's CSV columns map to fields so re-imports
-- need no re-mapping. Recalled by header_signature (an order/case-insensitive
-- fingerprint of the CSV column names — see computeHeaderSignature in
-- src/lib/import-core.ts). Full runnable migration: migrations/001_import_presets.sql
-- ============================================
CREATE TABLE IF NOT EXISTS import_presets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    header_signature TEXT NOT NULL,
    mapping JSONB NOT NULL,
    amount_mode TEXT NOT NULL CHECK (amount_mode IN ('single', 'split', 'drcr')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (account_id, header_signature)
);

CREATE INDEX IF NOT EXISTS idx_import_presets_account_id ON import_presets(account_id);

DROP TRIGGER IF EXISTS update_import_presets_updated_at ON import_presets;
CREATE TRIGGER update_import_presets_updated_at BEFORE UPDATE ON import_presets
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE import_presets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own import presets" ON import_presets
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can insert own import presets" ON import_presets
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can update own import presets" ON import_presets
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

CREATE POLICY "Users can delete own import presets" ON import_presets
    FOR DELETE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

