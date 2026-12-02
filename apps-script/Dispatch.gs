/**
 * Starts the GitHub Actions pipeline at the 4 daily slots (Tunis time), from the every30Minutes trigger.
 *
 * Why: GitHub's own cron never started a single scheduled run for this repo (2026-12-01/02), so the pipeline ran
 * once in 2 days. Apps Script triggers are reliable, so Apps Script starts the workflow (workflow_dispatch).
 * The workflow keeps its cron as a backup; a run started in the last 2 hours is never doubled.
 *
 * Script Properties (Project Settings > Script Properties):
 *   GITHUB_TOKEN  fine-grained GitHub token, repository "job-hunter" only, permission Actions: Read and write
 *   GITHUB_REPO   optional, default selimboudaga/job-hunter
 */
var DISPATCH_SLOTS = ['06:17', '11:17', '15:17', '19:17']; // Tunis time, same as the workflow cron
var DISPATCH_DEFAULT_REPO = 'selimboudaga/job-hunter';
var DISPATCH_WORKFLOW = 'pipeline.yml';
var DISPATCH_RECENT_MS = 2 * 3600 * 1000;
var PROP_GITHUB_TOKEN = 'GITHUB_TOKEN';
var PROP_GITHUB_REPO = 'GITHUB_REPO';
var PROP_LAST_DISPATCH = 'LAST_DISPATCH_SLOT';

/** Latest slot reached today, as "yyyy-MM-dd HH:mm" (Tunis), or '' before the first slot of the day. */
function dispatchSlot_(now) {
  var day = Utilities.formatDate(now, 'Africa/Tunis', 'yyyy-MM-dd');
  var hm = Utilities.formatDate(now, 'Africa/Tunis', 'HH:mm');
  var reached = DISPATCH_SLOTS.filter(function (s) { return s <= hm; });
  return reached.length ? day + ' ' + reached[reached.length - 1] : '';
}

function githubRequest_(token, method, path, body) {
  var options = {
    method: method,
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  return UrlFetchApp.fetch('https://api.github.com' + path, options);
}

/** True if the workflow has a run created in the last DISPATCH_RECENT_MS (cron backup fired, or a manual run). */
function dispatchRecentRun_(token, repo, now) {
  var res = githubRequest_(token, 'get', '/repos/' + repo + '/actions/workflows/' + DISPATCH_WORKFLOW + '/runs?per_page=1');
  if (res.getResponseCode() !== 200) throw new Error('GitHub runs list HTTP ' + res.getResponseCode() + ': ' + String(res.getContentText()).slice(0, 200));
  var runs = JSON.parse(res.getContentText()).workflow_runs || [];
  if (!runs.length) return false;
  var created = new Date(runs[0].created_at).getTime();
  return now.getTime() - created < DISPATCH_RECENT_MS;
}

/**
 * Called every 30 min. Starts the pipeline once per slot. Returns what it did (for logs and tests).
 * A failed dispatch is not marked done, so it is retried 30 min later.
 */
function maybeDispatchPipeline_(now) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty(PROP_GITHUB_TOKEN);
  if (!token) return 'skipped: GITHUB_TOKEN not set';
  var slot = dispatchSlot_(now);
  if (!slot) return 'skipped: before the first slot';
  if (props.getProperty(PROP_LAST_DISPATCH) === slot) return 'skipped: slot ' + slot + ' already started';
  var repo = props.getProperty(PROP_GITHUB_REPO) || DISPATCH_DEFAULT_REPO;

  if (dispatchRecentRun_(token, repo, now)) {
    props.setProperty(PROP_LAST_DISPATCH, slot);
    return 'skipped: a run started less than 2 h ago (slot ' + slot + ')';
  }
  var res = githubRequest_(token, 'post', '/repos/' + repo + '/actions/workflows/' + DISPATCH_WORKFLOW + '/dispatches', { ref: 'main' });
  if (res.getResponseCode() !== 204) {
    throw new Error('GitHub dispatch HTTP ' + res.getResponseCode() + ': ' + String(res.getContentText()).slice(0, 200));
  }
  props.setProperty(PROP_LAST_DISPATCH, slot);
  return 'started: pipeline for slot ' + slot;
}

/** Manual check (run from the editor after adding GITHUB_TOKEN): starts the pipeline now unless one ran < 2 h ago. */
function testDispatch() {
  var token = PropertiesService.getScriptProperties().getProperty(PROP_GITHUB_TOKEN);
  if (!token) {
    Logger.log('GITHUB_TOKEN is not set: Project Settings > Script Properties > Add property.');
    return;
  }
  var repo = PropertiesService.getScriptProperties().getProperty(PROP_GITHUB_REPO) || DISPATCH_DEFAULT_REPO;
  var now = new Date();
  if (dispatchRecentRun_(token, repo, now)) {
    Logger.log('Token OK. A pipeline run started less than 2 h ago, so none was started now.');
    return;
  }
  var res = githubRequest_(token, 'post', '/repos/' + repo + '/actions/workflows/' + DISPATCH_WORKFLOW + '/dispatches', { ref: 'main' });
  Logger.log(res.getResponseCode() === 204
    ? 'Token OK. Pipeline started: GitHub > Actions shows the run in a few seconds.'
    : 'Failed: HTTP ' + res.getResponseCode() + ' ' + String(res.getContentText()).slice(0, 300));
}
