export function createZamilFullFetchSlot() {
  let pending;
  return {
    get runId() {
      return pending?.run.id ?? "";
    },
    start(run, plan, fetchOrders) {
      if (pending) throw new Error("A Zamil full fetch is already pending.");
      const entry = { run, plan, ready: false, superseded: false };
      pending = entry;
      Promise.resolve().then(() => fetchOrders(plan)).then(
        value => { entry.result = { value }; entry.ready = true; },
        error => { entry.result = { error }; entry.ready = true; },
      );
    },
    supersede() {
      if (!pending || pending.superseded) return null;
      pending.superseded = true;
      return pending.run;
    },
    takeReady() {
      if (!pending?.ready) return null;
      const entry = pending;
      pending = undefined;
      return entry;
    },
  };
}
