import type { Connection } from './db.js';
import { insist } from './security.js';
export interface TaxComplianceAdapter {
  country: string;
  validate(invoice: TaxInvoice): string[];
  serialize(invoice: TaxInvoice): unknown;
}
export type TaxInvoice={company:Record<string,any>;voucher:Record<string,any>;customer:Record<string,any>|null;entries:Record<string,any>[];lines:Record<string,any>[]};
// Register certified country integrations here. Keep signing keys on the server.
export const taxAdapters:Record<string,TaxComplianceAdapter>={};
export async function taxInvoice(c:Connection,co:string,id:string):Promise<TaxInvoice>{
  const company=(await c.query('SELECT * FROM companies WHERE id=$1',[co])).rows[0];
  const voucher=(await c.query("SELECT * FROM vouchers WHERE company_id=$1 AND id=$2 AND kind='sales' AND status='posted'",[co,id])).rows[0];
  insist(voucher,'Posted sales invoice not found',404);
  const customer=(await c.query('SELECT * FROM parties WHERE company_id=$1 AND ledger_id=$2',[co,voucher.party_ledger_id])).rows[0]||null;
  const entries=(await c.query('SELECT l.name AS ledger,e.debit,e.credit FROM journal_entries e JOIN ledgers l ON l.id=e.ledger_id AND l.company_id=e.company_id WHERE e.company_id=$1 AND e.voucher_id=$2',[co,id])).rows;
  const lines=(await c.query('SELECT i.name AS item,l.* FROM voucher_lines l JOIN stock_items i ON i.id=l.item_id AND i.company_id=l.company_id WHERE l.company_id=$1 AND l.voucher_id=$2 ORDER BY l.line_number',[co,id])).rows;
  return {company,voucher,customer,entries,lines};
}
