export function buildLoginResponsePayload(
  payload,
  { browserSessionOnly = false, nativeMobileSession = false } = {}
) {
  if (nativeMobileSession) {
    return {
      accessToken: payload?.token || "",
      refreshToken: payload?.refreshToken || "",
      expiresAt: payload?.expiresAt || null,
      user: payload?.user || null,
    };
  }

  if (!browserSessionOnly) {
    return payload;
  }

  return { user: payload?.user || null };
}
