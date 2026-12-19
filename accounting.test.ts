import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, migrate } from '../server/db.js';
import { seedDemo } from '../server/demo.js';
import { createVoucher, postVoucher, reverseVoucher } from '../server/engine.js';
import { report } from '../server/reports.js';
import { exportBackup, restoreBackup } from '../server/backup.js';
import { saveMaster } from '../server/masters.js';

test('invoice, inventory, tax, partial settlement and reconciliation',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ledger-test-'));
  const db=await openDatabase(undefined,dir);
  try{
    await migrate(db);
    const d=(await seedDemo(db))!;
    const balance=async(id:string)=>Number((await db.query('SELECT COALESCE(sum(debit-credit),0) AS n FROM journal_entries WHERE company_id=$1 AND ledger_id=$2',[d.co.id,id])).rows[0].n);
    assert.equal(await balance(d.led['Customer Receivables']),115);
    assert.equal(await balance(d.led['Sales Revenue']),-100);
    assert.equal(await balance(d.led['Output VAT']),-15);
    assert.equal(await balance(d.led['Input VAT']),150);
    assert.equal(await balance(d.led.Inventory),960);
    assert.equal(await balance(d.led['Cost of Goods Sold']),40);
    const stock=(await report(db,d.co.id,'stock_summary'))[0];
    assert.equal(Number(stock.quantity),96);assert.equal(Number(stock.value),960);
    await assert.rejects(()=>postVoucher(db,d.co.id,d.user.id,d.sale.id),/already posted/);
    const receipt=await createVoucher(db,d.co.id,d.user.id,{kind:'receipt',date:d.date,partyLedgerId:d.led['Customer Receivables'],cashLedgerId:d.led.Bank,allocations:[{invoiceId:d.sale.id,amount:'50'}]},true);
    assert.equal(await balance(d.led['Customer Receivables']),65);assert.equal(await balance(d.led.Bank),50);
    const due=await report(db,d.co.id,'receivables');assert.equal(Number(due[0].outstanding),65);
    await assert.rejects(()=>createVoucher(db,d.co.id,d.user.id,{kind:'receipt',date:d.date,partyLedgerId:d.led['Customer Receivables'],cashLedgerId:d.led.Bank,allocations:[{invoiceId:d.sale.id,amount:'66'}]},true),/exceeds/);
    const tb=await report(db,d.co.id,'trial_balance');
    assert.equal(tb.reduce((a,r)=>a+Number(r.debit)-Number(r.credit),0),0);
    const bs=await report(db,d.co.id,'balance_sheet');
    const assets=bs.filter(r=>r.nature==='asset').reduce((a,r)=>a+Number(r.net),0);
    const liabilities=bs.filter(r=>r.nature==='liability'||r.nature==='equity').reduce((a,r)=>a-Number(r.net),0);
    const earnings=bs.filter(r=>r.nature==='income'||r.nature==='expense').reduce((a,r)=>a-Number(r.net),0);
    assert.equal(assets,liabilities+earnings);
    await assert.rejects(()=>reverseVoucher(db,d.co.id,d.user.id,d.sale.id,d.date),/Reverse allocated payments/);
    await reverseVoucher(db,d.co.id,d.user.id,receipt.id,d.date);
    await reverseVoucher(db,d.co.id,d.user.id,d.sale.id,d.date);
    assert.equal(await balance(d.led['Customer Receivables']),0);assert.equal(await balance(d.led.Inventory),1000);
    const wh2=await db.transaction(c=>saveMaster(c,d.co.id,d.user.id,'warehouses',{name:'Second warehouse'}));
    await createVoucher(db,d.co.id,d.user.id,{kind:'warehouse_transfer',date:d.date,targetWarehouseId:wh2.id,lines:[{itemId:d.item.id,warehouseId:d.wh.id,quantity:'10',rate:'0'}]},true);
    assert.equal(await balance(d.led.Inventory),1000);
    const backup=JSON.parse(JSON.stringify(await exportBackup(db,d.co.id)));
    const restored=await restoreBackup(db,d.user.id,backup);
    const restoredTB=await report(db,restored.id,'trial_balance');
    assert.equal(restoredTB.reduce((a,r)=>a+Number(r.debit)-Number(r.credit),0),0);
    assert.equal((await report(db,restored.id,'stock_summary')).reduce((a,r)=>a+Number(r.quantity),0),100);
  }finally{await db.close();await rm(dir,{recursive:true,force:true});}
});

test('rejects unbalanced journals and postings in a closed year',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ledger-lock-test-'));
  const db=await openDatabase(undefined,dir);
  try{
    await migrate(db);const d=(await seedDemo(db))!;
    await assert.rejects(()=>createVoucher(db,d.co.id,d.user.id,{kind:'journal',date:d.date,entries:[
      {ledgerId:d.led.Cash,debit:'10',credit:'0'},
      {ledgerId:d.led.Capital,debit:'0',credit:'9'}
    ]},true),/does not balance/);
    const cash=(await db.query('SELECT COALESCE(sum(debit-credit),0) AS n FROM journal_entries WHERE company_id=$1 AND ledger_id=$2',[d.co.id,d.led.Cash])).rows[0];
    assert.equal(Number(cash.n),0);
    const year=(await db.query('SELECT id FROM financial_years WHERE company_id=$1',[d.co.id])).rows[0];
    await db.transaction(c=>saveMaster(c,d.co.id,d.user.id,'financial_years',{name:String(new Date().getUTCFullYear()),closed:true},year.id));
    await assert.rejects(()=>createVoucher(db,d.co.id,d.user.id,{kind:'journal',date:d.date,entries:[
      {ledgerId:d.led.Cash,debit:'10',credit:'0'},
      {ledgerId:d.led.Capital,debit:'0',credit:'10'}
    ]},true),/closed/);
  }finally{await db.close();await rm(dir,{recursive:true,force:true});}
});
