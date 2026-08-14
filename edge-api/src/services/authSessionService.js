import { json } from "../modules/responseHelpers.js";
import { buildClearAuthCookie } from "./authService.js";

export function createAuthSessionService({
  readActiveUser,
  readTechnicianForUser = async () => null,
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
      const userId = String(authUser.sub || authUser.id || "");
      const technicianRow = role === "technician"
        ? await readTechnicianForUser(env, userId)
        : null;
      const technician = technicianRow ? mapTechnician(technicianRow) : null;

      return json(
        {
          user: {
            id: userId,
            email: String(authUser.email || ""),
            name: String(authUser.name || authUser.email || ""),
            role,
            workspaceRoles,
            status: "active",
            technicianId: technician?.id || null,
            region: technician?.region || null,
            zone: technician?.zone || null,
            technicianName: technician?.name || null,
            technician,
          },
        },
        200,
        request,
        env
      );
    },
  };
}
