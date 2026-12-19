import type { Connection } from './db.js';
import { insist } from './security.js';
export const masters: Record<string,string[]> = {
  financial_years:['name','starts','ends','closed'],
  account_groups:['name','nature'], ledgers:['name','group_id','kind'],
  parties:['name','kind','ledger_id','email','tax_number','address'],
  units:['name','symbol'], stock_groups:['name'], stock_categories:['name'],
  warehouses:['name'], cost_categories:['name'], cost_centres:['name','category_id'],
  tax_codes:['name','rate','input_ledger_id','output_ledger_id'],
  stock_items:['name','unit_id','group_id','category_id','reorder_level','inventory_ledger_id','cogs_ledger_id','sales_ledger_id'],
  price_lists:['name'], employees:['name','email']
};
const optional=new Set(['category_id','group_id']);
export async function audit(c:Connection,co:string,user:string,action:string,entity:string,id:string,details:any={}){
  await c.query('INSERT INTO audit_logs(company_id,user_id,action,entity,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)',[co,user,action,entity,id,JSON.stringify(details)]);
}
export async function saveMaster(c:Connection,co:string,user:string,table:string,data:any,id?:string){
  const fields=masters[table];insist(fields,'Unknown master',404);
  const keys=fields.filter(k=>Object.prototype.hasOwnProperty.call(data,k));
  insist(keys.length&&String(data.name||'').trim(),'Name is required');
  const vals=keys.map(k=>optional.has(k)&&data[k]===''?null:data[k]);
  let row;
  if(id){
    if(table==='financial_years'){
      const old=(await c.query('SELECT * FROM financial_years WHERE company_id=$1 AND id=$2',[co,id])).rows[0];
      insist(old,'Year not found',404);
      if(old.closed && data.closed===false) insist(false,'Closed years cannot be reopened');
      const used=(await c.query('SELECT id FROM vouchers WHERE company_id=$1 AND year_id=$2 LIMIT 1',[co,id])).rows.length;
      if(used)insist((!data.starts||String(data.starts).slice(0,10)===String(old.starts instanceof Date?old.starts.toISOString():old.starts).slice(0,10))&&(!data.ends||String(data.ends).slice(0,10)===String(old.ends instanceof Date?old.ends.toISOString():old.ends).slice(0,10)),'Cannot change dates after vouchers exist');
    }
    row=(await c.query('UPDATE '+table+' SET '+keys.map((k,i)=>k+'=$'+(i+1)).join(',')+' WHERE company_id=$'+(keys.length+1)+' AND id=$'+(keys.length+2)+' RETURNING *',[...vals,co,id])).rows[0];
    insist(row,'Record not found',404);
  }else{
    if(table==='financial_years'){
      const overlap=await c.query('SELECT id FROM financial_years WHERE company_id=$1 AND starts<=$2 AND ends>=$3',[co,data.ends,data.starts]);
      insist(!overlap.rows.length,'Financial years must not overlap');
    }
    row=(await c.query('INSERT INTO '+table+'(company_id,'+keys.join(',')+') VALUES($1,'+keys.map((_,i)=>'$'+(i+2)).join(',')+') RETURNING *',[co,...vals])).rows[0];
  }
  await audit(c,co,user,id?'update':'create',table,row.id);return row;
}
