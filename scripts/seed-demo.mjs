// Seed a DEMO account with a full year of synthetic, categorized data for the
// live demo / screenshots. Reads .env.demo (never .env.local) so the real
// project is untouched. Deterministic (seeded RNG) so re-runs are stable.
//
// .env.demo:
//   NEXT_PUBLIC_SUPABASE_URL=https://<demo-ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=<demo service-role/secret key>
//   DEMO_USER_ID=<uuid of the demo account>
//
// Run:  node scripts/seed-demo.mjs
import { createClient } from '@supabase/supabase-js'
import fs from 'fs'

const env = Object.fromEntries(
  fs.readFileSync('.env.demo', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => {
    const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]
  })
)
const URL = env.NEXT_PUBLIC_SUPABASE_URL, KEY = env.SUPABASE_SERVICE_ROLE_KEY, USER = env.DEMO_USER_ID
if (!URL || !KEY || !USER) { console.error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / DEMO_USER_ID in .env.demo'); process.exit(1) }
// Safety: this DELETES and re-seeds the given user's data. Point .env.demo at a
// throwaway demo project only — never your primary Supabase.
const sb = createClient(URL, KEY, { auth: { persistSession: false } })

// deterministic RNG
let _s = 987654321
const rnd = () => { _s = (_s * 1103515245 + 12345) & 0x7fffffff; return _s / 0x7fffffff }
const pick = (a) => a[Math.floor(rnd() * a.length)]
const amt = (lo, hi) => Math.round(lo + rnd() * (hi - lo))
const pad = (n) => String(n).padStart(2, '0')
const D = (m, d) => `2025-${pad(m + 1)}-${pad(d)}` // m: 0-11

const accounts = [
  { name: 'HDFC Bank', type: 'ASSET', opening_balance: 1000 },
  { name: 'Kotak Savings', type: 'ASSET', opening_balance: 300 },
  { name: 'HDFC Credit Card', type: 'LIABILITY', opening_balance: 0 },
]
const categories = [
  ['Salary', 'INCOME'], ['Interest', 'INCOME'], ['Reimbursement', 'INCOME'],
  ['Rent', 'EXPENSE'], ['Food', 'EXPENSE'], ['Groceries', 'EXPENSE'], ['Travel', 'EXPENSE'],
  ['Flight', 'EXPENSE'], ['Shopping', 'EXPENSE'], ['Subscriptions', 'EXPENSE'],
  ['Utilities', 'EXPENSE'], ['Health', 'EXPENSE'], ['Insurance', 'EXPENSE'],
  ['Entertainment', 'EXPENSE'], ['Misc', 'EXPENSE'],
  ['Transfer', 'TRANSFER'], ['Zerodha Transfer', 'TRANSFER'],
]
const M = {
  Food: ['SWIGGY', 'ZOMATO', 'STARBUCKS', 'CAFE COFFEE DAY', 'MCDONALDS', 'DOMINOS PIZZA', 'CHAAYOS'],
  Groceries: ['BIGBASKET', 'BLINKIT', 'ZEPTO', 'DMART', 'RELIANCE FRESH'],
  Shopping: ['AMAZON PAY', 'FLIPKART', 'MYNTRA', 'AJIO', 'NYKAA', 'DECATHLON'],
  Travel: ['UBER INDIA', 'OLA CABS', 'RAPIDO', 'IRCTC', 'REDBUS'],
  Health: ['APOLLO PHARMACY', 'PHARMEASY', '1MG', 'PRACTO'],
  Entertainment: ['BOOKMYSHOW', 'PVR CINEMAS'],
}
const upi = (name) => `UPI/${name}/${name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8)}@ybl/PaymentTo/YES BANK/${amt(100000, 999999)}/UPI`

const txns = [] // [account, date, description, natural, category]
const B = 'HDFC Bank', S = 'Kotak Savings', C = 'HDFC Credit Card'
const zPayout = [0, 2, 5, 7, 10], zFund = [1, 8], emiStart = [3, 8]

for (let m = 0; m < 12; m++) {
  // income + fixed on bank
  txns.push([B, D(m, 1), 'NEFT-HDFCN5-ACME TECHNOLOGIES PVT LTD-SALARY', 500, 'Salary'])
  txns.push([B, D(m, 2), 'UPI/ROHAN SHA/rohan@okhdfcbank/Rent/HDFC BANK/UPI', -100, 'Rent'])
  if (rnd() < 0.4) txns.push([B, D(m, 8), upi(pick(['PRIYA MEN', 'AMIT VER', 'NEHA RAO'])) + '-reimb', amt(4, 12), 'Reimbursement'])
  // utilities (bank BBPS + CC mobile)
  txns.push([B, D(m, 10), 'BIL/BBPS/TATA POWER/Electricity Bill', -amt(16, 26), 'Utilities'])
  txns.push([B, D(m, 6), 'BIL/BBPS/MAHANAGAR GAS/Piped gas', -amt(7, 12), 'Utilities'])
  // credit-card spending
  const cc = []
  cc.push([C, D(m, 3), 'MSI/GOOGLEWORKS/Subscription', -6, 'Subscriptions'])
  cc.push([C, D(m, 12), 'NETFLIX SUBSCRIPTION -NETFLIX.COM', -6, 'Subscriptions'])
  cc.push([C, D(m, 15), 'SPOTIFY INDIA -SPOTIFY.COM', -1, 'Subscriptions'])
  cc.push([C, D(m, 12), upi(pick(['JIO', 'AIRTEL'])) + '/Mobile', -amt(4, 6), 'Utilities'])
  for (let i = 0; i < amt(3, 5); i++) cc.push([C, D(m, amt(3, 27)), upi(pick(M.Food)), -amt(3, 12), 'Food'])
  for (let i = 0; i < amt(2, 3); i++) cc.push([C, D(m, amt(4, 26)), upi(pick(M.Groceries)), -amt(12, 26), 'Groceries'])
  for (let i = 0; i < amt(1, 2); i++) cc.push([C, D(m, amt(5, 25)), upi(pick(M.Shopping)), -amt(8, 40), 'Shopping'])
  for (let i = 0; i < amt(1, 3); i++) cc.push([C, D(m, amt(4, 27)), upi(pick(M.Travel)), -amt(3, 22), 'Travel'])
  if (rnd() < 0.5) cc.push([C, D(m, amt(6, 24)), upi(pick(M.Health)), -amt(5, 12), 'Health'])
  if (rnd() < 0.4) cc.push([C, D(m, amt(6, 24)), upi(pick(M.Entertainment)), -amt(3, 9), 'Entertainment'])
  if (m % 3 === 0) txns.push([B, D(m, 25), 'ACH/D/LIC OF INDIA/Premium', -amt(5, 8), 'Insurance'])
  // EMI: purchase + conversion-credit wash (both Transfer), installments = Flight
  if (emiStart.includes(m)) {
    const p = amt(10, 14)
    cc.push([C, D(m, 16), pick(['MAKE MY TRIP INDIA PVT LT, GURGAON', 'CLEARTRIP PRIVATE LIMITED, MUMBAI']), -p, 'Transfer'])
    cc.push([C, D(m, 18), 'EMI Conversion credit adjustment', p, 'Transfer'])
    cc.push([C, D(m, 18), 'EMI processing fee', -2, 'Misc'])
    for (let k = 0; k < 3 && m + k < 12; k++) cc.push([C, D(m + k, 18), `Principal Amount Amortization ${k + 1}/3 MAKE MY TRIP`, -Math.round(p / 3), 'Flight'])
  }
  txns.push(...cc)
  // credit-card bill payment (pairs bank <-> CC, zeroes the month's CC charges)
  const owed = -cc.reduce((s, t) => s + t[3], 0) // magnitude of net CC charges this month
  if (owed > 0) {
    txns.push([B, D(m, 26), 'BILLPAY/QUICK/HDFC Credit Card', -owed, 'Transfer'])
    txns.push([C, D(m, 26), 'INFINITY PAYMENT RECEIVED - THANK YOU', owed, 'Transfer'])
  }
  // self transfer bank -> savings (pairs)
  const st = amt(20, 45)
  txns.push([B, D(m, 14), 'IMPS/SELF/KOTAK/Move to savings', -st, 'Transfer'])
  txns.push([S, D(m, 14), 'IMPS/SELF/HDFC/From HDFC Bank', st, 'Transfer'])
  // Zerodha (single-sided, off-book)
  if (zPayout.includes(m)) txns.push([B, D(m, 20), 'NEFT-YESBN1-ZERODHA BROKING LTD-DSCNB A/C-PAYOUT', amt(100, 220), 'Zerodha Transfer'])
  if (zFund.includes(m)) txns.push([B, D(m, 22), 'IMPS/ZERODHA/YESB0000001/Fund broker account', -amt(100, 160), 'Zerodha Transfer'])
  // interest
  txns.push([B, D(m, 28), `INT.PD:${pad(m + 1)}-2025`, amt(1, 2), 'Interest'])
}

async function main() {
  console.log(`Seeding ${txns.length} txns for ${USER} @ ${URL}`)
  await sb.from('accounts').delete().eq('user_id', USER)
  await sb.from('categories').delete().eq('user_id', USER)

  const { data: accRows, error: e1 } = await sb.from('accounts').insert(accounts.map((a) => ({ ...a, user_id: USER }))).select('id,name,type')
  if (e1) { console.error('accounts:', e1); process.exit(1) }
  const accId = Object.fromEntries(accRows.map((a) => [a.name, a.id]))
  const accType = Object.fromEntries(accRows.map((a) => [a.name, a.type]))

  const { data: catRows, error: e2 } = await sb.from('categories').insert(categories.map(([name, type]) => ({ name, type, user_id: USER }))).select('id,name')
  if (e2) { console.error('categories:', e2); process.exit(1) }
  const catId = Object.fromEntries(catRows.map((c) => [c.name, c.id]))

  const rows = txns.map(([acc, date, description, natural, cat]) => ({
    account_id: accId[acc], date, description,
    amount: accType[acc] === 'LIABILITY' ? -natural : natural,
    category_id: catId[cat], auto_categorized: false,
  }))
  // insert in chunks
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from('transactions').insert(rows.slice(i, i + 200))
    if (error) { console.error('transactions:', error); process.exit(1) }
  }
  console.log(`✓ Seeded ${accRows.length} accounts, ${catRows.length} categories, ${rows.length} transactions across 2025.`)
}
main()
