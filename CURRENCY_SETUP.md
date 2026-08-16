# Currency Settings Implementation

## Summary

The Reports page has been reviewed and is working correctly. A currency settings feature has been added to allow users to configure their default currency.

## Database Changes Required

### 1. Create `user_settings` Table

Run the following SQL in your Supabase SQL editor:

```sql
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
```

**Note:** The schema.sql file has already been updated with these changes, so you can copy the SQL from there or run it directly in Supabase.

## Features Added

### 1. Setup Page - "Other Settings" Tab
- Added a new tab in the Setup page for "Other Settings"
- Currency selector with common currencies:
  - USD, EUR, GBP, INR, JPY, CAD, AUD, CHF, CNY, SGD
- Save functionality to persist currency preference

### 2. Reports Page - Currency Display
- All monetary values now display using the user's selected currency
- Currency symbol is automatically applied based on selection
- Works for both Profit & Loss and Balance Sheet reports

### 3. Database Functions
- `getUserSettings()`: Retrieves user settings (defaults to USD if not set)
- `updateUserSettings()`: Creates or updates user settings

## Implementation Details

### Currency Storage
- Stored in `user_settings` table with `user_id` as foreign key
- One settings record per user (enforced by UNIQUE constraint)
- Default currency is USD if not set

### Currency Formatting
- Currency symbols are mapped in the frontend
- Format: `{SYMBOL}{AMOUNT}` (e.g., "$100.00", "₹100.00", "€100.00")
- Negative amounts are handled by taking absolute value (color coding shows positive/negative)

## Testing Checklist

1. ✅ Reports page implementation verified
2. ⏳ Run database migration (create user_settings table)
3. ⏳ Test currency selection in Setup > Other Settings
4. ⏳ Verify currency displays correctly in Reports page
5. ⏳ Test with different currencies (USD, INR, EUR, etc.)

## Next Steps

1. Run the SQL migration in Supabase to create the `user_settings` table
2. Test the currency feature end-to-end
3. Optionally add more currencies if needed

