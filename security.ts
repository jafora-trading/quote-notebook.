import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);
export async function hashPassword(password: string) {
  const salt=randomBytes(16).toString('hex');
  const key=await scrypt(password,salt,64) as Buffer;
  return salt+':'+key.toString('hex');
}
export async function verifyPassword(password: string, hash: string) {
  try {
    const [salt,key]=hash.split(':');
    const candidate=await scrypt(password,salt,64) as Buffer;
    const expected=Buffer.from(key,'hex');
    return candidate.length===expected.length && timingSafeEqual(candidate,expected);
  } catch { return false; }
}
export const tokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
export const newToken=()=>randomBytes(32).toString('base64url');
export class ApiError extends Error { constructor(public status:number,message:string){super(message);} }
export function insist(condition: unknown, message: string, status=400): asserts condition {
  if (!condition) throw new ApiError(status,message);
}
