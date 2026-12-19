import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { openDatabase, migrate } from './db.js';
import { handleApi } from './api.js';
import { seedDemo } from './demo.js';
try { process.loadEnvFile?.(); } catch {}
if(process.env.DEMO_MODE==='true'&&(process.env.NODE_ENV==='production'||process.env.DATABASE_URL))throw new Error('Demo mode requires a local development database');
const db=await openDatabase(process.env.DATABASE_URL||undefined,process.env.DATA_DIR||'./data');
await migrate(db);
if(process.env.DEMO_MODE==='true'){
  if(process.env.NODE_ENV==='production')throw new Error('Demo mode is disabled in production');
  await seedDemo(db);console.log('Demo login: demo@ledger.local / Demo-ledger-2026!');
}
const production=process.env.NODE_ENV==='production';
const vite=production?null:await (await import('vite')).createServer({server:{middlewareMode:true},appType:'spa'});
const server=createServer(async(req,res)=>{
  if(req.url?.startsWith('/api/'))return void handleApi(db,req,res);
  if(vite)return void vite.middlewares(req,res);
  try{
    const path=decodeURIComponent(new URL(req.url||'/','http://localhost').pathname);
    const root=resolve('dist'),file=resolve(root,'.'+path);
    if(!file.startsWith(root+'\\')&&!file.startsWith(root+'/')&&file!==root)throw 0;
    let content:Buffer,actual=file;
    try{content=await readFile(actual);}catch{actual=resolve(root,'index.html');content=await readFile(actual);}
    const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
    res.writeHead(200,{'Content-Type':types[extname(actual)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(content);
  }catch{res.writeHead(404);res.end();}
});
const port=Number(process.env.PORT||3000);
server.listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Ledger Works is running at http://localhost:'+port));
async function stop(){server.close();await vite?.close();await db.close();process.exit(0);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
