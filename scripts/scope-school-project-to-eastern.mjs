#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

export const STAGING_REF = 'vujcasxqmzltfmstijwu';
export const PRODUCTION_REF = 'ebpdlfweiojtqwrragzc';
export const EXPECTED_PROJECT_CODE = 'SCHOOL-AC-2026';
export const EASTERN_AREA_CODE = 'EST';
export const WESTERN_AREA_CODES = Object.freeze(['JED', 'TIF', 'MED', 'YNB', 'MAH', 'ULA', 'MKK', 'QNF', 'LTH']);
export const WESTERN_AREA_CODE_GROUPS = Object.freeze([
  Object.freeze(['JED']),
  Object.freeze(['TAI', 'TIF']),
  Object.freeze(['MED']),
  Object.freeze(['YNB']),
  Object.freeze(['MHD', 'MAH']),
  Object.freeze(['ULA']),
  Object.freeze(['MAK', 'MKK']),
  Object.freeze(['QNF']),
  Object.freeze(['LTH']),
]);
export const APPROVED_EASTERN_CITY_CODES = Object.freeze([
  'dammam', 'ahsa', 'qatif', 'khobar', 'abqaiq', 'khafji', 'jubail', 'ras_tanura',
]);

const TARGETS = Object.freeze({ staging: STAGING_REF, production: PRODUCTION_REF });
const PIN_PREFIX = 'SCHOOL_AC_2026_EXPECTED_';

function text(value) {
  return String(value ?? '').trim();
}

function safeInteger(value, name, minimum = 1) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) throw new Error(`${name} must be an integer of at least ${minimum}.`);
  return parsed;
}

function sha256(value) {
  return crypto.createHash('sha256').update(stableJson(value)).digest('hex');
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function parseEasternScopeArgs(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      target: { type: 'string' },
      'project-code': { type: 'string' },
      apply: { type: 'boolean', default: false },
    },
  });
  if (positionals.length) throw new Error('Positional arguments are not supported.');
  const target = text(values.target).toLowerCase();
  if (!Object.hasOwn(TARGETS, target)) throw new Error('Target must be exactly staging or production.');
  const projectCode = text(values['project-code']).toUpperCase();
  if (projectCode !== EXPECTED_PROJECT_CODE) throw new Error(`Project code must be exactly ${EXPECTED_PROJECT_CODE}.`);
  const apply = values.apply === true;
  return { target, projectCode, apply };
}

export function resolveTargetEnvironment(target, env = process.env) {
  const ref = TARGETS[target];
  if (!ref) throw new Error('Target must be exactly staging or production.');
  const name = target.toUpperCase();
  const configuredUrl = text(env[`SUPABASE_${name}_URL`] || env.SUPABASE_URL);
  let url;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error(`SUPABASE_${name}_URL is required and must be a valid URL.`);
  }
  const expectedOrigin = `https://${ref}.supabase.co`;
  if (url.origin !== expectedOrigin || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} Supabase target mismatch.`);
  }
  const apiKey = text(env[`SUPABASE_${name}_SECRET_KEY`] || env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
  if (!apiKey) throw new Error(`A backend Supabase credential is required for ${target}.`);
  return { target, ref, baseUrl: expectedOrigin, apiKey };
}

function defaultReadProjectRef() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  return fs.readFileSync(path.join(root, 'supabase', '.temp', 'project-ref'), 'utf8').trim();
}

export function assertExactLinkedRef(ref, readProjectRef = defaultReadProjectRef) {
  let linkedRef;
  try {
    linkedRef = text(readProjectRef());
  } catch {
    throw new Error('Linked project ref mismatch: unable to read supabase/.temp/project-ref.');
  }
  if (linkedRef !== ref) throw new Error('Linked project ref mismatch: exact target link required.');
}

function expectedPins(env) {
  return {
    projectId: safeInteger(env[`${PIN_PREFIX}PROJECT_ID`], `${PIN_PREFIX}PROJECT_ID`),
    geographyVersion: safeInteger(env[`${PIN_PREFIX}GEOGRAPHY_VERSION`], `${PIN_PREFIX}GEOGRAPHY_VERSION`),
    catalogVersion: safeInteger(env[`${PIN_PREFIX}CATALOG_VERSION`], `${PIN_PREFIX}CATALOG_VERSION`),
    configurationVersion: safeInteger(env[`${PIN_PREFIX}CONFIGURATION_VERSION`], `${PIN_PREFIX}CONFIGURATION_VERSION`),
  };
}

function catalogArea(area, status) {
  return {
    projectAreaId: safeInteger(area.id, 'project area id'),
    code: text(area.code),
    name: text(area.name),
    status,
    startDate: area.planned_start_date ?? area.start_date ?? null,
    targetCompletionDate: area.target_completion_date ?? null,
    teamCount: Number.isSafeInteger(Number(area.allocated_team_count)) ? Number(area.allocated_team_count) : 0,
    parallelGroupCode: text(area.parallel_group_code),
    sortOrder: Number.isSafeInteger(Number(area.sort_order)) && Number(area.sort_order) >= 0 ? Number(area.sort_order) : 0,
  };
}

function catalogEquipmentType(row) {
  return {
    equipmentTypeId: safeInteger(row.id, 'equipment type id'),
    code: text(row.code),
    nameAr: text(row.name_ar),
    nameEn: text(row.name_en),
    unitName: text(row.unit_name),
    status: text(row.status).toLowerCase(),
    sortOrder: Number.isSafeInteger(Number(row.sort_order)) && Number(row.sort_order) >= 0 ? Number(row.sort_order) : 0,
  };
}

function requireExactCodes(rows, expectedCodes, label) {
  const byCode = new Map(rows.map((row) => [text(row.code).toUpperCase(), row]));
  const missing = expectedCodes.filter((code) => !byCode.has(code));
  if (missing.length) throw new Error(`Expected ${label} is missing: ${missing.join(',')}.`);
  return byCode;
}

function resolveWesternAreas(areas) {
  const ids = areas.map((area) => safeInteger(area.id, 'project area identity'));
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate project area identity.');
  return WESTERN_AREA_CODE_GROUPS.map((aliases) => {
    const matches = areas.filter((area) => aliases.includes(text(area.code).toUpperCase()));
    if (matches.length !== 1) {
      throw new Error(`Expected exactly one western project area alias from ${aliases.join('|')}.`);
    }
    return matches[0];
  });
}

function pinnedSnapshotState(snapshot, env) {
  const pins = expectedPins(env);
  const project = snapshot?.project || {};
  if (safeInteger(project.id, 'project id') !== pins.projectId) throw new Error('Expected project id mismatch.');
  if (text(project.project_code).toUpperCase() !== EXPECTED_PROJECT_CODE) throw new Error('Expected project code mismatch.');
  const geographyVersion = safeInteger(project.geography_version, 'geography version');
  const catalogVersion = safeInteger(project.configuration_catalog_version, 'catalog version');
  if (![pins.geographyVersion, pins.geographyVersion + 1].includes(geographyVersion)) throw new Error('Expected geography version mismatch.');
  if (![pins.catalogVersion, pins.catalogVersion + 1].includes(catalogVersion)) throw new Error('Expected catalog version mismatch.');
  if (safeInteger(snapshot?.configuration?.version, 'configuration version') !== pins.configurationVersion) throw new Error('Expected configuration version mismatch.');
  if (geographyVersion === pins.geographyVersion + 1 && catalogVersion !== pins.catalogVersion + 1) {
    throw new Error('Expected geography state cannot be applied before the audited catalog cancellation.');
  }
  return { pins, project, geographyVersion, catalogVersion };
}

function easternAreaPayload(area, areas) {
  if (area) {
    return {
      code: EASTERN_AREA_CODE,
      name: text(area.name),
      status: text(area.status).toLowerCase(),
      plannedStartDate: area.planned_start_date ?? area.start_date ?? null,
      targetCompletionDate: area.target_completion_date ?? null,
      teamCount: Number.isSafeInteger(Number(area.allocated_team_count)) ? Number(area.allocated_team_count) : 0,
      parallelGroupCode: text(area.parallel_group_code),
      sortOrder: Number.isSafeInteger(Number(area.sort_order)) && Number(area.sort_order) >= 0 ? Number(area.sort_order) : 0,
    };
  }
  const maxSortOrder = areas.reduce((maximum, candidate) => {
    const value = Number(candidate.sort_order);
    return Number.isSafeInteger(value) && value >= 0 ? Math.max(maximum, value) : maximum;
  }, -1);
  return {
    code: EASTERN_AREA_CODE,
    name: 'المنطقة الشرقية',
    status: 'planned',
    plannedStartDate: null,
    targetCompletionDate: null,
    teamCount: 0,
    parallelGroupCode: '',
    sortOrder: maxSortOrder + 1,
  };
}

export function buildEasternAreaProvisionPlan(snapshot, env = process.env) {
  const { pins, project, geographyVersion, catalogVersion } = pinnedSnapshotState(snapshot, env);
  const areas = Array.isArray(snapshot?.areas) ? snapshot.areas : [];
  const westernAreas = resolveWesternAreas(areas);
  const easternAreas = areas.filter((area) => text(area.code).toUpperCase() === EASTERN_AREA_CODE);
  if (easternAreas.length > 1) throw new Error('Expected exactly one EST project area.');
  if (areas.length !== westernAreas.length + easternAreas.length) {
    throw new Error('Expected only the exact Eastern and semantic western project areas.');
  }
  const easternArea = easternAreas[0] || null;
  if (easternArea && text(easternArea.status).toLowerCase() === 'canceled') throw new Error('Expected EST area is canceled.');
  const westernStatuses = westernAreas.map((area) => text(area.status).toLowerCase());
  if (catalogVersion === pins.catalogVersion && westernStatuses.some((status) => status === 'canceled')) {
    throw new Error('Catalog state changed without the expected catalog version.');
  }
  if (catalogVersion === pins.catalogVersion + 1 && westernStatuses.some((status) => status !== 'canceled')) {
    throw new Error('Catalog version indicates a replay but the exact western cancellations are missing.');
  }
  if (geographyVersion === pins.geographyVersion + 1 && !easternArea) {
    throw new Error('Geography version indicates a replay but the exact Eastern scope is missing.');
  }
  const cities = Array.isArray(snapshot?.cities) ? snapshot.cities : [];
  const byCityCode = new Map(cities.map((row) => [text(row.code).toLowerCase(), row]));
  for (const code of APPROVED_EASTERN_CITY_CODES) {
    const city = byCityCode.get(code);
    if (!city || text(city.region_code).toLowerCase() !== 'eastern' || city.is_active === false) {
      throw new Error(`Expected approved Eastern city is missing or inactive: ${code}.`);
    }
  }
  if (!Array.isArray(snapshot?.equipmentTypes) || !snapshot.equipmentTypes.length) {
    throw new Error('Expected equipment catalog is missing.');
  }
  return {
    pins,
    areaAlreadyExists: Boolean(easternArea),
    actualWesternAreaCodes: westernAreas.map((area) => text(area.code).toUpperCase()),
    command: {
      p_project_id: safeInteger(project.id, 'project id'),
      p_expected_catalog_version: pins.catalogVersion,
      p_expected_geography_version: pins.geographyVersion,
      p_area: easternAreaPayload(easternArea, areas),
    },
  };
}

export function buildConversionPlan(snapshot, env = process.env) {
  buildEasternAreaProvisionPlan(snapshot, env);
  const { pins, project, geographyVersion, catalogVersion } = pinnedSnapshotState(snapshot, env);

  const areas = Array.isArray(snapshot?.areas) ? snapshot.areas : [];
  const byAreaCode = requireExactCodes(areas, [EASTERN_AREA_CODE], 'project area');
  const westernAreas = resolveWesternAreas(areas);
  const westernIds = new Set(westernAreas.map((area) => safeInteger(area.id, 'western project area id')));
  const easternArea = byAreaCode.get(EASTERN_AREA_CODE);
  if (text(easternArea.status).toLowerCase() === 'canceled') throw new Error('Expected EST area is canceled.');
  const westernStatuses = westernAreas.map((area) => text(area.status).toLowerCase());
  if (catalogVersion === pins.catalogVersion && westernStatuses.some((status) => status === 'canceled')) {
    throw new Error('Catalog state changed without the expected catalog version.');
  }
  const catalogAlreadyApplied = catalogVersion === pins.catalogVersion + 1;
  if (catalogAlreadyApplied && westernStatuses.some((status) => status !== 'canceled')) {
    throw new Error('Catalog version indicates a replay but the exact western cancellations are missing.');
  }

  const cities = Array.isArray(snapshot?.cities) ? snapshot.cities : [];
  const byCityCode = new Map(cities.map((row) => [text(row.code).toLowerCase(), row]));
  for (const code of APPROVED_EASTERN_CITY_CODES) {
    const city = byCityCode.get(code);
    if (!city || text(city.region_code).toLowerCase() !== 'eastern' || city.is_active === false) {
      throw new Error(`Expected approved Eastern city is missing or inactive: ${code}.`);
    }
  }
  const geographyAlreadyApplied = geographyVersion === pins.geographyVersion + 1;
  if (geographyAlreadyApplied) {
    const scope = {
      scopeType: text(project.scope_type).toLowerCase(),
      countryCode: text(project.country_code).toUpperCase(),
      scopeRegionCode: text(project.scope_region_code).toLowerCase(),
    };
    const projectCities = Array.isArray(snapshot?.projectCities) ? snapshot.projectCities : [];
    const activeCities = projectCities
      .filter((city) => text(city.status).toLowerCase() === 'active')
      .map((city) => `${Number(city.project_area_id)}:${text(city.city_code).toLowerCase()}`)
      .sort();
    const expectedActiveCities = APPROVED_EASTERN_CITY_CODES
      .map((cityCode) => `${Number(easternArea.id)}:${cityCode}`)
      .sort();
    if (
      scope.scopeType !== 'regional'
      || scope.countryCode !== 'SA'
      || scope.scopeRegionCode !== 'eastern'
      || JSON.stringify(activeCities) !== JSON.stringify(expectedActiveCities)
    ) {
      throw new Error('Geography version indicates a replay but the exact Eastern scope is missing.');
    }
  }
  const catalogAreas = areas
    .map((area) => catalogArea(area, westernIds.has(safeInteger(area.id, 'project area id')) ? 'canceled' : text(area.status).toLowerCase()))
    .sort((left, right) => left.sortOrder - right.sortOrder || left.projectAreaId - right.projectAreaId);
  const equipmentTypes = (Array.isArray(snapshot?.equipmentTypes) ? snapshot.equipmentTypes : [])
    .map(catalogEquipmentType)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.equipmentTypeId - right.equipmentTypeId);
  if (!equipmentTypes.length) throw new Error('Expected equipment catalog is missing.');

  const catalog = {
    p_project_id: pins.projectId,
    p_expected_catalog_version: pins.catalogVersion,
    p_areas: catalogAreas,
    p_equipment_types: equipmentTypes,
  };
  const geography = {
    p_project_id: pins.projectId,
    p_expected_version: pins.geographyVersion,
    p_scope: { scopeType: 'regional', countryCode: 'SA', scopeRegionCode: 'eastern' },
    p_areas: [{
      projectAreaId: safeInteger(easternArea.id, 'EST project area id'),
      regionCode: 'eastern',
      cityCodes: [...APPROVED_EASTERN_CITY_CODES],
    }],
  };
  return {
    pins,
    catalogAlreadyApplied,
    geographyAlreadyApplied,
    actualWesternAreaCodes: westernAreas.map((area) => text(area.code).toUpperCase()),
    catalog: { ...catalog, areas: catalogAreas, equipmentTypes },
    geography: { ...geography, scope: geography.p_scope, areas: geography.p_areas },
  };
}

function rpcPayload(command, actor, idempotencyKey, fingerprint) {
  return {
    p_project_id: command.p_project_id,
    ...(command.p_expected_catalog_version ? { p_expected_catalog_version: command.p_expected_catalog_version } : {}),
    ...(command.p_expected_version ? { p_expected_version: command.p_expected_version } : {}),
    ...(command.p_expected_geography_version ? { p_expected_geography_version: command.p_expected_geography_version } : {}),
    ...(command.p_area ? { p_area: command.p_area } : {}),
    ...(command.p_areas ? { p_areas: command.p_areas } : {}),
    ...(command.p_equipment_types ? { p_equipment_types: command.p_equipment_types } : {}),
    ...(command.p_scope ? { p_scope: command.p_scope } : {}),
    p_actor_user_id: actor.userId,
    p_actor_role: 'admin',
    p_actor: { name: 'Guarded Eastern conversion', requestId: `scope-eastern-${fingerprint.slice(0, 16)}` },
    p_idempotency_key: idempotencyKey,
    p_command_fingerprint: fingerprint,
  };
}

function commandIdentity(name, command) {
  const fingerprint = sha256({ command: name, commandPayload: command });
  return {
    fingerprint,
    idempotencyKey: `scope-eastern:${name}:${fingerprint.slice(0, 32)}`,
  };
}

function actorFromEnvironment(env) {
  return { userId: safeInteger(env.SCHOOL_AC_2026_CONVERSION_ACTOR_USER_ID, 'SCHOOL_AC_2026_CONVERSION_ACTOR_USER_ID') };
}

function assertProductionApplyGuards(env) {
  const approved = text(env.PRODUCTION_EASTERN_CONVERSION_APPROVED_SHA).toLowerCase();
  const staging = text(env.PRODUCTION_EASTERN_CONVERSION_STAGING_GATES_SHA).toLowerCase();
  const current = text(env.GITHUB_SHA).toLowerCase();
  const backup = text(env.PRODUCTION_EASTERN_CONVERSION_BACKUP_SHA256).toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(approved) || approved !== current || staging !== approved) {
    throw new Error('Production apply requires exact approved candidate SHA and matching Staging-gate SHA; this script does not grant authorization.');
  }
  if (!/^[a-f0-9]{64}$/.test(backup)) throw new Error('Production apply requires verified backup SHA-256 evidence.');
}

async function queryRows(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`Unable to read ${label}.`);
  return Array.isArray(data) ? data : [];
}

async function defaultReadSnapshot(client, projectCode) {
  const projects = await queryRows(client
    .from('projects')
    .select('id,project_code,scope_type,country_code,scope_region_code,geography_version,configuration_catalog_version')
    .eq('project_code', projectCode), 'project');
  if (projects.length !== 1) throw new Error('Expected exactly one project for the pinned project code.');
  const project = projects[0];
  const projectId = safeInteger(project.id, 'project id');
  const [configurations, areas, equipmentTypes, cities, projectCities] = await Promise.all([
    queryRows(client.from('project_configuration_versions').select('id,version,version_number,status').eq('project_id', projectId).order('version_number', { ascending: false }).order('id', { ascending: false }).limit(1), 'configuration version'),
    queryRows(client.from('project_areas').select('id,code,name,status,planned_start_date,target_completion_date,allocated_team_count,parallel_group_code,sort_order').eq('project_id', projectId).order('sort_order', { ascending: true }).order('id', { ascending: true }), 'project areas'),
    queryRows(client.from('project_equipment_types').select('id,code,name_ar,name_en,unit_name,status,sort_order').eq('project_id', projectId).order('sort_order', { ascending: true }).order('id', { ascending: true }), 'equipment catalog'),
    queryRows(client.from('operational_cities').select('code,region_code,is_active,sort_order').eq('region_code', 'eastern').eq('is_active', true).order('sort_order', { ascending: true }).order('code', { ascending: true }), 'Eastern canonical cities'),
    queryRows(client.from('project_area_cities').select('project_area_id,city_code,status').eq('project_id', projectId).order('project_area_id', { ascending: true }).order('city_code', { ascending: true }), 'project city state'),
  ]);
  if (configurations.length !== 1) throw new Error('Expected exactly one current configuration version.');
  return { project, configuration: configurations[0], areas, equipmentTypes, cities, projectCities };
}

export function sanitizeConversionSummary(summary = {}) {
  const target = text(summary.target).toLowerCase();
  const ref = text(summary.ref);
  return {
    ...(target ? { target } : {}),
    ...(ref ? { refSuffix: ref.slice(-6) } : {}),
    ...(text(summary.projectCode) ? { projectCode: text(summary.projectCode) } : {}),
    ...(summary.mode ? { mode: text(summary.mode) } : {}),
    ...(summary.catalogVersion ? { catalogVersion: Number(summary.catalogVersion) } : {}),
    ...(summary.geographyVersion ? { geographyVersion: Number(summary.geographyVersion) } : {}),
    ...(Array.isArray(summary.cityCodes) ? { cityCodes: summary.cityCodes.map(text) } : {}),
    ...(Array.isArray(summary.canceledAreaCodes) ? { canceledAreaCodes: summary.canceledAreaCodes.map(text) } : {}),
  };
}

export async function executeEasternScopeConversion(args, deps = {}) {
  const env = deps.env || process.env;
  const target = resolveTargetEnvironment(args?.target, env);
  if (text(args?.projectCode).toUpperCase() !== EXPECTED_PROJECT_CODE) throw new Error(`Project code must be exactly ${EXPECTED_PROJECT_CODE}.`);
  assertExactLinkedRef(target.ref, deps.readProjectRef || defaultReadProjectRef);
  if (args?.target === 'production' && args?.apply) assertProductionApplyGuards(env);

  const client = deps.client || createClient(target.baseUrl, target.apiKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const readSnapshot = deps.readSnapshot || defaultReadSnapshot;
  const snapshot = await readSnapshot(client, EXPECTED_PROJECT_CODE);
  const provisionPlan = buildEasternAreaProvisionPlan(snapshot, env);
  if (provisionPlan.areaAlreadyExists) buildConversionPlan(snapshot, env);
  const provisionIdentity = commandIdentity('provision_project_eastern_area', provisionPlan.command);
  const summary = {
    target: args.target,
    ref: target.ref,
    projectCode: EXPECTED_PROJECT_CODE,
    mode: args.apply ? 'apply' : 'dry-run',
    catalogVersion: provisionPlan.pins.catalogVersion,
    geographyVersion: provisionPlan.pins.geographyVersion,
    cityCodes: APPROVED_EASTERN_CITY_CODES,
    canceledAreaCodes: provisionPlan.actualWesternAreaCodes,
  };
  if (!args.apply) return sanitizeConversionSummary(summary);

  const rpc = deps.rpc || (async (name, payload) => {
    const { error } = await client.rpc(name, payload);
    if (error) throw new Error(`Audited RPC ${name} failed.`);
  });
  const actor = actorFromEnvironment(env);
  await rpc('provision_project_eastern_area', rpcPayload(
    provisionPlan.command,
    actor,
    provisionIdentity.idempotencyKey,
    provisionIdentity.fingerprint,
  ));
  const postProvisionSnapshot = await readSnapshot(client, EXPECTED_PROJECT_CODE);
  const postProvisionPlan = buildConversionPlan(postProvisionSnapshot, env);
  const catalogIdentity = commandIdentity('save_project_configuration_catalog', postProvisionPlan.catalog);
  const geographyIdentity = commandIdentity('save_project_geography', postProvisionPlan.geography);
  if (!postProvisionPlan.catalogAlreadyApplied || !postProvisionPlan.geographyAlreadyApplied) {
    if (!postProvisionPlan.catalogAlreadyApplied) {
      await rpc('save_project_configuration_catalog', rpcPayload(postProvisionPlan.catalog, actor, catalogIdentity.idempotencyKey, catalogIdentity.fingerprint));
    }
    if (!postProvisionPlan.geographyAlreadyApplied) {
      await rpc('save_project_geography', rpcPayload(postProvisionPlan.geography, actor, geographyIdentity.idempotencyKey, geographyIdentity.fingerprint));
    }
  }
  return sanitizeConversionSummary(summary);
}

async function main() {
  try {
    const result = await executeEasternScopeConversion(parseEasternScopeArgs());
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: text(error?.message || error).slice(0, 300) })}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
