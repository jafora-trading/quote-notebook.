import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Database } from './db.js';
import { ApiError, insist, hashPassword, verifyPassword, newToken, tokenHash } from './security.js';
import { masters, saveMaster, audit } from './masters.js';
import { createVoucher, postVoucher, reverseVoucher, kinds } from './engine.js';
import { report, reportNames } from './reports.js';
import { exportBackup, restoreBackup } from './backup.js';
import { taxInvoice, taxAdapters } from './tax-adapters.js';

const attempts=new Map<string,{n:number,until:number}>();
function rate(key:string){const now=Date.now(),r=attempts.get(key);if(!r||r.until<now){attempts.set(key,{n:1,until:now+900000});return;}insist(++r.n<=20,'Too many attempts. Try again in 15 minutes.',429);}
async function body(req:IncomingMessage):Promise<any>{
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>8*1024*1024)throw new ApiError(413,'Request too large');chunks.push(Buffer.from(chunk));}
  try{return JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{throw new ApiError(400,'Invalid JSON');}
}
function json(res:ServerResponse,status:number,data:any){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}
const allPermissions=['read','masters','vouchers','post','reports','admin','backup'];
export async function createCompany(db:Database,user:string,data:any){
  insist(String(data.name||'').trim(),'Company name required');insist(/^[A-Z]{3}$/.test(data.currency||'SAR'),'Use a three letter currency');
  return db.transaction(async c=>{
    const co=(await c.query('INSERT INTO companies(name,currency,tax_number,tax_name) VALUES($1,$2,$3,$4) RETURNING *',[data.name.trim(),data.currency||'SAR',data.taxNumber||data.tax_number||'',data.taxName||data.tax_name||'VAT'])).rows[0];
    const role=(await c.query('INSERT INTO roles(company_id,name,permissions) VALUES($1,$2,$3) RETURNING id',[co.id,'Administrator',allPermissions])).rows[0];
    await c.query('INSERT INTO memberships(company_id,user_id,role_id) VALUES($1,$2,$3)',[co.id,user,role.id]);
    await audit(c,co.id,user,'create','company',co.id);return co;
  });
}
export async function handleApi(db:Database,req:IncomingMessage,res:ServerResponse){
  try{
    const url=new URL(req.url||'/','http://localhost'),path=url.pathname.split('/').filter(Boolean),method=req.method||'GET';
    // Require JSON and a trusted browser origin for state-changing requests.
    if(!['GET','HEAD'].includes(method)){
      insist((req.headers['content-type']||'').startsWith('application/json'),'JSON required',415);
      const origin=req.headers.origin;
      if(origin){const allowed=process.env.PUBLIC_ORIGIN||'http://localhost:3000';insist(origin===allowed||origin==='http://localhost:5173'||origin==='http://localhost:3000','Origin not allowed',403);}
    }
    if(path[1]==='auth'){
      if(path[2]==='setup'&&method==='GET')return json(res,200,{needsSetup:!(await db.query('SELECT id FROM users LIMIT 1')).rows.length,requiresToken:!!process.env.SETUP_TOKEN});
      if(['login','setup'].includes(path[2])&&method==='POST'){
        rate(req.socket.remoteAddress||'local');const b=await body(req),email=String(b.email||'').trim().toLowerCase(),pass=String(b.password||'');
        insist(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&pass.length>=12&&pass.length<=128,'Enter a valid email and a passcode of 12 to 128 characters');
        let u;
        if(path[2]==='setup'){
          if(process.env.NODE_ENV==='production')insist(process.env.SETUP_TOKEN,'Set SETUP_TOKEN before creating the administrator',503);
          if(process.env.SETUP_TOKEN)insist(tokenHash(String(b.setupToken||''))===tokenHash(process.env.SETUP_TOKEN),'Invalid setup token',403);
          insist(!(await db.query('SELECT id FROM users LIMIT 1')).rows.length,'Setup is already complete',409);
          u=(await db.query('INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id,email',[email,await hashPassword(pass)])).rows[0];
        }else{
          u=(await db.query('SELECT * FROM users WHERE email=$1',[email])).rows[0];
          insist(u&&await verifyPassword(pass,u.password_hash),'Invalid email or passcode',401);
        }
        const token=newToken();await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",[tokenHash(token),u.id]);
        res.setHeader('Set-Cookie','lw_session='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'+(process.env.COOKIE_SECURE==='true'||process.env.NODE_ENV==='production'?'; Secure':''));
        return json(res,200,{id:u.id,email:u.email});
      }
    }
    const token=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('lw_session='))?.slice(11)||'';
    const user=(await db.query('SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()',[tokenHash(token)])).rows[0];
    insist(user,'Sign in required',401);
    if(path[1]==='restore'&&method==='POST')return json(res,201,await restoreBackup(db,user.id,await body(req)));
    if(path[1]==='auth'&&path[2]==='me')return json(res,200,user);
    if(path[1]==='auth'&&path[2]==='logout'&&method==='POST'){
      await db.query('DELETE FROM sessions WHERE token_hash=$1',[tokenHash(token)]);
      res.setHeader('Set-Cookie','lw_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');return json(res,200,{ok:true});
    }
    if(path[1]==='companies'&&path.length===2){
      if(method==='GET')return json(res,200,(await db.query('SELECT c.*,r.permissions FROM companies c JOIN memberships m ON m.company_id=c.id JOIN roles r ON r.id=m.role_id WHERE m.user_id=$1 ORDER BY c.name',[user.id])).rows);
      if(method==='POST')return json(res,201,await createCompany(db,user.id,await body(req)));
    }
    const co=path[2];insist(path[1]==='companies'&&co,'Route not found',404);
    const membership=(await db.query('SELECT r.permissions FROM memberships m JOIN roles r ON r.id=m.role_id WHERE m.company_id=$1 AND m.user_id=$2',[co,user.id])).rows[0];
    insist(membership,'Company access denied',403);
    const need=(permission:string)=>insist(membership.permissions.includes(permission),'Permission denied',403);
    need('read');
    if(path[3]==='backup'&&method==='GET'){need('backup');return json(res,200,await exportBackup(db,co));}
    if(path[3]==='tax-invoice'&&method==='GET'){
      const invoice=await taxInvoice(db,co,path[4]),adapter=taxAdapters[url.searchParams.get('country')||''];
      if(url.searchParams.has('country')){insist(adapter,'Country adapter is not configured',400);const errors=adapter.validate(invoice);insist(!errors.length,errors.join('; '));return json(res,200,adapter.serialize(invoice));}
      return json(res,200,invoice);
    }
    if(path.length===3){
      if(method==='GET')return json(res,200,(await db.query('SELECT * FROM companies WHERE id=$1',[co])).rows[0]);
      if(method==='PATCH'){need('admin');const b=await body(req);insist(String(b.name||'').trim()&&/^[A-Z]{3}$/.test(b.currency),'Name and currency required');
        const r=await db.transaction(async c=>{const old=(await c.query('SELECT currency FROM companies WHERE id=$1',[co])).rows[0];
          if(old.currency!==b.currency)insist(!(await c.query("SELECT id FROM vouchers WHERE company_id=$1 AND status<>'draft' LIMIT 1",[co])).rows.length,'Currency cannot change after posting');
          const row=(await c.query('UPDATE companies SET name=$1,currency=$2,tax_number=$3,tax_name=$4 WHERE id=$5 RETURNING *',[b.name,b.currency,b.taxNumber||b.tax_number||'',b.taxName||b.tax_name||'VAT',co])).rows[0];await audit(c,co,user.id,'update','company',co);return row;});return json(res,200,r);}
    }
    if(path[3]==='masters'){
      const table=path[4];insist(masters[table],'Unknown master',404);
      if(method==='GET')return json(res,200,(await db.query('SELECT * FROM '+table+' WHERE company_id=$1 ORDER BY name',[co])).rows);
      if(method==='POST'||method==='PATCH'){need('masters');const b=await body(req);return json(res,method==='POST'?201:200,await db.transaction(c=>saveMaster(c,co,user.id,table,b,path[5])));}
    }
    if(path[3]==='vouchers'){
      if(method==='GET'&&!path[4])return json(res,200,(await db.query('SELECT id,kind,number,date,status,reference,narration,party_ledger_id,payload,reversal_of FROM vouchers WHERE company_id=$1 ORDER BY date DESC,created_at DESC',[co])).rows);
      if(method==='GET'&&path[4]){
        const v=(await db.query('SELECT * FROM vouchers WHERE company_id=$1 AND id=$2',[co,path[4]])).rows[0];insist(v,'Voucher not found',404);
        const entries=(await db.query('SELECT l.name AS ledger,e.debit,e.credit FROM journal_entries e JOIN ledgers l ON l.id=e.ledger_id AND l.company_id=e.company_id WHERE e.company_id=$1 AND e.voucher_id=$2',[co,path[4]])).rows;
        const invoice=(await db.query('SELECT amount,kind FROM invoices WHERE company_id=$1 AND voucher_id=$2',[co,path[4]])).rows[0]||null;
        const lines=(await db.query('SELECT item_id AS "itemId",warehouse_id AS "warehouseId",quantity,rate,discount,tax_id AS "taxId",tax_inclusive AS inclusive,tax_rate,net_amount,tax_amount,cost_amount,batch,expiry FROM voucher_lines WHERE company_id=$1 AND voucher_id=$2 ORDER BY line_number',[co,path[4]])).rows;
        return json(res,200,{...v,entries,invoice,lines});
      }
      if(method==='POST'&&!path[4]){need('vouchers');const b=await body(req);if(b.post)need('post');return json(res,201,await createVoucher(db,co,user.id,b.voucher,!!b.post));}
      if(method==='POST'&&path[5]==='post'){need('post');return json(res,200,await postVoucher(db,co,user.id,path[4]));}
      if(method==='POST'&&path[5]==='reverse'){need('post');const b=await body(req);return json(res,200,await reverseVoucher(db,co,user.id,path[4],b.date));}
      if(method==='PATCH'&&path[4]){need('vouchers');const b=await body(req);
        const r=await db.transaction(async c=>{const old=(await c.query("SELECT * FROM vouchers WHERE company_id=$1 AND id=$2 AND status='draft' FOR UPDATE",[co,path[4]])).rows[0];insist(old,'Draft not found',404);
          insist(b.kind===old.kind&&b.date===old.payload.date,'Create a new draft to change type or date');
          await c.query('UPDATE vouchers SET payload=$1,reference=$2,narration=$3,party_ledger_id=$4 WHERE company_id=$5 AND id=$6',[JSON.stringify(b),b.reference||'',b.narration||'',b.partyLedgerId||null,co,path[4]]);
          await audit(c,co,user.id,'update','voucher',path[4]);return {id:path[4]};});return json(res,200,r);}
    }
    if(path[3]==='reports'&&method==='GET'){need('reports');return json(res,200,await report(db,co,path[4],url.searchParams.get('from')||undefined,url.searchParams.get('to')||undefined,url.searchParams.get('ledger')||undefined));}
    if(path[3]==='catalog'&&method==='GET')return json(res,200,{masters:Object.keys(masters),kinds,reportNames,permissions:membership.permissions});
    if(path[3]==='audit'&&method==='GET'){need('admin');return json(res,200,(await db.query('SELECT * FROM audit_logs WHERE company_id=$1 ORDER BY created_at DESC LIMIT 1000',[co])).rows);}
    if(path[3]==='roles'){
      need('admin');if(method==='GET')return json(res,200,(await db.query('SELECT * FROM roles WHERE company_id=$1',[co])).rows);
      if(method==='POST'){const b=await body(req);insist(b.name&&Array.isArray(b.permissions)&&b.permissions.every((p:string)=>allPermissions.includes(p)),'Invalid role');
        const role=await db.transaction(async c=>{const r=(await c.query('INSERT INTO roles(company_id,name,permissions) VALUES($1,$2,$3) RETURNING *',[co,b.name,b.permissions])).rows[0];await audit(c,co,user.id,'create','role',r.id);return r;});return json(res,201,role);}
    }
    if(path[3]==='members'&&method==='GET'){need('admin');return json(res,200,(await db.query('SELECT u.id,u.email,m.role_id,r.name AS role FROM memberships m JOIN users u ON u.id=m.user_id JOIN roles r ON r.id=m.role_id WHERE m.company_id=$1 ORDER BY u.email',[co])).rows);}
    if(path[3]==='members'&&path[4]&&['PATCH','DELETE'].includes(method)){need('admin');insist(path[4]!==user.id,'You cannot change your own membership');
      const b=method==='PATCH'?await body(req):{};
      await db.transaction(async c=>{const r=method==='PATCH'?await c.query('UPDATE memberships SET role_id=$1 WHERE company_id=$2 AND user_id=$3 RETURNING user_id',[b.roleId,co,path[4]]):await c.query('DELETE FROM memberships WHERE company_id=$1 AND user_id=$2 RETURNING user_id',[co,path[4]]);
        insist(r.rows.length,'Member not found',404);await audit(c,co,user.id,method==='PATCH'?'update':'remove','member',path[4]);});return json(res,200,{ok:true});}
    if(path[3]==='members'&&method==='POST'){need('admin');const b=await body(req),email=String(b.email||'').toLowerCase().trim(),pass=String(b.password||'');insist(email.includes('@')&&pass.length>=12,'Email and 12 character passcode required');
      await db.transaction(async c=>{let u=(await c.query('SELECT id FROM users WHERE email=$1',[email])).rows[0];if(!u)u=(await c.query('INSERT INTO users(email,password_hash) VALUES($1,$2) RETURNING id',[email,await hashPassword(pass)])).rows[0];await c.query('INSERT INTO memberships(company_id,user_id,role_id) VALUES($1,$2,$3)',[co,u.id,b.roleId]);await audit(c,co,user.id,'add','member',u.id);});return json(res,201,{ok:true});}
    if(path[3]==='bank-import'&&method==='POST'){need('vouchers');const b=await body(req);insist(Array.isArray(b.lines)&&b.lines.length<=10000,'Invalid statement');
      await db.transaction(async c=>{const bank=(await c.query("SELECT id FROM ledgers WHERE company_id=$1 AND id=$2 AND kind='bank'",[co,b.ledgerId])).rows[0];insist(bank,'Select a bank ledger');
        for(const l of b.lines){insist(/^\d{4}-\d{2}-\d{2}$/.test(l.date)&&l.reference&&/^-?\d+(\.\d{1,2})?$/.test(String(l.amount)),'Invalid statement row');await c.query('INSERT INTO bank_statement_lines(company_id,ledger_id,date,reference,amount) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[co,b.ledgerId,l.date,l.reference,l.amount]);}
        await audit(c,co,user.id,'import','bank_statement',b.ledgerId);});return json(res,200,{ok:true});}
    if(path[3]==='bank-lines'&&method==='GET')return json(res,200,(await db.query('SELECT * FROM bank_statement_lines WHERE company_id=$1 ORDER BY date DESC',[co])).rows);
    if(path[3]==='bank-match'&&method==='POST'){need('post');const b=await body(req);
      await db.transaction(async c=>{
        const line=(await c.query('SELECT * FROM bank_statement_lines WHERE company_id=$1 AND id=$2 FOR UPDATE',[co,b.id])).rows[0];insist(line,'Statement line not found',404);
        if(b.voucherId){
          const v=(await c.query("SELECT sum(e.debit-e.credit) AS amount FROM journal_entries e JOIN vouchers v ON v.id=e.voucher_id AND v.company_id=e.company_id WHERE e.company_id=$1 AND e.voucher_id=$2 AND e.ledger_id=$3 AND v.status='posted'",[co,b.voucherId,line.ledger_id])).rows[0];
          insist(v.amount!==null&&Number(v.amount)===Number(line.amount),'Voucher bank amount must match the statement line');
          const duplicate=(await c.query('SELECT id FROM bank_statement_lines WHERE company_id=$1 AND matched_voucher_id=$2 AND id<>$3',[co,b.voucherId,b.id])).rows.length;insist(!duplicate,'Voucher is already matched');
        }
        await c.query('UPDATE bank_statement_lines SET matched_voucher_id=$1 WHERE company_id=$2 AND id=$3',[b.voucherId||null,co,b.id]);await audit(c,co,user.id,'reconcile','bank_statement',b.id);
      });return json(res,200,{ok:true});}
    if(path[3]==='prices'&&method==='POST'){need('masters');const b=await body(req);await db.query('INSERT INTO item_prices(company_id,price_list_id,item_id,price) VALUES($1,$2,$3,$4) ON CONFLICT(company_id,price_list_id,item_id) DO UPDATE SET price=EXCLUDED.price',[co,b.priceListId,b.itemId,b.price]);return json(res,200,{ok:true});}
    if(path[3]==='prices'&&method==='GET')return json(res,200,(await db.query('SELECT * FROM item_prices WHERE company_id=$1',[co])).rows);
    if(path[3]==='attachments'&&method==='POST'){need('vouchers');const b=await body(req);insist(typeof b.content==='string'&&b.content.length<7*1024*1024,'Attachment too large');return json(res,201,(await db.query('INSERT INTO attachments(company_id,voucher_id,filename,mime,content) VALUES($1,$2,$3,$4,$5) RETURNING id',[co,b.voucherId,String(b.filename).slice(0,200),'application/octet-stream',Buffer.from(b.content,'base64')])).rows[0]);}
    if(path[3]==='attachments'&&method==='GET'){
      if(!path[4])return json(res,200,(await db.query('SELECT id,filename FROM attachments WHERE company_id=$1 AND voucher_id=$2',[co,url.searchParams.get('voucher')])).rows);
      const r=(await db.query('SELECT filename,content FROM attachments WHERE company_id=$1 AND id=$2',[co,path[4]])).rows[0];insist(r,'Attachment not found',404);return json(res,200,{filename:r.filename,content:Buffer.from(r.content).toString('base64')});
    }
    throw new ApiError(404,'Route not found');
  }catch(e:any){const status=e instanceof ApiError?e.status: e?.code==='23505'?409: e?.code?.startsWith?.('23')?400:500;
    if(status===500)console.error(e);json(res,status,{error:status===500?'Operation failed. Check the entered values.':e.message});}
}
