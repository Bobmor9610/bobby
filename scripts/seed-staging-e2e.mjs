import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { hashPassword } from '../edge-api/src/services/authService.js';
import {
  projectWorkspaceCommand,
  projectWorkspaceCommandFingerprint,
} from '../edge-api/src/services/projectWorkspaceCommand.js';
import { normalizeProjectWorkspaceInput } from '../edge-api/src/services/projectsService.js';
import {
  buildSupabaseServiceHeaders,
  isLegacySupabaseJwt,
} from '../edge-api/src/services/supabaseKeyTransport.js';

export const STAGING_SUPABASE_REF = 'vujcasxqmzltfmstijwu';
export const STAGING_PROJECT_REF = STAGING_SUPABASE_REF;
export const STAGING_SUPABASE_URL = `https://${STAGING_SUPABASE_REF}.supabase.co`;
export const STAGING_PROJECT_CODE_PREFIX = 'E2E-SCHOOL-IMPORT-';
export const STAGING_PROJECT_CODE = 'E2E-SCHOOL-IMPORT-STAGING';
export const STAGING_COMMAND_CENTER_PROJECT_CODE_PREFIX = 'E2E-COMMAND-CENTER-';
export const STAGING_COMMAND_CENTER_PROJECT_CODE = 'E2E-COMMAND-CENTER-STAGING';
export const STAGING_PROJECT_DOMAIN_CODE_PREFIX = 'E2E-PROJECT-DOMAIN-';
export const STAGING_PROJECT_DOMAIN_CODE = 'E2E-PROJECT-DOMAIN-STAGING';
export const STAGING_GEOGRAPHY_PROJECT_CODE_PREFIX = 'E2E-GEOGRAPHY-';
export const STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE = 'E2E-GEOGRAPHY-NATIONAL-STAGING';
export const STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE = 'E2E-GEOGRAPHY-EASTERN-STAGING';
export const STAGING_EASTERN_AREA_CODE = 'EST';
export const STAGING_WESTERN_CANCELED_AREA_CODES = Object.freeze(['JED', 'TIF', 'MED', 'YNB', 'MAH', 'ULA', 'MKK', 'QNF', 'LTH']);
export const STAGING_EASTERN_CITY_CODES = Object.freeze(['abqaiq', 'ahsa', 'dammam', 'jubail', 'khafji', 'khobar', 'qatif', 'ras_tanura']);
export const STAGING_EXCEL_UPLOADER_EMAIL = 'e2e.excel-uploader@staging.trkeebpro.app';
const confirmationFlag = '--confirm-staging';
export const STAGING_LIFECYCLE_EMAIL = 'e2e.lifecycle@staging.trkeebpro.app';
export const STAGING_TECHNICIAN_LIFECYCLE_EMAIL = 'e2e.technician-lifecycle@staging.trkeebpro.app';
export const STAGING_REGIONAL_MEMBER_LIFECYCLE_EMAIL = 'e2e.regional-member-lifecycle@staging.trkeebpro.app';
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
    scopeType: 'regional',
    countryCode: 'SA',
    scopeRegionCode: 'riyadh',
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
    regionCode: 'riyadh',
    targets: [
      {
        equipmentTypeCode: 'window',
        equipmentTypeName: 'Window',
        unitCount: 0,
        siteAllocationCount: 0,
      },
      {
        equipmentTypeCode: 'split',
        equipmentTypeName: 'Split',
        unitCount: 0,
        siteAllocationCount: 0,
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
    scopeType: 'national',
    countryCode: 'SA',
    scopeRegionCode: null,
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
      regionCode: 'riyadh',
      targets: [
        { equipmentTypeCode: 'window', equipmentTypeName: 'Window', unitCount: 0, siteAllocationCount: 0 },
        { equipmentTypeCode: 'split', equipmentTypeName: 'Split', unitCount: 0, siteAllocationCount: 0 },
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
      regionCode: 'makkah',
      targets: [
        { equipmentTypeCode: 'window', equipmentTypeName: 'Window', unitCount: 0, siteAllocationCount: 0 },
        { equipmentTypeCode: 'split', equipmentTypeName: 'Split', unitCount: 0, siteAllocationCount: 0 },
      ],
    },
  ],
});

const stagingSchoolImportRegistryTotals = Object.freeze({ windowUnitCount: 2, splitUnitCount: 1 });
const stagingCommandCenterRegistryTotals = Object.freeze({ windowUnitCount: 21, splitUnitCount: 12 });

const stagingFixtureAreaCities = Object.freeze({
  [STAGING_PROJECT_CODE]: Object.freeze([
    Object.freeze({ code: 'E2E-RYD', regionCode: 'riyadh', cityCodes: Object.freeze(['riyadh']) }),
  ]),
  [STAGING_COMMAND_CENTER_PROJECT_CODE]: Object.freeze([
    Object.freeze({ code: 'E2E-CMD-RYD', regionCode: 'riyadh', cityCodes: Object.freeze(['riyadh']) }),
    Object.freeze({ code: 'E2E-CMD-JED', regionCode: 'makkah', cityCodes: Object.freeze(['jeddah']) }),
  ]),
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

export function assertStagingGeographyProjectCode(value) {
  const projectCode = String(value || '').trim();
  if (![STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE].includes(projectCode)) {
    throw new Error('Geography fixtures require an exact isolated E2E geography project code.');
  }
  return projectCode;
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function fixtureActor(account) {
  return {
    name: '[E2E] Staging Admin',
    email: String(account?.email || '').trim(),
    requestId: 'staging-e2e-geography-fixture',
  };
}

export async function buildStagingProjectWorkspaceSeedCommand({
  project,
  areas,
  createdByUserId,
} = {}) {
  const normalized = normalizeProjectWorkspaceInput({ ...project, areas });
  if (normalized.errors.length) {
    throw new Error(`Project workspace seed payload is invalid: ${normalized.errors.join('; ')}`);
  }
  const command = projectWorkspaceCommand(normalized.value);
  const projectCode = String(command.project.projectCode || '').trim();
  if (!projectCode) throw new Error('Project workspace seed requires an isolated project code.');
  const actorId = Number(createdByUserId);
  if (!Number.isInteger(actorId) || actorId <= 0) {
    throw new Error('Project workspace seed requires an active admin user id.');
  }
  const idempotencyKey = `staging-e2e-project-workspace:create:${projectCode}`;
  return {
    p_project: command.project,
    p_areas: command.areas,
    p_created_by_user_id: actorId,
    p_actor: {
      name: '[E2E] Staging Admin',
      email: '',
      requestId: `staging-e2e-project-workspace-create:${projectCode}`,
    },
    p_actor_role: 'admin',
    p_idempotency_key: idempotencyKey,
    p_command_fingerprint: await projectWorkspaceCommandFingerprint(command),
  };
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
          'e2e.admin@staging.trkeebpro.app',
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
        env.E2E_OPERATIONS_MANAGER_EMAIL || 'e2e.operations-manager@staging.trkeebpro.app',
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
        env.E2E_CUSTOMER_SERVICE_EMAIL || 'e2e.customer-service@staging.trkeebpro.app',
      ),
      password: env.E2E_CUSTOMER_SERVICE_PASSWORD
        ? buildStagingAuthPassword(env.E2E_CUSTOMER_SERVICE_PASSWORD)
        : sharedPassword,
      role: 'customer_service',
      workspaceRoles: ['customer_service'],
    },
    {
      key: 'accountant',
      name: '[E2E] Staging Accountant',
      email: normalizeEmail(env.E2E_ACCOUNTANT_EMAIL || 'e2e.accountant@staging.trkeebpro.app'),
      password: env.E2E_ACCOUNTANT_PASSWORD
        ? buildStagingAuthPassword(env.E2E_ACCOUNTANT_PASSWORD)
        : sharedPassword,
      role: 'accountant',
      workspaceRoles: ['accountant'],
    },
    {
      key: 'accountant2',
      name: '[E2E] Staging Accountant 2',
      email: normalizeEmail(env.E2E_ACCOUNTANT2_EMAIL || 'e2e.accountant2@staging.trkeebpro.app'),
      password: env.E2E_ACCOUNTANT2_PASSWORD
        ? buildStagingAuthPassword(env.E2E_ACCOUNTANT2_PASSWORD)
        : sharedPassword,
      role: 'accountant',
      workspaceRoles: ['accountant'],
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
        env.E2E_TECHNICIAN_MANAGER_EMAIL || 'e2e.technician-manager@staging.trkeebpro.app',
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
      email: normalizeEmail(env.E2E_TECHNICIAN_EMAIL || 'e2e.technician@staging.trkeebpro.app'),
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
      email: normalizeEmail(env.E2E_CUSTOMER_EMAIL || 'e2e.customer@staging.trkeebpro.app'),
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

// Credentials for specs without new secrets: the same derivation the seed uses (default email + shared E2E password).
export function stagingAccountCredentials(key, env = process.env) {
  const account = buildSeedAccounts(env).find((item) => item.key === key);
  if (!account) throw new Error(`Unknown E2E account key: ${key}`);
  return { email: account.email, password: account.password };
}
export const stagingAccountantCredentials = (env = process.env) => stagingAccountCredentials('accountant', env);
export const stagingAccountant2Credentials = (env = process.env) => stagingAccountCredentials('accountant2', env);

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
      closure_policy: 'internal_direct',
      city_code: 'riyadh',
      district: 'E2E Riyadh',
      ac_count: 1,
      scheduled_date: '2030-01-01',
      notes: 'Managed only by scripts/seed-staging-e2e.mjs',
      created_by_user_id: actorId,
    })
    .select('id')
    .single();
  failOn(error, 'create exact operations search E2E fixture');
  const orderId = Number(data?.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new Error('Operations search fixture did not return a valid order id.');
  }
  const { data: assignment, error: assignmentError } = await client.rpc('apply_manual_order_assignment', {
    p_order_id: orderId,
    p_expected_technician_id: null,
    p_technician_id: scopedTechnicianId,
    p_audit_entry: { reason: 'Assign isolated Staging operations search fixture' },
    p_actor: { id: actorId, role: 'admin' },
    p_request_context: {},
    p_notifications: [],
  });
  failOn(assignmentError, 'assign exact operations search E2E fixture');
  if (assignment?.outcome !== 'updated') {
    throw new Error(`Operations search fixture assignment did not update: ${assignment?.outcome || 'unknown'}`);
  }
  return { orderId, ...stagingOperationsOrderSummary() };
}

// Additional works accounting phase 1 fixtures (Staging only, [E2E]-marked). Each spec family gets its own order,
// found by request number and assigned to the [E2E] technician manager (who is also the contractor).
// AW requests reference orders with on delete restrict, so an existing order is reused and never deleted.
export const STAGING_AW_ORDER_PHONES = Object.freeze({ individual: '0500990001', discount: '0500990002', company: '0500990003', cancel: '0500990004' });
export const STAGING_AW_CATALOG_CODE = 'e2e_aw_item';
export const STAGING_AW_COMPANY_VAT = '300000000000003';
export const STAGING_AW_COMPANY_NAME = '[E2E] شركة اختبار';

export function stagingAwFixturesSummary() {
  return {
    requestNumbers: Object.keys(STAGING_AW_ORDER_PHONES).map((family) => `E2E-AW-${family.toUpperCase()}`),
    catalogCode: STAGING_AW_CATALOG_CODE,
    companyName: STAGING_AW_COMPANY_NAME,
  };
}

async function assignStagingAwOrder(client, actorId, orderId, expectedTechnicianId, technicianManagerId, requestNumber) {
  const { data: assignment, error: assignmentError } = await client.rpc('apply_manual_order_assignment', {
    p_order_id: orderId, p_expected_technician_id: expectedTechnicianId, p_technician_id: technicianManagerId,
    p_audit_entry: { reason: 'Assign isolated Staging AW v2 fixture' }, p_actor: { id: actorId, role: 'admin' }, p_request_context: {}, p_notifications: [],
  });
  failOn(assignmentError, `assign ${requestNumber}`);
  if (assignment?.outcome !== 'updated') throw new Error(`${requestNumber} assignment did not update: ${assignment?.outcome || 'unknown'}`);
}

async function ensureStagingAwOrder(client, actorId, technicianManagerId, family) {
  const requestNumber = `E2E-AW-${family.toUpperCase()}`;
  // request_number is not unique (plain index): take the oldest row instead of failing on duplicates.
  const { data: found, error: readError } = await client.from('service_orders').select('id, status, technician_id, archived_at').eq('request_number', requestNumber).order('id').limit(1);
  failOn(readError, `read ${requestNumber}`);
  const existing = Array.isArray(found) ? found[0] : found;
  if (existing?.id) {
    const orderId = Number(existing.id);
    if (existing.archived_at) throw new Error(`${requestNumber} (order ${orderId}) is archived and read-only; restore or rename it before seeding AW fixtures.`);
    // Keep the reused order eligible for aw_submit_request: status 'scheduled', assigned to the E2E manager.
    if (existing.status !== 'scheduled') {
      const { error } = await client.from('service_orders').update({ status: 'scheduled' }).eq('id', orderId);
      failOn(error, `reset ${requestNumber} status`);
    }
    if (Number(existing.technician_id) !== technicianManagerId) {
      await assignStagingAwOrder(client, actorId, orderId, existing.technician_id == null ? null : Number(existing.technician_id), technicianManagerId, requestNumber);
    }
    return orderId;
  }
  const { data, error } = await client.from('service_orders').insert({
    customer_name: `[E2E] AW v2 ${family}`, request_number: requestNumber, phone: STAGING_AW_ORDER_PHONES[family],
    address: 'Isolated Staging E2E fixture', address_text: 'Isolated Staging E2E fixture', ac_type: 'split', service_category: 'split_installation',
    status: 'scheduled', source: 'e2e_staging', closure_policy: 'internal_direct', city_code: 'riyadh', district: 'E2E Riyadh', ac_count: 1,
    scheduled_date: '2030-01-01', notes: 'Managed only by scripts/seed-staging-e2e.mjs (AW v2)', created_by_user_id: actorId,
  }).select('id').single();
  failOn(error, `create ${requestNumber}`);
  const orderId = Number(data?.id);
  if (!Number.isInteger(orderId) || orderId <= 0) throw new Error(`${requestNumber} did not return a valid order id.`);
  await assignStagingAwOrder(client, actorId, orderId, null, technicianManagerId, requestNumber);
  return orderId;
}

export async function seedStagingAwFixtures(client, { adminUserId, accountantUserId, technicianManagerId }) {
  assertStagingTarget(client?.supabaseUrl);
  const actorId = Number(adminUserId);
  const accountantId = Number(accountantUserId);
  const managerId = Number(technicianManagerId);
  for (const [label, value] of [['admin', actorId], ['accountant', accountantId], ['technician manager', managerId]]) {
    if (!Number.isInteger(value) || value <= 0) throw new Error(`AW fixtures require a valid ${label} id.`);
  }
  const { data: catalog, error: catalogError } = await client.rpc('read_additional_work_catalog', { p_include_inactive: true });
  failOn(catalogError, 'read AW catalog');
  let catalogCreated = false;
  const existingItem = (catalog?.items || []).find((item) => item.code === STAGING_AW_CATALOG_CODE);
  if (!existingItem || existingItem.status !== 'active') {
    // An inactive fixture item is re-saved by id so specs find it active.
    const { error } = await client.rpc('save_additional_work_catalog', {
      p_expected_catalog_version: catalog?.catalogVersion, p_actor_user_id: accountantId, p_actor_role: 'accountant', p_worker_request_id: 'seed-staging-e2e',
      p_items: [{ ...(existingItem ? { id: Number(existingItem.id) } : {}), code: STAGING_AW_CATALOG_CODE, labelAr: '[E2E] بند اختبار', labelEn: '[E2E] Test item', unitAr: 'متر', unitEn: 'm', referenceUnitPrice: 100,
        quantityKind: 'decimal', maxQuantity: 50, requiresPhoto: false, status: 'active', sortOrder: 9999, reason: 'Staging E2E fixture' }] });
    failOn(error, 'create [E2E] AW catalog item');
    catalogCreated = true;
  }
  const orders = {};
  for (const family of Object.keys(STAGING_AW_ORDER_PHONES)) orders[family] = await ensureStagingAwOrder(client, actorId, managerId, family);
  const { data: accounts, error: accountsError } = await client.rpc('fin_read_customer_accounts', { p_query: STAGING_AW_COMPANY_NAME, p_cursor_id: null, p_limit: 5 });
  failOn(accountsError, 'read [E2E] company account');
  const { data: byVat, error: byVatError } = await client.rpc('fin_read_customer_accounts', { p_query: STAGING_AW_COMPANY_VAT, p_cursor_id: null, p_limit: 5 });
  failOn(byVatError, 'read [E2E] company account by VAT');
  let companyCreated = false;
  if (!(accounts?.items || []).length && !(byVat?.items || []).length) {
    const { error } = await client.rpc('fin_save_customer_account', { p_account_id: null, p_expected_version: null,
      p_payload: { kind: 'company', legalName: STAGING_AW_COMPANY_NAME, vatStatus: 'registered', vatNumber: STAGING_AW_COMPANY_VAT, crNumber: '1010101010',
        address: { city: 'Riyadh', line: '[E2E]' } },
      p_idempotency_key: randomUUID(), p_fingerprint: '0'.repeat(64), p_actor_user_id: accountantId, p_worker_request_id: 'seed-staging-e2e' });
    failOn(error, 'create [E2E] company account');
    companyCreated = true;
  }
  return { orders, catalogCreated, companyCreated, ...stagingAwFixturesSummary() };
}

// Customer-paid installation fixtures (tests/staging-customer-paid-orders.spec.js): one [E2E] installation item and one
// [E2E] extra, plus a completed delivery-only order to create paid orders from. The source is an ordinary internal order
// (source 'e2e_staging', no provider), so no Zamil sync or export reads it. Its scheduled and preferred dates are sent as
// explicit nulls (both columns default to current_date): on an internal_direct order either one counts as an
// installation date and the source would not be delivery-only.
export const STAGING_CPO_SOURCE_REFERENCE = 'E2E-CPO-SOURCE';
export const STAGING_CPO_SOURCE_PHONE = '0500990005';
// Each paid order takes one delivered unit of its source; a fresh source replaces a used-up one.
const STAGING_CPO_SOURCE_UNITS = 10;
// Sort orders stay above e2e_aw_item (9999): the AW specs use the first [E2E] extra item by sort order.
export const STAGING_CPO_CATALOG_ITEMS = Object.freeze([
  Object.freeze({ code: 'e2e_cpo_install_split', labelAr: '[E2E] تركيب سبليت', labelEn: '[E2E] Split installation', unitAr: 'وحدة', unitEn: 'unit',
    referenceUnitPrice: 150, quantityKind: 'integer', maxQuantity: 10, requiresPhoto: false, status: 'active', sortOrder: 10000,
    kind: 'installation', acType: 'split' }),
  Object.freeze({ code: 'e2e_cpo_bracket', labelAr: '[E2E] قاعدة تركيب', labelEn: '[E2E] Installation bracket', unitAr: 'عدد', unitEn: 'pc',
    referenceUnitPrice: 40, quantityKind: 'integer', maxQuantity: 10, requiresPhoto: false, status: 'active', sortOrder: 10001,
    kind: 'extra', acType: null }),
]);

export function stagingCustomerPaidFixturesSummary() {
  return {
    sourceRequestNumber: STAGING_CPO_SOURCE_REFERENCE,
    sourcePhone: STAGING_CPO_SOURCE_PHONE,
    catalogCodes: STAGING_CPO_CATALOG_ITEMS.map((item) => item.code),
  };
}

export async function seedStagingCustomerPaidFixtures(client, { adminUserId, accountantUserId }) {
  assertStagingTarget(client?.supabaseUrl);
  const actorId = Number(adminUserId);
  const accountantId = Number(accountantUserId);
  for (const [label, value] of [['admin', actorId], ['accountant', accountantId]]) {
    if (!Number.isInteger(value) || value <= 0) throw new Error(`Customer-paid fixtures require a valid ${label} id.`);
  }

  const { data: catalog, error: catalogError } = await client.rpc('read_additional_work_catalog', { p_include_inactive: true });
  failOn(catalogError, 'read AW catalog for customer-paid fixtures');
  // Only these two codes are ever written; an item that already matches is left alone.
  const changed = STAGING_CPO_CATALOG_ITEMS.flatMap((item) => {
    const existing = (catalog?.items || []).find((row) => row.code === item.code);
    const matches = existing && existing.status === item.status && existing.kind === item.kind
      && (existing.acType ?? null) === item.acType && Number(existing.referenceUnitPrice) === item.referenceUnitPrice;
    return matches ? [] : [{ ...(existing ? { id: Number(existing.id) } : {}), ...item, reason: 'Staging E2E fixture' }];
  });
  if (changed.length) {
    const { error } = await client.rpc('save_additional_work_catalog', {
      p_expected_catalog_version: catalog?.catalogVersion, p_actor_user_id: accountantId, p_actor_role: 'accountant',
      p_worker_request_id: 'seed-staging-e2e', p_items: changed,
    });
    failOn(error, 'save [E2E] customer-paid catalog items');
  }

  // Paid orders reference their source with on delete restrict, so sources are reused or added, never deleted.
  const { data: sources, error: sourceError } = await client.from('service_orders').select('id, ac_count')
    .eq('request_number', STAGING_CPO_SOURCE_REFERENCE).eq('status', 'completed').order('id', { ascending: false }).limit(1);
  failOn(sourceError, `read ${STAGING_CPO_SOURCE_REFERENCE}`);
  const latest = sources?.[0];
  if (latest) {
    const { data: children, error: childError } = await client.from('service_orders').select('id, status')
      .eq('source_service_order_id', latest.id);
    failOn(childError, `read paid orders of ${STAGING_CPO_SOURCE_REFERENCE}`);
    const used = (children || []).filter((row) => !['canceled', 'cancelled'].includes(row.status)).length;
    if (used < Number(latest.ac_count)) {
      return { sourceOrderId: Number(latest.id), sourceCreated: false, ...stagingCustomerPaidFixturesSummary() };
    }
  }
  const { data, error } = await client.from('service_orders').insert({
    customer_name: '[E2E] Customer-paid source', request_number: STAGING_CPO_SOURCE_REFERENCE, phone: STAGING_CPO_SOURCE_PHONE,
    address: 'Isolated Staging E2E fixture', address_text: 'Isolated Staging E2E fixture', ac_type: 'split', service_category: 'internal_request',
    status: 'completed', completed_at: '2026-12-01T09:00:00Z', source: 'e2e_staging', closure_policy: 'internal_direct',
    city: 'Riyadh', city_code: 'riyadh', district: 'E2E Riyadh', ac_count: STAGING_CPO_SOURCE_UNITS, scheduled_date: null, preferred_date: null,
    notes: 'Delivery date: 2026-12-01\nManaged only by scripts/seed-staging-e2e.mjs (customer-paid source)', created_by_user_id: actorId,
  }).select('id').single();
  failOn(error, `create ${STAGING_CPO_SOURCE_REFERENCE}`);
  const sourceOrderId = Number(data?.id);
  if (!Number.isInteger(sourceOrderId) || sourceOrderId <= 0) throw new Error(`${STAGING_CPO_SOURCE_REFERENCE} did not return a valid order id.`);
  return { sourceOrderId, sourceCreated: true, ...stagingCustomerPaidFixturesSummary() };
}

// Pre-assigned arrivals (imports, the assignment engine) must pass the Staging
// assignment write guard, which needs exactly one enabled area policy whose pool
// holds the order's top-level manager. This policy covers only the isolated
// 'E2E Riyadh' district and only the E2E technician manager, so it cannot match
// real Staging areas. It is saved through the audited policy RPC, never by table writes.
export const STAGING_E2E_ASSIGNMENT_POLICY = Object.freeze({
  policy_key: 'e2e-staging-riyadh',
  city_code: 'riyadh',
  district_key: 'E2E Riyadh',
  valid_from: '2026-01-01',
  valid_to: '2099-12-31',
  enabled: true,
  strategy: 'balanced',
  excel_mode: 'disabled',
  unmatched_action: 'review',
});
const STAGING_E2E_MANAGER_DAILY_ORDERS = 100;
const STAGING_E2E_MANAGER_DAILY_DEVICES = 1000;

export async function seedStagingAssignmentPolicy(client, actorUserId, technicianManagerId) {
  const actorId = Number(actorUserId);
  const managerId = Number(technicianManagerId);
  if (!Number.isInteger(actorId) || actorId <= 0) throw new Error('Assignment policy fixture requires the E2E admin.');
  if (!Number.isInteger(managerId) || managerId <= 0) throw new Error('Assignment policy fixture requires the E2E technician manager.');
  const policy = STAGING_E2E_ASSIGNMENT_POLICY;

  const [{ data: existing, error: policyError }, { data: members, error: memberError }, { data: limits, error: limitError }] = await Promise.all([
    client.from('assignment_area_policies').select('*').eq('policy_key', policy.policy_key).maybeSingle(),
    client.from('assignment_area_managers').select('manager_id,enabled,daily_orders,daily_devices,priority').eq('policy_key', policy.policy_key),
    client.from('assignment_manager_limits').select('daily_orders,daily_devices').eq('manager_id', managerId).maybeSingle(),
  ]);
  failOn(policyError, 'read E2E assignment policy');
  failOn(memberError, 'read E2E assignment policy managers');
  failOn(limitError, 'read E2E manager limits');
  const unchanged = existing
    && Object.entries(policy).every(([key, value]) => existing[key] === value)
    && members?.length === 1 && Number(members[0].manager_id) === managerId && members[0].enabled === true
    && members[0].daily_orders === STAGING_E2E_MANAGER_DAILY_ORDERS
    && members[0].daily_devices === STAGING_E2E_MANAGER_DAILY_DEVICES && members[0].priority === 0
    && limits?.daily_orders === STAGING_E2E_MANAGER_DAILY_ORDERS
    && limits?.daily_devices === STAGING_E2E_MANAGER_DAILY_DEVICES;
  if (unchanged) return { policyKey: policy.policy_key, outcome: 'unchanged' };

  const { data: state, error: stateError } = await client
    .from('assignment_policy_state').select('version').eq('id', 1).single();
  failOn(stateError, 'read assignment policy version');
  const { data: saved, error: saveError } = await client.rpc('save_assignment_area_policy', {
    p_expected_version: Number(state?.version),
    p_actor_user_id: actorId,
    p_reason: 'Isolated Staging E2E area policy for pre-assigned arrival fixtures',
    p_policy: policy,
    p_managers: [{
      manager_id: managerId, enabled: true, priority: 0,
      daily_orders: STAGING_E2E_MANAGER_DAILY_ORDERS, daily_devices: STAGING_E2E_MANAGER_DAILY_DEVICES,
    }],
    p_manager_limits: [{
      manager_id: managerId,
      daily_orders: STAGING_E2E_MANAGER_DAILY_ORDERS, daily_devices: STAGING_E2E_MANAGER_DAILY_DEVICES,
    }],
  });
  failOn(saveError, 'save E2E assignment policy');
  if (saved?.outcome !== 'saved') {
    throw new Error(`E2E assignment policy was not saved: ${saved?.outcome || 'unknown'}`);
  }
  return { policyKey: policy.policy_key, outcome: 'saved' };
}

export async function cleanupStagingCustomerServiceOrders(client, { executeSql } = {}) {
  assertStagingTarget(client?.supabaseUrl);
  const { data: complaints, error: lookupError } = await client
    .from('complaint_cases')
    .select('id')
    .like('reference', `${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`);
  failOn(lookupError, 'find isolated customer service E2E complaints');
  const complaintIds = (complaints || []).map((item) => item.id);
  if (complaintIds.length) {
    // Complaint intake schedules follow-ups with an ON DELETE RESTRICT FK.
    // Remove children of the exact isolated complaint IDs before their parents.
    if (complaintIds.some((id) => !/^[1-9][0-9]*$/.test(String(id)))) {
      throw new Error('Invalid isolated customer service E2E complaint id.');
    }
    // Engagement history deliberately denies service-role DELETE. Use the
    // existing linked-Staging administrative fixture path, never broader grants.
    const idsSql = complaintIds.map((id) => `${quoteSqlLiteral(id)}::bigint`).join(',');
    await executeStagingFixtureCleanupSql(`begin;
      delete from public.customer_follow_ups f using public.complaint_cases c
      where f.complaint_case_id = c.id
        and c.id in (${idsSql})
        and c.reference like ${quoteSqlLiteral(`${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`)};
      delete from public.complaint_cases c
      where c.id in (${idsSql})
        and c.reference like ${quoteSqlLiteral(`${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`)};
      commit;`, 'Exact isolated Staging complaint cleanup', { executeSql });
  }
  const { error: orderError } = await client
    .from('service_orders')
    .delete()
    .like('request_number', `${STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`);
  failOn(orderError, 'clean isolated customer service E2E orders');
}

// The E2E accounts used to live on staging.kumeelalnahab.com, which was retired on
// 2026-11-12 and now belongs to another party with live mail (MX). Recovery mail for
// those addresses could reach that party, so every E2E account moves to
// staging.trkeebpro.app (ours, no MX). Accounts are renamed in place to keep their
// ids, technician profiles, policy memberships and history; leftovers are disabled.
export const STAGING_E2E_EMAIL_DOMAIN = 'staging.trkeebpro.app';
export const RETIRED_STAGING_E2E_EMAIL_DOMAIN = 'staging.kumeelalnahab.com';
const RETIRED_E2E_EMAIL = /^e2e\.[a-z-]+@staging\.kumeelalnahab\.com$/;

export function retiredStagingE2EEmail(email) {
  const match = /^(e2e\.[a-z-]+)@staging\.trkeebpro\.app$/.exec(normalizeEmail(email));
  return match ? `${match[1]}@${RETIRED_STAGING_E2E_EMAIL_DOMAIN}` : null;
}

export async function moveRetiredDomainAccount(client, account) {
  const retiredEmail = retiredStagingE2EEmail(account.email);
  if (!retiredEmail) return { key: account.key, outcome: 'not_applicable' };
  const { data: rows, error: readError } = await client
    .from('users').select('id,email').in('email', [account.email, retiredEmail]);
  failOn(readError, `read ${account.key} retired-domain user`);
  const current = (rows || []).find((row) => normalizeEmail(row.email) === account.email);
  const retired = (rows || []).find((row) => normalizeEmail(row.email) === retiredEmail);
  if (!retired) return { key: account.key, outcome: 'already_moved' };
  if (current) return { key: account.key, outcome: 'both_exist' };

  const retiredAuth = await findAuthIdentity(client, { key: account.key, email: retiredEmail });
  if (retiredAuth) {
    const { error } = await client.auth.admin.updateUserById(retiredAuth.id, {
      email: account.email,
      email_confirm: true,
      ban_duration: 'none',
    });
    failOn(error, `move ${account.key} auth identity off the retired domain`);
  }
  const { error: userError } = await client
    .from('users').update({ email: account.email }).eq('id', retired.id).eq('email', retiredEmail);
  failOn(userError, `move ${account.key} user off the retired domain`);
  return { key: account.key, outcome: 'moved' };
}

// Any E2E account still on the retired domain after the move (an old lifecycle or
// rotation leftover) loses sign-in: application status inactive, Auth identity banned.
export async function disableRetiredDomainAccounts(client) {
  const { data: rows, error } = await client
    .from('users').select('id,email,auth_user_id').like('email', `e2e.%@${RETIRED_STAGING_E2E_EMAIL_DOMAIN}`);
  failOn(error, 'find retired-domain E2E users');
  const disabled = [];
  for (const row of rows || []) {
    const email = normalizeEmail(row.email);
    if (!RETIRED_E2E_EMAIL.test(email)) continue;
    if (row.auth_user_id) {
      const { error: banError } = await client.auth.admin.updateUserById(row.auth_user_id, { ban_duration: '876000h' });
      failOn(banError, 'ban retired-domain E2E auth identity');
    }
    const { error: statusError } = await client
      .from('users').update({ status: 'inactive' }).eq('id', row.id).eq('email', row.email);
    failOn(statusError, 'disable retired-domain E2E user');
    disabled.push(email);
  }
  // Auth identities with no application row (for example a reset rolling-migration
  // identity) are banned too, so none of them can complete a recovery flow.
  const { data: listed, error: listError } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
  failOn(listError, 'list retired-domain E2E auth identities');
  const handled = new Set((rows || []).map((row) => String(row.auth_user_id || '')));
  for (const identity of listed?.users || []) {
    const email = normalizeEmail(identity.email);
    if (!RETIRED_E2E_EMAIL.test(email) || handled.has(String(identity.id))) continue;
    const { error: banError } = await client.auth.admin.updateUserById(identity.id, { ban_duration: '876000h' });
    failOn(banError, 'ban orphan retired-domain E2E auth identity');
    disabled.push(email);
  }
  return disabled;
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
    ['supabase', 'db', 'query', `--remote=${STAGING_SUPABASE_REF}`, '--yes', '--output-format', 'json', sql],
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

export async function executeStagingFixtureCleanupSql(sql, operation, { executeSql } = {}) {
  if (typeof executeSql === 'function') {
    await executeSql(sql, operation);
    return;
  }
  runLinkedStagingSql(sql, operation);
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

async function deleteVerifiedStagingProjectGraph(client, project, { executeSql } = {}) {
  assertStagingTarget(client?.supabaseUrl);
  assertStagingSchoolImportProjectCode(project?.project_code);
  const projectId = Number(project?.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Audit cleanup requires a valid isolated project id.');
  }

  const { data: auditRows, error: auditError } = await exactProjectAuditQuery(client, project);
  failOn(auditError, `list exact audit rows for isolated school-import project ${projectId}`);
  const expectedCount = Array.isArray(auditRows) ? auditRows.length : 0;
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

    -- Remove every restrictive project child before its parent.  Fixtures now
    -- exercise configuration snapshots, execution and engagement, so deleting
    -- sites first can otherwise fail with a foreign-key violation and leave a
    -- stale project that causes the next authenticated test to fail.
    delete from public.customer_interactions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.customer_follow_ups where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.customer_feedback where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_coordination where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_evidence where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_equipment_executions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_events where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_executions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_team_members where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_teams where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_change_requests where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_site_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_versions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_customer_access where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_uploader_access where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_command_receipts where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_plan_items where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_plan_versions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_planning_profiles where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_equipment_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_import_issues
    where import_id in (select id from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint);
    delete from public.project_site_import_rows
    where import_id in (select id from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint);
    delete from public.project_sites where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_equipment_types where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_cities where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_workspace_creation_receipts where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
      and project_code = ${quoteSqlLiteral(projectCode)};
    if not found then
      raise exception using errcode = '40001', message = 'E2E_PROJECT_DELETE_CHANGED';
    end if;
  end
  $e2e_cleanup$;
  commit;`;
  await executeStagingFixtureCleanupSql(sql, 'Atomic Staging project cleanup', { executeSql });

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
  options = {},
) {
  const deleteProjectGraph = options.deleteProjectGraph || ((cleanupClient, project) => (
    deleteVerifiedStagingProjectGraph(cleanupClient, project, { executeSql: options.executeSql })
  ));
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

async function deleteVerifiedStagingCommandCenterProjectGraph(client, project, { executeSql } = {}) {
  assertStagingTarget(client?.supabaseUrl);
  assertStagingCommandCenterProjectCode(project?.project_code);
  const projectId = Number(project?.id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Command-center cleanup requires a valid isolated project id.');
  }

  const { data: auditRows, error: auditError } = await exactCommandCenterAuditQuery(client, project);
  failOn(auditError, `list exact audit rows for isolated command-center project ${projectId}`);
  const expectedCount = Array.isArray(auditRows) ? auditRows.length : 0;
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

    -- Keep this ordering in lockstep with school-import cleanup above: every
    -- project child must be removed before a restrictive parent relation.
    delete from public.customer_interactions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.customer_follow_ups where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.customer_feedback where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_coordination where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_evidence where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_equipment_executions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_events where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_executions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_team_members where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_execution_teams where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_change_requests where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_site_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_configuration_versions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_customer_access where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_uploader_access where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_command_receipts where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_plan_items where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_plan_versions where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_planning_profiles where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_equipment_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_import_issues
    where import_id in (select id from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint);
    delete from public.project_site_import_rows
    where import_id in (select id from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint);
    delete from public.project_sites where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_site_imports where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_equipment_types where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_targets where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_area_cities where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_areas where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.project_workspace_creation_receipts where project_id = ${quoteSqlLiteral(targetId)}::bigint;
    delete from public.projects
    where id = ${quoteSqlLiteral(targetId)}::bigint
      and project_code = ${quoteSqlLiteral(projectCode)};
    if not found then
      raise exception using errcode = '40001', message = 'E2E_COMMAND_PROJECT_DELETE_CHANGED';
    end if;
  end
  $e2e_cleanup$;
  commit;`;
  await executeStagingFixtureCleanupSql(sql, 'Atomic Staging command-center cleanup', { executeSql });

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
  options = {},
) {
  const deleteProjectGraph = options.deleteProjectGraph || ((cleanupClient, project) => (
    deleteVerifiedStagingCommandCenterProjectGraph(cleanupClient, project, { executeSql: options.executeSql })
  ));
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

export async function seedStagingSchoolImportProject(
  client,
  createdByUserId,
  { cleanup = cleanupStagingSchoolImportProjects, areaCitySeeder = seedFixtureAreaCities } = {},
) {
  await cleanup(client);
  const { data, error } = await client.rpc(
    'create_project_workspace',
    await buildStagingProjectWorkspaceSeedCommand({
      project: stagingSchoolImportProject.project,
      areas: stagingSchoolImportProject.areas,
      createdByUserId,
    }),
  );
  failOn(error, 'create isolated school-import E2E project');
  const projectId = Number(data?.project_id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Project workspace RPC did not return the isolated school-import project id.');
  }
  await areaCitySeeder(client, {
    id: projectId,
    project_code: STAGING_PROJECT_CODE,
    scope_type: stagingSchoolImportProject.project.scopeType,
    country_code: stagingSchoolImportProject.project.countryCode,
    scope_region_code: stagingSchoolImportProject.project.scopeRegionCode,
    geography_version: 1,
  }, { id: createdByUserId });
  return {
    projectId,
    projectCode: STAGING_PROJECT_CODE,
    areaCode: stagingSchoolImportProject.areas[0].code,
    ...stagingSchoolImportRegistryTotals,
  };
}

function stagingSchoolImportProjectSummary() {
  return {
    projectCode: STAGING_PROJECT_CODE,
    areaCode: stagingSchoolImportProject.areas[0].code,
    ...stagingSchoolImportRegistryTotals,
  };
}

export async function seedStagingCommandCenterProject(
  client,
  createdByUserId,
  { cleanup = cleanupStagingCommandCenterProjects, areaCitySeeder = seedFixtureAreaCities } = {},
) {
  await cleanup(client);
  const { data, error } = await client.rpc(
    'create_project_workspace',
    await buildStagingProjectWorkspaceSeedCommand({
      project: stagingCommandCenterProject.project,
      areas: stagingCommandCenterProject.areas,
      createdByUserId,
    }),
  );
  failOn(error, 'create isolated command-center E2E project');
  const projectId = Number(data?.project_id);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new Error('Project workspace RPC did not return the isolated command-center project id.');
  }
  await areaCitySeeder(client, {
    id: projectId,
    project_code: STAGING_COMMAND_CENTER_PROJECT_CODE,
    scope_type: stagingCommandCenterProject.project.scopeType,
    country_code: stagingCommandCenterProject.project.countryCode,
    scope_region_code: stagingCommandCenterProject.project.scopeRegionCode,
    geography_version: 1,
  }, { id: createdByUserId });
  return { projectId, ...stagingCommandCenterProjectSummary() };
}

function stagingCommandCenterProjectSummary() {
  return {
    projectCode: STAGING_COMMAND_CENTER_PROJECT_CODE,
    areaCodes: stagingCommandCenterProject.areas.map((area) => area.code),
    ...stagingCommandCenterRegistryTotals,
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

function stagingGeographyFixtureSummary() {
  return {
    nationalProjectCode: STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE,
    easternProjectCode: STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE,
    easternAreaCode: STAGING_EASTERN_AREA_CODE,
    easternCityCodes: [...STAGING_EASTERN_CITY_CODES],
    canceledWesternAreaCodes: [...STAGING_WESTERN_CANCELED_AREA_CODES],
    registrySummary: {
      uniqueSchoolCount: 2,
      windowSchoolCount: 1,
      windowDeviceCount: 2,
      splitSchoolCount: 2,
      splitDeviceCount: 4,
    },
  };
}

async function exactFixtureProject(client, projectCode) {
  assertStagingGeographyProjectCode(projectCode);
  const { data, error } = await client
    .from('projects')
    .select('id,project_code,scope_type,country_code,scope_region_code,geography_version,configuration_catalog_version,source_revision')
    .eq('project_code', projectCode);
  failOn(error, `read exact geography fixture ${projectCode}`);
  if (!data?.length) return null;
  if (data.length !== 1) throw new Error(`Exact geography fixture ${projectCode} is ambiguous.`);
  return data[0];
}

async function createGeographyWorkspace(client, admin, project, areas) {
  const payload = await buildStagingGeographyWorkspaceSeedCommand({ project, areas, admin });
  const { data, error } = await client.rpc('create_project_workspace', payload);
  failOn(error, `create exact geography fixture ${payload.p_project.projectCode}`);
  const projectId = Number(data?.project_id || data?.projectId);
  if (!Number.isInteger(projectId) || projectId <= 0) throw new Error(`Geography workspace RPC did not return ${payload.p_project.projectCode}.`);
  return { id: projectId, project_code: payload.p_project.projectCode, ...payload.p_project, geography_version: 1, configuration_catalog_version: 1, source_revision: 0 };
}

async function saveFixtureGeography(client, admin, fixture, areaCities) {
  const projectId = Number(fixture.id);
  const scope = {
    scopeType: fixture.scope_type || fixture.scopeType,
    countryCode: fixture.country_code || fixture.countryCode,
    ...(fixture.scope_region_code || fixture.scopeRegionCode ? { scopeRegionCode: fixture.scope_region_code || fixture.scopeRegionCode } : {}),
  };
  const command = { projectId, expectedVersion: Number(fixture.geography_version || 1), scope, areas: areaCities };
  const { error } = await client.rpc('save_project_geography', {
    p_project_id: projectId,
    p_expected_version: command.expectedVersion,
    p_scope: scope,
    p_areas: areaCities,
    p_actor_user_id: Number(admin.id),
    p_actor_role: 'admin',
    p_actor: fixtureActor(admin),
    p_idempotency_key: `staging-e2e-geography-save:${sha256(command).slice(0, 32)}:${fixture.project_code || fixture.projectCode}`,
    p_command_fingerprint: sha256(command),
  });
  failOn(error, `save audited geography for ${fixture.project_code || fixture.projectCode}`);
}

async function seedFixtureAreaCities(client, fixture, admin) {
  const projectCode = String(fixture.project_code || fixture.projectCode || '').trim();
  const expectedAreas = stagingFixtureAreaCities[projectCode];
  if (!expectedAreas) throw new Error(`Fixture geography is not allowlisted for ${projectCode}.`);
  const projectId = Number(fixture.id);
  if (!Number.isInteger(projectId) || projectId <= 0) throw new Error(`Fixture geography requires a valid project id for ${projectCode}.`);
  const { data: areas, error } = await client
    .from('project_areas')
    .select('id,code,region_code')
    .eq('project_id', projectId)
    .order('sort_order');
  failOn(error, `read fixture areas for ${projectCode}`);
  const byCode = new Map();
  for (const area of areas || []) {
    const code = String(area.code || '').trim();
    if (byCode.has(code)) throw new Error(`Fixture area identities are invalid for ${projectCode}.`);
    byCode.set(code, area);
  }
  if (byCode.size !== expectedAreas.length) throw new Error(`Fixture area identities are invalid for ${projectCode}.`);
  const areaCities = expectedAreas.map((expected) => {
    const area = byCode.get(expected.code);
    if (!area || String(area.region_code || '').trim().toLowerCase() !== expected.regionCode) {
      throw new Error(`Fixture area identities are invalid for ${projectCode}.`);
    }
    const projectAreaId = Number(area.id);
    if (!Number.isInteger(projectAreaId) || projectAreaId <= 0) {
      throw new Error(`Fixture area identities are invalid for ${projectCode}.`);
    }
    return { projectAreaId, regionCode: expected.regionCode, cityCodes: [...expected.cityCodes] };
  });
  const expectedRows = areaCities.flatMap((area) => area.cityCodes.map((cityCode) => ({
    project_area_id: area.projectAreaId,
    city_code: cityCode,
    status: 'active',
  })));
  const readCities = async () => {
    const { data, error: citiesError } = await client
      .from('project_area_cities')
      .select('project_area_id,city_code,status')
      .eq('project_id', projectId);
    failOn(citiesError, `read fixture city ownership for ${projectCode}`);
    return data || [];
  };
  if (JSON.stringify(sortedGeographyEntries(expectedRows)) === JSON.stringify(sortedGeographyEntries(await readCities()))) return;
  await saveFixtureGeography(client, admin, fixture, areaCities);
  if (JSON.stringify(sortedGeographyEntries(expectedRows)) !== JSON.stringify(sortedGeographyEntries(await readCities()))) {
    throw new Error(`Fixture city ownership did not converge for ${projectCode}.`);
  }
}

function sortedGeographyEntries(rows) {
  return (rows || [])
    .filter((row) => String(row.status || '').toLowerCase() === 'active')
    .map((row) => `${Number(row.project_area_id)}:${String(row.city_code || '').trim().toLowerCase()}`)
    .sort();
}

function geographyMatches(fixture, expectedEntries) {
  const scopeType = String(fixture.scope_type || fixture.scopeType || '').trim().toLowerCase();
  const countryCode = String(fixture.country_code || fixture.countryCode || '').trim().toUpperCase();
  const regionCode = String(fixture.scope_region_code || fixture.scopeRegionCode || '').trim().toLowerCase();
  return scopeType === expectedEntries.scopeType
    && countryCode === 'SA'
    && regionCode === (expectedEntries.scopeRegionCode || '')
    && JSON.stringify(sortedGeographyEntries(expectedEntries.rows)) === JSON.stringify(sortedGeographyEntries(expectedEntries.projectCities));
}

function zeroTargets() {
  return [
    { equipmentTypeCode: 'window', equipmentTypeName: 'Window AC', unitCount: 0, siteAllocationCount: 0 },
    { equipmentTypeCode: 'split', equipmentTypeName: 'Split AC', unitCount: 0, siteAllocationCount: 0 },
  ];
}

function assertEasternFixtureCatalog(areas, equipmentTypes = []) {
  const rows = Array.isArray(areas) ? areas : [];
  const expectedAreaCodes = new Set([STAGING_EASTERN_AREA_CODE, ...STAGING_WESTERN_CANCELED_AREA_CODES]);
  if (rows.length !== expectedAreaCodes.size || rows.some((area) => !expectedAreaCodes.has(String(area.code)))) {
    throw new Error('Eastern geography fixture has catalog rows outside its exact isolated scope.');
  }
  const easternRows = rows.filter((area) => String(area.code) === STAGING_EASTERN_AREA_CODE);
  if (easternRows.length !== 1 || String(easternRows[0].status).toLowerCase() !== 'active') {
    throw new Error('Eastern geography fixture requires exactly one active EST area.');
  }
  const westernRows = rows.filter((area) => STAGING_WESTERN_CANCELED_AREA_CODES.includes(String(area.code)));
  if (
    westernRows.length !== STAGING_WESTERN_CANCELED_AREA_CODES.length
    || new Set(westernRows.map((area) => String(area.code))).size !== STAGING_WESTERN_CANCELED_AREA_CODES.length
    || westernRows.some((area) => String(area.status).toLowerCase() !== 'canceled')
  ) {
    throw new Error('Eastern geography fixture requires the exact nine canceled Western area records.');
  }
  if (rows.some((area) => String(area.code) !== STAGING_EASTERN_AREA_CODE && String(area.status).toLowerCase() === 'active')) {
    throw new Error('Eastern geography fixture cannot expose a non-Eastern active area.');
  }
  const activeEquipmentCodes = (equipmentTypes || [])
    .filter((equipment) => String(equipment.status).toLowerCase() === 'active')
    .map((equipment) => String(equipment.code).trim().toLowerCase())
    .sort();
  if (JSON.stringify(activeEquipmentCodes) !== JSON.stringify(['split', 'window'])) {
    throw new Error('Eastern geography fixture must expose only its window and split equipment types.');
  }
}

function expectedEasternRegistryTargets() {
  return new Map([
    ['E2E-EAST-DMM-1:window', 2], ['E2E-EAST-DMM-1:split', 1],
    ['E2E-EAST-DMM-2:window', 0], ['E2E-EAST-DMM-2:split', 3],
  ]);
}

export function assertEasternFixtureRegistryState({ fixture, easternAreaId, dammamCityId, imports, sites, expectedImportHash }) {
  const committed = (imports || []).filter((entry) => entry.status === 'committed');
  if (
    committed.length !== 1
    || committed[0].content_sha256 !== expectedImportHash
    || Number(committed[0].unique_school_count) !== 2
    || Number(committed[0].window_unit_count) !== 2
    || Number(committed[0].split_unit_count) !== 4
  ) {
    throw new Error('Eastern geography fixture requires its exact committed registry baseline.');
  }
  const expectedSites = new Map([
    ['E2E-EAST-DMM-1', { name: 'E2E Eastern School One', office: 'شرق الدمام' }],
    ['E2E-EAST-DMM-2', { name: 'E2E Eastern School Two', office: 'غرب الدمام' }],
  ]);
  if ((sites || []).length !== expectedSites.size) throw new Error('Eastern geography fixture registry has unexpected site rows.');
  const expectedTargets = expectedEasternRegistryTargets();
  for (const site of sites || []) {
    const code = String(site.site_code || '');
    if (
      !expectedSites.has(code)
      || Number(site.project_area_id) !== Number(easternAreaId)
      || Number(site.project_area_city_id) !== Number(dammamCityId)
      || site.site_type !== 'school'
      || site.name !== expectedSites.get(code).name
      || site.education_office !== expectedSites.get(code).office
      || site.status !== 'active'
      || site.source_presence_status !== 'present'
      || Number(site.source_revision) !== Number(fixture.source_revision)
      || site.last_seen_import_id !== committed[0].id
    ) throw new Error('Eastern geography fixture registry rows are not the exact committed baseline.');
    for (const target of site.project_site_equipment_targets || []) {
      const key = `${code}:${String(target.equipment_type_code || '').toLowerCase()}`;
      if (!expectedTargets.has(key) || Number(target.baseline_unit_count) !== expectedTargets.get(key) || target.source_presence_status !== 'present' || target.source_import_id !== committed[0].id) {
        throw new Error('Eastern geography fixture registry equipment baseline is invalid.');
      }
      expectedTargets.delete(key);
    }
  }
  if (expectedTargets.size) throw new Error('Eastern geography fixture registry equipment baseline is incomplete.');
}

export function assertEasternFixtureConfigurationState({ configuration, areas, targets, siteTargets, equipmentById, siteById, easternAreaId, sourceRevision, committedImportId, expectedStatus = 'published' }) {
  const minimumVersion = expectedStatus === 'published' ? 3 : expectedStatus === 'proposed' ? 2 : 1;
  if (
    !configuration
    || configuration.status !== expectedStatus
    || Number(configuration.version_number) !== 1
    || !Number.isInteger(Number(configuration.version)) || Number(configuration.version) < minimumVersion
    || Number(configuration.source_revision) !== Number(sourceRevision)
  ) throw new Error(`Eastern geography fixture configuration version is not the expected ${expectedStatus} baseline.`);
  if ((areas || []).length !== 1 || Number(areas[0].project_area_id) !== Number(easternAreaId) || areas[0].code !== STAGING_EASTERN_AREA_CODE || areas[0].status !== 'active' || Number(areas[0].team_count) !== 1 || Number(areas[0].daily_capacity) !== 4) {
    throw new Error('Eastern geography fixture configuration must contain only its active EST area.');
  }
  const expectedTotals = new Map([['window', '2:1'], ['split', '4:2']]);
  if ((targets || []).length !== expectedTotals.size) throw new Error('Eastern geography fixture configuration target count is invalid.');
  for (const target of targets || []) {
    const code = String(equipmentById.get(Number(target.equipment_type_id)) || '').toLowerCase();
    if (expectedTotals.get(code) !== `${Number(target.target_unit_count)}:${Number(target.target_school_count)}`) throw new Error('Eastern geography fixture configuration totals are not registry-derived.');
    expectedTotals.delete(code);
  }
  if (expectedTotals.size) throw new Error('Eastern geography fixture configuration target types are incomplete.');
  const expectedTargets = expectedEasternRegistryTargets();
  if ((siteTargets || []).length !== expectedTargets.size) throw new Error('Eastern geography fixture configuration site targets are incomplete.');
  for (const target of siteTargets || []) {
    const siteCode = siteById.get(Number(target.project_site_id));
    const equipmentCode = String(equipmentById.get(Number(target.equipment_type_id)) || '').toLowerCase();
    const key = `${siteCode}:${equipmentCode}`;
    if (!expectedTargets.has(key) || Number(target.baseline_unit_count) !== expectedTargets.get(key) || Number(target.source_revision) !== Number(sourceRevision) || target.source_presence_status !== 'present' || target.source_import_id !== committedImportId) {
      throw new Error('Eastern geography fixture configuration site baseline is invalid.');
    }
    expectedTargets.delete(key);
  }
  if (expectedTargets.size) throw new Error('Eastern geography fixture configuration site baseline is incomplete.');
}

export function assertEasternFixtureReadOnlyExecutionState({ customerAccess, team, members, executions, events, evidence, equipmentExecutions, easternAreaId, siteId, customerId, managerId, technicianId }) {
  if (!customerAccess || customerAccess.status !== 'active' || customerAccess.can_view_evidence !== false) throw new Error('Eastern fixture customer access is not exact.');
  if (!team || team.team_code !== 'E2E-EAST-TEAM' || team.status !== 'active' || Number(team.project_area_id) !== Number(easternAreaId)) throw new Error('Eastern fixture execution team is not exact.');
  const expectedMembers = new Map([[Number(managerId), 'lead'], [Number(technicianId), 'member']]);
  if ((members || []).length !== expectedMembers.size) throw new Error('Eastern fixture execution membership is incomplete.');
  for (const member of members || []) {
    if (member.status !== 'active' || expectedMembers.get(Number(member.user_id)) !== member.member_role) throw new Error('Eastern fixture execution membership is invalid.');
    expectedMembers.delete(Number(member.user_id));
  }
  if (expectedMembers.size) throw new Error('Eastern fixture execution membership is incomplete.');
  if ((executions || []).length !== 1) throw new Error('Eastern fixture execution state is ambiguous.');
  const execution = executions[0];
  if (Number(execution.project_site_id) !== Number(siteId) || Number(execution.project_area_id) !== Number(easternAreaId) || Number(execution.team_id) !== Number(team.id) || Number(execution.assigned_user_id) !== Number(technicianId) || execution.stage !== 'assigned') throw new Error('Eastern fixture execution state is invalid.');
  if ((events || []).length || (evidence || []).length || (equipmentExecutions || []).length) throw new Error('Eastern fixture has stale execution evidence or facts and cannot be safely reset.');
}

async function readEasternFixtureConfigurationState(client, fixture, registry) {
  const projectId = Number(fixture.id);
  const { data: configurations, error: configurationError } = await client.from('project_configuration_versions').select('id,version_number,version,status,source_revision').eq('project_id', projectId).order('version_number');
  failOn(configurationError, 'read Eastern fixture configuration versions');
  if ((configurations || []).length !== 1) return { configurations: configurations || [] };
  const configuration = configurations[0];
  const [{ data: areas, error: areasError }, { data: targets, error: targetsError }, { data: siteTargets, error: siteTargetsError }, { data: equipment, error: equipmentError }] = await Promise.all([
    client.from('project_configuration_areas').select('project_area_id,code,status,team_count,daily_capacity').eq('configuration_version_id', Number(configuration.id)),
    client.from('project_configuration_targets').select('equipment_type_id,target_unit_count,target_school_count').eq('configuration_version_id', Number(configuration.id)),
    client.from('project_configuration_site_targets').select('project_site_id,equipment_type_id,baseline_unit_count,source_revision,source_import_id,source_presence_status').eq('configuration_version_id', Number(configuration.id)),
    client.from('project_equipment_types').select('id,code').eq('project_id', projectId),
  ]);
  failOn(areasError, 'read Eastern fixture configuration areas');
  failOn(targetsError, 'read Eastern fixture configuration targets');
  failOn(siteTargetsError, 'read Eastern fixture configuration site targets');
  failOn(equipmentError, 'read Eastern fixture configuration equipment');
  return { configuration, configurations, areas: areas || [], targets: targets || [], siteTargets: siteTargets || [], equipmentById: new Map((equipment || []).map((row) => [Number(row.id), row.code])), siteById: new Map((registry.sites || []).map((row) => [Number(row.id), row.site_code])), committedImportId: (registry.imports || []).find((entry) => entry.status === 'committed')?.id };
}

async function seedStagingNationalGeographyFixture(client, admin, reference) {
  let fixture = await exactFixtureProject(client, STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE);
  if (!fixture) {
    const regions = (reference.regions || []).filter((region) => region?.code);
    if (!regions.length) throw new Error('Canonical active regions are required for the national geography fixture.');
    fixture = await createGeographyWorkspace(client, admin, {
      projectCode: STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE,
      name: '[E2E] National Geography Boundary', description: 'Deterministic isolated national geography fixture.',
      status: 'planned', transportMethodology: 'E2E geography only', installationStartDate: '', targetCompletionDate: '',
      scopeType: 'national', countryCode: 'SA',
    }, regions.map((region, index) => ({
      code: `E2E-NAT-${String(region.code).toUpperCase()}`, name: `[E2E] ${region.name_en || region.code}`,
      status: 'planned', regionCode: region.code, allocatedTeamCount: 0, parallelGroupCode: '', sortOrder: index + 1, targets: zeroTargets(),
    })));
  }
  const { data: areas, error } = await client.from('project_areas').select('id,code,region_code').eq('project_id', Number(fixture.id)).order('sort_order');
  failOn(error, 'read national fixture areas');
  const canonicalRegionCodes = (reference.regions || []).map((region) => String(region.code).trim().toLowerCase()).filter(Boolean).sort();
  const fixtureRegionCodes = (areas || []).map((area) => String(area.region_code || '').trim().toLowerCase()).filter(Boolean).sort();
  if (JSON.stringify(fixtureRegionCodes) !== JSON.stringify(canonicalRegionCodes)) {
    throw new Error('National geography fixture must contain exactly one area for every active canonical region.');
  }
  const citiesByRegion = new Map();
  for (const city of (reference.cities || [])) {
    const regionCode = String(city.region_code || '').trim().toLowerCase();
    if (!regionCode) continue;
    if (!citiesByRegion.has(regionCode)) citiesByRegion.set(regionCode, []);
    citiesByRegion.get(regionCode).push(String(city.code || '').trim().toLowerCase());
  }
  const areaCities = (areas || []).map((area) => ({
    projectAreaId: Number(area.id), regionCode: String(area.region_code || '').trim().toLowerCase(), cityCodes: citiesByRegion.get(String(area.region_code || '').trim().toLowerCase()) || [],
  }));
  const { data: projectCities, error: projectCitiesError } = await client.from('project_area_cities').select('project_area_id,city_code,status').eq('project_id', Number(fixture.id));
  failOn(projectCitiesError, 'read national fixture city ownership');
  const expectedEntries = {
    scopeType: 'national', scopeRegionCode: '', rows: areaCities.flatMap((area) => area.cityCodes.map((cityCode) => ({ project_area_id: area.projectAreaId, city_code: cityCode, status: 'active' }))), projectCities,
  };
  if (!geographyMatches(fixture, expectedEntries)) {
    await saveFixtureGeography(client, admin, fixture, areaCities);
    const [refreshedFixture, refreshedCities] = await Promise.all([
      exactFixtureProject(client, STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE),
      client.from('project_area_cities').select('project_area_id,city_code,status').eq('project_id', Number(fixture.id)),
    ]);
    failOn(refreshedCities.error, 'read refreshed national fixture city ownership');
    if (!refreshedFixture || !geographyMatches(refreshedFixture, { ...expectedEntries, projectCities: refreshedCities.data })) {
      throw new Error('National geography fixture did not converge to the canonical geography state.');
    }
  }
  return { projectId: Number(fixture.id), projectCode: STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE };
}

export function buildEasternFixtureCatalogAreas(areas) {
  const existingCodes = new Set((areas || []).map((area) => String(area.code)));
  const canceledCodes = new Set(STAGING_WESTERN_CANCELED_AREA_CODES);
  const catalogAreas = (areas || []).map((area) => ({
    projectAreaId: Number(area.id),
    code: area.code,
    name: area.name,
    status: canceledCodes.has(String(area.code)) ? 'canceled' : (area.code === STAGING_EASTERN_AREA_CODE ? 'active' : area.status),
    startDate: area.planned_start_date || null,
    targetCompletionDate: area.target_completion_date || null,
    teamCount: Number(area.allocated_team_count || 0),
    parallelGroupCode: area.parallel_group_code || '',
    sortOrder: Number(area.sort_order || 0),
  }));
  for (const [index, code] of STAGING_WESTERN_CANCELED_AREA_CODES.entries()) {
    if (!existingCodes.has(code)) {
      catalogAreas.push({ projectAreaId: null, code, name: `[E2E] Historical ${code}`, status: 'canceled', startDate: null, targetCompletionDate: null, teamCount: 0, parallelGroupCode: '', sortOrder: index + 2 });
    }
  }
  return catalogAreas;
}

function nullableSeedDate(value) {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

export async function buildStagingGeographyWorkspaceSeedCommand({ project, areas, admin } = {}) {
  const payload = await buildStagingProjectWorkspaceSeedCommand({
    project,
    areas,
    createdByUserId: Number(admin?.id),
  });
  return {
    ...payload,
    p_actor: fixtureActor(admin),
    p_idempotency_key: `staging-e2e-geography-create:${payload.p_project.projectCode}`,
  };
}

export function buildEasternFixtureConfigurationDraftCommand({
  projectId,
  existing,
  sourceRevision,
  easternArea,
  equipment,
  sites,
  admin,
} = {}) {
  const normalizedProjectId = Number(projectId);
  const normalizedAreaId = Number(easternArea?.id);
  const code = String(easternArea?.code || '').trim();
  const name = String(easternArea?.name || '').trim();
  if (!Number.isInteger(normalizedProjectId) || normalizedProjectId <= 0
    || !Number.isInteger(normalizedAreaId) || normalizedAreaId <= 0
    || !code || !name) {
    throw new Error('Eastern fixture configuration requires an owned area identity.');
  }
  const command = {
    projectId: normalizedProjectId,
    configurationVersionId: existing?.id || null,
    expectedVersion: Number(existing?.version || 0),
    sourceRevision: Number(sourceRevision),
    areaId: normalizedAreaId,
  };
  const targets = (equipment || []).map((type) => ({
    projectAreaId: normalizedAreaId,
    equipmentTypeId: Number(type.id),
    targetUnitCount: 0,
    targetSchoolCount: 0,
    unitsPerTeamDay: 4,
    riskBufferPercent: 0,
    scheduleConstraints: {},
  }));
  const siteTargets = (sites || []).flatMap((site) => (equipment || []).map((type) => ({
    projectAreaId: Number(site.project_area_id),
    projectSiteId: Number(site.id),
    equipmentTypeId: Number(type.id),
    baselineUnitCount: 0,
    sourceRevision: Number(site.source_revision),
    sourceImportId: site.last_seen_import_id,
    sourcePresenceStatus: 'present',
  })));
  return {
    p_project_id: normalizedProjectId,
    p_configuration_version_id: command.configurationVersionId,
    p_expected_version: command.expectedVersion,
    p_expected_source_revision: command.sourceRevision,
    p_reason: 'Deterministic Eastern E2E registry baseline.',
    p_impact_summary: 'Server-derived registry totals only.',
    p_areas: [{
      projectAreaId: normalizedAreaId,
      code,
      name,
      status: 'active',
      teamCount: 1,
      dailyCapacity: 4,
      startDate: nullableSeedDate(easternArea?.planned_start_date ?? easternArea?.plannedStartDate),
      targetCompletionDate: nullableSeedDate(easternArea?.target_completion_date ?? easternArea?.targetCompletionDate),
      parallelGroupCode: 'E2E-EAST',
      sortOrder: 1,
    }],
    p_targets: targets,
    p_site_targets: siteTargets,
    p_actor_user_id: Number(admin?.id),
    p_actor_role: 'admin',
    p_actor: fixtureActor(admin),
    p_idempotency_key: `staging-e2e-geography-eastern-derived-config:${sha256(command).slice(0, 32)}`,
  };
}

async function seedStagingEasternGeographyFixture(client, admin, accounts) {
  let fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
  if (!fixture) {
    fixture = await createGeographyWorkspace(client, admin, {
      projectCode: STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE,
      name: '[E2E] Eastern Registry and Delivery', description: 'Deterministic isolated Eastern geography fixture.',
      status: 'planned', transportMethodology: 'E2E geography only', installationStartDate: '', targetCompletionDate: '',
      scopeType: 'regional', countryCode: 'SA', scopeRegionCode: 'eastern',
    }, [{ code: STAGING_EASTERN_AREA_CODE, name: '[E2E] Eastern', status: 'active', regionCode: 'eastern', allocatedTeamCount: 1, parallelGroupCode: 'E2E-EAST', sortOrder: 1, targets: zeroTargets() }]);
  }
  let { data: areas, error: areasError } = await client.from('project_areas').select('id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order').eq('project_id', Number(fixture.id)).order('sort_order');
  failOn(areasError, 'read Eastern fixture catalog');
  let { data: equipmentTypes, error: equipmentError } = await client.from('project_equipment_types').select('id,code,name_ar,name_en,unit_name,status,sort_order').eq('project_id', Number(fixture.id)).order('sort_order');
  failOn(equipmentError, 'read Eastern fixture equipment catalog');
  const existingCodes = new Set((areas || []).map((area) => String(area.code)));
  const canceledCodes = new Set(STAGING_WESTERN_CANCELED_AREA_CODES);
  const catalogEquipment = (equipmentTypes || []).map((equipment) => ({ equipmentTypeId: Number(equipment.id), code: equipment.code, nameAr: equipment.name_ar, nameEn: equipment.name_en, unitName: equipment.unit_name, status: equipment.status, sortOrder: Number(equipment.sort_order || 0) }));
  const equipmentCodes = new Set(catalogEquipment.map((equipment) => String(equipment.code).trim().toLowerCase()));
  const expectedEquipmentCodes = new Set(['window', 'split']);
  const defaultEquipment = [
    { code: 'window', nameAr: 'مكيف شباك', nameEn: 'Window AC', unitName: 'unit', sortOrder: 1 },
    { code: 'split', nameAr: 'مكيف سبليت', nameEn: 'Split AC', unitName: 'unit', sortOrder: 2 },
  ];
  for (const equipment of defaultEquipment) {
    if (!equipmentCodes.has(equipment.code)) catalogEquipment.push({ equipmentTypeId: null, ...equipment, status: 'active' });
  }
  for (const equipment of catalogEquipment) {
    equipment.status = expectedEquipmentCodes.has(String(equipment.code).trim().toLowerCase()) ? 'active' : 'inactive';
  }
  const catalogNeedsRepair = !STAGING_WESTERN_CANCELED_AREA_CODES.every((code) => existingCodes.has(code))
    || (areas || []).some((area) => canceledCodes.has(String(area.code)) && String(area.status).toLowerCase() !== 'canceled')
    || !(areas || []).some((area) => area.code === STAGING_EASTERN_AREA_CODE && String(area.status).toLowerCase() === 'active')
    || defaultEquipment.some((equipment) => !equipmentCodes.has(equipment.code))
    || (equipmentTypes || []).some((equipment) => String(equipment.status).toLowerCase() !== (expectedEquipmentCodes.has(String(equipment.code).trim().toLowerCase()) ? 'active' : 'inactive'));
  if (catalogNeedsRepair) {
    const catalogAreas = buildEasternFixtureCatalogAreas(areas);
    const command = { projectId: Number(fixture.id), expectedCatalogVersion: Number(fixture.configuration_catalog_version || 1), areas: catalogAreas, equipmentTypes: catalogEquipment };
    const { error } = await client.rpc('save_project_configuration_catalog', {
      p_project_id: command.projectId, p_expected_catalog_version: command.expectedCatalogVersion, p_areas: catalogAreas, p_equipment_types: catalogEquipment,
      p_actor_user_id: Number(admin.id), p_actor_role: 'admin', p_actor: fixtureActor(admin), p_idempotency_key: `staging-e2e-geography-eastern-catalog:${sha256(command).slice(0, 32)}`, p_command_fingerprint: sha256(command),
    });
    failOn(error, 'save audited Eastern canceled-area catalog');
    fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
    ({ data: areas, error: areasError } = await client.from('project_areas').select('id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order').eq('project_id', Number(fixture.id)).order('sort_order'));
    failOn(areasError, 'read refreshed Eastern fixture catalog');
    ({ data: equipmentTypes, error: equipmentError } = await client.from('project_equipment_types').select('id,code,name_ar,name_en,unit_name,status,sort_order').eq('project_id', Number(fixture.id)).order('sort_order'));
    failOn(equipmentError, 'read refreshed Eastern fixture equipment catalog');
  }
  assertEasternFixtureCatalog(areas, equipmentTypes);
  const easternArea = (areas || []).find((area) => area.code === STAGING_EASTERN_AREA_CODE);
  if (!easternArea) throw new Error('Eastern fixture has no exact EST area.');
  const easternAreaCities = [{ projectAreaId: Number(easternArea.id), regionCode: 'eastern', cityCodes: [...STAGING_EASTERN_CITY_CODES] }];
  let { data: projectCities, error: projectCitiesError } = await client.from('project_area_cities').select('id,project_area_id,city_code,status').eq('project_id', Number(fixture.id));
  failOn(projectCitiesError, 'read Eastern fixture city ownership');
  const easternScopeMatches = String(fixture.scope_type || '').toLowerCase() === 'regional'
    && String(fixture.scope_region_code || '').toLowerCase() === 'eastern'
    && sortedGeographyEntries(projectCities).length === STAGING_EASTERN_CITY_CODES.length
    && JSON.stringify(sortedGeographyEntries(projectCities)) === JSON.stringify(sortedGeographyEntries(easternAreaCities.flatMap((area) => area.cityCodes.map((cityCode) => ({ project_area_id: area.projectAreaId, city_code: cityCode, status: 'active' })))));
  if (!easternScopeMatches) {
    await saveFixtureGeography(client, admin, fixture, easternAreaCities);
    fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
    const refreshedCities = await client.from('project_area_cities').select('id,project_area_id,city_code,status').eq('project_id', Number(fixture.id));
    projectCities = refreshedCities.data;
    failOn(refreshedCities.error, 'read refreshed Eastern fixture city ownership');
    if (!fixture || !geographyMatches(fixture, {
      scopeType: 'regional', scopeRegionCode: 'eastern',
      rows: easternAreaCities.flatMap((area) => area.cityCodes.map((cityCode) => ({ project_area_id: area.projectAreaId, city_code: cityCode, status: 'active' }))),
      projectCities,
    })) {
      throw new Error('Eastern geography fixture did not converge to the exact approved city scope.');
    }
  }
  // The registry is committed through the same preview/commit RPCs as the app. A matching interrupted preview is resumed; foreign state fails closed.
  const { data: imports, error: importsError } = await client.from('project_site_imports').select('id,status,content_sha256').eq('project_id', Number(fixture.id)).eq('file_name', 'e2e-eastern-registry.json');
  failOn(importsError, 'read Eastern fixture import receipt');
  const expectedRows = [
    { rowNumber: 2, schoolCode: 'E2E-EAST-DMM-1', schoolName: 'E2E Eastern School One', projectAreaId: Number(easternArea.id), areaCode: STAGING_EASTERN_AREA_CODE, projectAreaCityId: Number((projectCities || []).find((city) => city.city_code === 'dammam')?.id || 0), cityCode: 'dammam', educationOffice: 'شرق الدمام', windowUnits: 2, splitUnits: 1, address: 'E2E Dammam One', contactName: '', contactPhone: '', notes: '', rowFingerprint: sha256('E2E-EAST-DMM-1') },
    { rowNumber: 3, schoolCode: 'E2E-EAST-DMM-2', schoolName: 'E2E Eastern School Two', projectAreaId: Number(easternArea.id), areaCode: STAGING_EASTERN_AREA_CODE, projectAreaCityId: Number((projectCities || []).find((city) => city.city_code === 'dammam')?.id || 0), cityCode: 'dammam', educationOffice: 'غرب الدمام', windowUnits: 0, splitUnits: 3, address: 'E2E Dammam Two', contactName: '', contactPhone: '', notes: '', rowFingerprint: sha256('E2E-EAST-DMM-2') },
  ];
  const expectedImportHash = sha256(expectedRows);
  const committed = (imports || []).filter((entry) => entry.status === 'committed');
  if (committed.some((entry) => entry.content_sha256 !== expectedImportHash) || committed.length > 1) throw new Error('Eastern geography registry fixture has an unexpected committed content hash.');
  if (!committed.length) {
    const dammamId = Number((projectCities || []).find((city) => city.city_code === 'dammam' && city.status === 'active')?.id || 0);
    if (!dammamId) throw new Error('Eastern fixture must own canonical Dammam before import.');
    const rows = expectedRows.map((row) => ({ ...row, projectAreaCityId: dammamId }));
    const reusablePreview = (imports || []).find((entry) => entry.status === 'preview' && entry.content_sha256 === expectedImportHash);
    if ((imports || []).some((entry) => entry.status === 'preview' && entry.content_sha256 !== expectedImportHash)) throw new Error('Eastern geography registry fixture has an incompatible active preview.');
    const importId = 'e2e00000-0000-4000-8000-000000000018';
    let previewId = reusablePreview?.id;
    if (!previewId) {
      const metadata = { importId, projectId: Number(fixture.id), fileName: 'e2e-eastern-registry.json', contentSha256: expectedImportHash, rowCount: rows.length, previewedByUserId: Number(admin.id) };
      const { data: preview, error: previewError } = await client.rpc('create_project_site_import_preview', { p_metadata: metadata, p_rows: rows, p_issues: [] });
      failOn(previewError, 'create Eastern fixture registry preview');
      previewId = String(preview?.importId || importId);
    }
    fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
    const { error: commitError } = await client.rpc('commit_project_site_import', { p_project_id: Number(fixture.id), p_import_id: String(previewId), p_committed_by_user_id: Number(admin.id), p_variance_reason: 'Deterministic E2E fixture baseline.', p_expected_source_revision: Number(fixture.source_revision || 0), p_actor: fixtureActor(admin) });
    failOn(commitError, 'commit Eastern fixture registry');
  }
  fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
  const registry = await readEasternFixtureRegistryState(client, fixture, easternArea, projectCities, expectedImportHash);
  await seedEasternFixtureConfiguration(client, fixture, easternArea, admin, registry);
  await seedEasternFixtureReadOnlyExecution(client, fixture, easternArea, admin, accounts, registry);
  await assertEasternFixtureFinalReadback(client, accounts, expectedImportHash);
  return { projectId: Number(fixture.id), projectCode: STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE };
}

async function readEasternFixtureRegistryState(client, fixture, easternArea, projectCities, expectedImportHash) {
  const projectId = Number(fixture.id);
  const dammamCityId = Number((projectCities || []).find((city) => city.city_code === 'dammam' && city.status === 'active')?.id || 0);
  if (!dammamCityId) throw new Error('Eastern fixture must own canonical Dammam before registry validation.');
  const [{ data: imports, error: importsError }, { data: sites, error: sitesError }] = await Promise.all([
    client.from('project_site_imports').select('id,status,content_sha256,unique_school_count,window_unit_count,split_unit_count').eq('project_id', projectId).eq('file_name', 'e2e-eastern-registry.json'),
    client.from('project_sites').select('id,site_code,name,site_type,project_area_id,project_area_city_id,education_office,status,source_presence_status,source_revision,last_seen_import_id,project_site_equipment_targets(equipment_type_id,baseline_unit_count,source_import_id,source_presence_status,project_equipment_types(code))').eq('project_id', projectId),
  ]);
  failOn(importsError, 'read Eastern fixture committed import');
  failOn(sitesError, 'read Eastern fixture registry sites');
  const normalizedSites = (sites || []).map((site) => ({
    ...site,
    project_site_equipment_targets: (site.project_site_equipment_targets || []).map((target) => ({ ...target, equipment_type_code: target.project_equipment_types?.code })),
  }));
  const state = { fixture, easternAreaId: Number(easternArea.id), dammamCityId, imports: imports || [], sites: normalizedSites, expectedImportHash };
  assertEasternFixtureRegistryState(state);
  return state;
}

async function seedEasternFixtureConfiguration(client, fixture, easternArea, admin, registry) {
  const projectId = Number(fixture.id);
  let state = await readEasternFixtureConfigurationState(client, fixture, registry);
  if (state.configurations.length > 1) throw new Error('Eastern geography fixture has multiple configuration versions and cannot be safely reconciled.');
  const existing = state.configuration;
  if (existing) {
    try {
      assertEasternFixtureConfigurationState({ ...state, easternAreaId: Number(easternArea.id), sourceRevision: Number(fixture.source_revision) });
      return state;
    } catch (error) {
      if (!['draft', 'proposed'].includes(existing.status) || Number(existing.source_revision) !== Number(fixture.source_revision)) {
        throw new Error(`Eastern geography fixture configuration cannot be safely reconciled: ${error.message}`);
      }
      assertEasternFixtureConfigurationState({
        ...state,
        easternAreaId: Number(easternArea.id),
        sourceRevision: Number(fixture.source_revision),
        expectedStatus: existing.status,
      });
    }
  }

  if (!existing || existing.status === 'draft') {
    const [{ data: project, error: projectError }, { data: equipment, error: equipmentError }, { data: sites, error: sitesError }] = await Promise.all([
      client.from('projects').select('source_revision').eq('id', projectId).single(),
      client.from('project_equipment_types').select('id,code').eq('project_id', projectId).eq('status', 'active').order('sort_order'),
      client.from('project_sites').select('id,project_area_id,source_revision,last_seen_import_id').eq('project_id', projectId).eq('source_presence_status', 'present').order('id'),
    ]);
    failOn(projectError, 'read Eastern fixture source revision');
    failOn(equipmentError, 'read Eastern fixture configuration equipment');
    failOn(sitesError, 'read Eastern fixture configuration sites');
    const payload = buildEasternFixtureConfigurationDraftCommand({
      projectId,
      existing,
      sourceRevision: Number(project.source_revision),
      easternArea,
      equipment,
      sites,
      admin,
    });
    const { error } = await client.rpc('save_project_configuration_draft', payload);
    failOn(error, 'save Eastern fixture server-derived configuration');
  }
  state = await readEasternFixtureConfigurationState(client, fixture, registry);
  if (!state.configuration || state.configurations.length !== 1) {
    throw new Error('Eastern geography fixture configuration was not created exactly once.');
  }
  assertEasternFixtureConfigurationState({
    ...state,
    easternAreaId: Number(easternArea.id),
    sourceRevision: Number(fixture.source_revision),
    expectedStatus: state.configuration.status,
  });
  if (state.configuration.status === 'draft') {
    const configuration = state.configuration;
    const proposePayload = {
      p_project_id: projectId,
      p_configuration_version_id: Number(configuration.id),
      p_expected_version: Number(configuration.version),
      p_change_request_type: null,
      p_change_reason: '',
      p_expected_impact: '',
      p_before: {},
      p_after: {},
      p_actor_user_id: Number(admin.id),
      p_actor_role: 'admin',
      p_actor: fixtureActor(admin),
      p_idempotency_key: `staging-e2e-geography-eastern-config-propose:${projectId}:${configuration.id}:${configuration.version}`,
    };
    const { error } = await client.rpc('propose_project_configuration', proposePayload);
    failOn(error, 'propose Eastern fixture configuration baseline');
    state = await readEasternFixtureConfigurationState(client, fixture, registry);
    assertEasternFixtureConfigurationState({
      ...state,
      easternAreaId: Number(easternArea.id),
      sourceRevision: Number(fixture.source_revision),
      expectedStatus: 'proposed',
    });
  }
  if (!state.configuration || state.configuration.status !== 'proposed') {
    throw new Error('Eastern geography fixture configuration cannot be safely reconciled to a published baseline.');
  }
  const configuration = state.configuration;
  const publishPayload = {
    p_project_id: projectId,
    p_configuration_version_id: Number(configuration.id),
    p_expected_version: Number(configuration.version),
    p_approved_change_request_id: null,
    p_actor_user_id: Number(admin.id),
    p_actor_role: 'admin',
    p_actor: fixtureActor(admin),
    p_idempotency_key: `staging-e2e-geography-eastern-config-publish:${projectId}:${configuration.id}:${configuration.version}`,
  };
  const { error: publishError } = await client.rpc('publish_project_configuration', publishPayload);
  failOn(publishError, 'publish Eastern fixture configuration baseline');
  state = await readEasternFixtureConfigurationState(client, fixture, registry);
  assertEasternFixtureConfigurationState({ ...state, easternAreaId: Number(easternArea.id), sourceRevision: Number(fixture.source_revision) });
  return state;
}

async function seedEasternFixtureReadOnlyExecution(client, fixture, easternArea, admin, accounts, registry) {
  // No arbitrary project rows: this bounded projection is only for the exact fixture and makes read-only execution/customer/report assertions possible.
  const customerId = Number(accounts.find((account) => account.key === 'customer')?.id || 0);
  const managerId = Number(accounts.find((account) => account.key === 'technicianManager')?.id || 0);
  const technicianId = Number(accounts.find((account) => account.key === 'technician')?.id || 0);
  if (![customerId, managerId, technicianId].every((id) => Number.isInteger(id) && id > 0)) throw new Error('Eastern geography fixture requires exact customer and technician identities.');
  const projectCode = assertStagingGeographyProjectCode(fixture.project_code || fixture.projectCode);
  const sql = `begin; do $e2e_eastern_delivery$ declare v_project_id bigint; v_area_id bigint; v_site_id bigint; v_team_id bigint; v_execution_id bigint; v_stage text; begin
    select id into v_project_id from public.projects where project_code = ${quoteSqlLiteral(projectCode)} for update;
    select id into v_area_id from public.project_areas where project_id = v_project_id and code = ${quoteSqlLiteral(STAGING_EASTERN_AREA_CODE)};
    select id into v_site_id from public.project_sites where project_id = v_project_id and site_code = 'E2E-EAST-DMM-1';
    if v_project_id is null or v_area_id is null or v_site_id is null then raise exception using errcode = '23514', message = 'E2E_EASTERN_FIXTURE_INCOMPLETE'; end if;
    insert into public.project_customer_access (project_id,user_id,status,can_view_evidence,created_by_user_id,updated_by_user_id) values (v_project_id,${customerId},'active',false,${Number(admin.id)},${Number(admin.id)}) on conflict (project_id,user_id) do update set status='active',can_view_evidence=false,updated_by_user_id=excluded.updated_by_user_id;
    select id into v_team_id from public.project_execution_teams where project_id=v_project_id and team_code='E2E-EAST-TEAM';
    if v_team_id is null then insert into public.project_execution_teams (project_id,project_area_id,team_code,name,status,created_by_user_id,updated_by_user_id) values (v_project_id,v_area_id,'E2E-EAST-TEAM','E2E Eastern Team','active',${Number(admin.id)},${Number(admin.id)}) returning id into v_team_id; else update public.project_execution_teams set project_area_id=v_area_id,name='E2E Eastern Team',status='active',updated_by_user_id=${Number(admin.id)} where project_id=v_project_id and id=v_team_id; end if;
    insert into public.project_execution_team_members (project_id,team_id,user_id,member_role,status,created_by_user_id) values (v_project_id,v_team_id,${managerId},'lead','active',${Number(admin.id)}) on conflict (team_id,user_id) do update set member_role='lead',status='active';
    insert into public.project_execution_team_members (project_id,team_id,user_id,member_role,status,created_by_user_id) values (v_project_id,v_team_id,${technicianId},'member','active',${Number(admin.id)}) on conflict (team_id,user_id) do update set member_role='member',status='active';
    select id,stage into v_execution_id,v_stage from public.project_site_executions where project_id=v_project_id and project_site_id=v_site_id for update;
    if v_execution_id is null then insert into public.project_site_executions (project_id,project_area_id,project_site_id,team_id,stage,version,assigned_user_id,assigned_by_user_id,assigned_at,updated_by_user_id) values (v_project_id,v_area_id,v_site_id,v_team_id,'assigned',1,${technicianId},${Number(admin.id)},now(),${Number(admin.id)}); elsif v_stage not in ('unassigned','assigned') then raise exception using errcode = '23514', message = 'E2E_EASTERN_EXECUTION_NOT_SAFE_TO_RESET'; else update public.project_site_executions set project_area_id=v_area_id,team_id=v_team_id,stage='assigned',assigned_user_id=${technicianId},assigned_by_user_id=${Number(admin.id)},assigned_at=coalesce(assigned_at,now()),updated_by_user_id=${Number(admin.id)} where project_id=v_project_id and id=v_execution_id; end if;
  end $e2e_eastern_delivery$; commit;`;
  runLinkedStagingSql(sql, 'Bounded exact Eastern fixture read projection');
  const state = await readEasternFixtureReadOnlyExecutionState(client, fixture, easternArea, { customerId, managerId, technicianId }, registry);
  assertEasternFixtureReadOnlyExecutionState(state);
  return state;
}

async function readEasternFixtureReadOnlyExecutionState(client, fixture, easternArea, ids, registry) {
  const projectId = Number(fixture.id);
  const siteId = Number((registry.sites || []).find((site) => site.site_code === 'E2E-EAST-DMM-1')?.id || 0);
  if (!siteId) throw new Error('Eastern fixture execution requires its exact Dammam registry site.');
  const { data: teams, error: teamError } = await client.from('project_execution_teams').select('id,project_area_id,team_code,status').eq('project_id', projectId).eq('team_code', 'E2E-EAST-TEAM');
  failOn(teamError, 'read Eastern fixture execution team');
  if ((teams || []).length !== 1) throw new Error('Eastern fixture execution team is ambiguous.');
  const team = teams[0];
  const [{ data: customerAccess, error: customerError }, { data: members, error: membersError }, { data: executions, error: executionsError }, { data: events, error: eventsError }, { data: evidence, error: evidenceError }, { data: equipmentExecutions, error: equipmentError }] = await Promise.all([
    client.from('project_customer_access').select('status,can_view_evidence').eq('project_id', projectId).eq('user_id', Number(ids.customerId)),
    client.from('project_execution_team_members').select('user_id,member_role,status').eq('project_id', projectId).eq('team_id', Number(team.id)),
    client.from('project_site_executions').select('project_site_id,project_area_id,team_id,assigned_user_id,stage').eq('project_id', projectId),
    client.from('project_execution_events').select('id').eq('project_id', projectId),
    client.from('project_execution_evidence').select('id').eq('project_id', projectId),
    client.from('project_site_equipment_executions').select('id').eq('project_id', projectId),
  ]);
  failOn(customerError, 'read Eastern fixture customer access');
  failOn(membersError, 'read Eastern fixture execution members');
  failOn(executionsError, 'read Eastern fixture executions');
  failOn(eventsError, 'read Eastern fixture execution events');
  failOn(evidenceError, 'read Eastern fixture execution evidence');
  failOn(equipmentError, 'read Eastern fixture execution equipment facts');
  return { customerAccess: (customerAccess || [])[0], team, members: members || [], executions: executions || [], events: events || [], evidence: evidence || [], equipmentExecutions: equipmentExecutions || [], easternAreaId: Number(easternArea.id), siteId, ...ids };
}

async function assertEasternFixtureFinalReadback(client, accounts, expectedImportHash) {
  const fixture = await exactFixtureProject(client, STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
  if (!fixture) throw new Error('Eastern fixture disappeared before final read-back.');
  const [{ data: areas, error: areasError }, { data: projectCities, error: citiesError }, { data: equipmentTypes, error: equipmentError }] = await Promise.all([
    client.from('project_areas').select('id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order').eq('project_id', Number(fixture.id)).order('sort_order'),
    client.from('project_area_cities').select('id,project_area_id,city_code,status').eq('project_id', Number(fixture.id)),
    client.from('project_equipment_types').select('id,code,status').eq('project_id', Number(fixture.id)).order('sort_order'),
  ]);
  failOn(areasError, 'read final Eastern fixture catalog');
  failOn(citiesError, 'read final Eastern fixture geography');
  failOn(equipmentError, 'read final Eastern fixture equipment catalog');
  assertEasternFixtureCatalog(areas, equipmentTypes);
  const easternArea = (areas || []).find((area) => area.code === STAGING_EASTERN_AREA_CODE);
  const expectedCities = [{ projectAreaId: Number(easternArea?.id || 0), cityCodes: [...STAGING_EASTERN_CITY_CODES] }];
  if (!easternArea || !geographyMatches(fixture, { scopeType: 'regional', scopeRegionCode: 'eastern', rows: expectedCities.flatMap((area) => area.cityCodes.map((cityCode) => ({ project_area_id: area.projectAreaId, city_code: cityCode, status: 'active' }))), projectCities })) {
    throw new Error('Eastern fixture final geography read-back is not exact.');
  }
  const registry = await readEasternFixtureRegistryState(client, fixture, easternArea, projectCities, expectedImportHash);
  const configuration = await readEasternFixtureConfigurationState(client, fixture, registry);
  assertEasternFixtureConfigurationState({ ...configuration, easternAreaId: Number(easternArea.id), sourceRevision: Number(fixture.source_revision) });
  const ids = {
    customerId: Number(accounts.find((account) => account.key === 'customer')?.id || 0),
    managerId: Number(accounts.find((account) => account.key === 'technicianManager')?.id || 0),
    technicianId: Number(accounts.find((account) => account.key === 'technician')?.id || 0),
  };
  const execution = await readEasternFixtureReadOnlyExecutionState(client, fixture, easternArea, ids, registry);
  assertEasternFixtureReadOnlyExecutionState(execution);
}

export async function seedStagingGeographyFixtures(client, accounts) {
  assertStagingTarget(client?.supabaseUrl);
  const admin = accounts.find((account) => account.key === 'admin');
  if (!Number.isInteger(Number(admin?.id)) || Number(admin.id) <= 0) throw new Error('Geography fixtures require the exact seeded admin identity.');
  const [{ data: regions, error: regionError }, { data: cities, error: cityError }] = await Promise.all([
    client.from('operational_regions').select('code,name_ar,name_en,sort_order').eq('is_active', true).order('sort_order'),
    client.from('operational_cities').select('code,region_code,name_ar,name_en,sort_order').eq('is_active', true).order('sort_order'),
  ]);
  failOn(regionError, 'read canonical regions for geography fixtures');
  failOn(cityError, 'read canonical cities for geography fixtures');
  const reference = { regions: regions || [], cities: cities || [] };
  const national = await seedStagingNationalGeographyFixture(client, admin, reference);
  const eastern = await seedStagingEasternGeographyFixture(client, admin, accounts);
  return { ...stagingGeographyFixtureSummary(), national, eastern };
}

const DETERMINISTIC_ACCOUNT_EMAIL = /^e2e\.[a-z-]+@staging\.trkeebpro\.app$/;

function assertDeterministicAccountEmails(accounts) {
  for (const account of accounts) {
    if (!DETERMINISTIC_ACCOUNT_EMAIL.test(account.email)) {
      throw new Error(`The ${account.key} account-only seed requires a deterministic Staging E2E email.`);
    }
  }
}

async function linkTechnicianToManager(client, managerAccount, technicianAccount) {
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
  const { data: linkedRows, error: memberLinkError } = await client
    .from('technicians')
    .update({
      manager_technician_id: managerProfileId,
      team_role: 'member',
    })
    .eq('user_id', Number(technicianAccount?.id || 0))
    .select('id');
  failOn(memberLinkError, 'link E2E technician member to technician manager');
  if (!Array.isArray(linkedRows) || linkedRows.length !== 1) {
    throw new Error('E2E technician member link did not update exactly one profile.');
  }
  return managerProfileId;
}

export async function seedStagingE2E({ env = process.env, dryRun = false, accountKeys = [], client: injectedClient = null } = {}) {
  assertStagingTarget(env.SUPABASE_STAGING_URL || STAGING_SUPABASE_URL);
  const allAccounts = buildSeedAccounts(env);
  const requestedKeys = [...new Set((accountKeys || []).map((key) => String(key || '').trim()).filter(Boolean))];
  const accounts = requestedKeys.length
    ? allAccounts.filter((account) => requestedKeys.includes(account.key))
    : allAccounts;
  if (requestedKeys.length && accounts.length !== requestedKeys.length) {
    throw new Error('Requested E2E account key is not supported.');
  }
  if (requestedKeys.length) assertDeterministicAccountEmails(accounts);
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
        geographyFixtures: stagingGeographyFixtureSummary(),
        operationsOrder: stagingOperationsOrderSummary(),
        awFixtures: stagingAwFixturesSummary(),
        customerPaidFixtures: stagingCustomerPaidFixturesSummary(),
      }),
    };
  }

  const client = injectedClient || createStagingServiceClient(env);

  if (requestedKeys.length) {
    const seededAccounts = [];
    const domainMoves = [];
    for (const account of accounts) domainMoves.push(await moveRetiredDomainAccount(client, account));
    for (const account of accounts) seededAccounts.push(await upsertAccount(client, account));
    // Partial seeds must not disable unrequested accounts that have not moved yet.
    const retiredDomainDisabled = [];
    const seededManager = seededAccounts.find((account) => account.key === 'technicianManager');
    const seededMember = seededAccounts.find((account) => account.key === 'technician');
    const teamLink = seededManager && seededMember
      ? (await linkTechnicianToManager(client, seededManager, seededMember),
        { linked: true, managerKey: seededManager.key, memberKey: seededMember.key })
      : null;
    return {
      ok: true,
      dryRun: false,
      accountOnly: true,
      projectRef: STAGING_SUPABASE_REF,
      accounts: seededAccounts,
      domainMoves,
      retiredDomainDisabled,
      ...(teamLink ? { teamLink } : {}),
    };
  }

  await cleanupLifecycleAccounts(client);
  await cleanupStagingCustomerServiceOrders(client);
  const seeded = [];
  const domainMoves = [];
  for (const account of accounts) domainMoves.push(await moveRetiredDomainAccount(client, account));
  for (const account of accounts) seeded.push(await upsertAccount(client, account));
  const retiredDomainDisabled = await disableRetiredDomainAccounts(client);
  const managerAccount = seeded.find((account) => account.key === 'technicianManager');
  const technicianAccount = seeded.find((account) => account.key === 'technician');
  const managerProfileId = await linkTechnicianToManager(client, managerAccount, technicianAccount);
  const adminAccount = seeded.find((account) => account.key === 'admin');
  const operationsOrder = await seedStagingOperationsOrder(client, adminAccount?.id, managerProfileId);
  const assignmentPolicy = await seedStagingAssignmentPolicy(client, adminAccount?.id, managerProfileId);
  // After the area policy: the status reset of a reused order is checked by the assignment write guard.
  const awFixtures = await seedStagingAwFixtures(client, {
    adminUserId: adminAccount?.id,
    accountantUserId: seeded.find((account) => account.key === 'accountant')?.id,
    technicianManagerId: managerProfileId,
  });
  const customerPaidFixtures = await seedStagingCustomerPaidFixtures(client, {
    adminUserId: adminAccount?.id,
    accountantUserId: seeded.find((account) => account.key === 'accountant')?.id,
  });
  const project = await seedStagingSchoolImportProject(client, adminAccount?.id);
  const commandCenterProject = await seedStagingCommandCenterProject(client, adminAccount?.id);
  const projectDomain = await seedStagingProjectDomain(client, seeded);
  const geographyFixtures = await seedStagingGeographyFixtures(client, seeded);
  return {
    ok: true,
    dryRun: false,
    projectRef: STAGING_SUPABASE_REF,
    accounts: seeded,
    domainMoves,
    retiredDomainDisabled,
    project,
    commandCenterProject,
    projectDomain,
    geographyFixtures,
    operationsOrder,
    awFixtures,
    customerPaidFixtures,
    assignmentPolicy,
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
