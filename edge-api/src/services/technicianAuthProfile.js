export async function readMappedTechnicianAuthProfile({
  env,
  userId,
  role,
  email = "",
  readTechnicianForUser,
  mapTechnician,
}) {
  if (String(role || "").trim() !== "technician") {
    return null;
  }

  const technicianRow = await readTechnicianForUser(env, userId);
  if (!technicianRow) {
    return null;
  }

  return mapTechnician({
    ...technicianRow,
    ...(String(email || "").trim() ? { email: String(email).trim() } : {}),
  });
}

export function buildTechnicianAuthFields(technician) {
  return {
    technicianId: technician?.id || null,
    region: technician?.region || null,
    zone: technician?.zone || null,
    technicianName: technician?.name || null,
    technician: technician || null,
  };
}
