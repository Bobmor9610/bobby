import { json } from "../modules/responseHelpers.js";
import { buildClearAuthCookie } from "./authService.js";
import {
  buildTechnicianAuthFields,
  readMappedTechnicianAuthProfile,
} from "./technicianAuthProfile.js";
import { normalizeSystemAuthorities } from "./systemAuthorityService.js";

export function createAuthSessionService({
  readActiveUser,
  readTechnicianForUser = async () => null,
  readSystemAuthoritiesForUser = async () => [],
  mapTechnician = (technician) => technician,
} = {}) {
  return {
    async getAuthSession(request, env) {
      const authUser = await readActiveUser(request, env);
      if (!authUser) {
        return json(
          { message: "Authentication required" },
          401,
          request,
          env,
          {
            "Set-Cookie": buildClearAuthCookie(request),
            "X-Auth-Invalidated": "true",
          }
        );
      }

      const role = String(authUser.role || "").trim();
      const workspaceRoles = Array.from(
        new Set(
          [
            ...(Array.isArray(authUser.workspaceRoles) ? authUser.workspaceRoles : []),
            ...(Array.isArray(authUser.roles) ? authUser.roles : []),
            role,
          ]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
        )
      );
      const userId = String(authUser.sub || authUser.id || "").trim();
      const systemAuthorities = isNumericApplicationUserId(userId)
        ? normalizeSystemAuthorities(await readSystemAuthoritiesForUser(env, userId))
        : [];
      const technician = await readMappedTechnicianAuthProfile({
        env,
        userId,
        role,
        email: authUser.email,
        readTechnicianForUser,
        mapTechnician,
      });

      return json(
        {
          user: {
            id: userId,
            email: String(authUser.email || ""),
            name: String(authUser.name || authUser.email || ""),
            role,
            workspaceRoles,
            systemAuthorities,
            status: "active",
            mustChangePassword: Boolean(authUser.mustChangePassword),
            ...buildTechnicianAuthFields(technician),
          },
        },
        200,
        request,
        env
      );
    },
  };
}

function isNumericApplicationUserId(value) {
  const text = String(value || "").trim();
  return /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text));
}
