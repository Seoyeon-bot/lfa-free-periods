# Admin failure diagnostics update

Based on Seoyeon-bot/lfa-free-periods main commit 0cdc02fd3a8ebb84dc3a79a93b55b65a467b3f2b. The supplied package.json and README matched this project's structure; the attachments did not include Code.gs or Admin.html, so those files came from the repository.

## Install

1. Copy `src`, `tests`, and `package.json` from this package into the existing repository, replacing matching files. Do not replace workflow secrets or calendar settings with another project. This package retains the calendar ID already in the repository baseline.
2. Run `npm test` in the repository root. Keep all fixtures and the new `tests/helpers` folder.
3. Commit and push. If GitHub deployment is enabled, wait for both tests and deployment to succeed. Otherwise update all matching source files in Apps Script and publish a new version of the existing web-app deployment.
4. Reopen the admin page. Technical details appear after an account's next reporting call. Ask an affected teacher to open the app and retry setup if no trigger was installed. This update does not enable or retry their setup on their behalf.
5. On the admin page expand **View diagnostics and recent activity** for a teacher. Match the failed run's start time and entry function to Apps Script Executions. The internal run tracking ID is not Google's execution ID and is not an Executions filter.

## Added information

- Specific activation stages before calendar access, source reading, output preparation and trigger installation.
- A run tracking ID, entry function, start/finish timestamps and triggering ID when supplied.
- Automatic-trigger verification status, last verification time, up to three clock-trigger IDs, and calendar-watch count. Calendar watch source IDs are never saved in shared reports.
- The latest failure's original run start, entry function and source-build label, preserved after later runs.
- Safe stack frames containing approved function names, Code.gs line/column numbers, and no raw message, URLs or file paths. Unsupported frames are discarded.
- Recovery after a later successful check; setup completion remains a separate field.
- Consecutive recorded failure count, a suggested next action, stale-heartbeat flags and honest retry wording.
- Unknown pending counts display as **Not available yet**.

## Limits and privacy

Only seoyeon.choi@lfanet.org can access the admin page or its endpoints. Existing server identity checks are unchanged. No developer email recipient was added; the teacher completion email behavior is retained.

No event titles, calendar names, calendar source IDs, attendees, descriptions, private paths or raw error messages are added to admin reports. Older shared records are still passed through the privacy filter. Only safe code frames from Google are shown; errors without a supported stack show **Code location unavailable**.

The source-build label is `admin-diagnostics-2026-12-12-v1`, not the Apps Script deployment version number. Keep this release source to look up reported lines. Update the label when releasing future changes. Line numbers in this package differ from older versions because instrumentation was added.

Google can terminate a run before catch/finally/reporting executes. In that case the finish time or failure details may be absent. A stale heartbeat does not prove the exact cause or stop time. The trigger status is a verification at the timestamp shown, not a guarantee that a trigger is still installed or will succeed.

The log is bounded: it keeps the latest issue and six recent stage/state changes, not a permanent audit of every run. Old failures cannot be reconstructed. Monitoring storage failures are isolated from calendar work. The trigger verification adds one best-effort trigger-list read after existing installation; activation adds stage reporting. There is some additional processing time.

## Calendar behavior

No free-period calculation, overlap, event reconciliation, mutation limit, checkpoint, email or trigger scheduling rules were changed. Trigger IDs are observed; trigger creation/deletion policy is unchanged. Error classification in the shared dashboard recognizes the generic Google server-error text, but does not change the existing retry scheduling behavior. No calendar-link settings form is included in this diagnostics update.

## Validation

The full `npm test` suite passed locally, including 18 new diagnostics checks, the existing 50-teacher comparisons and 50-worker simulation. The new checks cover safe stack formats (with/without spacing), unknown locations, precise activation stage, failure propagation, trigger metadata, duplicate error counting, recovery and relapse, stale reports, permission denial, privacy filtering, reporting failure isolation, retry wording and unchanged instrumented function bodies against the exact pre-diagnostics source.

Offline tests do not verify live Google latency, permission, quotas or trigger delivery. These diagnostics do not by themselves repair Sarah's earlier failure. No live deployment was performed.
