-- ============================================================================
-- Migration 001: import_presets
-- ============================================================================
-- Purpose: remember, per account, how a given bank's CSV columns map to fields,
-- so re-importing the same bank's statement never requires re-mapping. Presets
-- are recalled by a header "signature" (order/case-insensitive fingerprint of the
-- CSV column names).
--
-- SAFETY: additive only. Creates one new table; touches no existing table, row,
-- or policy. Idempotent — safe to run more than once. Run this in the Supabase
-- SQL editor before using the mapping-preset / balance-gate features.
-- ============================================================================

CREATE TABLE IF NOT EXISTS import_presets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    -- Order/case-insensitive fingerprint of the CSV headers (see
    -- computeHeaderSignature in src/lib/import-core.ts).
    header_signature TEXT NOT NULL,
    -- { date, description, amount, deposit, withdrawal, typeField, balance }
    mapping JSONB NOT NULL,
    amount_mode TEXT NOT NULL CHECK (amount_mode IN ('single', 'split', 'drcr')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- One preset per (account, CSV layout); re-saving updates it.
    UNIQUE (account_id, header_signature)
);

CREATE INDEX IF NOT EXISTS idx_import_presets_account_id ON import_presets(account_id);

-- Reuse the shared updated_at trigger function defined in schema.sql.
DROP TRIGGER IF EXISTS update_import_presets_updated_at ON import_presets;
CREATE TRIGGER update_import_presets_updated_at BEFORE UPDATE ON import_presets
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Row Level Security: a user may touch a preset only for an account they own.
ALTER TABLE import_presets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own import presets" ON import_presets;
CREATE POLICY "Users can view own import presets" ON import_presets
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can insert own import presets" ON import_presets;
CREATE POLICY "Users can insert own import presets" ON import_presets
    FOR INSERT WITH CHECK (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can update own import presets" ON import_presets;
CREATE POLICY "Users can update own import presets" ON import_presets
    FOR UPDATE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Users can delete own import presets" ON import_presets;
CREATE POLICY "Users can delete own import presets" ON import_presets
    FOR DELETE USING (
        EXISTS (
            SELECT 1 FROM accounts
            WHERE accounts.id = import_presets.account_id
            AND accounts.user_id = auth.uid()
        )
    );
