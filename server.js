import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import Database from 'better-sqlite3';
import argon2 from '@node-rs/argon2';
import { SignJWT, jwtVerify } from 'jose';
import nodemailer from 'nodemailer';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

const required = ['PUBLIC_ORIGIN','SESSION_SECRET','ADMIN_TOKEN','SMTP_HOST','SMTP_USER','SMTP_PASS','MAIL_FROM','RESET_URL'];
for (const k of required) if (!process.env[k]) throw new Error(`Missing required environment setting: ${k}`);
if (process.env.SESSION_SECRET.length < 32 || process.env.ADMIN_TOKEN.length < 32) throw new Error('SESSION_SECRET and ADMIN_TOKEN must each be at least 32 characters.');
const dbPath=process.env.DATABASE_PATH||'./data/auth.sqlite'; mkdirSync(dirname(dbPath),{recursive:true});
const app=express(), db=new Database(dbPath);
db.pragma('journal_mode = WAL'); db.pragma('foreign_keys = ON');
db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,email_verified INTEGER NOT NULL DEFAULT 0,password_hash TEXT NOT NULL,display_name TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY,code_hash TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 1,expires_at INTEGER,uses_left INTEGER NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,expires_at INTEGER NOT NULL,used_at INTEGER);
CREATE INDEX IF NOT EXISTS tokens_user_idx ON tokens(user_id);`);
const mail=nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:process.env.SMTP_SECURE==='true',auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}});
const secret=new TextEncoder().encode(process.env.SESSION_SECRET), hashToken=s=>createHash('sha256').update(s).digest('hex'), now=()=>Date.now();
const emailSchema=z.string().trim().email().max(254).transform(s=>s.toLowerCase());
const codeHash=s=>hashToken(s.trim().toUpperCase());
app.disable('x-powered-by'); app.use(helmet()); app.use(cors({origin:process.env.PUBLIC_ORIGIN,credentials:true})); app.use(express.json({limit:'12kb'})); app.use(cookieParser());
const limiter=rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:true,legacyHeaders:false});
app.use('/api/auth',limiter);
const sessionCookie={httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/api',maxAge:8*60*60*1000};
async function session(req,res,next){try{const t=req.cookies.qn_session;if(!t)throw 0;const {payload}=await jwtVerify(t,secret);const u=db.prepare('SELECT id,email,display_name,disabled FROM users WHERE id=?').get(payload.sub);if(!u||u.disabled)throw 0;req.user=u;next();}catch{res.status(401).json({error:'Sign in required.'});}}
function admin(req,res,next){const a=Buffer.from(req.get('authorization')||''),b=Buffer.from(`Bearer ${process.env.ADMIN_TOKEN}`);if(a.length!==b.length||!timingSafeEqual(a,b))return res.status(401).json({error:'Unauthorized.'});next();}
async function issueSession(user,res){const t=await new SignJWT({}).setProtectedHeader({alg:'HS256'}).setSubject(user.id).setIssuedAt().setExpirationTime('8h').sign(secret);res.cookie('qn_session',t,sessionCookie);}
function token(){return randomBytes(32).toString('base64url');}
async function sendLink(email,kind,t){const link=`${process.env.RESET_URL}?token=${encodeURIComponent(t)}&kind=${kind}`;await mail.sendMail({from:process.env.MAIL_FROM,to:email,subject:kind==='reset'?'Reset your Quote Notebook passcode':'Verify your Quote Notebook email',text:`Use this one-time link within 30 minutes: ${link}\nIf you did not request this, ignore this email.`});}
app.get('/api/health',(_req,res)=>res.json({ok:true}));
app.post('/api/auth/register',async(req,res)=>{const parsed=z.object({email:emailSchema,password:z.string().min(12).max(128),displayName:z.string().trim().min(1).max(80),accessCode:z.string().trim().min(8).max(128)}).safeParse(req.body);if(!parsed.success)return res.status(400).json({error:'Enter a valid email, username, passcode (12+ characters), and access code.'});const {email,password,displayName,accessCode}=parsed.data;const inv=db.prepare('SELECT * FROM invites WHERE code_hash=? AND enabled=1 AND (expires_at IS NULL OR expires_at>?) AND uses_left>0').get(codeHash(accessCode),now());if(!inv)return res.status(403).json({error:'Access code is invalid or expired.'});if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))return res.status(409).json({error:'Unable to create account with those details.'});const id=randomBytes(16).toString('hex'),pw=await argon2.hash(password);const create=db.transaction(()=>{db.prepare('INSERT INTO users(id,email,password_hash,display_name,created_at) VALUES(?,?,?,?,?)').run(id,email,pw,displayName,now());db.prepare('UPDATE invites SET uses_left=uses_left-1 WHERE id=? AND uses_left>0').run(inv.id);});try{create();}catch{return res.status(409).json({error:'Unable to create account with those details.'});}const t=token();db.prepare('INSERT INTO tokens VALUES(?,?,?,?,NULL)').run(hashToken(t),id,'verify',now()+30*60*1000);try{await sendLink(email,'verify',t);}catch{db.prepare('DELETE FROM users WHERE id=?').run(id);return res.status(503).json({error:'Email could not be sent. Try again later.'});}res.status(201).json({message:'Check your email to verify your account before signing in.'});});
app.post('/api/auth/verify',async(req,res)=>{const t=String(req.body?.token||'');const row=db.prepare("SELECT * FROM tokens WHERE token_hash=? AND kind='verify' AND used_at IS NULL AND expires_at>?").get(hashToken(t),now());if(!row)return res.status(400).json({error:'Verification link is invalid or expired.'});db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(row.user_id);db.prepare('UPDATE tokens SET used_at=? WHERE token_hash=?').run(now(),hashToken(t));res.json({message:'Email verified. You can now sign in.'});});
app.post('/api/auth/login',async(req,res)=>{const p=z.object({email:emailSchema,password:z.string().min(1).max(128)}).safeParse(req.body);if(!p.success)return res.status(400).json({error:'Enter your email and passcode.'});const u=db.prepare('SELECT * FROM users WHERE email=?').get(p.data.email);const valid=u?await argon2.verify(u.password_hash,p.data.password):false;if(!valid||u.disabled||!u.email_verified)return res.status(401).json({error:'Email or passcode is incorrect, or email is not verified.'});await issueSession(u,res);res.json({user:{email:u.email,displayName:u.display_name}});});
app.post('/api/auth/logout',(_req,res)=>res.clearCookie('qn_session',{...sessionCookie,maxAge:undefined}).json({ok:true}));
app.get('/api/auth/me',session,(req,res)=>res.json({user:{email:req.user.email,displayName:req.user.display_name}}));
app.post('/api/auth/forgot',async(req,res)=>{const p=z.object({email:emailSchema}).safeParse(req.body);if(!p.success)return res.status(400).json({error:'Enter a valid email address.'});const u=db.prepare('SELECT id,email FROM users WHERE email=? AND disabled=0 AND email_verified=1').get(p.data.email);if(u){const t=token();db.prepare("INSERT INTO tokens VALUES(?,?,?,?,NULL)").run(hashToken(t),u.id,'reset',now()+30*60*1000);try{await sendLink(u.email,'reset',t);}catch{}}res.json({message:'If an eligible account exists, a reset link will be emailed shortly.'});});
app.post('/api/auth/reset',async(req,res)=>{const p=z.object({token:z.string().min(20).max(200),password:z.string().min(12).max(128)}).safeParse(req.body);if(!p.success)return res.status(400).json({error:'Use a valid reset link and a passcode with at least 12 characters.'});const th=hashToken(p.data.token),r=db.prepare("SELECT * FROM tokens WHERE token_hash=? AND kind='reset' AND used_at IS NULL AND expires_at>?").get(th,now());if(!r)return res.status(400).json({error:'Reset link is invalid or expired.'});const ph=await argon2.hash(p.data.password);db.transaction(()=>{db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(ph,r.user_id);db.prepare('UPDATE tokens SET used_at=? WHERE user_id=? AND kind IN (\'reset\',\'verify\') AND used_at IS NULL').run(now(),r.user_id);})();res.json({message:'Passcode updated. You can sign in now.'});});
app.get('/api/admin/invites',admin,(_req,res)=>res.json(db.prepare('SELECT id,enabled,expires_at,uses_left,created_at FROM invites ORDER BY created_at DESC').all()));
app.post('/api/admin/invites',admin,(req,res)=>{const p=z.object({expiresAt:z.number().int().positive().nullable().optional(),uses:z.number().int().min(1).max(100).default(1)}).safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid invite settings.'});const code=randomBytes(18).toString('base64url'),id=randomBytes(12).toString('hex');db.prepare('INSERT INTO invites(id,code_hash,expires_at,uses_left,created_at) VALUES(?,?,?,?,?)').run(id,codeHash(code),p.data.expiresAt??null,p.data.uses,now());res.status(201).json({id,code,uses:p.data.uses,expiresAt:p.data.expiresAt??null,note:'Copy this code now. It is stored as a hash and cannot be viewed again.'});});
app.patch('/api/admin/invites/:id',admin,(req,res)=>{const enabled=req.body?.enabled;if(typeof enabled!=='boolean')return res.status(400).json({error:'enabled must be true or false.'});const r=db.prepare('UPDATE invites SET enabled=? WHERE id=?').run(enabled?1:0,req.params.id);res.json({updated:r.changes===1});});
app.delete('/api/admin/invites/:id',admin,(req,res)=>{const r=db.prepare('DELETE FROM invites WHERE id=?').run(req.params.id);res.json({revoked:r.changes===1});});
app.patch('/api/admin/users/:id',admin,(req,res)=>{if(typeof req.body?.disabled!=='boolean')return res.status(400).json({error:'disabled must be true or false.'});const r=db.prepare('UPDATE users SET disabled=? WHERE id=?').run(req.body.disabled?1:0,req.params.id);res.json({updated:r.changes===1});});
app.use((err,_req,res,_next)=>{console.error(err);res.status(500).json({error:'Unexpected server error.'});});
const port=Number(process.env.PORT||8080);app.listen(port,'0.0.0.0',()=>console.log(`Auth API listening on ${port}`));
