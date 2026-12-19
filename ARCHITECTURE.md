# Ledger Works architecture

## Components

React and TypeScript provide the browser workspace. A Node.js and TypeScript REST API validates requests and owns posting. PostgreSQL stores company data. The local development mode uses PGlite, which runs PostgreSQL in the API process and persists its data on disk. Production uses a PostgreSQL connection string.

## Source structure

- `web/` contains the React workspace, document view and report widgets.
- `server/api.ts` exposes authenticated REST routes.
- `server/engine.ts` owns transactional posting and reversal.
- `server/masters.ts` validates and persists company master records.
- `server/reports.ts` derives accounting and inventory reports.
- `server/backup.ts` exports and restores company records.
- `server/tax-adapters.ts` defines the country compliance extension point.
- `db/` contains ordered SQL migrations.
- `tests/` exercises the accounting workflow.

## Modules

- Company management owns companies, financial years, tax registration and currency.
- Masters own account groups, ledgers, parties, stock groups and categories, units, warehouses, cost centres and categories, taxes, price lists and employees.
- Vouchers own document numbers, status, lines, attachments and reversals.
- The posting engine creates balanced journal entries, stock movements and bill allocations in one transaction.
- Reports read posted entries and movements. Bank statements and reconciliation records are separate from journal entries.
- Authentication uses scrypt password hashes and random, hashed sessions. Memberships and role permissions control company access. Audit events record changes.

## Accounting rules

Amounts use decimal arithmetic and are rounded to two decimal places at posting. Quantities and valuation rates retain six decimal places. A posted voucher must have equal debit and credit totals. Drafts do not affect balances. Posting locks the financial year, number sequence and affected stock records. A document can be posted once. Reversal creates a linked compensating voucher and retains the original history.

Sales debit receivables and credit revenue and output tax. Stock sales also debit cost of goods sold and credit inventory at the current weighted average cost. Purchases debit inventory and input tax and credit payables. Payments and receipts allocate against invoice balances and support partial settlement. Opening balances use balanced opening journals. Closed periods reject posting and reversal.

Inventory valuation uses weighted average cost. Negative stock is rejected. Backdated stock postings are restricted after later movements for the same item and warehouse to preserve valuation. Orders do not affect balances. Warehouse transfers carry the same cost between warehouses. Physical stock and adjustments post their valuation difference to a configured adjustment ledger.

## Deployment boundary

The API enforces company membership for every company request. Browser navigation is not an authorization boundary. Use HTTPS, a managed PostgreSQL instance, a private attachment store, database backups and a configured identity service for production. Country specific tax integrations require a separate adapter and local certification.
