// edge-api/src/services/awV2Service.js
import { createR2BindingClient } from "./r2StorageService.js";
import { AW_V2_ROLES, AwV2Error, createAwRuntime, flagState } from "./awV2Common.js";
import { createAwV2TechnicianRoutes } from "./awV2TechnicianRoutes.js";
import { createAwV2AccountingRoutes } from "./awV2AccountingRoutes.js";
import { createFinanceRoutes } from "./financeRoutes.js";
import { createInstallationRoutes } from "./installationRoutes.js";
import { createCopperRoutes } from "./copperRoutes.js";
import { createDaftraRoutes } from "./daftraRoutes.js";
import { createCustomerIdentityRoutes } from "./customerIdentityRoutes.js";

// Composes the accounting phase-1 route modules. Tasks 20-23 add accounting, finance, settings and reports.
export function createAwV2Service({ getDatabase, requireRoles, json, systemAuthority, createStorage = createR2BindingClient, fetchImpl }) {
  const runtime = createAwRuntime({ getDatabase, requireRoles, json, systemAuthority });
  return {
    status: runtime.handle(async (request, _params, env) => {
      const actor = await requireRoles(request, env, [...AW_V2_ROLES.status]);
      if (!actor || !AW_V2_ROLES.status.includes(actor.role)) throw new AwV2Error("AW_ACTOR_INVALID", 403);
      const userId = Number(actor.sub || actor.id);
      if (!Number.isSafeInteger(userId) || userId <= 0) throw new AwV2Error("AW_ACTOR_INVALID", 403);
      const isSystemOwner = actor.role === "admin" && Boolean(await systemAuthority?.isSystemOwner(env, userId));
      return json({ ...flagState(env), isSystemOwner }, 200, request, env);
    }),
    technician: createAwV2TechnicianRoutes({ runtime, createStorage }),
    accounting: createAwV2AccountingRoutes({ runtime }),
    finance: createFinanceRoutes({ runtime, createStorage }),
    installation: createInstallationRoutes({ runtime }),
    copper: createCopperRoutes({ runtime, createStorage }),
    daftra: createDaftraRoutes({ runtime, getDatabase, fetchImpl }),
    identity: createCustomerIdentityRoutes({ runtime, fetchImpl }),
  };
}
