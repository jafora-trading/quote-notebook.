import React,{useEffect,useState} from 'react';
type Row=Record<string,any>;
export function DocumentView({voucher,data,company,base,onBack,onReverse,run,api}:{voucher:Row;data:Record<string,Row[]>;company?:Row;base:string;onBack:()=>void;onReverse:()=>void;run:(f:()=>Promise<any>)=>Promise<void>;api:(p:string,m?:string,d?:any)=>Promise<any>}){
  const [doc,setDoc]=useState<Row>(voucher),[files,setFiles]=useState<Row[]>([]);
  const load=async()=>{setDoc(await api(base+'vouchers/'+voucher.id));setFiles(await api(base+'attachments?voucher='+voucher.id));};
  useEffect(()=>{void run(load);},[voucher.id]);
  const name=(table:string,id:string)=>(data[table]||[]).find(x=>x.id===id)?.name||id||'';
  const lines=doc.lines?.length?doc.lines:doc.payload?.lines||[];
  const getFile=(id:string)=>run(async()=>{
    const f=await api(base+'attachments/'+id);
    const a=document.createElement('a');a.href='data:application/octet-stream;base64,'+f.content;a.download=f.filename;a.click();
  });
  return <div className="panel document"><div className="bar no-print"><h2>Document details</h2><div className="actions">
    <button onClick={onBack}>Back</button><button onClick={()=>window.print()}>Print / PDF</button>
    {doc.status==='posted'&&<button onClick={()=>{if(window.confirm('Create a reversing voucher dated today?'))onReverse();}}>Reverse today</button>}
    {doc.kind==='sales'&&doc.status==='posted'&&<button onClick={()=>run(async()=>{const invoice=await api(base+'tax-invoice/'+doc.id);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(invoice,null,2)],{type:'application/json'}));a.download=doc.number+'-tax.json';a.click();})}>Tax data</button>}
  </div></div>
    <div className="dochead"><div><span className="eyebrow">{company?.name||'Ledger Works'} {company?.tax_number?' · '+company.tax_number:''}</span><h1>{doc.kind==='sales'?'Tax invoice':String(doc.kind).replaceAll('_',' ')+' document'}</h1></div><strong>{doc.number||'Draft'}</strong></div>
    <div className="docmeta"><div><small>Date</small>{String(doc.date).slice(0,10)}</div><div><small>Party</small>{name('ledgers',doc.party_ledger_id)}</div><div><small>Reference</small>{doc.reference||'—'}</div><div><small>Status</small>{doc.status}</div></div>
    {lines.length>0&&<div className="tablewrap"><table><thead><tr>{['Item','Warehouse','Quantity','Rate','Discount %','Tax %','Net','Tax'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{lines.map((l:Row,i:number)=><tr key={i}><td>{name('stock_items',l.itemId)}</td><td>{name('warehouses',l.warehouseId)}</td><td>{l.quantity}</td><td>{l.rate}</td><td>{l.discount||0}</td><td>{l.tax_rate??name('tax_codes',l.taxId)}</td><td>{l.net_amount??'—'}</td><td>{l.tax_amount??'—'}</td></tr>)}</tbody></table></div>}
    {doc.invoice&&<div className="metric"><small>Invoice total including tax</small><strong>{doc.invoice.amount} {company?.currency}</strong></div>}
    {!!doc.entries?.length&&<div className={doc.kind==='sales'?'ledger-details invoice-internal':'ledger-details'}><h3>Posted ledger entries</h3><div className="tablewrap"><table><thead><tr><th>Ledger</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{doc.entries.map((e:Row,i:number)=><tr key={i}><td>{e.ledger}</td><td>{e.debit}</td><td>{e.credit}</td></tr>)}</tbody></table></div></div>}
    <p className="narration">{doc.narration}</p>
    <div className="no-print"><h3>Attachments</h3>{files.map(f=><button key={f.id} onClick={()=>getFile(f.id)}>{f.filename}</button>)}
    <label>Add attachment<input type="file" onChange={e=>{const f=e.target.files?.[0];if(f)void run(async()=>{
      if(f.size>5*1024*1024)throw new Error('File exceeds 5 MB');
      const bytes=new Uint8Array(await f.arrayBuffer());let s='';for(const b of bytes)s+=String.fromCharCode(b);
      await api(base+'attachments','POST',{voucherId:doc.id,filename:f.name,content:btoa(s)});await load();
    });}}/></label></div>
  </div>;
}
