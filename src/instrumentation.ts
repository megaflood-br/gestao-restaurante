export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const timer = setTimeout(() => {
      void import('@/lib/review-campaign')
        .then(({ ensurePostClosingReviewSchedulerStarted }) => {
          ensurePostClosingReviewSchedulerStarted();
        })
        .catch((err) => {
          console.error(
            '[instrumentation] failed to start review scheduler:',
            err instanceof Error ? err.message : String(err),
          );
        });
    }, 2000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }
}
