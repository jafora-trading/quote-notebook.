# Ledger Works

A local accounting and inventory workspace built with React, TypeScript, a Node.js REST API and PostgreSQL. See [ARCHITECTURE.md](ARCHITECTURE.md) for the module design and accounting rules.

## Start the demo on Windows

1. Install Node.js 22 or newer from nodejs.org. The installer includes npm.
2. Extract the project ZIP to a folder.
3. Open the extracted `ledger-erp` folder and double-click `start-demo.cmd`.
4. Open **http://localhost:3000** in your browser.
5. Sign in with **demo@ledger.local** and **Demo-ledger-2026!**.

The first launch downloads dependencies and creates sample company data in `data/demo`. Keep the command window open while using the application. Press Ctrl+C in that window to stop it.

## Start without demo data

From a terminal in the project folder, run:

    npm install
    npm run dev

Open http://localhost:3000 and create the first administrator. Create a company, financial year, account groups and ledgers, then units, warehouses, stock items and tax codes. Use **Ledgers → Opening balance journal** to enter balanced opening balances.

The default local database is PGlite, a PostgreSQL compatible runtime stored in `data/postgres`. The demo uses a separate data folder. Set `DATABASE_URL` in a local `.env` file to use PostgreSQL instead. Copy `.env.example` as a starting point. Migrations run at startup.

## Checks

    npm test
    npm run build

The accounting test creates a temporary database and verifies invoice posting, VAT, stock cost, partial payment, outstanding balances, trial balance, balance sheet reconciliation, reversals, warehouse transfer and backup restoration.

## Workflow

1. Select a company in the sidebar. Each company has its own masters, vouchers and reporting scope.
2. Create customer and supplier ledgers and link them in **Parties**. Assign inventory, revenue and cost ledgers to stock items. Configure input and output tax ledgers in **Tax Codes**.
3. Open **Vouchers**, choose Purchase and post an invoice to receive stock. Post a Sales invoice to issue stock and create receivables.
4. Create a Receipt or Payment and allocate it to the relevant invoice. Partial allocations are supported.
5. Use the report browser for trial balance, balance sheet, profit and loss, ledger statements, registers, ageing and stock reports. Tables support filtering, CSV, Excel compatible export and printing to PDF.
6. Bank statement CSV rows use the columns `date,reference,amount`. Positive amounts represent bank debits in the books. Match each line to a posted voucher with the same bank movement.
7. Use **Security** to create roles and add company members. Use **Backup** to export a company and restore a trusted backup as a new company.

## PostgreSQL and deployment

For a local PostgreSQL instance, an optional `compose.yaml` is provided. Start it with `docker compose up -d` and set `DATABASE_URL=postgresql://ledger:ledger-local@localhost:5432/ledger` in `.env`.

For deployment, run `npm ci`, `npm run build`, then start with `NODE_ENV=production`, `HOST=0.0.0.0`, a managed PostgreSQL `DATABASE_URL`, an HTTPS reverse proxy, `PUBLIC_ORIGIN` set to the public origin, and a strong private `SETUP_TOKEN` for the first administrator. Remove the setup token after creating the administrator. Use database backups and restrict database access. Production mode requires secure cookies and disables demo mode.

GitHub Pages cannot run the API or PostgreSQL. Deploy the Node application to a server that supports Node.js and PostgreSQL. The production server serves the built React files and API from the same origin.

## Accounting and compliance boundaries

Money uses decimal arithmetic and two decimal places. Stock uses weighted average valuation and disallows negative stock. Backdated stock movements that would change later valuation are rejected. Posted vouchers are corrected with reversals. A closed financial year rejects new postings.

Country specific tax certification, electronic invoicing and government submission require a certified adapter in `server/tax-adapters.ts`. The generic tax invoice data export is available in the document view. Review local tax rules and accounting policies before using real financial data. Backups contain financial records and should be stored securely. Restore only trusted backups.
