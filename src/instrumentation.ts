export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { ensurePostClosingReviewSchedulerStarted } = await import(
        '@/lib/review-campaign'
      );
      ensurePostClosingReviewSchedulerStarted();
    } catch (err) {
      console.error(
        '[instrumentation] failed to start review scheduler:',
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
