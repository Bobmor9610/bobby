// Only domain rejections whose order statement rolled back may become row reviews.
// Busy/stale snapshots and infrastructure failures must retain chunk retry semantics.
import { readAssignmentWriteConflict } from './assignmentWriteConflict.js';
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const text = value => typeof value === 'string' ? value.slice(0,255) : '';

export async function persistImportRow(operation, source = {}, {reviewRejections = true} = {}) {
  try {
    return {outcome:'saved', value:await operation()};
  } catch (error) {
    const conflict = readAssignmentWriteConflict(error);
    if (!reviewRejections || !conflict || conflict.retryable) throw error;
    const {reasonCode} = conflict;
    return {outcome:'assignment_review', review:{
      requestNumber:text(source.requestNumber), action:'assignment_review', reasonCode,
      reason:`Assignment requires review: ${reasonCode}`,
      source:{fileName:text(source.fileName),jobId:text(source.jobId),
        chunkIndex:Number.isSafeInteger(source.chunkIndex) && source.chunkIndex >= 0 ? source.chunkIndex : null,
        importOrderIndex:positive(source.importOrderIndex),sheetName:text(source.sheetName),rowNumber:positive(source.rowNumber)},
    }};
  }
}

// Import synchronization is not an instruction to transfer or clear assigned work.
export function retainImportedAssignment(existingId, candidateId) {
  return positive(Number(existingId)) || positive(Number(candidateId));
}
