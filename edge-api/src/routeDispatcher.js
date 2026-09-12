export async function dispatchRoute(route, handlers, context) {
  const routeId = String(route?.id || "notFound");
  const handler = handlers[routeId] || handlers.notFound;
  return handler({
    ...context,
    ...(route?.params || {}),
    id: route?.params?.id,
    params: route?.params || {},
    routeId,
  });
}

