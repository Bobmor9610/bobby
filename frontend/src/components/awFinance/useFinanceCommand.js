import { awV2ErrorKind } from '../../utils/awV2';
import useAwCommand from '../awV2/useAwCommand';

// One command per user intent, with its own lock owner. A retry-kind failure keeps the frozen {key, body} and holds the lock
// (ctx.setLock(owner, true)), so the screen keeps this command's panel and tab in place; only this command's own input change (touch)
// or its success releases it. A 409 or other reload-kind failure drops the key (useAwCommand) and calls onConflict to rebuild from
// fresh data; it defaults to ctx.reloadDetail (the bank screen).
// ctx.locks (the set of held owners) is optional: without it nothing is ever `locked` or `blocked` (the bank screen does not need them).
// An edit after an uncertain failure starts a new key, so the caller re-reads the record first (onUncertainEdit).
export default function useFinanceCommand(ctx, owner, { onApplied, onConflict, onUncertainEdit } = {}) {
  const { lang, guard, setMessage, setLock, locks } = ctx;
  const reload = onConflict || ctx.reloadDetail;
  const cmd = useAwCommand({ lang, guard, onMessage: setMessage, onReload: reload, onCurrent: reload,
    onApplied: (result) => { setLock(owner, false); onApplied?.(result); } });
  const held = Boolean(locks?.has(owner));
  const touch = () => { cmd.touch(); setLock(owner, false); if (held) onUncertainEdit?.(); };
  const run = (build, send) => cmd.run(build, async (body, key) => {
    try { return await send(body, key); } catch (e) { setLock(owner, awV2ErrorKind(e) === 'retry'); throw e; }
  });
  return { busy: cmd.busy, touch, run, locked: held, blocked: Boolean(locks) && locks.size > 0 && !held };
}
