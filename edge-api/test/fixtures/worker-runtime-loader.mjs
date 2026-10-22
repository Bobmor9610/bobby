export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'cloudflare:email') return { url: 'data:text/javascript,export class EmailMessage {}', shortCircuit: true };
  return nextResolve(specifier, context);
}
