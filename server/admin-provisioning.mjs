import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createUser, now, transaction } from './db.mjs';

const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const REASONS = new Set(['INVALID_MANIFEST','BATCH_MISMATCH','NEW_ACCOUNT_COLLISION','EXISTING_ACCOUNT_NOT_APPROVED','RENAME_TARGET_MISSING','DB_WRITE_FAILED']);
export class AdminProvisioningError extends Error {
  constructor(reason='INVALID_MANIFEST', details={}) {
    super('Configuração administrativa inválida.'); this.code = 'ADMIN_PROVISIONING_INVALID';
    this.reason=REASONS.has(reason)?reason:'DB_WRITE_FAILED';this.details={};
    for(const key of ['entryIndex','adminCandidates','renameCandidates']) if(Number.isSafeInteger(details[key])&&details[key]>=0&&details[key]<=20)this.details[key]=details[key];
    if(['admins','renames'].includes(details.section))this.details.section=details.section;
    if(['admin','manager'].includes(details.existingRole))this.details.existingRole=details.existingRole;
    for(const key of ['existingActive','existingApproved','existingActivationRequired']) if(typeof details[key]==='boolean')this.details[key]=details[key];
  }
}
function invalid(reason,details) { throw new AdminProvisioningError(reason,details); }
function text(value, maximum) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value.trim();
}
function address(value) {
  const result = text(value,254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) invalid();
  return result;
}
function exactKeys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key=>!allowed.includes(key))) invalid();
}
export function validateAdminProvisioning(raw) {
  try {
    if (typeof raw !== 'string' || !raw || raw.length > 65536) invalid();
    const parsed=JSON.parse(raw);
    exactKeys(parsed,['batchId','admins','renames']);
    if (typeof parsed.batchId!=='string' || !/^[A-Za-z0-9._-]{8,128}$/.test(parsed.batchId)) invalid();
    if (!Array.isArray(parsed.admins) || parsed.admins.length<1 || parsed.admins.length>20) invalid();
    const emails=new Set(),hashes=new Set();
    const admins=parsed.admins.map(value=>{
      exactKeys(value,['email','name','tokenHash','expiresAt','requireNew','approvedExistingOnly']);
      const email=address(value.email);
      if (emails.has(email) || typeof value.tokenHash!=='string' || !/^[a-f0-9]{64}$/.test(value.tokenHash) || hashes.has(value.tokenHash)) invalid();
      const expiresAt=text(value.expiresAt,40),expires=Date.parse(expiresAt);
      if (!Number.isSafeInteger(expires) || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(expiresAt)) invalid();
      if(value.requireNew!==undefined && typeof value.requireNew!=='boolean')invalid();
      if(value.approvedExistingOnly!==undefined && typeof value.approvedExistingOnly!=='boolean')invalid();
      emails.add(email);hashes.add(value.tokenHash);
      return {email,...(value.name!==undefined?{name:text(value.name,120)}:{}),tokenHash:value.tokenHash,expiresAt:new Date(expires).toISOString(),requireNew:value.requireNew===true,...(value.approvedExistingOnly?{approvedExistingOnly:true}:{})};
    });
    if (parsed.renames!==undefined && (!Array.isArray(parsed.renames) || parsed.renames.length>20)) invalid();
    const renamed=new Set();
    const renames=(parsed.renames||[]).map(value=>{
      exactKeys(value,['email','name','channelNames']);
      const email=address(value.email),name=text(value.name,120);
      if (renamed.has(email)) invalid();renamed.add(email);
      if (value.channelNames!==undefined && (!Array.isArray(value.channelNames) || value.channelNames.length>20)) invalid();
      const oldNames=new Set();
      const channelNames=(value.channelNames||[]).map(item=>{
        exactKeys(item,['from','to']);const from=text(item.from,150),to=text(item.to,150);
        if(oldNames.has(from))invalid();oldNames.add(from);return{from,to};
      });
      return{email,name,channelNames};
    });
    return {batchId:parsed.batchId,admins,renames};
  } catch(error) { if(error instanceof AdminProvisioningError)throw error;throw new AdminProvisioningError('INVALID_MANIFEST'); }
}
function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function audit(db,userId,kind,description) {
  db.prepare('INSERT INTO activity VALUES(?,NULL,NULL,?,?,?,?)').run(randomUUID(),userId,kind,description,now());
}
export function applyAdminProvisioning(db, raw) {
  if (raw===undefined || raw===null || raw==='') return null;
  try {
    const manifest=validateAdminProvisioning(raw),manifestHash=digest(JSON.stringify(manifest));
    const previous=db.prepare('SELECT * FROM admin_provisioning_batches WHERE batch_id=?').get(manifest.batchId);
    if (previous && previous.manifest_hash!==manifestHash) invalid('BATCH_MISMATCH');
    if (!previous) {
      const at=Date.now();
      if(manifest.admins.some(value=>Date.parse(value.expiresAt)<=at || Date.parse(value.expiresAt)>at+MAX_AGE)) invalid();
    }
    return transaction(db,()=>{
      const prior=db.prepare('SELECT * FROM admin_provisioning_batches WHERE batch_id=?').get(manifest.batchId);
      if(prior){if(prior.manifest_hash!==manifestHash)invalid('BATCH_MISMATCH');return{applied:false,newInvitations:0,existingPromoted:0,renamed:0,channelRenamed:0,skipped:manifest.admins.length,adminAccounts:db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n};}
      const result={applied:true,newInvitations:0,existingPromoted:0,renamed:0,channelRenamed:0,skipped:0};
      db.prepare('INSERT INTO admin_provisioning_batches VALUES(?,?,?)').run(manifest.batchId,manifestHash,now());
      for(const [entryIndex,entry] of manifest.admins.entries()){
        let account=db.prepare('SELECT * FROM users WHERE email=?').get(entry.email);
        if(account && entry.requireNew)invalid('NEW_ACCOUNT_COLLISION',{section:'admins',entryIndex,adminCandidates:manifest.admins.length,renameCandidates:manifest.renames.length,existingRole:account.role,existingActive:!!account.active,existingApproved:account.approval_status==='approved',existingActivationRequired:!!account.admin_activation_required});
        if(account && entry.approvedExistingOnly && (account.active!==1 || account.approval_status!=='approved' || account.admin_activation_required!==0))invalid('EXISTING_ACCOUNT_NOT_APPROVED',{section:'admins',entryIndex,adminCandidates:manifest.admins.length,renameCandidates:manifest.renames.length,existingRole:account.role,existingActive:account.active===1,existingApproved:account.approval_status==='approved',existingActivationRequired:!!account.admin_activation_required});
        let activationRequired=false;
        if(!account){
          const created=createUser(db,{name:entry.name||entry.email.split('@')[0].slice(0,120),email:entry.email,role:'admin',password:randomBytes(48).toString('base64url')});
          db.prepare('UPDATE users SET active=0,admin_activation_required=1 WHERE id=?').run(created.id);
          account=db.prepare('SELECT * FROM users WHERE id=?').get(created.id);activationRequired=true;result.newInvitations++;
          audit(db,account.id,'admin_invitation_created','Convite de acesso administrativo criado.');
        } else if(account.admin_activation_required){
          db.prepare("UPDATE users SET role='admin',approval_status='approved',active=0 WHERE id=?").run(account.id);
          activationRequired=true;result.newInvitations++;
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').run(account.id);
        } else if(account.role!=='admin'||account.approval_status!=='approved'||!account.active){
          db.prepare("UPDATE users SET role='admin',approval_status='approved',active=1 WHERE id=?").run(account.id);
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id);db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').run(account.id);
          result.existingPromoted++;audit(db,account.id,'admin_provisioned','Acesso administrativo configurado.');
        } else result.skipped++;
        db.prepare('UPDATE admin_invitations SET revoked_at=? WHERE user_id=? AND consumed_at IS NULL AND revoked_at IS NULL').run(now(),account.id);
        db.prepare('INSERT INTO admin_invitations(token_hash,user_id,batch_id,activation_required,expires_at,created_at) VALUES(?,?,?,?,?,?)').run(entry.tokenHash,account.id,manifest.batchId,activationRequired?1:0,Date.parse(entry.expiresAt),now());
      }
      for(const [entryIndex,entry] of manifest.renames.entries()){
        const account=db.prepare('SELECT * FROM users WHERE email=?').get(entry.email);
        if(!account)invalid('RENAME_TARGET_MISSING',{section:'renames',entryIndex,adminCandidates:manifest.admins.length,renameCandidates:manifest.renames.length});
        if(account.name!==entry.name){db.prepare('UPDATE users SET name=? WHERE id=?').run(entry.name,account.id);result.renamed++;audit(db,account.id,'account_renamed','Nome do responsável atualizado.');}
        for(const item of entry.channelNames) if(item.from!==item.to) result.channelRenamed+=Number(db.prepare('UPDATE channels SET name=? WHERE manager_id=? AND name=?').run(item.to,account.id,item.from).changes);
      }
      return {...result,adminAccounts:db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n};
    });
  } catch(error) { if(error instanceof AdminProvisioningError)throw error;throw new AdminProvisioningError('DB_WRITE_FAILED'); }
}
