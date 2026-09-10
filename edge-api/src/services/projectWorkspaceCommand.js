export function projectWorkspaceCommand({ project, areas } = {}) {
  return {
    project: project && typeof project === "object" && !Array.isArray(project) ? project : {},
    areas: Array.isArray(areas) ? areas : [],
  };
}

export async function projectWorkspaceCommandFingerprint(command) {
  const canonical = JSON.stringify(projectWorkspaceCommand(command));
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonical),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
