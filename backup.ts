import { randomUUID } from 'node:crypto';
import type { Database, Row } from './db.js';
import { insist } from './security.js';
import { audit } from './masters.js';
const tables=['financial_years','account_groups','ledgers','parties','units','stock_groups','stock_categories','warehouses','cost_categories','cost_centres','tax_codes','stock_items','price_lists','item_prices','employees','voucher_sequences','vouchers','voucher_lines','journal_entries','stock_movements','invoices','payments','bill_allocations','attachments','bank_statement_lines','audit_logs'];
export async function exportBackup(db:Database,co:string){
  const company=(await db.query('SELECT * FROM companies WHERE id=$1',[co])).rows[0];
  const records:Record<string,Row[]>={};
  for(const t of tables)records[t]=(await db.query(t==='attachments'?
    "SELECT id,company_id,voucher_id,filename,mime,encode(content,'base64') AS content FROM attachments WHERE company_id=$1":
    'SELECT * FROM '+t+' WHERE company_id=$1',[co])).rows;
  return {format:'ledger-works-backup',version:1,company,records};
}
export async function restoreBackup(db:Database,user:string,b:any){
  insist(b?.format==='ledger-works-backup'&&b.version===1&&b.company?.name&&b.records,'Invalid backup');
  for(const t of tables)insist(Array.isArray(b.records[t])&&b.records[t].length<=100000,'Invalid backup table');
  return db.transaction(async c=>{
    const co=(await c.query('INSERT INTO companies(name,currency,tax_number,tax_name) VALUES($1,$2,$3,$4) RETURNING *',[String(b.company.name)+' (restored)',b.company.currency,b.company.tax_number||'',b.company.tax_name||'VAT'])).rows[0];
    const role=(await c.query('INSERT INTO roles(company_id,name,permissions) VALUES($1,$2,$3) RETURNING id',[co.id,'Administrator',['read','masters','vouchers','post','reports','admin','backup']])).rows[0];
    await c.query('INSERT INTO memberships(company_id,user_id,role_id) VALUES($1,$2,$3)',[co.id,user,role.id]);
    const ids=new Map<string,string>();
    for(const t of tables)for(const r of b.records[t])if(r.id)ids.set(String(r.id),randomUUID());
    const remap=(v:any):any=>typeof v==='string'?(ids.get(v)||v):Array.isArray(v)?v.map(remap):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,remap(x)])):v;
    for(const t of tables){
      const cols=new Set((await c.query("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1",[t])).rows.map(r=>r.column_name));
      const ordered=t==='vouchers'?[...b.records[t]].sort((a,b)=>Number(!!a.reversal_of)-Number(!!b.reversal_of)):b.records[t];
      for(const source of ordered){
        const row:Row={};for(const [k,v] of Object.entries(source))if(cols.has(k))row[k]=remap(v);
        row.company_id=co.id;if('created_by'in row)row.created_by=user;if('user_id'in row)row.user_id=user;
        for(const k of ['payload','details'])if(k in row)row[k]=JSON.stringify(row[k]);
        const keys=Object.keys(row);insist(keys.length>1,'Invalid backup record');
        const placeholders=keys.map((k,i)=>t==='attachments'&&k==='content'?"decode($"+(i+1)+",'base64')":'$'+(i+1));
        await c.query('INSERT INTO '+t+'('+keys.join(',')+') VALUES('+placeholders.join(',')+')',keys.map(k=>row[k]));
      }
    }
    const bad=await c.query('SELECT voucher_id FROM journal_entries WHERE company_id=$1 GROUP BY voucher_id HAVING sum(debit)<>sum(credit)',[co.id]);
    insist(!bad.rows.length,'Backup contains unbalanced journals');
    const stock=await c.query('SELECT item_id FROM stock_movements WHERE company_id=$1 GROUP BY item_id,warehouse_id HAVING sum(quantity)<0 OR sum(value)<0',[co.id]);
    insist(!stock.rows.length,'Backup contains negative inventory');
    await audit(c,co.id,user,'restore','company',co.id);return co;
  });
}
