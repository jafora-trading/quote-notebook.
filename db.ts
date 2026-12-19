import { readFile, readdir, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
pg.types.setTypeParser(1082, value => value);

export type Row = Record<string, any>;
export interface Connection { query(sql: string, args?: any[]): Promise<{rows: Row[]; rowCount: number}> }
export interface Database extends Connection {
  transaction<T>(fn: (c: Connection) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export async function openDatabase(url?: string, dir = './data'): Promise<Database> {
  if (url) {
    const pool = new pg.Pool({connectionString: url});
    const wrap = (client: any): Connection => ({query: async (s,a) => {
      const r = await client.query(s,a); return {rows:r.rows,rowCount:r.rowCount ?? r.rows.length};
    }});
    return {...wrap(pool), transaction: async fn => {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const result = await fn(wrap(c)); await c.query('COMMIT'); return result; }
      catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    }, close: () => pool.end()};
  }
  await mkdir(dir,{recursive:true});
  const db = new PGlite(resolve(dir,'postgres'));
  await db.waitReady;
  const wrap = (client: any): Connection => ({query: async (s,a) => {
    const r = await client.query(s,a); return {rows:r.rows,rowCount:r.affectedRows ?? r.rows.length};
  }});
  return {...wrap(db), transaction: fn => db.transaction(tx => fn(wrap(tx))), close: () => db.close()};
}
export async function migrate(db: Database) {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  const folder = new URL('../db/',import.meta.url);
  for (const name of (await readdir(folder)).filter(n => n.endsWith('.sql')).sort()) {
    await db.transaction(async c => {
      if ((await c.query('SELECT name FROM schema_migrations WHERE name=$1',[name])).rows.length) return;
      const sql = await readFile(new URL(name,folder),'utf8');
      // Each migration contains simple SQL statements without function bodies.
      for (const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean)) await c.query(stmt);
      await c.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
    });
  }
}
