// A manual assignment is a dedicated command, never a mixed generic order edit.
export function readManualAssignmentIntent(body, privileged) {
  const keys=Object.keys(body || {}).filter(key=>body[key]!==undefined);
  if (!keys.includes('technicianId') || keys.some(key=>!['technicianId','assignmentReason'].includes(key))) return {assignment:false};
  const reason=typeof body.assignmentReason==='string' ? body.assignmentReason.trim() : '';
  if (privileged && ([...reason].length<10 || [...reason].length>1000)) return {assignment:true,error:{
    code:'MANUAL_ASSIGNMENT_REASON_REQUIRED',message:'اكتب سبب الإسناد اليدوي من 10 إلى 1000 حرف. يُسمح لمدير العمليات بتجاوز حدود الإسناد التلقائي مع تسجيل السبب.',
  }};
  return {assignment:true,reason};
}
