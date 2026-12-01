/**
 * Hourly start for the LMNY feed sync (.github/workflows/lmny-feed-sync.yml).
 *
 * WHY: GitHub's own schedule is best-effort. From 14 to 27 November 2026 the
 * all-hours '17 * * * *' schedule ran 40 times in 13 days (about 3 a day, gaps
 * of 6-14 hours), so sold stones stayed listed for hours. Cloudflare cron
 * triggers fire on time, so this Worker starts the run at :17 instead. Both
 * this trigger and the GitHub backup are daytime only: `17 13-23,0-3 * * *`
 * (13:00–03:00 UTC, 8 AM–10 PM EST, 9 AM–11 PM EDT). Quiet from 11 PM EST
 * through 7 AM EST.
 *
 * The run is a workflow_dispatch. The workflow treats `scheduled=true`
 * exactly like its own schedule: live only while the repo variable
 * LMNY_SYNC_LIVE is 'true', otherwise a dry run. The Worker cannot force a
 * live run. The GitHub schedule stays as a backup; the workflow's concurrency
 * group queues a second start behind a running one instead of overlapping.
 *
 * GitHub's dispatch API types every input as a string. A JSON boolean is
 * rejected ("true is not a string") and no workflow run is created. An
 * omitted boolean input has also been rejected with 422 "Provided value ''
 * for input … not in the list of allowed values", again before a run exists.
 * Both booleans are therefore sent as the strings "true". dry_run "true" is
 * not a live run; the workflow ignores dry_run when scheduled is true.
 * Never send dry_run "false" — that would write to Shopify if the schedule
 * rewrite did not happen.
 *
 * Needs the Worker secret GITHUB_DISPATCH_TOKEN: a fine-grained token limited
 * to this repository with "Actions: Read and write". Without it the cron logs
 * a skip and does nothing.
 */

/** Exact `controller.cron` for the daytime :17 GitHub dispatch. */
export const SYNC_DISPATCH_CRON = '17 13-23,0-3 * * *';
const REPO = 'milman1/Lauramilman.com';
const WORKFLOW = 'lmny-feed-sync.yml';

/**
 * The :17 trigger is the sync. Cloudflare documents `controller.cron` as an
 * exact character match with the configured expression, which is
 * `17 13-23,0-3 * * *`. The UTC minute is the same fact: the feed cron is only
 * :07, :27, and :47, so minute 17 cannot be a feed refresh. Matching the
 * minute as well keeps a spacing or normalization difference in `cron` from
 * falling through into a watch refresh that never calls GitHub.
 */
export function isSyncDispatch(controller) {
  const cron = typeof controller?.cron === 'string' ? controller.cron : '';
  if (cron === SYNC_DISPATCH_CRON) return true;
  const scheduledTime = controller?.scheduledTime;
  if (typeof scheduledTime !== 'number' || !Number.isFinite(scheduledTime)) return false;
  return new Date(scheduledTime).getUTCMinutes() === 17;
}

function dispatchToken(env) {
  const raw = env?.GITHUB_DISPATCH_TOKEN;
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^Bearer\s+/i, '');
}

function logEvent(level, fields) {
  const line = JSON.stringify(fields);
  if (level === 'error') console.error(line);
  else console.log(line);
}

export async function dispatchSync(env, fetchImpl = fetch) {
  const token = dispatchToken(env);
  if (!token) {
    logEvent('error', { message: 'sync dispatch skipped', reason: 'no_token' });
    return { dispatched: false, reason: 'no_token' };
  }
  // Strings, not booleans. See the file comment.
  const inputs = { scheduled: 'true', dry_run: 'true' };
  let res;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'lmny-feed-cache-worker',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    logEvent('error', { message: 'sync dispatch failed', error: detail });
    throw error;
  }
  if (res.status !== 204 && res.status !== 200) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch (error) {
      detail = error instanceof Error ? error.message : 'unreadable body';
    }
    logEvent('error', { message: 'sync dispatch refused', status: res.status, detail });
    throw new Error(`Sync dispatch failed: HTTP ${res.status} ${detail}`);
  }
  logEvent('info', { message: 'sync dispatch sent', status: res.status });
  return { dispatched: true, status: res.status };
}
