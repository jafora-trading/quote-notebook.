import type { Database } from './db.js';
import { hashPassword } from './security.js';
import { createCompany } from './api.js';
import { saveMaster } from './masters.js';
import { createVoucher } from './engine.js';
export async function seedDemo(db:Database) {
  const existing=(await db.query('SELECT id FROM users WHERE email=$1',['demo@ledger.local'])).rows[0];
  if(existing)return null;
  const user=(await db.query('INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id',['demo@ledger.local',await hashPassword('Demo-ledger-2026!')])).rows[0];
  const co=await createCompany(db,user.id,{name:'Demo Trading Company',currency:'SAR',taxName:'VAT',taxNumber:'DEMO'});
  const m=async(table:string,data:any)=>db.transaction(c=>saveMaster(c,co.id,user.id,table,data));
  const y=new Date().getUTCFullYear();
  await m('financial_years',{name:String(y),starts:y+'-01-01',ends:y+'-12-31',closed:false});
  const groups:Record<string,string>={};
  for(const nature of ['asset','liability','equity','income','expense'])groups[nature]=(await m('account_groups',{name:nature,nature})).id;
  const led:Record<string,string>={};
  for(const [name,nature,kind] of [
    ['Cash','asset','cash'],['Bank','asset','bank'],['Customer Receivables','asset','customer'],
    ['Supplier Payables','liability','supplier'],['Inventory','asset','general'],['Sales Revenue','income','general'],
    ['Cost of Goods Sold','expense','general'],['Input VAT','asset','general'],['Output VAT','liability','general'],
    ['Stock Adjustment','expense','general'],['Capital','equity','general']
  ])led[name]=(await m('ledgers',{name,group_id:groups[nature],kind})).id;
  await m('parties',{name:'Demo customer',kind:'customer',ledger_id:led['Customer Receivables']});
  await m('parties',{name:'Demo supplier',kind:'supplier',ledger_id:led['Supplier Payables']});
  const unit=await m('units',{name:'Pieces',symbol:'pcs'}),wh=await m('warehouses',{name:'Main warehouse'});
  const item=await m('stock_items',{name:'Demo item',unit_id:unit.id,reorder_level:'5',inventory_ledger_id:led.Inventory,cogs_ledger_id:led['Cost of Goods Sold'],sales_ledger_id:led['Sales Revenue']});
  const tax=await m('tax_codes',{name:'VAT 15%',rate:'15',input_ledger_id:led['Input VAT'],output_ledger_id:led['Output VAT']});
  const date=new Date().toISOString().slice(0,10);
  const purchase=await createVoucher(db,co.id,user.id,{kind:'purchase',date,partyLedgerId:led['Supplier Payables'],lines:[{itemId:item.id,warehouseId:wh.id,quantity:'100',rate:'10',taxId:tax.id}]},true);
  const sale=await createVoucher(db,co.id,user.id,{kind:'sales',date,partyLedgerId:led['Customer Receivables'],lines:[{itemId:item.id,warehouseId:wh.id,quantity:'4',rate:'25',taxId:tax.id}]},true);
  return {user,co,led,unit,wh,item,tax,purchase,sale,date};
}
