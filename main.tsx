import React,{useEffect,useId,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import { MonthlyChart, ReportSummary } from './widgets';
import { DocumentView } from './document';
type Obj=Record<string,any>;
const label=(s:string)=>s.replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase());
const today=()=>new Date().toISOString().slice(0,10);
const masterFields:Record<string,string[]> = {
  financial_years:['name','starts:date','ends:date','closed:bool'],
  account_groups:['name','nature:asset,liability,equity,income,expense'],
  ledgers:['name','group_id:account_groups','kind:general,customer,supplier,cash,bank'],
  parties:['name','kind:customer,supplier','ledger_id:ledgers','email','tax_number','address'],
  units:['name','symbol'],stock_groups:['name'],stock_categories:['name'],warehouses:['name'],
  cost_categories:['name'],cost_centres:['name','category_id:cost_categories?'],
  tax_codes:['name','rate:num','input_ledger_id:ledgers','output_ledger_id:ledgers'],
  stock_items:['name','unit_id:units','group_id:stock_groups?','category_id:stock_categories?','reorder_level:num','inventory_ledger_id:ledgers','cogs_ledger_id:ledgers','sales_ledger_id:ledgers'],
  price_lists:['name'],employees:['name','email']
};
const accounting=['sales','purchase','payment','receipt','contra','journal','credit_note','debit_note'];
const inventory=['sales_order','purchase_order','delivery_note','receipt_note','stock_journal','warehouse_transfer','physical_stock','sales_return','purchase_return','stock_adjustment'];
const reportNames=['trial_balance','balance_sheet','profit_loss','general_ledger','ledger_statement','day_book','cash_book','bank_book','journal_register','sales_register','purchase_register','payment_register','receipt_register','receivables','payables','outstanding','ageing','cash_flow','cost_centres','stock_summary','stock_movement','stock_valuation','item_ledger','warehouse_stock','low_stock','batch_expiry','sales_purchase_analysis','gross_profit_item','tax_liability'];
async function api(path:string,method='GET',data?:any){
  const r=await fetch('/api/'+path,{method,headers:method==='GET'?{}:{'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify(data||{})});
  const b=await r.json();if(!r.ok)throw new Error(b.error||'Request failed');return b;
}
function PriceEditor({base,data,run}:{base:string;data:Record<string,Obj[]>;run:(f:()=>Promise<any>)=>Promise<void>}){
  const [form,setForm]=useState<Obj>({}),[rows,setRows]=useState<Obj[]>([]);
  const load=async()=>setRows(await api(base+'prices'));
  useEffect(()=>{void run(load);},[base]);
  return <><h3>Item prices</h3><form className="formgrid" onSubmit={e=>{e.preventDefault();void run(async()=>{await api(base+'prices','POST',form);await load();});}}>
    <Field spec="priceListId:price_lists" value={form.priceListId} data={data} onChange={v=>setForm({...form,priceListId:v})}/>
    <Field spec="itemId:stock_items" value={form.itemId} data={data} onChange={v=>setForm({...form,itemId:v})}/>
    <Field spec="price:num" value={form.price} data={data} onChange={v=>setForm({...form,price:v})}/><button className="primary">Save price</button>
  </form><Table rows={rows.map(r=>({price_list:data.price_lists?.find(x=>x.id===r.price_list_id)?.name,item:data.stock_items?.find(x=>x.id===r.item_id)?.name,price:r.price}))}/></>;
}
function parseCsv(text:string){
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(cell.trim());cell='';}else if(c==='\n'&&!quoted){row.push(cell.trim());rows.push(row);row=[];cell='';}else if(c!=='\r'||quoted)cell+=c;}
  row.push(cell.trim());if(row.some(Boolean))rows.push(row);return rows;
}
function Banking({base,data,vouchers,run}:{base:string;data:Record<string,Obj[]>;vouchers:Obj[];run:(f:()=>Promise<any>)=>Promise<void>}){
  const [ledger,setLedger]=useState(''),[lines,setLines]=useState<Obj[]>([]),[csv,setCsv]=useState(''),[match,setMatch]=useState('');
  const load=async()=>setLines(await api(base+'bank-lines'));
  useEffect(()=>{void run(load);},[base]);
  return <div className="panel"><h2>Bank statement reconciliation</h2><div className="formgrid">
    <label>Bank account<select value={ledger} onChange={e=>setLedger(e.target.value)}><option value="">Select bank</option>{(data.ledgers||[]).filter(l=>l.kind==='bank').map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
    <label>CSV file<input type="file" accept=".csv" onChange={async e=>setCsv(await e.target.files?.[0]?.text()||'')}/></label>
    <label>CSV rows (date, reference, amount)<textarea value={csv} onChange={e=>setCsv(e.target.value)}/></label>
    <button className="primary" onClick={()=>run(async()=>{const lines=parseCsv(csv.trim()).filter(r=>r.length>=3&&r[0].toLowerCase()!=='date').map(([date,reference,amount])=>({date,reference,amount}));await api(base+'bank-import','POST',{ledgerId:ledger,lines});setCsv('');await load();})}>Import statement</button>
  </div><Table rows={lines}/><div className="formgrid"><label>Statement line<select value={match} onChange={e=>setMatch(e.target.value)}><option value="">Select line</option>{lines.map(l=><option key={l.id} value={l.id}>{String(l.date).slice(0,10)} · {l.reference} · {l.amount}</option>)}</select></label><label>Voucher<select id="bank-voucher"><option value="">Unmatch</option>{vouchers.filter(v=>v.status==='posted').map(v=><option key={v.id} value={v.id}>{v.number} · {String(v.date).slice(0,10)}</option>)}</select></label><button onClick={()=>run(async()=>{await api(base+'bank-match','POST',{id:match,voucherId:(document.getElementById('bank-voucher') as HTMLSelectElement).value});await load();})}>Update match</button></div></div>;
}
function Security({base,run}:{base:string;run:(f:()=>Promise<any>)=>Promise<void>}){
  const [roles,setRoles]=useState<Obj[]>([]),[logs,setLogs]=useState<Obj[]>([]),[form,setForm]=useState<Obj>({});
  const [members,setMembers]=useState<Obj[]>([]);
  const load=async()=>{setRoles(await api(base+'roles'));setLogs(await api(base+'audit'));setMembers(await api(base+'members'));};
  useEffect(()=>{void run(load);},[base]);
  return <div className="panel"><h2>Roles and company access</h2><Table rows={roles}/><form className="formgrid" onSubmit={e=>{e.preventDefault();void run(async()=>{await api(base+'roles','POST',{name:form.name,permissions:String(form.permissions||'read').split(',').map(x=>x.trim())});await load();});}}>
    <label>Role name<input required value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>Permissions, comma separated<input placeholder="read,masters,vouchers,post,reports" value={form.permissions||''} onChange={e=>setForm({...form,permissions:e.target.value})}/></label><button>Create role</button></form>
    <form className="formgrid" onSubmit={e=>{e.preventDefault();void run(async()=>{await api(base+'members','POST',form);setForm({});await load();});}}>
      <label>Member email<input type="email" required value={form.email||''} onChange={e=>setForm({...form,email:e.target.value})}/></label>
      <label>Initial passcode<input type="password" minLength={12} required value={form.password||''} onChange={e=>setForm({...form,password:e.target.value})}/></label>
      <label>Role<select required value={form.roleId||''} onChange={e=>setForm({...form,roleId:e.target.value})}><option value="">Select role</option>{roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label><button>Add member</button>
    </form><h3>Company members</h3>{members.map(m=><div className="listrow" key={m.id}><span>{m.email}</span><select value={m.role_id} onChange={e=>run(async()=>{await api(base+'members/'+m.id,'PATCH',{roleId:e.target.value});await load();})}>{roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select><button onClick={()=>{if(window.confirm('Remove this company membership?'))void run(async()=>{await api(base+'members/'+m.id,'DELETE');await load();});}}>Remove</button></div>)}
    <h2>Audit trail</h2><Table rows={logs}/></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
function download(rows:Obj[],name:string,excel=false){
  if(!rows.length)return;
  const keys=Object.keys(rows[0]),safe=(v:any)=>{const s=String(v??'');return typeof v==='string'&&/^[=+\-@\t\r]/.test(s)?"'"+s:s;},cell=(v:any)=>'"'+safe(v).replaceAll('"','""')+'"';
  const xml=(v:any)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const sheet=(r:any[])=>'<Row>'+r.map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'?'Number':'String')+'">'+xml(v)+'</Data></Cell>').join('')+'</Row>';
  const text=excel?'<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>'+sheet(keys)+rows.map(r=>sheet(keys.map(k=>r[k]))).join('')+'</Table></Worksheet></Workbook>':
    [keys.map(cell).join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+text],{type:excel?'application/vnd.ms-excel':'text/csv'}));a.download=name+(excel?'.xls':'.csv');a.click();URL.revokeObjectURL(a.href);
}
function Table({rows,onRow}:{rows:Obj[];onRow?:(r:Obj)=>void}){
  const [filter,setFilter]=useState('');const cols=rows.length?Object.keys(rows[0]).filter(k=>!['company_id','password_hash','payload','permissions'].includes(k)):[];
  const shown=rows.filter(r=>cols.some(k=>String(r[k]??'').toLowerCase().includes(filter.toLowerCase())));
  return <><div className="tabletools"><input placeholder="Filter rows…" value={filter} onChange={e=>setFilter(e.target.value)}/><span>{shown.length} records</span><button onClick={()=>download(shown,'report')}>CSV</button><button onClick={()=>download(shown,'report',true)}>Excel</button><button onClick={()=>window.print()}>Print / PDF</button></div>
    <div className="tablewrap"><table><thead><tr>{cols.map(k=><th key={k}>{label(k)}</th>)}</tr></thead><tbody>{shown.map((r,i)=><tr key={r.id||i} onClick={()=>onRow?.(r)} className={onRow?'clickable':''}>{cols.map(k=><td key={k}>{typeof r[k]==='object'?JSON.stringify(r[k]):String(r[k]??'')}</td>)}</tr>)}</tbody></table>{!shown.length&&<div className="empty">No records to display.</div>}</div></>;
}
function SearchSelect({options,value,onChange,required}:{options:Obj[];value:string;onChange:(v:string)=>void;required:boolean}){
  const id=useId(),[text,setText]=useState('');
  const selected=options.find(o=>o.id===value);
  useEffect(()=>{if(selected)setText(selected.name||selected.number||selected.id);},[value,selected?.name,selected?.number]);
  return <><input list={id} value={text} required={required} placeholder="Search or select…" onChange={e=>{
    const s=e.target.value;setText(s);const row=options.find(o=>(o.name||o.number||o.id)===s);onChange(row?.id||'');
  }} onBlur={()=>{if(!value)setText('');}}/><datalist id={id}>{options.map(o=><option key={o.id} value={o.name||o.number||o.id}/>)}</datalist></>;
}
function Field({spec,value,onChange,data}:{spec:string;value:any;onChange:(v:any)=>void;data:Record<string,Obj[]>}){
  const [key,type='text']=spec.split(':'),optional=type.endsWith('?'),t=type.replace('?','');
  const options=data[t]||(['text','date','num','bool','email'].includes(t)?null:t.split(',').map(x=>({id:x,name:label(x)})));
  return <label>{label(key)}{data[t]?<SearchSelect options={data[t]} value={value||''} onChange={onChange} required={!optional}/>:options?<select value={value??''} required={!optional} onChange={e=>onChange(e.target.value)}><option value="">{optional?'None':'Select…'}</option>{options.map(o=><option key={o.id} value={o.id}>{o.name||o.number||o.id}</option>)}</select>:t==='bool'?<input type="checkbox" checked={!!value} onChange={e=>onChange(e.target.checked)}/>:<input type={t==='num'?'number':t} step={t==='num'?'any':undefined} value={value??''} onChange={e=>onChange(e.target.value)}/>}</label>;
}
function App(){
  const [user,setUser]=useState<Obj|null>(null),[setup,setSetup]=useState(false),[companies,setCompanies]=useState<Obj[]>([]),[co,setCo]=useState('');
  const [setupTokenRequired,setSetupTokenRequired]=useState(false);
  const [page,setPage]=useState('dashboard'),[section,setSection]=useState(''),[data,setData]=useState<Record<string,Obj[]>>({}),[vouchers,setVouchers]=useState<Obj[]>([]);
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[auth,setAuth]=useState<Obj>({});
  const [editing,setEditing]=useState<Obj|null>(null),[voucher,setVoucher]=useState<Obj|null>(null),[rows,setRows]=useState<Obj[]>([]);
  const [from,setFrom]=useState(''),[to,setTo]=useState(''),[companyForm,setCompanyForm]=useState<Obj|null>(null);
  const [reportLedger,setReportLedger]=useState('');
  const [files,setFiles]=useState<File[]>([]);
  const base='companies/'+co+'/';
  const run=async(fn:()=>Promise<any>)=>{setError('');setMessage('');setBusy(true);try{await fn();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  useEffect(()=>{api('auth/setup').then(r=>{setSetup(r.needsSetup);setSetupTokenRequired(r.requiresToken);});api('auth/me').then(setUser).catch(()=>{});},[]);
  async function loadCompanies(){const cs=await api('companies');setCompanies(cs);setCo(old=>cs.some((c:Obj)=>c.id===old)?old:cs[0]?.id||'');}
  useEffect(()=>{if(user)run(loadCompanies);},[user]);
  async function refresh(){
    if(!co)return;
    const names=Object.keys(masterFields);const lists=await Promise.all(names.map(n=>api(base+'masters/'+n)));
    setData(Object.fromEntries(names.map((n,i)=>[n,lists[i]])));setVouchers(await api(base+'vouchers'));
  }
  useEffect(()=>{if(co)run(refresh);},[co]);
  const go=(p:string,s='')=>{setPage(p);setSection(s);setEditing(null);setVoucher(null);setRows([]);setError('');setMessage('');};
  async function login(e:React.FormEvent){e.preventDefault();await run(async()=>{setUser(await api('auth/'+(setup?'setup':'login'),'POST',auth));setAuth({});});}
  async function saveCompany(e:React.FormEvent){e.preventDefault();await run(async()=>{const c=await api(companyForm?.id?'companies/'+co:'companies',companyForm?.id?'PATCH':'POST',companyForm);await loadCompanies();setCo(c.id);setCompanyForm(null);setMessage('Company saved');});}
  async function saveMaster(e:React.FormEvent){e.preventDefault();await run(async()=>{await api(base+'masters/'+section+(editing?.id?'/'+editing.id:''),editing?.id?'PATCH':'POST',editing);setEditing(null);await refresh();setMessage('Master saved');});}
  const newVoucher=(kind='sales')=>{setFiles([]);setVoucher({kind,date:today(),reference:'',narration:'',lines:[{quantity:'1',rate:'0',discount:'0'}],entries:[{debit:'0',credit:'0'},{debit:'0',credit:'0'}],allocations:[]});setPage('voucher');};
  const openingBalance=()=>{setFiles([]);setVoucher({kind:'journal',date:String(data.financial_years?.[0]?.starts||today()).slice(0,10),narration:'Opening balances',entries:[{ledgerId:editing?.id||'',debit:'0',credit:'0'},{debit:'0',credit:'0'}]});setPage('voucher');};
  async function saveVoucher(post:boolean){await run(async()=>{
    const v={...voucher};delete v.id;
    let id=voucher?.id;
    if(id){await api(base+'vouchers/'+id,'PATCH',v);if(post)await api(base+'vouchers/'+id+'/post','POST');}
    else {const saved=await api(base+'vouchers','POST',{voucher:v,post});id=saved.id;}
    let attachmentError='';
    for(const f of files){try{if(f.size>5*1024*1024)throw new Error('File exceeds 5 MB');
      const bytes=new Uint8Array(await f.arrayBuffer());let binary='';for(const b of bytes)binary+=String.fromCharCode(b);
      await api(base+'attachments','POST',{voucherId:id,filename:f.name,content:btoa(binary)});
    }catch(e:any){attachmentError=' Attachment failed: '+e.message;}}
    await refresh();setFiles([]);setVoucher(null);setPage('vouchers');setMessage((post?'Voucher posted':'Draft saved')+attachmentError);
  });}
  async function loadReport(s:string){setSection(s);await run(async()=>setRows(await api(base+'reports/'+s+'?'+new URLSearchParams({from,to,ledger:reportLedger}))));}
  useEffect(()=>{if(page==='dashboard'&&co)run(async()=>{const [a,b,c,d]=await Promise.all(['trial_balance','stock_summary','sales_register','purchase_register'].map(n=>api(base+'reports/'+n)));setRows([...a.map((r:Obj)=>({...r,_type:'ledger'})),...b.map((r:Obj)=>({...r,_type:'stock'})),...c.map((r:Obj)=>({...r,_type:'sale'})),...d.map((r:Obj)=>({...r,_type:'purchase'}))]);});},[page,co]);
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(page==='voucher')void saveVoucher(false);}};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);});
  const nav=(p:string,s='')=><button key={p+s} className={page===p&&section===s?'active':''} onClick={()=>{go(p,s);if(p==='reports')void loadReport(s||'trial_balance');}}>{label(s||p)}</button>;
  if(!user)return <div className="login"><div className="loginbox"><div className="brandmark">LW</div><h1>Ledger Works</h1><p>Accounting & inventory workspace</p><form onSubmit={login}><h2>{setup?'Create administrator':'Sign in'}</h2><label>Email<input type="email" required value={auth.email||''} onChange={e=>setAuth({...auth,email:e.target.value})}/></label><label>Passcode<input type="password" minLength={12} required value={auth.password||''} onChange={e=>setAuth({...auth,password:e.target.value})}/></label>{setup&&setupTokenRequired&&<label>Setup token<input type="password" required value={auth.setupToken||''} onChange={e=>setAuth({...auth,setupToken:e.target.value})}/></label>}{error&&<p className="error">{error}</p>}<button className="primary" disabled={busy}>{setup?'Create administrator':'Sign in'}</button></form></div></div>;
  const company=companies.find(c=>c.id===co);
  const ledgerRows=rows.filter(r=>r._type==='ledger'),stockRows=rows.filter(r=>r._type==='stock'),saleRows=rows.filter(r=>r._type==='sale'),purchaseRows=rows.filter(r=>r._type==='purchase');
  const sum=(rs:Obj[],k:string)=>rs.reduce((a,r)=>a+Number(r[k]||0),0);
  const fmt=(n:number)=>new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
  const updateV=(key:string,val:any)=>setVoucher(v=>({...v,[key]:val}));
  const changeLine=(key:string,i:number,k:string,val:any)=>setVoucher(v=>({...v,[key]:(v?.[key]||[]).map((l:Obj,j:number)=>i===j?{...l,[k]:val}:l)}));
  return <div className="app"><aside><div className="brand"><div className="brandmark">LW</div><div><strong>Ledger Works</strong><small>Finance workspace</small></div></div>
    <div className="sidecompany"><small>COMPANY</small><select value={co} onChange={e=>{setCo(e.target.value);go('dashboard');}}><option value="">Select company</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
    <nav>{nav('dashboard')}<h4>WORKSPACE</h4>{nav('company')}{nav('vouchers')}{nav('inventory') }<h4>MASTERS</h4>{Object.keys(masterFields).map(s=>nav('masters',s))}<h4>REPORTS</h4>{nav('reports','trial_balance')}{nav('reports','balance_sheet')}{nav('reports','profit_loss')}{nav('reports','stock_summary')}{nav('reports','outstanding')}<h4>CONTROL</h4>{nav('banking')}{nav('tax')}{nav('security')}{nav('backup')}</nav></aside>
    <main><header><div><span className="eyebrow">LEDGER WORKS / WORKSPACE</span><h1>{page==='masters'||page==='reports'?label(section):page==='voucher'?'Voucher entry':label(page)}</h1></div><div className="user"><span>{user.email}</span><button onClick={()=>run(async()=>{await api('auth/logout','POST');setUser(null);setSetup(false);})}>Sign out</button></div></header>
    {error&&<div className="error banner">{error}</div>}{message&&<div className="success banner">{message}</div>}
    {page==='company'&&<div className="panel"><div className="bar"><h2>Companies</h2><button className="primary" onClick={()=>setCompanyForm({name:'',currency:'SAR',tax_name:'VAT'})}>New company</button></div>{companies.map(c=><div className="listrow" key={c.id}><strong>{c.name}</strong><span>{c.currency}</span><button onClick={()=>{setCo(c.id);go('dashboard');}}>Open</button><button onClick={()=>{setCo(c.id);setCompanyForm(c);}}>Edit settings</button></div>)}
      {companyForm&&<form onSubmit={saveCompany} className="formgrid">{['name','currency','tax_number','tax_name'].map(k=><label key={k}>{label(k)}<input required={k==='name'||k==='currency'} value={companyForm[k]||''} onChange={e=>setCompanyForm({...companyForm,[k]:e.target.value})}/></label>)}<button className="primary">Save company</button><button type="button" onClick={()=>setCompanyForm(null)}>Cancel</button></form>}</div>}
    {!co&&page!=='company'&&<div className="panel"><h2>Set up your first company</h2><button className="primary" onClick={()=>go('company')}>Company setup</button></div>}
    {co&&page==='dashboard'&&<><div className="hero"><div><span className="eyebrow">COMPANY OVERVIEW</span><h2>{company?.name}</h2><p>Financial position and inventory at a glance</p></div><button className="primary" onClick={()=>newVoucher()}>+ New voucher</button></div>
      <div className="cards">{[['Sales revenue',fmt(sum(ledgerRows.filter(r=>r.nature==='income'),'credit')-sum(ledgerRows.filter(r=>r.nature==='income'),'debit'))],['Purchases incl. tax',fmt(sum(purchaseRows.filter(r=>r.status==='posted'),'amount'))],['Stock value',fmt(sum(stockRows,'value'))],['Net profit',fmt(sum(ledgerRows.filter(r=>r.nature==='income'||r.nature==='expense'),'credit')-sum(ledgerRows.filter(r=>r.nature==='income'||r.nature==='expense'),'debit'))],
      ['Cash and bank',fmt(sum(ledgerRows.filter(r=>['cash','bank'].includes(r.kind)),'net'))],['Receivables',fmt(sum(ledgerRows.filter(r=>r.kind==='customer'),'net'))],['Payables',fmt(-sum(ledgerRows.filter(r=>r.kind==='supplier'),'net'))]].map(([k,v])=><div className="metric" key={k}><small>{k} · {company?.currency}</small><strong>{v}</strong></div>)}</div>
      <MonthlyChart sales={saleRows} purchases={purchaseRows}/>
      <div className="panel"><h2>Recent vouchers</h2><Table rows={vouchers.slice(0,10).map(v=>({number:v.number||'Draft',date:v.date,kind:v.kind,status:v.status,reference:v.reference}))}/></div></>}
    {co&&page==='masters'&&<div className="panel"><div className="bar"><h2>{label(section)}</h2><div className="actions">{section==='ledgers'&&<button onClick={openingBalance}>Opening balance journal</button>}<button className="primary" onClick={()=>setEditing({})}>+ Add {label(section)}</button></div></div>
      <div className="chips">{Object.keys(masterFields).map(s=><button key={s} onClick={()=>go('masters',s)}>{label(s)}</button>)}</div>
      {editing&&<form className="formgrid" onSubmit={saveMaster}>{(masterFields[section]||[]).map(spec=><Field key={spec} spec={spec} value={editing[spec.split(':')[0]]} data={data} onChange={v=>setEditing({...editing,[spec.split(':')[0]]:v})}/>)}<button className="primary">Save</button><button type="button" onClick={()=>setEditing(null)}>Cancel</button></form>}
      <Table rows={data[section]||[]} onRow={r=>setEditing(r)}/>{section==='price_lists'&&<PriceEditor base={base} data={data} run={run}/>}</div>}
    {co&&(page==='vouchers'||page==='inventory')&&<div className="panel"><div className="bar"><h2>{page==='inventory'?'Inventory documents':'Accounting vouchers'}</h2><button className="primary" onClick={()=>newVoucher(page==='inventory'?'purchase_order':'sales')}>+ New document</button></div>
      <div className="chips">{(page==='inventory'?inventory:accounting).map(k=><button key={k} onClick={()=>newVoucher(k)}>+ {label(k)}</button>)}</div>
      <Table rows={vouchers.filter(v=>(page==='inventory'?inventory:accounting).includes(v.kind)).map(v=>({id:v.id,number:v.number||'Draft',date:v.date,kind:v.kind,status:v.status,reference:v.reference}))} onRow={r=>{const v=vouchers.find(x=>x.id===r.id);if(v?.status==='draft'){setVoucher({...v.payload,id:v.id});setPage('voucher');}else{setVoucher(v||null);setPage('document');}}}/></div>}
    {co&&page==='voucher'&&voucher&&<div className="panel"><div className="bar"><h2>Document details</h2><button onClick={()=>go('vouchers')}>Back</button></div>
      <div className="formgrid"><label>Voucher type<select value={voucher.kind} disabled={!!voucher.id} onChange={e=>updateV('kind',e.target.value)}>{[...accounting,...inventory].map(k=><option key={k} value={k}>{label(k)}</option>)}</select></label>
      <label>Date<input type="date" disabled={!!voucher.id} value={voucher.date} onChange={e=>updateV('date',e.target.value)}/></label>
      <label>Reference<input value={voucher.reference||''} onChange={e=>updateV('reference',e.target.value)}/></label>
      {['sales','purchase','payment','receipt','credit_note','debit_note'].includes(voucher.kind)&&<Field spec="partyLedgerId:ledgers" value={voucher.partyLedgerId} data={{...data,ledgers:(data.ledgers||[]).filter(l=>l.kind===(['sales','receipt','credit_note'].includes(voucher.kind)?'customer':'supplier'))}} onChange={v=>updateV('partyLedgerId',v)}/>}
      {['payment','receipt'].includes(voucher.kind)&&<Field spec="cashLedgerId:ledgers" value={voucher.cashLedgerId} data={{...data,ledgers:(data.ledgers||[]).filter(l=>['cash','bank'].includes(l.kind))}} onChange={v=>updateV('cashLedgerId',v)}/>}
      {inventory.slice(2).includes(voucher.kind)&&voucher.kind!=='warehouse_transfer'&&<Field spec="offsetLedgerId:ledgers" value={voucher.offsetLedgerId} data={data} onChange={v=>updateV('offsetLedgerId',v)}/>}
      {voucher.kind==='warehouse_transfer'&&<Field spec="targetWarehouseId:warehouses" value={voucher.targetWarehouseId} data={data} onChange={v=>updateV('targetWarehouseId',v)}/>}
      {['stock_adjustment','stock_journal'].includes(voucher.kind)&&<Field spec="direction:in,out" value={voucher.direction||'in'} data={data} onChange={v=>updateV('direction',v)}/>}
      <label>Narration<textarea value={voucher.narration||''} onChange={e=>updateV('narration',e.target.value)}/></label>
      <label>Attachments (up to 5 MB each)<input type="file" multiple onChange={e=>setFiles(Array.from(e.target.files||[]))}/></label></div>
      {(['sales','purchase',...inventory].includes(voucher.kind))&&<><h3>Stock lines</h3>{(voucher.lines||[]).map((l:Obj,i:number)=><div className="linegrid" key={i}>{['itemId:stock_items','warehouseId:warehouses','quantity:num','rate:num','discount:num','taxId:tax_codes?','batch','expiry:date'].map(spec=><Field key={spec} spec={spec} value={l[spec.split(':')[0]]} data={data} onChange={v=>changeLine('lines',i,spec.split(':')[0],v)}/>)}
      <label>Tax inclusive<input type="checkbox" checked={!!l.inclusive} onChange={e=>changeLine('lines',i,'inclusive',e.target.checked)}/></label><button onClick={()=>updateV('lines',voucher.lines.filter((_:any,j:number)=>j!==i))}>Remove</button></div>)}<button onClick={()=>updateV('lines',[...(voucher.lines||[]),{quantity:'1',rate:'0',discount:'0'}])}>+ Add line</button></>}
      {['journal','contra','credit_note','debit_note'].includes(voucher.kind)&&<><h3>Journal entries</h3>{(voucher.entries||[]).map((l:Obj,i:number)=><div className="linegrid" key={i}>{['ledgerId:ledgers','debit:num','credit:num','costCentreId:cost_centres?'].map(spec=><Field key={spec} spec={spec} value={l[spec.split(':')[0]]} data={data} onChange={v=>changeLine('entries',i,spec.split(':')[0],v)}/>)}<button onClick={()=>updateV('entries',voucher.entries.filter((_:any,j:number)=>j!==i))}>Remove</button></div>)}<button onClick={()=>updateV('entries',[...(voucher.entries||[]),{debit:'0',credit:'0'}])}>+ Entry</button></>}
      {['payment','receipt','credit_note','debit_note'].includes(voucher.kind)&&<><h3>Invoice allocations</h3>{(voucher.allocations||[]).map((a:Obj,i:number)=><div className="linegrid" key={i}><label>Invoice<select value={a.invoiceId||''} onChange={e=>changeLine('allocations',i,'invoiceId',e.target.value)}><option value="">Select invoice</option>{vouchers.filter(v=>v.status==='posted'&&v.kind===(['receipt','credit_note'].includes(voucher.kind)?'sales':'purchase')&&v.party_ledger_id===voucher.partyLedgerId).map(v=><option key={v.id} value={v.id}>{v.number} · {String(v.date).slice(0,10)}</option>)}</select></label><Field spec="amount:num" value={a.amount} data={data} onChange={v=>changeLine('allocations',i,'amount',v)}/></div>)}<button onClick={()=>updateV('allocations',[...(voucher.allocations||[]),{}])}>+ Allocation</button></>}
      <div className="actions"><button disabled={busy} onClick={()=>saveVoucher(false)}>Save draft</button><button className="primary" disabled={busy} onClick={()=>saveVoucher(true)}>Post voucher</button></div></div>}
    {page==='document'&&voucher&&<DocumentView voucher={voucher} data={data} company={company} base={base} onBack={()=>go('vouchers')} onReverse={()=>run(async()=>{await api(base+'vouchers/'+voucher.id+'/reverse','POST',{date:today()});await refresh();go('vouchers');setMessage('Reversal posted');})} run={run} api={api}/>}
    {co&&page==='reports'&&<div className="panel"><div className="bar"><h2>Report browser</h2><select value={section} onChange={e=>{go('reports',e.target.value);void loadReport(e.target.value);}}>{reportNames.map(n=><option key={n} value={n}>{label(n)}</option>)}</select></div><div className="filters"><label>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>{['general_ledger','ledger_statement'].includes(section)&&<Field spec="ledger:ledgers?" value={reportLedger} data={data} onChange={setReportLedger}/>}<button onClick={()=>loadReport(section)}>Run report</button></div><ReportSummary name={section} rows={rows}/><Table rows={rows} onRow={r=>{const v=vouchers.find(x=>x.number&&x.number===r.number);if(v){setVoucher(v);setPage('document');}}}/></div>}
    {co&&page==='tax'&&<div className="panel"><h2>Tax management</h2><button onClick={()=>go('masters','tax_codes')}>Configure tax codes</button><button onClick={()=>{go('reports','tax_liability');void loadReport('tax_liability');}}>Tax liability report</button></div>}
    {co&&page==='banking'&&<Banking base={base} data={data} vouchers={vouchers} run={run}/>}
    {co&&page==='security'&&<Security base={base} run={run}/>}
    {co&&page==='backup'&&<div className="panel"><h2>Company backup</h2><button className="primary" onClick={()=>run(async()=>{const b=await api(base+'backup');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(b)],{type:'application/json'}));a.download='company-backup.json';a.click();})}>Export backup</button><p>Restore creates a new company from a backup.</p><input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void run(async()=>{const b=JSON.parse(await f.text());const c=await api('restore','POST',b);await loadCompanies();setCo(c.id);go('dashboard');setMessage('Company restored');});}}/></div>}
    <footer>Ledger Works · {company?.currency||'Workspace'} · Ctrl+S saves voucher drafts</footer></main></div>;
}
