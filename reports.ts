import type { Connection, Row } from './db.js';
import { insist } from './security.js';
import Decimal from 'decimal.js';
const dates=" AND ($2::date IS NULL OR v.date >= $2::date) AND ($3::date IS NULL OR v.date <= $3::date)";
const entries=" FROM journal_entries e JOIN vouchers v ON v.id=e.voucher_id AND v.company_id=e.company_id JOIN ledgers l ON l.id=e.ledger_id AND l.company_id=e.company_id JOIN account_groups g ON g.id=l.group_id AND g.company_id=l.company_id WHERE e.company_id=$1";
export const reportNames=['trial_balance','balance_sheet','profit_loss','general_ledger','ledger_statement','day_book','cash_book','bank_book','journal_register','sales_register','purchase_register','payment_register','receipt_register','receivables','payables','outstanding','ageing','cash_flow','cost_centres','stock_summary','stock_movement','stock_valuation','item_ledger','warehouse_stock','low_stock','batch_expiry','sales_purchase_analysis','gross_profit_item','tax_liability'];
export async function report(c:Connection,co:string,name:string,from?:string,to?:string,ledger?:string):Promise<Row[]>{
  const args=[co,name==='balance_sheet'?null:from||null,to||null];let sql='';
  if(['trial_balance','balance_sheet','profit_loss'].includes(name)){
    const filter=name==='balance_sheet'?" AND g.nature IN ('asset','liability','equity','income','expense')":name==='profit_loss'?" AND g.nature IN ('income','expense')":'';
    sql='SELECT l.name AS ledger,l.kind,g.name AS account_group,g.nature,sum(e.debit) AS debit,sum(e.credit) AS credit,sum(e.debit-e.credit) AS net'+entries+dates+filter+' GROUP BY l.id,l.name,l.kind,g.name,g.nature ORDER BY g.nature,l.name';
  }else if(['general_ledger','ledger_statement','day_book','cash_book','bank_book','journal_register','cash_flow','cost_centres'].includes(name)){
    const filter=name==='cash_book'?" AND l.kind='cash'":name==='bank_book'?" AND l.kind='bank'":name==='cash_flow'?" AND l.kind IN ('cash','bank')":'';
    sql='SELECT v.date,v.number,v.kind,l.name AS ledger,e.debit,e.credit,e.cost_centre_id,v.narration'+entries+dates+filter;
    if(name==='ledger_statement'||name==='general_ledger'){sql+=' AND ($4::text IS NULL OR l.id=$4)';args.push(ledger||null);}
    sql+=' ORDER BY v.date,v.number,e.id';
  }else if(['sales_register','purchase_register','payment_register','receipt_register','sales_purchase_analysis'].includes(name)){
    const kind:Record<string,string>={sales_register:'sales',purchase_register:'purchase',payment_register:'payment',receipt_register:'receipt'};
    sql="SELECT v.date,v.number,v.kind,v.status,l.name AS party,COALESCE(i.amount,p.amount,0) AS amount,v.reference FROM vouchers v LEFT JOIN invoices i ON i.company_id=v.company_id AND i.voucher_id=v.id LEFT JOIN payments p ON p.company_id=v.company_id AND p.voucher_id=v.id LEFT JOIN ledgers l ON l.company_id=v.company_id AND l.id=v.party_ledger_id WHERE v.company_id=$1 AND v.status<>'draft'"+dates;
    if(kind[name]){sql+=' AND v.kind=$4';args.push(kind[name]);}else sql+=" AND v.kind IN ('sales','purchase')";
    sql+=' ORDER BY v.date,v.number';
  }else if(['receivables','payables','outstanding','ageing'].includes(name)){
    sql="SELECT v.number,v.date,l.name AS party,i.kind,i.amount, i.amount-COALESCE((SELECT sum(b.amount) FROM bill_allocations b JOIN vouchers p ON p.id=b.payment_id AND p.company_id=b.company_id WHERE b.company_id=i.company_id AND b.invoice_id=i.voucher_id AND p.status='posted' AND ($3::date IS NULL OR p.date<=$3)),0) AS outstanding, GREATEST(0,COALESCE($3::date,current_date)-v.date) AS age_days FROM invoices i JOIN vouchers v ON v.id=i.voucher_id AND v.company_id=i.company_id JOIN ledgers l ON l.id=i.party_ledger_id AND l.company_id=i.company_id WHERE i.company_id=$1 AND v.status='posted'"+dates;
    if(name==='receivables'||name==='payables'){sql+=' AND i.kind=$4';args.push(name==='receivables'?'receivable':'payable');}
    sql+=' ORDER BY v.date,v.number';
  }else if(['stock_summary','stock_valuation','warehouse_stock','low_stock'].includes(name)){
    sql="SELECT i.name AS item,w.name AS warehouse,COALESCE(sum(m.quantity),0) AS quantity,COALESCE(sum(m.value),0) AS value,i.reorder_level FROM stock_items i CROSS JOIN warehouses w LEFT JOIN (SELECT m.* FROM stock_movements m JOIN vouchers v ON v.id=m.voucher_id AND v.company_id=m.company_id WHERE m.company_id=$1 AND ($2::date IS NULL OR v.date>=$2::date) AND ($3::date IS NULL OR v.date<=$3::date)) m ON m.item_id=i.id AND m.warehouse_id=w.id AND m.company_id=i.company_id WHERE i.company_id=$1 AND w.company_id=$1 GROUP BY i.id,i.name,w.id,w.name,i.reorder_level";
    if(name==='low_stock')sql+=' HAVING COALESCE(sum(m.quantity),0)<=i.reorder_level';
    sql+=' ORDER BY i.name,w.name';
  }else if(['stock_movement','item_ledger','batch_expiry'].includes(name)){
    sql="SELECT v.date,v.number,i.name AS item,w.name AS warehouse,m.quantity,m.value,m.batch,m.expiry FROM stock_movements m JOIN stock_items i ON i.id=m.item_id AND i.company_id=m.company_id JOIN warehouses w ON w.id=m.warehouse_id AND w.company_id=m.company_id JOIN vouchers v ON v.id=m.voucher_id AND v.company_id=m.company_id WHERE m.company_id=$1"+dates+(name==='batch_expiry'?" AND (m.batch<>'' OR m.expiry IS NOT NULL)":'')+' ORDER BY v.date,v.number';
  }else if(name==='gross_profit_item'){
    sql="SELECT i.name AS item,sum(l.net_amount) AS revenue,sum(l.cost_amount) AS cost_of_sales,sum(l.net_amount-l.cost_amount) AS gross_profit FROM voucher_lines l JOIN stock_items i ON i.id=l.item_id AND i.company_id=l.company_id JOIN vouchers v ON v.id=l.voucher_id AND v.company_id=l.company_id WHERE l.company_id=$1 AND v.kind='sales' AND v.status='posted'"+dates+' GROUP BY i.id,i.name ORDER BY i.name';
  }else if(name==='tax_liability'){
    sql="SELECT l.name AS ledger,g.nature,sum(e.debit) AS debit,sum(e.credit) AS credit,sum(e.credit-e.debit) AS net"+entries+dates+" AND l.id IN (SELECT input_ledger_id FROM tax_codes WHERE company_id=$1 UNION SELECT output_ledger_id FROM tax_codes WHERE company_id=$1) GROUP BY l.id,l.name,g.nature ORDER BY l.name";
  }else insist(false,'Unknown report',404);
  const rows=(await c.query(sql,args)).rows;
  if(['receivables','payables','outstanding','ageing'].includes(name)){
    const open=rows.filter(r=>new Decimal(r.outstanding).gt(0));
    return name==='ageing'?open.map(r=>({...r,bucket:Number(r.age_days)<=30?'0–30 days':Number(r.age_days)<=60?'31–60 days':Number(r.age_days)<=90?'61–90 days':'90+ days'})):open;
  }
  return rows;
}
