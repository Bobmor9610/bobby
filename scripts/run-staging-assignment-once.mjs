import { readFileSync, statSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import { verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runAssignmentAutomation, ASSIGNMENT_PATH } from './assignment-automation-client.mjs';

export const STAGING_ORIGIN = 'https://api-staging.trkeebpro.app';
export const STAGING_REF = 'vujcasxqmzltfmstijwu';
const requireThat = (ok, code) => { if (!ok) throw Error(code); };
export function validateSignedManifest(envelope, publicKey, now = Date.now()) {
  requireThat(envelope && typeof envelope.signature === 'string' && envelope.manifest, 'SIGNED_MANIFEST_REQUIRED');
  const m = envelope.manifest;
  let valid = false;
  try { valid = verify(null, Buffer.from(JSON.stringify(m)), publicKey, Buffer.from(envelope.signature,'base64')); } catch { /* fixed error only */ }
  requireThat(valid,'MANIFEST_SIGNATURE_INVALID');
  const fresh = (verifiedAt, expiresAt) => Number.isFinite(Date.parse(verifiedAt)) && Number.isFinite(Date.parse(expiresAt))
    && Date.parse(verifiedAt) <= now && now-Date.parse(verifiedAt) <= 60000 && Date.parse(expiresAt) > now
    && Date.parse(expiresAt)-Date.parse(verifiedAt) <= 120000;
  requireThat(m.target === STAGING_ORIGIN + ASSIGNMENT_PATH && m.databaseRef === STAGING_REF
    && m.syntheticOnly === true && Array.isArray(m.orderIds) && m.orderIds.length === 501
    && new Set(m.orderIds).size === 501 && m.orderIds.every(id=>Number.isSafeInteger(id)&&id>0)
    && fresh(m.verifiedAt,m.expiresAt) && m.fence?.verified === true
    && fresh(m.fence.verifiedAt,m.fence.expiresAt),'MANIFEST_OR_FENCE_INVALID');
  return m;
}
export function persistReceipt(path, receipt, io = {openSync,writeSync,fsyncSync,closeSync}) {
  let fd;
  try {
    fd = io.openSync(path, 'a', 0o600);
    const bytes = Buffer.from(JSON.stringify(receipt) + '\n');
    let offset = 0;
    while (offset < bytes.length) {
      const written = io.writeSync(fd, bytes, offset, bytes.length - offset);
      requireThat(Number.isInteger(written) && written > 0,'RECEIPT_WRITE_FAILED');
      offset += written;
    }
    io.fsyncSync(fd);
  } catch { throw Error('RECEIPT_PERSISTENCE_FAILED'); }
  finally {
    if (fd !== undefined) {
      try { io.closeSync(fd); } catch { throw Error('RECEIPT_PERSISTENCE_FAILED'); }
    }
  }
}
function privateIgnoredFile(path) {
  requireThat(path && statSync(path).isFile() && (statSync(path).mode & 0o077) === 0,'PRIVATE_FILE_REQUIRED');
  try { execFileSync('git',['check-ignore','--quiet','--',resolve(path)],{stdio:'ignore'}); }
  catch { throw Error('IGNORED_FILE_REQUIRED'); }
}
export async function main(args = process.argv.slice(2), env = process.env, deps = {}) {
  requireThat(args.length === 0 || (args.length === 1 && ['--dry-run','--confirm-staging-assignment-once'].includes(args[0])),'UNKNOWN_ARGUMENT');
  if (args[0] !== '--confirm-staging-assignment-once') return {mode:'dry-run',target:STAGING_ORIGIN+ASSIGNMENT_PATH,databaseRef:STAGING_REF,networkContacted:false};
  // No dotenv, database client, provider imports or generic endpoint overrides exist here.
  requireThat(!Object.keys(env).some(k=>/^(DATABASE_URL|SUPABASE_DB_URL|VPS_AUTOMATION_TOKEN|ZAMIL_|ASSIGNMENT_AUTOMATION_ORIGIN)/.test(k)), 'AMBIGUOUS_ENVIRONMENT');
  const manifestFile = env.STAGING_ASSIGNMENT_MANIFEST_FILE, receiptFile = env.STAGING_ASSIGNMENT_RECEIPTS_FILE;
  privateIgnoredFile(manifestFile); privateIgnoredFile(receiptFile);
  const envelope = JSON.parse(readFileSync(manifestFile,'utf8'));
  const m = validateSignedManifest(envelope,env.STAGING_ASSIGNMENT_MANIFEST_PUBLIC_KEY);
  const owned = new Set(m.orderIds);
  const result = await runAssignmentAutomation({origin:STAGING_ORIGIN,token:env.STAGING_VPS_AUTOMATION_TOKEN,
    ...deps, beforeRequest:async () => { validateSignedManifest(envelope,env.STAGING_ASSIGNMENT_MANIFEST_PUBLIC_KEY); },
    onReceipt: async receipt => {
      if (receipt.page) requireThat(receipt.page.assignments.every(a=>owned.has(a.orderId)),'OWNERSHIP_VIOLATION');
      persistReceipt(receiptFile,receipt);
    }});
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(result=>{ console.log(JSON.stringify(result)); if(!['complete','dry-run'].includes(result.status ?? result.mode))process.exitCode=1; })
    .catch(()=>{console.error(JSON.stringify({status:'failed',code:'STAGING_ASSIGNMENT_ONCE_FAILED'}));process.exitCode=1;});
}
