# Satyam Auto Store — Client Ledger

A ledger for an automobile-parts business: clients, transactions, payments, statements and exports.
There is no backend server. The React app talks straight to Supabase, and every money movement
goes through a PostgreSQL function that runs in one database transaction.

- **Frontend:** React, Vite, TypeScript, Tailwind CSS, React Router, TanStack Query, React Hook Form, Zod
- **Data:** Supabase (PostgreSQL, Auth, Row Level Security, Storage, RPC functions)
- **Exports:** jsPDF + jspdf-autotable (PDF), PapaParse (CSV)
- **Hosting:** Vercel (frontend) + Supabase free tier

## What it does

| Area | Details |
| --- | --- |
| Transactions ledger | Search by client, description or mobile number, filter by client / status / date, sort, pagination, tick rows on a page or select everything that matches the filters |
| Add transaction | Client name first with duplicate detection, amount, optional description, payment received now |
| Clients | Details, WhatsApp number, account summary (total amount, amount paid, balance), transaction and payment history |
| Payments | Part or full payments, one payment across several transactions, oldest-first auto allocation, receipts |
| Exports | PDF on the company letterhead, CSV for Excel, print; always preceded by a preview of the count and totals |
| WhatsApp | Opens the client's chat with a message typed and a 7-day private link to the PDF |
| Settings | Company profile, letterhead, logo, data export, backup, password |

## Set up Supabase

1. **Create the project** at supabase.com (free tier).
2. **Apply the database migrations** in `supabase/migrations` in file-name order. Either:
   - *GitHub integration:* Project Settings → Integrations → GitHub, connect this repository, working directory `.`,
     enable "Deploy to production" for `main`. Each push then applies new migrations. Check the result under
     Database → Migrations.
   - *By hand:* open the SQL Editor and run each file in order, `…000100_foundation.sql` first.
   - *CLI:* `supabase link --project-ref <ref>` then `supabase db push`.
3. **Check it worked:** Table Editor should list `businesses`, `clients`, `transactions`, `transaction_items`,
   `opening_balances`, `payments`, `payment_allocations`, `company_settings`, `audit_logs`, and Storage should
   have a private bucket `company-assets`.
4. **Create the owner login:** Authentication → Users → Add user → enter email and password, tick "Auto confirm".
   A business and its settings row are created automatically for that user.
5. **Turn off public sign-ups:** Authentication → Sign In / Providers → disable "Allow new users to sign up".
   The app has no sign-up screen; this closes the API route as well.
6. **Password reset emails:** Authentication → URL Configuration → set Site URL to the deployed address
   (for example `https://your-app.vercel.app`).

The migrations enable `pg_trgm` and `fuzzystrmatch` (in the `extensions` schema) themselves.

## Run locally

```bash
npm install
cp .env.example .env.local   # then fill in the two values
npm run dev
```

`.env.local`:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable (anon) key>
```

Only the publishable key belongs here. **Never put the service-role key in this app or in Vercel.**

## Deploy to Vercel

1. Import the GitHub repository in Vercel. Framework preset: Vite. Build command `npm run build`, output `dist`.
2. Add the two environment variables above (Production and Preview).
3. Deploy. `vercel.json` already rewrites every path to `index.html` for client-side routing.

## Keep the free Supabase project awake

Free projects pause after about a week without activity. `.github/workflows/keep-alive.yml` calls the
`keep_alive()` database function once a day. It runs by itself once the file is on the default branch;
you can also start it from the repository's Actions tab ("Run workflow"). GitHub disables scheduled
workflows after 60 days without any commit to the repository, and emails you first; re-enable it from
the Actions tab if that happens.

## Tests

```bash
npm test          # 30 unit tests: money, dates, name matching, allocation, selection, statements, CSV, PDF
npm run test:db   # 117 database tests against a real PostgreSQL started for the run
npm run test:all
```

The database tests apply the real migration files to a throwaway PostgreSQL (`embedded-postgres`) with a
small imitation of Supabase's roles and `auth.uid()`. They cover name matching, duplicate protection,
balances, overpayment, idempotency, multi-invoice allocation, ten concurrent payments on one invoice,
voiding, the audit log, row level security between two businesses, and function privileges.

## How the money stays correct

- Amounts are `NUMERIC(14,2)`; the browser does its arithmetic in paise.
- **No balance is stored.** Paid amounts, balances and statuses are views computed from invoices and payment allocations.
- The app cannot insert, update or delete financial rows directly. It can only call functions such as
  `create_transaction_with_initial_payment`, `allocate_payment_to_invoices`, `void_payment`, `void_transaction`.
- Each function locks the client row, so two payments for the same client can never both pass the overpayment check.
- Every payment must be fully applied to invoices or the opening balance; a commit-time constraint re-checks the totals.
- Every save carries an idempotency key. A double click or a retry after a lost connection stores the record once.
- Financial records are never deleted or rewritten. A mistake is **voided** with a reason and re-entered; both stay in the audit log.
- Every table has row level security tied to the signed-in owner's business.

## Client names and duplicates

Names are compared after normalization (case, spacing, dots, `&` / `and`, punctuation).
An identical name selects the existing client. A very close name asks "is this the same business?".
A loosely similar name shows the candidates next to "create new". Similarity alone never merges or
selects a client, and the database refuses an exact duplicate even if two tabs try at the same moment.

## Known limits

- **PDF currency symbol:** the fonts built into jsPDF have no ₹ glyph, so PDFs write `Rs. 1,25,000.00` in the
  summary and plain figures in Indian grouping in the table. Screens use ₹.
  Names in non-Latin scripts (for example Devanagari) will not print correctly in PDFs; they are correct in CSV.
- **WhatsApp:** a website cannot send a message or attach a file by itself. The app opens the client's chat
  with the message typed and a private PDF link valid for 7 days; you press Send. On phones, "Share PDF file"
  passes the actual PDF to WhatsApp through the share sheet. Fully automatic sending needs the paid WhatsApp Business API.
- **Shared links:** anyone holding a statement link can open it until it expires after 7 days.
- **One owner per business.** There are no staff accounts or roles.
- **Editing:** transaction amounts and payments cannot be edited, only voided and re-entered. Due date,
  description and notes can be edited.
- **No invoice numbers in the app.** Each transaction gets an internal reference automatically; people
  identify a transaction by client, date and amount. PDFs are named with the client name and date.
- **Offline:** the app needs a connection; nothing financial is kept in the browser.

## Project layout

```
supabase/migrations   schema, views, guards, RLS, functions, storage, keep-alive
src/pages             Transactions, AddTransaction, Clients, ClientDetails, Payments, Reports, Settings, Login
src/components        layout, shared UI, client picker and form, payment and invoice dialogs, export dialog
src/services          every Supabase call
src/hooks             TanStack Query hooks
src/schemas           Zod form schemas
src/utils             name matching, allocation, selection, export documents, CSV, PDF, WhatsApp
tests/db              database test harness and suites
```
