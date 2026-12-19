import Decimal from 'decimal.js';
import type { Database, Connection, Row } from './db.js';
import { ApiError, insist } from './security.js';

const D=(v:any)=>new Decimal(v ?? 0);
const money=(v:any)=>D(v).toDecimalPlaces(2,Decimal.ROUND_HALF_UP);
const amount=(v:any)=>{let n:Decimal;try{n=D(v);}catch{throw new ApiError(400,'Invalid number');}insist(n.isFinite()&&n.gte(0)&&n.lt('1000000000000'),'Invalid amount');return n;};
export const kinds=['sales','purchase','payment','receipt','contra','journal','credit_note','debit_note','sales_order','purchase_order','delivery_note','receipt_note','stock_journal','warehouse_transfer','physical_stock','sales_return','purchase_return','stock_adjustment'];
export type Line={itemId:string;warehouseId:string;quantity:string;rate:string;discount?:string;taxId?:string;inclusive?:boolean;batch?:string;expiry?:string};
export type VoucherInput={kind:string;date:string;reference?:string;partyLedgerId?:string;narration?:string;yearId?:string;lines?:Line[];entries?:{ledgerId:string;debit:string;credit:string;costCentreId?:string}[];cashLedgerId?:string;offsetLedgerId?:string;targetWarehouseId?:string;direction?:'in'|'out';allocations?:{invoiceId:string;amount:string}[]};
async function one(c:Connection,sql:string,args:any[]){const r=(await c.query(sql,args)).rows[0];insist(r,'Record not found',404);return r;}
async function audit(c:Connection,co:string,user:string,action:string,id:string,details:any={}){
  await c.query('INSERT INTO audit_logs(company_id,user_id,action,entity,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)',[co,user,action,'voucher',id,JSON.stringify(details)]);
}
async function journal(c:Connection,co:string,id:string,ledger:string,d:Decimal,cr:Decimal,cc?:string){
  if(d.eq(0)&&cr.eq(0))return;
  insist(d.gte(0)&&cr.gte(0)&&(d.eq(0)||cr.eq(0)),'Invalid journal entry');
  await c.query('INSERT INTO journal_entries(company_id,voucher_id,ledger_id,debit,credit,cost_centre_id) VALUES($1,$2,$3,$4,$5,$6)',[co,id,ledger,d.toFixed(2),cr.toFixed(2),cc||null]);
}
async function position(c:Connection,co:string,item:string,warehouse:string){
  await one(c,'SELECT id FROM stock_items WHERE company_id=$1 AND id=$2 FOR UPDATE',[co,item]);
  await one(c,'SELECT id FROM warehouses WHERE company_id=$1 AND id=$2',[co,warehouse]);
  const r=await one(c,'SELECT COALESCE(sum(quantity),0) AS qty, COALESCE(sum(value),0) AS value FROM stock_movements WHERE company_id=$1 AND item_id=$2 AND warehouse_id=$3',[co,item,warehouse]);
  return {qty:D(r.qty),value:D(r.value)};
}
async function move(c:Connection,co:string,id:string,item:string,wh:string,qty:Decimal,value:Decimal,line:Partial<Line>={}){
  const pos=await position(c,co,item,wh);
  const dates=await one(c,'SELECT (SELECT date FROM vouchers WHERE company_id=$1 AND id=$2) AS current_date, (SELECT max(v.date) FROM stock_movements m JOIN vouchers v ON v.id=m.voucher_id AND v.company_id=m.company_id WHERE m.company_id=$1 AND m.item_id=$3 AND m.warehouse_id=$4) AS last_date',[co,id,item,wh]);
  insist(!dates.last_date||new Date(dates.current_date)>=new Date(dates.last_date),'Backdated stock movement would change weighted average valuation');
  insist(pos.qty.plus(qty).gte(0)&&pos.value.plus(value).gte(0),'Insufficient stock or inventory value');
  await c.query('INSERT INTO stock_movements(company_id,voucher_id,item_id,warehouse_id,quantity,value,batch,expiry) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[co,id,item,wh,qty.toFixed(6),value.toFixed(2),line.batch||'',line.expiry||null]);
}
async function cost(c:Connection,co:string,item:string,wh:string,qty:Decimal){
  const p=await position(c,co,item,wh);insist(qty.gt(0)&&p.qty.gte(qty),'Insufficient stock');
  return qty.eq(p.qty)?p.value:money(p.value.mul(qty).div(p.qty));
}
async function year(c:Connection,co:string,date:string){
  insist(/^\d{4}-\d{2}-\d{2}$/.test(date),'Enter a valid date');
  const r=await one(c,'SELECT * FROM financial_years WHERE company_id=$1 AND starts<=$2 AND ends>=$2 FOR UPDATE',[co,date]);
  insist(!r.closed,'Accounting period is closed');return r;
}
export async function createVoucher(db:Database,co:string,user:string,input:VoucherInput,post=false){
  insist(input&&kinds.includes(input.kind),'Unknown voucher type');
  return db.transaction(async c=>{
    const y=await year(c,co,input.date);
    const v=await one(c,'INSERT INTO vouchers(company_id,year_id,kind,date,reference,party_ledger_id,narration,status,payload,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,\'draft\',$8,$9) RETURNING id',[co,y.id,input.kind,input.date,input.reference||'',input.partyLedgerId||null,input.narration||'',JSON.stringify(input),user]);
    await audit(c,co,user,'create',v.id);
    return post?postInTransaction(c,co,user,v.id):{id:v.id,status:'draft'};
  });
}
export async function postVoucher(db:Database,co:string,user:string,id:string){
  return db.transaction(c=>postInTransaction(c,co,user,id));
}
async function postInTransaction(c:Connection,co:string,user:string,id:string){
  const v=await one(c,'SELECT * FROM vouchers WHERE company_id=$1 AND id=$2 FOR UPDATE',[co,id]);
  insist(v.status==='draft','Voucher is already posted or reversed');
  const x=v.payload as VoucherInput, kind=v.kind;
  const y=await year(c,co,x.date);
  await c.query('INSERT INTO voucher_sequences(company_id,year_id,kind,next_number) VALUES($1,$2,$3,1) ON CONFLICT DO NOTHING',[co,y.id,kind]);
  const seq=await one(c,'UPDATE voucher_sequences SET next_number=next_number+1 WHERE company_id=$1 AND year_id=$2 AND kind=$3 RETURNING next_number-1 AS n',[co,y.id,kind]);
  const number=kind.toUpperCase().replaceAll('_','-')+'-'+String(seq.n).padStart(5,'0');
  let deb=D(0),cred=D(0);
  const add=async(ledger:string,d:Decimal,cr:Decimal,cc?:string)=>{
    insist(ledger,'A ledger is required');d=money(d);cr=money(cr);deb=deb.plus(d);cred=cred.plus(cr);
    await journal(c,co,id,ledger,d,cr,cc);
  };
  if(Array.isArray(x.lines)&&['sales','purchase','sales_order','purchase_order','delivery_note','receipt_note','stock_journal','warehouse_transfer','physical_stock','sales_return','purchase_return','stock_adjustment'].includes(kind)){
    for(const [index,l] of x.lines.entries()){
      const qty=amount(l.quantity),rate=amount(l.rate||0),discount=amount(l.discount||0);
      insist(discount.lte(100),'Discount must be 0 to 100');
      await c.query('INSERT INTO voucher_lines(company_id,voucher_id,line_number,item_id,warehouse_id,quantity,rate,discount,tax_id,tax_inclusive,batch,expiry) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[co,id,index+1,l.itemId,l.warehouseId,qty.toFixed(6),rate.toFixed(6),discount.toFixed(4),l.taxId||null,!!l.inclusive,l.batch||'',l.expiry||null]);
    }
  }
  if(kind==='sales'||kind==='purchase'){
    const sale=kind==='sales';insist(x.partyLedgerId,'Customer or supplier ledger required');
    const party=await one(c,'SELECT kind FROM ledgers WHERE company_id=$1 AND id=$2',[co,x.partyLedgerId]);
    insist(party.kind===(sale?'customer':'supplier'),'Incorrect party ledger type');
    insist(Array.isArray(x.lines)&&x.lines.length>0,'At least one item is required');
    let total=D(0);
    // Stable lock order prevents concurrent stock postings from deadlocking.
    for(const itemId of [...new Set(x.lines.map(l=>l.itemId))].sort()) await one(c,'SELECT id FROM stock_items WHERE company_id=$1 AND id=$2 FOR UPDATE',[co,itemId]);
    for(const [lineIndex,l] of x.lines.entries()){
      const item=await one(c,'SELECT * FROM stock_items WHERE company_id=$1 AND id=$2',[co,l.itemId]);
      const qty=amount(l.quantity);insist(qty.gt(0),'Quantity must be positive');
      const discount=amount(l.discount||0);insist(discount.lte(100),'Discount must be 0 to 100');
      const tax=l.taxId?await one(c,'SELECT * FROM tax_codes WHERE company_id=$1 AND id=$2',[co,l.taxId]):null;
      const rate=D(tax?.rate||0).div(100);
      let net=qty.mul(amount(l.rate)).mul(D(1).minus(discount.div(100)));
      if(l.inclusive)net=net.div(D(1).plus(rate));
      net=money(net);const vat=money(net.mul(rate));total=total.plus(net).plus(vat);
      let costValue=net;
      if(sale){
        costValue=await cost(c,co,l.itemId,l.warehouseId,qty);
        await move(c,co,id,l.itemId,l.warehouseId,qty.neg(),costValue.neg(),l);
        await add(item.cogs_ledger_id,costValue,D(0));await add(item.inventory_ledger_id,D(0),costValue);
        await add(item.sales_ledger_id,D(0),net);
        if(tax)await add(tax.output_ledger_id,D(0),vat);
      }else{
        await move(c,co,id,l.itemId,l.warehouseId,qty,net,l);
        await add(item.inventory_ledger_id,net,D(0));if(tax)await add(tax.input_ledger_id,vat,D(0));
      }
      await c.query('UPDATE voucher_lines SET tax_rate=$1,net_amount=$2,tax_amount=$3,cost_amount=$4 WHERE company_id=$5 AND voucher_id=$6 AND line_number=$7',[rate.mul(100).toFixed(4),net.toFixed(2),vat.toFixed(2),costValue.toFixed(2),co,id,lineIndex+1]);
    }
    insist(total.gt(0),'Invoice total must be positive');
    await add(x.partyLedgerId,sale?total:D(0),sale?D(0):total);
    await c.query('INSERT INTO invoices(company_id,voucher_id,party_ledger_id,amount,kind) VALUES($1,$2,$3,$4,$5)',[co,id,x.partyLedgerId,total.toFixed(2),sale?'receivable':'payable']);
  }else if(kind==='payment'||kind==='receipt'){
    const receipt=kind==='receipt';insist(x.partyLedgerId&&x.cashLedgerId,'Party and cash or bank ledger required');
    const cash=await one(c,'SELECT kind FROM ledgers WHERE company_id=$1 AND id=$2',[co,x.cashLedgerId]);
    insist(['cash','bank'].includes(cash.kind),'Select a cash or bank ledger');
    insist(Array.isArray(x.allocations)&&x.allocations.length>0,'Select invoices to settle');
    let total=D(0);const seen=new Set<string>();
    for(const a of x.allocations){
      insist(!seen.has(a.invoiceId),'Duplicate invoice allocation');seen.add(a.invoiceId);
      const inv=await one(c,'SELECT i.*,v.status FROM invoices i JOIN vouchers v ON v.id=i.voucher_id AND v.company_id=i.company_id WHERE i.company_id=$1 AND i.voucher_id=$2 FOR UPDATE OF i',[co,a.invoiceId]);
      insist(inv.status==='posted'&&inv.party_ledger_id===x.partyLedgerId&&inv.kind===(receipt?'receivable':'payable'),'Invoice does not match payment');
      const used=await one(c,"SELECT COALESCE(sum(b.amount),0) AS n FROM bill_allocations b JOIN vouchers v ON v.id=b.payment_id AND v.company_id=b.company_id WHERE b.company_id=$1 AND b.invoice_id=$2 AND v.status='posted'",[co,a.invoiceId]);
      const n=money(amount(a.amount));insist(n.gt(0)&&D(inv.amount).minus(used.n).gte(n),'Allocation exceeds outstanding balance');
      await c.query('INSERT INTO bill_allocations(company_id,payment_id,invoice_id,amount) VALUES($1,$2,$3,$4)',[co,id,a.invoiceId,n.toFixed(2)]);total=total.plus(n);
    }
    await add(x.cashLedgerId,receipt?total:D(0),receipt?D(0):total);
    await add(x.partyLedgerId,receipt?D(0):total,receipt?total:D(0));
    await c.query('INSERT INTO payments(company_id,voucher_id,amount) VALUES($1,$2,$3)',[co,id,total.toFixed(2)]);
  }else if(kind==='sales_order'||kind==='purchase_order'){
    insist(Array.isArray(x.lines)&&x.lines.length,'Order requires items');
  }else if(['journal','contra','credit_note','debit_note'].includes(kind)){
    insist(Array.isArray(x.entries)&&x.entries.length>=2,'At least two ledger entries required');
    for(const e of x.entries)await add(e.ledgerId,amount(e.debit),amount(e.credit),e.costCentreId);
    if((kind==='credit_note'||kind==='debit_note')&&x.allocations?.length){
      insist(x.partyLedgerId,'Select the party ledger for the credit or debit note');
      const credit=kind==='credit_note',seen=new Set<string>();
      const partyEffect=await one(c,'SELECT COALESCE(sum(credit-debit),0) AS n FROM journal_entries WHERE company_id=$1 AND voucher_id=$2 AND ledger_id=$3',[co,id,x.partyLedgerId]);
      let allocated=D(0);
      for(const a of x.allocations){
        insist(!seen.has(a.invoiceId),'Duplicate invoice allocation');seen.add(a.invoiceId);
        const inv=await one(c,'SELECT i.*,v.status FROM invoices i JOIN vouchers v ON v.id=i.voucher_id AND v.company_id=i.company_id WHERE i.company_id=$1 AND i.voucher_id=$2 FOR UPDATE OF i',[co,a.invoiceId]);
        insist(inv.status==='posted'&&inv.party_ledger_id===x.partyLedgerId&&inv.kind===(credit?'receivable':'payable'),'Invoice does not match note');
        const used=await one(c,"SELECT COALESCE(sum(b.amount),0) AS n FROM bill_allocations b JOIN vouchers v ON v.id=b.payment_id AND v.company_id=b.company_id WHERE b.company_id=$1 AND b.invoice_id=$2 AND v.status='posted'",[co,a.invoiceId]);
        const n=money(amount(a.amount));insist(n.gt(0)&&D(inv.amount).minus(used.n).gte(n),'Allocation exceeds outstanding balance');
        allocated=allocated.plus(n);
        await c.query('INSERT INTO bill_allocations(company_id,payment_id,invoice_id,amount) VALUES($1,$2,$3,$4)',[co,id,a.invoiceId,n.toFixed(2)]);
      }
      insist(allocated.lte(credit?D(partyEffect.n):D(partyEffect.n).neg()),'Allocations exceed the note amount on the party ledger');
    }
  }else{
    insist(Array.isArray(x.lines)&&x.lines.length>0,'Stock lines required');
    if(kind!=='warehouse_transfer')insist(x.offsetLedgerId,'An offset ledger is required for stock movements');
    for(const l of x.lines){
      const item=await one(c,'SELECT * FROM stock_items WHERE company_id=$1 AND id=$2',[co,l.itemId]);
      let qty=amount(l.quantity);insist(qty.gt(0)||kind==='physical_stock','Quantity must be positive');
      if(kind==='warehouse_transfer'){
        insist(x.targetWarehouseId&&x.targetWarehouseId!==l.warehouseId,'Select a different destination warehouse');
        const val=await cost(c,co,l.itemId,l.warehouseId,qty);
        await move(c,co,id,l.itemId,l.warehouseId,qty.neg(),val.neg(),l);
        await move(c,co,id,l.itemId,x.targetWarehouseId,qty,val,l);
      }else{
        let out=['delivery_note','purchase_return'].includes(kind)||(['stock_adjustment','stock_journal'].includes(kind)&&x.direction==='out');
        if(kind==='physical_stock'){
          const pos=await position(c,co,l.itemId,l.warehouseId);
          const delta=qty.minus(pos.qty);if(delta.eq(0))continue;
          out=delta.lt(0);qty=delta.abs();
        }
        const val=out?await cost(c,co,l.itemId,l.warehouseId,qty):money(qty.mul(amount(l.rate)));
        await move(c,co,id,l.itemId,l.warehouseId,out?qty.neg():qty,out?val.neg():val,l);
        await add(item.inventory_ledger_id,out?D(0):val,out?val:D(0));
        await add(x.offsetLedgerId!,out?val:D(0),out?D(0):val);
      }
    }
  }
  insist(deb.eq(cred),'Voucher does not balance');
  if(['journal','contra','credit_note','debit_note'].includes(kind))insist(deb.gt(0),'Journal total must be positive');
  await c.query("UPDATE vouchers SET status='posted',number=$1 WHERE company_id=$2 AND id=$3",[number,co,id]);
  await audit(c,co,user,'post',id,{number});return {id,number,status:'posted'};
}
export async function reverseVoucher(db:Database,co:string,user:string,id:string,date:string){
  return db.transaction(async c=>{
    const v=await one(c,'SELECT * FROM vouchers WHERE company_id=$1 AND id=$2 FOR UPDATE',[co,id]);
    insist(v.status==='posted'&&!v.reversal_of,'Only original posted vouchers can be reversed');
    const y=await year(c,co,date);
    const allocated=await one(c,"SELECT count(*) AS n FROM bill_allocations b JOIN vouchers v ON v.id=b.payment_id AND v.company_id=b.company_id WHERE b.company_id=$1 AND b.invoice_id=$2 AND v.status='posted'",[co,id]);
    insist(Number(allocated.n)===0,'Reverse allocated payments before reversing this invoice');
    await c.query('INSERT INTO voucher_sequences(company_id,year_id,kind,next_number) VALUES($1,$2,$3,1) ON CONFLICT DO NOTHING',[co,y.id,'reversal']);
    const seq=await one(c,'UPDATE voucher_sequences SET next_number=next_number+1 WHERE company_id=$1 AND year_id=$2 AND kind=$3 RETURNING next_number-1 AS n',[co,y.id,'reversal']);
    const r=await one(c,"INSERT INTO vouchers(company_id,year_id,kind,number,date,status,reversal_of,created_by,narration) VALUES($1,$2,'reversal',$3,$4,'posted',$5,$6,$7) RETURNING id",[co,y.id,'REV-'+String(seq.n).padStart(5,'0'),date,id,user,'Reversal of '+v.number]);
    for(const e of (await c.query('SELECT * FROM journal_entries WHERE company_id=$1 AND voucher_id=$2',[co,id])).rows)
      await journal(c,co,r.id,e.ledger_id,D(e.credit),D(e.debit),e.cost_centre_id);
    for(const m of (await c.query('SELECT * FROM stock_movements WHERE company_id=$1 AND voucher_id=$2',[co,id])).rows)
      await move(c,co,r.id,m.item_id,m.warehouse_id,D(m.quantity).neg(),D(m.value).neg(),{batch:m.batch,expiry:m.expiry});
    await c.query("UPDATE vouchers SET status='reversed' WHERE company_id=$1 AND id=$2",[co,id]);
    await audit(c,co,user,'reverse',id,{reversal:r.id});return {id:r.id};
  });
}
