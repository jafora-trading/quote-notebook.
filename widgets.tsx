import React from 'react';
type Row=Record<string,any>;
const n=(v:any)=>Number(v||0);
const fmt=(v:number)=>v.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
export function MonthlyChart({sales,purchases}:{sales:Row[];purchases:Row[]}){
  const months=new Map<string,{sales:number;purchases:number}>();
  for(const [rows,key] of [[sales,'sales'],[purchases,'purchases']] as const)for(const r of rows){
    if(r.status!=='posted')continue;
    const month=String(r.date).slice(0,7),v=months.get(month)||{sales:0,purchases:0};
    v[key]+=n(r.amount);months.set(month,v);
  }
  const list=[...months].sort(([a],[b])=>a.localeCompare(b)).slice(-12);
  const max=Math.max(1,...list.flatMap(([,v])=>[v.sales,v.purchases]));
  return <div className="panel"><div className="bar"><h2>Monthly activity</h2><div className="legend"><i/> Sales <i/> Purchases</div></div>
    {list.length?<div className="chart">{list.map(([m,v])=><div className="chartrow" key={m}><span>{m}</span><div><b style={{width:100*v.sales/max+'%'}} title={fmt(v.sales)}/><b style={{width:100*v.purchases/max+'%'}} title={fmt(v.purchases)}/></div></div>)}</div>:<p>No posted invoices yet.</p>}</div>;
}
export function ReportSummary({name,rows}:{name:string;rows:Row[]}){
  const sum=(field:string,filter:(r:Row)=>boolean=()=>true)=>rows.filter(filter).reduce((a,r)=>a+n(r[field]),0);
  let values:[string,number][]=[];
  if(name==='trial_balance')values=[['Debits',sum('debit')],['Credits',sum('credit')],['Difference',sum('debit')-sum('credit')]];
  if(name==='balance_sheet'){
    const assets=sum('net',r=>r.nature==='asset'),liabilities=-sum('net',r=>r.nature==='liability'),equity=-sum('net',r=>r.nature==='equity'),earnings=-sum('net',r=>['income','expense'].includes(r.nature));
    values=[['Assets',assets],['Liabilities',liabilities],['Equity',equity],['Current earnings',earnings],['Difference',assets-liabilities-equity-earnings]];
  }
  if(name==='profit_loss')values=[['Income',-sum('net',r=>r.nature==='income')],['Expenses',sum('net',r=>r.nature==='expense')],['Net profit',-sum('net')]];
  if(['receivables','payables','outstanding','ageing'].includes(name))values=[['Outstanding',sum('outstanding')]];
  if(['stock_summary','stock_valuation','warehouse_stock'].includes(name))values=[['Stock value',sum('value')]];
  return values.length?<div className="cards">{values.map(([k,v])=><div className="metric" key={k}><small>{k}</small><strong>{fmt(v)}</strong></div>)}</div>:null;
}
