import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { hashPassword } from '../edge-api/src/services/authService.js';
import {
  buildSupabaseServiceHeaders,
  isLegacySupabaseJwt,
} from '../edge-api/src/services/supabaseKeyTransport.js';

export const STAGING_SUPABASE_REF = 'dfxmvsydcjabmlkzmsru';
export const STAGING_PROJECT_REF = STAGING_SUPABASE_REF;
export const STAGING_SUPABASE_URL = `https://${STAGING_SUPABASE_REF}.supabase.co`;
export const STAGING_PROJECT_CODE_PREFIX = 'E2E-SCHOOL-IMPORT-';
export const STAGING_PROJECT_CODE = 'E2E-SCHOOL-IMPORT-STAGING';
export const STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX = 'E2E-COMMAND-CENTER-';
export const STAGING_COMMAND_CENTER_PROJECT_CODE = 'E2E-COMMAND-CENTER-STAGING';
export const STAGING_PROJECT_DOMAIN_CODE_PREFIX = 'E2E-PROJECT-DOMAIN-';
export const STAGING_PROJECT_DOMAIN_CODE = 'E2E-PROJECT-DOMAIN-STAGING';
export const STAGING_EXCEL_UPLOADER_EMAIL = 'e2e.excel-uploader@staging.kumeelalnahab.com';
const confirmationFlag = '--confirm-staging';
export const STAGING_LIFECYCLE_EMAIL = 'e2e.lifecycle@staging.kumeelalnahab.com';
export const STAGING_TECHNICIAN_LIFECYCLE_EMAIL = 'e2e.technician-lifecycle@staging.kumeelalnahab.com';
export const STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL = 'e2e.regional-member-lifecycle@staging.kumeelalnahab.com';
export const STAGING_CONVERSATION_ORDER_REFERENCE = 'E2E-CONVERSATION-ORDER';
export const STAGING_OPERATIONS_ORDER_REFERENCE = 'E2E-OPS-SEARCH-STAGING';
export const STAGING_OPERATIONS_ORDER_PHONE = '0500000098';
export const STAGING_CUSTOMER_SERVICE_ORDER_PREFIX = 'CS-E2E-';

const stagingSchoolImportProject = Object.freeze({
  project: {
    projectCode: STAGING_PROJECT_CODE,
    name: '[E2E] School Import Registry',
    description: 'Isolated Staging project for the school registry import E2E.',
    status: 'planned',
    transportMethodology: 'E2E only',
    installationStartDate: '',
    targetCompletionDate: '',
  },
  areas: [{
    code: 'E2E-RYD',
    name: 'E2E Riyadh',
    status: 'planned',
    plannedStartDate: '',
    targetCompletionDate: '',
    allocatedTeamCount: 1,
    parallelGroupCode: 'E2E-WAVE-1',
    sortOrder: 1,
    targets: [
      {
        equipmentTypeCode: 'window',
        equipmentTypeName: 'Window',
        unitCount: 2,
        siteAllocationCount: 2,
      },
      {
        equipmentTypeCode: 'split',
        equipmentTypeName: 'Split',
        unitCount: 1,
        siteAllocationCount: 1,
      },
    ],
  }],
});

const stagingCommandCenterProject = Object.freeze({
  project: {
    projectCode: STAGING_COMMAND_CENTER_PROJECT_CODE,
    name: '[E2E] Project Planning Command Center',
    description: 'Isolated Staging project for the planning lifecycle E2E.',
    status: 'planned',
    transportMethodology: 'E2E planning only',
    installationStartDate: '2026-09-01',
    targetCompletionDate: '2026-09-30',
  },
  areas: [
    {
      code: 'E2E-CMD-RYD',
      name: 'E2E Command Riyadh',
      status: 'planned',
      plannedStartDate: '',
      targetCompletionDate: '',
      allocatedTeamCount: 0,
      parallelGroupCode: '',
      sortOrder: 1,
      targets: [
        { equipmentTypeCode: 'window', equipmentTypeName: 'Window', unitCount: 14, siteAllocationCount: 2 },
        { equipmentTypeCode: 'split', equipmentTypeName: 'Split', unitCount: 8, siteAllocationCount: 2 },
      ],
    },
    {
      code: 'E2E-CMD-JED',
      name: 'E2E Command Jeddah',
      status: 'planned',
      plannedStartDate: '',
      targetCompletionDate: '',
      allocatedTeamCount: 0,
      parallelGroupCode: '',
      sortOrder: 2,
      targets: [
        { equipmentTypeCode: 'window', equipmentTypeName: 'Window', unitCount: 7, siteAllocationCount: 1 },
        { equipmentTypeCode: 'split', equipmentTypeName: 'Split', unitCount: 4, siteAllocationCount: 1 },
      ],
    },
  ],
});

export function resolveStagingE2EEnvFiles(
  env = process.env,
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
) {
  const explicitEnvFile = String(env.E2E_ENV_FILE || '').trim();
  if (explicitEnvFile) return [path.resolve(explicitEnvFile)];
  return ['.env.e2e', '.env.e2e.seed'].map((filename) => path.join(root, filename));
}

function loadLocalEnvFiles() {
  for (const target of resolveStagingE2EEnvFiles()) {
    if (fs.existsSync(target)) process.loadEnvFile(target);
  }
}

export function assertStagingTarget(urlValue) {
  const target = new URL(String(urlValue || ''));
  if (target.origin !== STAGING_SUPABASE_URL || target.pathname !== '/') {
    throw new Error(`Seed safety gate rejected ${target.origin}. Expected ${STAGING_SUPABASE_URL}.`);
  }
  return target.origin;
}

export function assertStagingSchoolImportProjectCode(value) {
  const projectCode = String(value || '').trim();
  if (!projectCode.startsWith(STAGING_PROJECT_CODE_PREFIX)) {
    throw new Error(`Cleanup requires the isolated school-import prefix ${STAGING_PROJECT_CODE_PREFIX}.`);
  }
  return projectCode;
}

export function assertStagingCommandCenterProjectCode(value) {
  const projectCode = String(value || '').trim();
  if (!projectCode.startsWith(STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX)) {
    throw new Error(`Cleanup requires the isolated command-center prefix ${STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX}.`);
  }
  return projectCode;
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function buildStagingAuthPassword(value) {
  return String(value || '');
}

export function buildSeedAccounts(env = process.env) {
  const sharedPassword = buildStagingAuthPassword(
    env.E2E_STAGING_PASSWORD || env.E2E_PASSWORD || '',
  );
  const definitions = [
    {
      key: 'admin',
      name: '[E2E] Staging Admin',
      email: normalizeEmail(
        env.E2E_ADMIN_EMAIL ||
          env.E2E_STAGING_EMAIL ||
          env.E2E_EMAIL ||
          'e2e.admin@staging.kumeelalnahab.com',
      ),
      password: env.E2E_ADMIN_PASSWORD
        ? buildStagingAuthPassword(env.E2E_ADMIN_PASSWORD)
        : sharedPassword,
      role: 'admin',
      workspaceRoles: ['admin'],
    },
    {
      key: 'operationsManager',
      name: '[E2E] Staging Operations Manager',
      email: normalizeEmail(
        env.E2E_OPERATIONS_MANAGER_EMAIL || 'e2e.operations-manager@staging.kumeelalnahab.com',
      ),
      password: env.E2E_OPERATIONS_MANAGER_PASSWORD
        ? buildStagingAuthPassword(env.E2E_OPERATIONS_MANAGER_PASSWORD)
        : sharedPassword,
      role: 'operations_manager',
      workspaceRoles: ['operations_manager'],
    },
    {
      key: 'customerService',
      name: '[E2E] Staging Customer Service',
      email: normalizeEmail(
        env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.kumeelalnahab.com',
      ),
      password: env.E2E_CUSTOMER_SERVICE_PASSWORD
        ? buildStagingAuthPassword(env.E2E_CUSTOMER_SERVICE_PASSWORD)
        : sharedPassword,
      role: 'customer_service',
      workspaceRoles: ['customer_service'],
    },
    {
      key: 'excelUploader',
      name: '[E2E] Staging Excel Uploader',
      email: normalizeEmail(
        env.E2E_EXCEL_UPLOADER_EMAIL || STAGING_EXCEL_UPLOADER_EMAIL,
      ),
      password: env.E2E_EXCEL_UPLOADER_PASSWORD
        ? buildStagingAuthPassword(env.E2E_EXCEL_UPLOADER_PASSWORD)
        : sharedPassword,
      role: 'excel_uploader',
      workspaceRoles: ['excel_uploader'],
    },
    {
      key: 'technicianManager',
      name: '[E2E] Staging Technician Manager',
      email: normalizeEmail(
        env.E2E_TECHNICIAN_MANAGER_EMAIL || 'e2e.technician-manager@staging.kumeelalnahab.com',
      ),
      password: env.E2E_TECHNICIAN_MANAGER_PASSWORD
        ? buildStagingAuthPassword(env.E2E_TECHNICIAN_MANAGER_PASSWORD)
        : env.E2E_TECHNICIAN_PASSWORD
          ? buildStagingAuthPassword(env.E2E_TECHNICIAN_PASSWORD)
          : sharedPassword,
      role: 'technician',
      workspaceRoles: ['technician'],
      technician: {
        name: '[E2E] Staging Technician Manager',
        phone: '0500000000',
        zone: 'E2E-STAGING',
        coverage_json: ['Riyadh'],
        status: 'available',
        notes: 'Managed by scripts/seed-staging-e2e.mjs',
        excel_technician_code: 'E2E-TECH-MANAGER',
        manager_technician_id: null,
        team_role: 'manager',
      },
    },
    {
      key: 'technician',
      name: '[E2E] Staging Technician',
      email: normalizeEmail(env.E2E_TECHNICIAN_EMAIL || 'e2e.technician@staging.kumeelalnahab.com'),
      password: env.E2E_TECHNICIAN_PASSWORD
        ? buildStagingAuthPassword(env.E2E_TECHNICIAN_PASSWORD)
        : sharedPassword,
      role: 'technician',
      workspaceRoles: ['technician'],
      technician: {
        name: '[E2E] Staging Technician',
        phone: '0500000001',
        zone: 'E2E-STAGING',
        coverage_json: [],
        status: 'available',
        notes: 'Managed by scripts/seed-staging-e2e.mjs',
        excel_technician_code: 'E2E-TECH',
        team_role: 'member',
      },
    },
    {
      key: 'customer',
      name: '[E2E] Staging Customer',
      email: normalizeEmail(env.E2E_CUSTOMER_EMAIL || 'e2e.customer@staging.kumeelalnahab.com'),
      password: env.E2E_CUSTOMER_PASSWORD
        ? buildStagingAuthPassword(env.E2E_CUSTOMER_PASSWORD)
        : sharedPassword,
      role: 'customer',
      workspaceRoles: ['customer'],
    },
  ];

  const emailSet = new Set();
  for (const account of definitions) {
    if (!account.email || !account.email.includes('@')) {
      throw new Error(`A valid ${account.key} E2E email is required.`);
    }
    if (account.password.length < 8) {
      throw new Error(`The ${account.key} E2E password must contain at least 8 characters.`);
    }
    if (emailSet.has(account.email)) {
      throw new Error('E2E account emails must be distinct.');
    }
    emailSet.add(account.email);
  }
  return definitions;
}

function validateSecretKey(key) {
  const value = String(key || '').trim();
  if (!value || value.startsWith('sb_publishable_')) {
    throw new Error('SUPABASE_STAGING_SECRET_KEY (or legacy service-role key) is required.');
  }

  if (value.split('.').length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8'));
      if (payload.ref && payload.ref !== STAGING_PROJECT_REF) {
        throw new Error(`Service-role JWT belongs to ${payload.ref}, not Staging.`);
      }
      if (payload.role && payload.role !== 'service_role') {
        throw new Error(`Expected a service_role JWT, received ${payload.role}.`);
      }
    } catch (error) {
      if (/belongs to|Expected a service_role/.test(String(error?.message || ''))) throw error;
    }
  }
  return value;
}

export function createStagingServiceFetch(secretKey, fetchImpl = globalThis.fetch) {
  const normalizedKey = validateSecretKey(secretKey);
  if (typeof fetchImpl !== 'function') {
    throw new Error('A fetch implementation is required for the Staging service client.');
  }
  const serviceHeaders = buildSupabaseServiceHeaders(normalizedKey);
  return async (input, init = {}) => {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    for (const [name, value] of new Headers(init.headers || {}).entries()) {
      headers.set(name, value);
    }
    headers.set('apikey', normalizedKey);
    if (isLegacySupabaseJwt(normalizedKey)) {
      headers.set('Authorization', serviceHeaders.Authorization);
    } else if (headers.get('Authorization') === `Bearer ${normalizedKey}`) {
      headers.delete('Authorization');
    }
    return fetchImpl(input, { ...init, headers });
  };
}

export function createStagingServiceClient(env = process.env, { fetchImpl = globalThis.fetch } = {}) {
  const url = assertStagingTarget(env.SUPABASE_STAGING_URL || STAGING_SUPABASE_URL);
  const secretKey = validateSecretKey(env.SUPABASE_STAGING_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
  return createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: createStagingServiceFetch(secretKey, fetchImpl) },
  });
}

function failOn(error, operation) {
  if (error) throw new Error(`${operation}: ${error.message}`);
}

export function stagingOperationsOrderSummary() {
  return {
    requestNumber: STAGING_OPERATIONS_ORDER_REFERENCE,
    phone: STAGING_OPERATIONS_ORDER_PHONE,
  };
}

export async function seedStagingOperationsOrder(client, createdByUserId, technicianManagerId) {
  assertStagingTarget(client?.supabaseUrl);
  const actorId = Number(createdByUserId);
  if (!Number.isInteger(actorId) || actorId <= 0) {
    throw new Error('Operations search fixture requires a valid Staging admin user id.');
  }
  const scopedTechnicianId = Number(technicianManagerId);
  if (!Number.isInteger(scopedTechnicianId) || scopedTechnicianId <= 0) {
    throw new Error('Operations search fixture requires a valid Staging technician manager id.');
  }
  const { error: cleanupError } = await client
    .from('service_orders')
    .delete()
    .eq('request_number', STAGING_OPERATIONS_ORDER_REFERENCE);
  failOn(cleanupError, 'replace exact operations search E2E fixture');

  const { data, error } = await client
    .from('service_orders')
    .insert({
      customer_name: '[E2E] Operations Search Customer',
      request_number: STAGING_OPERATIONS_ORDER_REFERENCE,
      phone: STAGING_OPERATIONS_ORDER_PHONE,
      address: 'Isolated Staging E2E fixture',
      address_text: 'Isolated Staging E2E fixture',
      ac_type: 'split',
      service_category: 'split_installation',
      status: 'pending',
      source: 'e2e_staging',
      notes: 'Managed only by scripts/seed-staging-e2e.mjs',
      created_by_user_id: actorId,
      technician_id: scopedTechnicianId,
    })
    .select('id')
    .single();
  failOn(error, 'create exact operations search E2E fixture');
  const orderId = Number(data?.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new Error('Operations search fixture did not return a valid order id.');
  }
  return { orderId, ...stagingOperationsOrderSummary() };
}

export async function cleanupStagingCustomerServiceOrders(client) {
  assertStagingTarget(client?.supabaseUrl);
  const { error: complaintError } = await client
    .from('complaint_cases')
    .delete()
    .like('reference', `${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`);
  failOn(complaintError, 'clean isolated customer service E2E complaints');
  const { error: orderError } = await client
    .from('service_orders')
    .delete()
    .like('request_number', `${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`);
  failOn(orderError, 'clean isolated customer service E2E orders');
}

async function findAuthIdentity(client, account) {
  const { data: listed, error: listError } = await client.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  failOn(listError, `list ${account.key} auth identity`);
  return listed.users.find(
    (candidate) => normalizeEmail(candidate.email) === account.email,
  );
}

async function upsertAuthIdentity(client, account) {
  const existing = await findAuthIdentity(client, account);
  const attributes = {
    email: account.email,
    password: account.password,
    email_confirm: true,
    app_metadata: {
      role: account.role,
      workspace_roles: account.workspaceRoles,
    },
  };

  if (existing) {
    const { data, error } = await client.auth.admin.updateUserById(existing.id, attributes);
    failOn(error, `update ${account.key} auth identity`);
    return data.user;
  }

  const { data, error } = await client.auth.admin.createUser(attributes);
  failOn(error, `create ${account.key} auth identity`);
  return data.user;
}

async function upsertAccount(client, account) {
  let authUser = null;
  if (account.authMode === 'rolling_migration') {
    const existingAuthUser = await findAuthIdentity(client, account);
    if (existingAuthUser) {
      const { error } = await client.auth.admin.deleteUser(existingAuthUser.id);
      failOn(error, `reset ${account.key} rolling-migration identity`);
    }
  } else {
    authUser = await upsertAuthIdentity(client, account);
    if (!authUser?.id) {
      throw new Error(`Supabase Auth did not return an id for the ${account.key} identity.`);
    }
  }
  const passwordHash = await hashPassword(account.password, account.email);
  const { data: user, error: userError } = await client
    .from('users')
    .upsert(
      {
        name: account.name,
        email: account.email,
        password_hash: passwordHash,
        role: account.role,
        status: 'active',
        auth_user_id: authUser?.id || null,
        must_change_password: false,
        password_changed_at: new Date().toISOString(),
      },
      { onConflict: 'email' },
    )
    .select('id,email,role,status')
    .single();
  failOn(userError, `upsert ${account.key} user`);

  const { error: deleteRolesError } = await client
    .from('user_workspace_roles')
    .delete()
    .eq('user_id', user.id);
  failOn(deleteRolesError, `reset ${account.key} workspace roles`);

  const { error: rolesError } = await client
    .from('user_workspace_roles')
    .insert(account.workspaceRoles.map((role) => ({ user_id: user.id, role })));
  failOn(rolesError, `insert ${account.key} workspace roles`);

  if (account.technician) {
    let { error: technicianError } = await client
      .from('technicians')
      .upsert({ user_id: user.id, ...account.technician }, { onConflict: 'user_id' });

    if (technicianError && /team_role|schema cache/i.test(technicianError.message)) {
      const { team_role: _teamRole, ...legacyTechnician } = account.technician;
      ({ error: technicianError } = await client
        .from('technicians')
        .upsert({ user_id: user.id, ...legacyTechnician }, { onConflict: 'user_id' }));
    }
    failOn(technicianError, 'upsert E2E technician profile');
  }

  return { key: account.key, id: String(user.id), role: user.role, status: user.status };
}

async function cleanupLifecycleAccounts(client) {
  const { error: conversationOrderError } = await client
    .from('service_orders')
    .delete()
    .eq('request_number', STAGING_CONVERSATION_ORDER_REFERENCE);
  failOn(conversationOrderError, 'delete stale conversation E2E order');

  const accounts = [
    { key: 'lifecycle', email: STAGING_LIFECYCLE_EMAIL },
    { key: 'regional member lifecycle', email: STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL },
    { key: 'technician lifecycle', email: STAGING_TECHNICIAN_LIFECYCLE_EMAIL },
  ];
  for (const account of accounts) {
    const authUser = await findAuthIdentity(client, account);
    if (authUser) {
      const { error } = await client.auth.admin.deleteUser(authUser.id);
      failOn(error, `delete stale ${account.key} auth identity`);
    }
    const { error: userError } = await client.from('users').delete().eq('email', account.email);
    failOn(userError, `delete stale ${account.key} application user`);
  }
}

function quoteSqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function assertLinkedStagingProjectRef() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const linkedRefPath = path.join(root, 'supabase', '.temp', 'project-ref');
  const linkedRef = fs.existsSync(linkedRefPath) ? fs.readFileSync(linkedRefPath, 'utf8').trim() : '';
  if (linkedRef !== STAGING_SUPABASE_REF) {
    throw new Error('Audit cleanup requires the exact linked Staging project ref.');
  }
}

function runLinkedStagingSql(sql, operation) {
  assertLinkedStagingProjectRef();
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(
    executable,
    ['supabase', 'db', 'query', '--linked', '--output', 'json', sql],
    {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      encoding: 'utf8',
      env: process.env,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.status !== 0) {
    const rawDiagnostic = String(result.stderr || '');
    const domainError = rawDiagnostic.match(/ERROR:\s+([A-Z0-9]{5}):\s+([A-Z0-9_]+)/i);
    const constraint = rawDiagnostic.match(/constraint\s+"([A-Za-z0-9_]+)"/i);
    const diagnostic = [
      domainError ? `${domainError[1]}:${domainError[2]}` : '',
      constraint ? `constraint:${constraint[1]}` : '',
    ].filter(Boolean).join(' ');
    throw new Error(
      `${operation} failed with exit ${result.status ?? 'unknown'}.`
      + (diagnostic ? ` ${diagnostic}` : ''),
    );
  }
}

function exactProjectAuditQuery(client, project) {
  const targetId = String(project.id);
  const targetLabel = String(project.name || targetId);
  return client
    .from('audit_logs')
    .select('id')
    .eq('event_type', 'project_school_import')
    .eq('target_type', 'project')
    .eq('target_id', targetId)
    .eq('target_label', targetLabel)
    .eq('action', 'project_school_import_committed');
}

async function deleteVerifiedStagingProjectGraph(client, project) {
  assertStagingTarget(client?.supabaseUrl);
  assertStagingSchoolImportProjectCode(project?.project_code);
  const projectId = Number(project?.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Audit cleanup requires a valid isolated project id.');
  }

  const { data: auditRows, error: auditError } = await exactProjectAuditQuery(client, project);
  failOn(auditError, `list exact audit rows for isolated school-import project ${projectId}`);
  const expectedCount = Array.isArray(auditRows) ? auditRows.length : 0;
  assertLinkedStagingProjectRef();
  const targetId = String(projectId);
  const targetLabel = String(project.name || targetId);
  const projectCode = assertStagingSchoolImportProjectCode(project.project_code);
  const sql = `begin;
  do $e2e_cleanup$
  declare
    v_project_code text;
    v_project_name text;
    v_removed_audit_count integer;
  begin
    select project_code, name
      into v_project_code, v_project_name
    from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
    for update;

    if not found
      or v_project_code <> ${quoteSqlLiteral(projectCode)}
      or v_project_code not like 'E2E-SCHOOL-IMPORT-%'
      or v_project_name <> ${quoteSqlLiteral(targetLabel)} then
      raise exception using errcode = '22023', message = 'E2E_PROJECT_PREFIX_PROOF_FAILED';
    end if;

    delete from public.audit_logs
    where event_type = 'project_school_import'
      and target_type = 'project'
      and target_id = ${quoteSqlLiteral(targetId)}
      and target_label = ${quoteSqlLiteral(targetLabel)}
      and action = 'project_school_import_committed';
    get diagnostics v_removed_audit_count = row_count;
    if v_removed_audit_count <> ${expectedCount} then
      raise exception using errcode = '40001', message = 'E2E_AUDIT_COUNT_CHANGED';
    end if;

    delete from public.project_site_equipment_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_sites where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_equipment_types where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
      and project_code = ${quoteSqlLiteral(projectCode)};
    if not found then
      raise exception using errcode = '40001', message = 'E2E_PROJECT_DELETE_CHANGED';
    end if;
  end
  $e2e_cleanup$;
  commit;`;
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(
    executable,
    ['supabase', 'db', 'query', '--linked', '--output', 'json', sql],
    {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      encoding: 'utf8',
      env: process.env,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.status !== 0) {
    throw new Error(`Atomic Staging project cleanup failed with exit ${result.status ?? 'unknown'}.`);
  }

  const { data: remainingAuditRows, error: remainingAuditError } = await exactProjectAuditQuery(client, project);
  failOn(remainingAuditError, `verify audit cleanup for isolated school-import project ${projectId}`);
  if (Array.isArray(remainingAuditRows) && remainingAuditRows.length) {
    throw new Error(`Audit rows remain for isolated school-import project ${projectId}.`);
  }
  const { data: remainingProjects, error: remainingProjectError } = await client
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .eq('project_code', projectCode);
  failOn(remainingProjectError, `verify project cleanup for isolated school-import project ${projectId}`);
  if (Array.isArray(remainingProjects) && remainingProjects.length) {
    throw new Error(`Project graph remains for isolated school-import project ${projectId}.`);
  }
  return { removedAuditLogCount: expectedCount };
}

export async function cleanupStagingSchoolImportProjects(
  client,
  { deleteProjectGraph = deleteVerifiedStagingProjectGraph } = {},
) {
  assertStagingTarget(client?.supabaseUrl);
  const { data: projects, error } = await client
    .from('projects')
    .select('id,project_code,name')
    .like('project_code', `${STAGING_PROJECT_CODE_PREFIX}%`);
  failOn(error, 'list isolated school-import E2E projects');

  const removedProjectIds = [];
  let removedAuditLogCount = 0;
  for (const project of Array.isArray(projects) ? projects : []) {
    const projectCode = assertStagingSchoolImportProjectCode(project.project_code);
    const projectId = Number(project.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      throw new Error(`Invalid isolated school-import project id for ${projectCode}.`);
    }
    const auditResult = await deleteProjectGraph(client, project);
    removedAuditLogCount += Number(auditResult?.removedAuditLogCount || 0);
    removedProjectIds.push(projectId);
  }
  return { removedProjectIds, removedAuditLogCount };
}

function exactCommandCenterAuditQuery(client, project) {
  const targetId = String(project.id);
  const targetLabel = String(project.name || targetId);
  return client
    .from('audit_logs')
    .select('id')
    .in('event_type', ['project_school_import', 'project_plan'])
    .eq('target_type', 'project')
    .eq('target_id', targetId)
    .eq('target_label', targetLabel);
}

async function deleteVerifiedStagingCommandCenterProjectGraph(client, project) {
  assertStagingTarget(client?.supabaseUrl);
  assertStagingCommandCenterProjectCode(project?.project_code);
  const projectId = Number(project?.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Command-center cleanup requires a valid isolated project id.');
  }

  const { data: auditRows, error: auditError } = await exactCommandCenterAuditQuery(client, project);
  failOn(auditError, `list exact audit rows for isolated command-center project ${projectId}`);
  const expectedCount = Array.isArray(auditRows) ? auditRows.length : 0;
  assertLinkedStagingProjectRef();
  const targetId = String(projectId);
  const targetLabel = String(project.name || targetId);
  const projectCode = assertStagingCommandCenterProjectCode(project.project_code);
  const sql = `begin;
  do $e2e_cleanup$
  declare
    v_project_code text;
    v_project_name text;
    v_removed_audit_count integer;
  begin
    select project_code, name
      into v_project_code, v_project_name
    from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
    for update;

    if not found
      or v_project_code <> ${quoteSqlLiteral(projectCode)}
      or v_project_code not like 'E2E-COMMAND-CENTER-%'
      or v_project_name <> ${quoteSqlLiteral(targetLabel)} then
      raise exception using errcode = '22023', message = 'E2E_COMMAND_PROJECT_PREFIX_PROOF_FAILED';
    end if;

    delete from public.audit_logs
    where event_type in ('project_school_import', 'project_plan')
      and target_type = 'project'
      and target_id = ${quoteSqlLiteral(targetId)}
      and target_label = ${quoteSqlLiteral(targetLabel)};
    get diagnostics v_removed_audit_count = row_count;
    if v_removed_audit_count <> ${expectedCount} then
      raise exception using errcode = '40001', message = 'E2E_COMMAND_AUDIT_COUNT_CHANGED';
    end if;

    delete from public.project_area_plan_items where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_plan_versions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_planning_profiles where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_equipment_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_sites where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_equipment_types where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
      and project_code = ${quoteSqlLiteral(projectCode)};
    if not found then
      raise exception using errcode = '40001', message = 'E2E_COMMAND_PROJECT_DELETE_CHANGED';
    end if;
  end
  $e2e_cleanup$;
  commit;`;
  const executable = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(
    executable,
    ['supabase', 'db', 'query', '--linked', '--output', 'json', sql],
    {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      encoding: 'utf8',
      env: process.env,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  if (result.status !== 0) {
    throw new Error(`Atomic Staging command-center cleanup failed with exit ${result.status ?? 'unknown'}.`);
  }

  const { data: remainingAuditRows, error: remainingAuditError } = await exactCommandCenterAuditQuery(client, project);
  failOn(remainingAuditError, `verify audit cleanup for isolated command-center project ${projectId}`);
  if (Array.isArray(remainingAuditRows) && remainingAuditRows.length) {
    throw new Error(`Audit rows remain for isolated command-center project ${projectId}.`);
  }
  const { data: remainingProjects, error: remainingProjectError } = await client
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .eq('project_code', projectCode);
  failOn(remainingProjectError, `verify project cleanup for isolated command-center project ${projectId}`);
  if (Array.isArray(remainingProjects) && remainingProjects.length) {
    throw new Error(`Project graph remains for isolated command-center project ${projectId}.`);
  }
  return { removedAuditLogCount: expectedCount };
}

export async function cleanupStagingCommandCenterProjects(
  client,
  { deleteProjectGraph = deleteVerifiedStagingCommandCenterProjectGraph } = {},
) {
  assertStagingTarget(client?.supabaseUrl);
  const { data: projects, error } = await client
    .from('projects')
    .select('id,project_code,name')
    .like('project_code', `${STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX}%`);
  failOn(error, 'list isolated command-center E2E projects');

  const removedProjectIds = [];
  let removedAuditLogCount = 0;
  for (const project of Array.isArray(projects) ? projects : []) {
    const projectCode = assertStagingCommandCenterProjectCode(project.project_code);
    const projectId = Number(project.id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      throw new Error(`Invalid isolated command-center project id for ${projectCode}.`);
    }
    const auditResult = await deleteProjectGraph(client, project);
    removedAuditLogCount += Number(auditResult?.removedAuditLogCount || 0);
    removedProjectIds.push(projectId);
  }
  return { removedProjectIds, removedAuditLogCount };
}

async function seedStagingSchoolImportProject(client, createdByUserId) {
  await cleanupStagingSchoolImportProjects(client);
  const { data, error } = await client.rpc('create_project_workspace', {
    p_project: stagingSchoolImportProject.project,
    p_areas: stagingSchoolImportProject.areas,
    p_created_by_user_id: Number(createdByUserId),
  });
  failOn(error, 'create isolated school-import E2E project');
  const projectId = Number(data?.project_id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Project workspace RPC did not return the isolated school-import project id.');
  }
  return {
    projectId,
    projectCode: STAGING_PROJECT_CODE,
    areaCode: stagingSchoolImportProject.areas[0].code,
    windowUnitCount: stagingSchoolImportProject.areas[0].targets[0].unitCount,
    splitUnitCount: stagingSchoolImportProject.areas[0].targets[1].unitCount,
  };
}

function stagingSchoolImportProjectSummary() {
  return {
    projectCode: STAGING_PROJECT_CODE,
    areaCode: stagingSchoolImportProject.areas[0].code,
    windowUnitCount: stagingSchoolImportProject.areas[0].targets[0].unitCount,
    splitUnitCount: stagingSchoolImportProject.areas[0].targets[1].unitCount,
  };
}

async function seedStagingCommandCenterProject(client, createdByUserId) {
  await cleanupStagingCommandCenterProjects(client);
  const { data, error } = await client.rpc('create_project_workspace', {
    p_project: stagingCommandCenterProject.project,
    p_areas: stagingCommandCenterProject.areas,
    p_created_by_user_id: Number(createdByUserId),
  });
  failOn(error, 'create isolated command-center E2E project');
  const projectId = Number(data?.project_id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Project workspace RPC did not return the isolated command-center project id.');
  }
  return { projectId, ...stagingCommandCenterProjectSummary() };
}

function stagingCommandCenterProjectSummary() {
  return {
    projectCode: STAGING_COMMAND_CENTER_PROJECT_CODE,
    areaCodes: stagingCommandCenterProject.areas.map((area) => area.code),
    windowUnitCount: stagingCommandCenterProject.areas.reduce((sum, area) => (
      sum + Number(area.targets.find((target) => target.equipmentTypeCode === 'window')?.unitCount || 0)
    ), 0),
    splitUnitCount: stagingCommandCenterProject.areas.reduce((sum, area) => (
      sum + Number(area.targets.find((target) => target.equipmentTypeCode === 'split')?.unitCount || 0)
    ), 0),
  };
}

function stagingProjectDomainSummary() {
  return {
    projectCode: STAGING_PROJECT_DOMAIN_CODE,
    areaCode: 'E2E-DOMAIN-RYD',
    siteCode: 'E2E-DOMAIN-SCHOOL-1',
  };
}

export async function seedStagingProjectDomain(client, accounts) {
  assertStagingTarget(client?.supabaseUrl);
  const accountId = (key) => {
    const value = Number(accounts.find((account) => account.key === key)?.id || 0);
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`Unified project fixture requires a valid ${key} account id.`);
    }
    return value;
  };
  const adminId = accountId('admin');
  const uploaderId = accountId('excelUploader');
  const managerId = accountId('technicianManager');
  const technicianId = accountId('technician');
  const customerId = accountId('customer');
  const projectCode = STAGING_PROJECT_DOMAIN_CODE;
  const projectName = '[E2E] Unified Project Domain';
  const sql = `begin;
  do $e2e_project_domain$
  declare
    v_old_project_id bigint;
    v_project_id bigint;
    v_area_id bigint;
    v_site_id bigint;
    v_window_id bigint;
    v_split_id bigint;
    v_first_configuration_id bigint;
    v_configuration_id bigint;
    v_team_id bigint;
    v_execution_id bigint;
    v_import_id uuid := 'e2e00000-0000-4000-8000-000000000014';
  begin
    select id into v_old_project_id
    from public.projects
    where project_code = ${quoteSqlLiteral(projectCode)}
    for update;

    if v_old_project_id is not null then
      delete from public.project_execution_evidence where project_id = v_old_project_id;
      delete from public.project_site_equipment_executions where project_id = v_old_project_id;
      delete from public.project_execution_events where project_id = v_old_project_id;
      delete from public.project_site_executions where project_id = v_old_project_id;
      delete from public.project_execution_team_members where project_id = v_old_project_id;
      delete from public.project_execution_teams where project_id = v_old_project_id;
      delete from public.project_change_requests where project_id = v_old_project_id;
      delete from public.project_customer_access where project_id = v_old_project_id;
      delete from public.project_uploader_access where project_id = v_old_project_id;
      delete from public.project_command_receipts where project_id = v_old_project_id;
      delete from public.project_site_imports
      where project_id = v_old_project_id and id <> v_import_id;

      v_project_id := v_old_project_id;
      select id into v_area_id from public.project_areas
        where project_id = v_project_id and code = 'E2E-DOMAIN-RYD';
      select id into v_site_id from public.project_sites
        where project_id = v_project_id and site_code = 'E2E-DOMAIN-SCHOOL-1';
      select id into v_window_id from public.project_equipment_types
        where project_id = v_project_id and code = 'window';
      select id into v_split_id from public.project_equipment_types
        where project_id = v_project_id and code = 'split';
      select id into v_first_configuration_id from public.project_configuration_versions
        where project_id = v_project_id and version_number = 1 and status = 'superseded';
      select id into v_configuration_id from public.project_configuration_versions
        where project_id = v_project_id and version_number = 2 and status = 'published';
      if v_area_id is null or v_site_id is null or v_window_id is null or v_split_id is null
         or v_first_configuration_id is null or v_configuration_id is null then
        raise exception using errcode = '23514', message = 'E2E_PROJECT_DOMAIN_FIXTURE_INCOMPLETE';
      end if;
    else
      insert into public.projects (
      project_code, name, description, status, transport_methodology,
      installation_start_date, target_completion_date, created_by_user_id,
      source_revision
    ) values (
      ${quoteSqlLiteral(projectCode)}, ${quoteSqlLiteral(projectName)},
      'Isolated Staging fixture for the unified cross-role project domain.',
      'active', 'Synthetic Staging delivery only', '2026-09-01', '2026-09-30',
      ${adminId}, 1
    ) returning id into v_project_id;

    select id into v_window_id from public.project_equipment_types
      where project_id = v_project_id and code = 'window';
    select id into v_split_id from public.project_equipment_types
      where project_id = v_project_id and code = 'split';
    if v_window_id is null or v_split_id is null then
      raise exception using errcode = '23514', message = 'E2E_PROJECT_DEFAULT_CATALOG_REQUIRED';
    end if;

    insert into public.project_areas (
      project_id, code, name, status, planned_start_date,
      target_completion_date, allocated_team_count, parallel_group_code, sort_order
    ) values (
      v_project_id, 'E2E-DOMAIN-RYD', 'E2E Domain Riyadh', 'active',
      '2026-09-01', '2026-09-30', 1, 'E2E-DOMAIN-WAVE', 1
    ) returning id into v_area_id;

    insert into public.project_area_targets (
      project_id, project_area_id, equipment_type_code, equipment_type_name,
      unit_count, site_allocation_count
    ) values
      (v_project_id, v_area_id, 'window', 'Window AC', 1, 1),
      (v_project_id, v_area_id, 'split', 'Split AC', 1, 1);

    insert into public.project_site_imports (
      id, project_id, file_name, content_sha256, status, source_revision,
      row_count, valid_row_count, unique_school_count, window_unit_count,
      split_unit_count, added_count, previewed_by_user_id, committed_by_user_id,
      committed_at
    ) values (
      v_import_id, v_project_id, 'e2e-project-domain.xlsx', repeat('1', 64),
      'committed', 1, 1, 1, 1, 1, 1, 1, ${adminId}, ${adminId}, now()
    );

    insert into public.project_sites (
      project_id, project_area_id, site_code, name, address, status,
      last_seen_import_id, source_presence_status, source_fingerprint, source_revision
    ) values (
      v_project_id, v_area_id, 'E2E-DOMAIN-SCHOOL-1', 'E2E Domain School',
      'Synthetic Staging school', 'active', v_import_id, 'present', repeat('2', 64), 1
    ) returning id into v_site_id;

    insert into public.project_configuration_versions (
      project_id, version_number, source_revision, status, reason, impact_summary,
      created_by_user_id
    ) values (
      v_project_id, 1, 1, 'draft', 'Initial approved baseline',
      'Historical baseline retained for comparison.', ${adminId}
    ) returning id into v_first_configuration_id;

    insert into public.project_configuration_versions (
      project_id, version_number, source_revision, status, reason, impact_summary,
      created_by_user_id
    ) values (
      v_project_id, 2, 1, 'draft', 'Approved execution baseline',
      'Current immutable baseline for cross-role acceptance.', ${adminId}
    ) returning id into v_configuration_id;

    insert into public.project_configuration_areas (
      project_id, configuration_version_id, project_area_id, code, name, status,
      start_date, target_completion_date, team_count, daily_capacity,
      parallel_group_code, sort_order, change_status
    ) values
      (v_project_id, v_first_configuration_id, v_area_id, 'E2E-DOMAIN-RYD', 'E2E Domain Riyadh', 'active', '2026-09-01', '2026-09-30', 1, 11, 'E2E-DOMAIN-WAVE', 1, 'unchanged'),
      (v_project_id, v_configuration_id, v_area_id, 'E2E-DOMAIN-RYD', 'E2E Domain Riyadh', 'active', '2026-09-01', '2026-09-30', 1, 11, 'E2E-DOMAIN-WAVE', 1, 'unchanged');

    insert into public.project_configuration_targets (
      project_id, configuration_version_id, project_area_id, equipment_type_id,
      target_unit_count, target_school_count, units_per_team_day, risk_buffer_percent
    ) values
      (v_project_id, v_first_configuration_id, v_area_id, v_window_id, 1, 1, 7, 0),
      (v_project_id, v_first_configuration_id, v_area_id, v_split_id, 1, 1, 4, 0),
      (v_project_id, v_configuration_id, v_area_id, v_window_id, 1, 1, 7, 0),
      (v_project_id, v_configuration_id, v_area_id, v_split_id, 1, 1, 4, 0);

    insert into public.project_configuration_site_targets (
      project_id, configuration_version_id, project_area_id, project_site_id,
      equipment_type_id, baseline_unit_count, source_revision, source_import_id,
      source_presence_status
    ) values
      (v_project_id, v_first_configuration_id, v_area_id, v_site_id, v_window_id, 1, 1, v_import_id, 'present'),
      (v_project_id, v_first_configuration_id, v_area_id, v_site_id, v_split_id, 1, 1, v_import_id, 'present'),
      (v_project_id, v_configuration_id, v_area_id, v_site_id, v_window_id, 1, 1, v_import_id, 'present'),
      (v_project_id, v_configuration_id, v_area_id, v_site_id, v_split_id, 1, 1, v_import_id, 'present');

    update public.project_configuration_versions
    set status = 'superseded', proposed_by_user_id = ${adminId},
        published_by_user_id = ${adminId}, proposed_at = now(), published_at = now()
    where id = v_first_configuration_id and project_id = v_project_id;
    update public.project_configuration_versions
    set status = 'published', proposed_by_user_id = ${adminId},
        published_by_user_id = ${adminId}, proposed_at = now(), published_at = now()
    where id = v_configuration_id and project_id = v_project_id;

    insert into public.project_site_equipment_targets (
      project_id, project_site_id, equipment_type_id, equipment_type_code,
      planned_unit_count, source_import_id, configuration_version_id,
      baseline_unit_count, source_presence_status
    ) values
      (v_project_id, v_site_id, v_window_id, 'window', 1, v_import_id, v_configuration_id, 1, 'present'),
      (v_project_id, v_site_id, v_split_id, 'split', 1, v_import_id, v_configuration_id, 1, 'present');
    end if;

    insert into public.project_uploader_access (
      project_id, user_id, status, granted_by_user_id
    ) values (v_project_id, ${uploaderId}, 'active', ${adminId});
    insert into public.project_customer_access (
      project_id, user_id, status, can_view_evidence, created_by_user_id, updated_by_user_id
    ) values (v_project_id, ${customerId}, 'active', true, ${adminId}, ${adminId});

    insert into public.project_execution_teams (
      project_id, project_area_id, team_code, name, status,
      created_by_user_id, updated_by_user_id
    ) values (
      v_project_id, v_area_id, 'E2E-DOMAIN-TEAM', 'E2E Domain Installation Team',
      'active', ${adminId}, ${adminId}
    ) returning id into v_team_id;
    insert into public.project_execution_team_members (
      project_id, team_id, user_id, member_role, status, created_by_user_id
    ) values
      (v_project_id, v_team_id, ${managerId}, 'lead', 'active', ${adminId}),
      (v_project_id, v_team_id, ${technicianId}, 'member', 'active', ${adminId});

    insert into public.project_site_executions (
      project_id, project_area_id, project_site_id, team_id, stage, version,
      assigned_user_id, assigned_by_user_id, assigned_at, updated_by_user_id
    ) values (
      v_project_id, v_area_id, v_site_id, v_team_id, 'assigned', 1,
      ${technicianId}, ${adminId}, now(), ${adminId}
    ) returning id into v_execution_id;
    insert into public.project_execution_events (
      project_id, project_area_id, project_site_id, execution_id, team_id,
      event_type, from_stage, to_stage, public_note, actor_user_id
    ) values (
      v_project_id, v_area_id, v_site_id, v_execution_id, v_team_id,
      'technician_assigned', 'assigned', 'assigned', 'Deterministic Staging assignment', ${adminId}
    );
    insert into public.project_site_equipment_executions (
      project_id, execution_id, project_site_id, configuration_version_id,
      equipment_type_id, baseline_unit_count
    ) values
      (v_project_id, v_execution_id, v_site_id, v_configuration_id, v_window_id, 1),
      (v_project_id, v_execution_id, v_site_id, v_configuration_id, v_split_id, 1);
  end
  $e2e_project_domain$;
  commit;`;
  runLinkedStagingSql(sql, 'Atomic unified project Staging fixture');
  return stagingProjectDomainSummary();
}

export async function seedStagingE2E({ env = process.env, dryRun = false, accountKeys = [] } = {}) {
  assertStagingTarget(env.SUPABASE_STAGING_URL || STAGING_SUPABASE_URL);
  const allAccounts = buildSeedAccounts(env);
  const requestedKeys = [...new Set((accountKeys || []).map((key) => String(key || '').trim()).filter(Boolean))];
  const accounts = requestedKeys.length
    ? allAccounts.filter((account) => requestedKeys.includes(account.key))
    : allAccounts;
  if (requestedKeys.length && accounts.length !== requestedKeys.length) {
    throw new Error('Requested E2E account key is not supported.');
  }
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      projectRef: STAGING_SUPABASE_REF,
      accounts: accounts.map(({ key, role }) => ({ key, role })),
      ...(requestedKeys.length ? { accountOnly: true } : {
        project: stagingSchoolImportProjectSummary(),
        commandCenterProject: stagingCommandCenterProjectSummary(),
        projectDomain: stagingProjectDomainSummary(),
        operationsOrder: stagingOperationsOrderSummary(),
      }),
    };
  }

  const client = createStagingServiceClient(env);

  if (requestedKeys.length) {
    const seededAccounts = [];
    for (const account of accounts) seededAccounts.push(await upsertAccount(client, account));
    return {
      ok: true,
      dryRun: false,
      accountOnly: true,
      projectRef: STAGING_SUPABASE_REF,
      accounts: seededAccounts,
    };
  }

  await cleanupLifecycleAccounts(client);
  await cleanupStagingCustomerServiceOrders(client);
  const seeded = [];
  for (const account of accounts) seeded.push(await upsertAccount(client, account));
  const managerAccount = seeded.find((account) => account.key === 'technicianManager');
  const technicianAccount = seeded.find((account) => account.key === 'technician');
  const { data: managerProfile, error: managerProfileError } = await client
    .from('technicians')
    .select('id')
    .eq('user_id', Number(managerAccount?.id || 0))
    .single();
  failOn(managerProfileError, 'read E2E technician manager profile');
  const managerProfileId = Number(managerProfile?.id || 0);
  if (!Number.isInteger(managerProfileId) || managerProfileId <= 0) {
    throw new Error('E2E technician manager profile did not return a valid id.');
  }
  const { error: memberLinkError } = await client
    .from('technicians')
    .update({
      manager_technician_id: managerProfileId,
      team_role: 'member',
    })
    .eq('user_id', Number(technicianAccount?.id || 0));
  failOn(memberLinkError, 'link E2E technician member to technician manager');
  const adminAccount = seeded.find((account) => account.key === 'admin');
  const operationsOrder = await seedStagingOperationsOrder(client, adminAccount?.id, managerProfileId);
  const project = await seedStagingSchoolImportProject(client, adminAccount?.id);
  const commandCenterProject = await seedStagingCommandCenterProject(client, adminAccount?.id);
  const projectDomain = await seedStagingProjectDomain(client, seeded);
  return {
    ok: true,
    dryRun: false,
    projectRef: STAGING_SUPABASE_REF,
    accounts: seeded,
    project,
    commandCenterProject,
    projectDomain,
    operationsOrder,
  };
}

async function main() {
  loadLocalEnvFiles();
  const dryRun = process.argv.includes('--dry-run');
  const accountKeys = process.argv
    .filter((argument) => argument.startsWith('--account='))
    .map((argument) => argument.slice('--account='.length));
  if (!process.argv.includes(confirmationFlag)) {
    throw new Error(`Refusing to seed without ${confirmationFlag}.`);
  }
  const result = await seedStagingE2E({ dryRun, accountKeys });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: String(error?.message || error) }));
    process.exit(1);
  });
}
