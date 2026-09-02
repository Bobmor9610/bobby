export function securePgConnection(rawConnectionString) {
  const parsed = new URL(rawConnectionString);
  const password = parsed.password ? decodeURIComponent(parsed.password) : "";
  parsed.password = "";
  return {
    connectionString: parsed.toString(),
    password,
  };
}
