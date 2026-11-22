// In-memory collaborator for role/OTP/date unit tests. SQL atomicity, leases and
// RLS are exercised separately against real PostgreSQL and PostgREST.
export function fixtureCaptureRpc(read,write) {
 let id=0;
 return async(name,args)=>{
  if(name==='begin_zamil_identity_capture')return {body:++id};
  if(name==='abort_zamil_capture')return {body:null};
  if(name==='apply_zamil_captured_write'){
   const patch=args.p_payload.patch;
   if(Object.keys(patch).length)await write(patch);
   return {body:{action:Object.keys(patch).length?'updated':'unchanged',order:read()}};
  }
  throw new Error('Unexpected capture fixture RPC '+name);
 };
}
export function fixtureZamilProvider(provider) {
 return async(env,path,options)=>{
  const response=await provider(env,path,options);
  const order=response?.body?.workOrder;
  if(options.method==='GET'&&order&&!order.id)order.id=path.match(/work-orders\/(\d+)/)?.[1];
  return response;
 };
}
