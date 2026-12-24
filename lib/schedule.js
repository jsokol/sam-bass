// Small helpers for page timing and for running state changes one at a time.

const MAX_WAIT = 3600000; // re-check at least hourly; also avoids setTimeout overflow

export function nextRefreshDelay(deadlines, now) {
  if (!deadlines.length) return null;
  const soonest = Math.min(...deadlines);
  return Math.min(MAX_WAIT, Math.max(1000, soonest - now + 500));
}

export function createQueue() {
  let tail = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => {});
    return run;
  };
}
