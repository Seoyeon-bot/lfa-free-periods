/*
LFA Free Periods

Code.gs: calendar setup, free-period updates, and admin status reporting.
Index.html: the teacher's page.
Admin.html: the admin table.

The calendar rules are the same as before this formatting cleanup.
Keep the Calendar API enabled and deploy as the user accessing the app.
*/

/** Deploy as USER ACCESSING the web app; restrict access to LFA domain. */
const SCHOOL = {
 
  // schoolCalendarId:
  //  'c_a9d5ef06f53dfbf186ad78027c1432d2c21ae9c09815c0ee316854dc2193f15d@group.calendar.google.com',
  
  schoolCalendarId:
  '95n5nrc23q8bc6225goglu7j0unei3f8@import.calendar.google.com',
  allowedDomain: 'lfanet.org',
  adminEmails: ['seoyeon.choi@lfanet.org'],
  lightGray: '#E6E6E6',
  timezone: 'America/Chicago',
  maxMutationsPerRun: 100,
  maxRunMilliseconds: 180000,
  refreshMinutes: 1,
  nearbyDays: 35,
  fullCheckMinutes: 360,
  scanChunkDays: 35,
  // Reuse indefinitely. Review these times against each year's planner.
  bellTimes: {
    normalMorning: [
      ['08:10', '08:55'],
      ['08:55', '09:40'],
      ['10:00', '10:45'],
      ['10:45', '11:30'],
      ['11:30', '12:15'],
      ['12:15', '13:00']
    ],
    lateMorning: [
      ['08:40', '09:25'],
      ['09:25', '10:10'],
      ['10:30', '11:15'],
      ['11:15', '12:00'],
      ['12:00', '12:45'],
      ['12:45', '13:30']
    ],
    normalAfternoon: [
      ['13:30', '14:15'],
      ['14:15', '15:00']
    ],
    tuesdayAfternoon: [
      ['13:00', '13:45'],
      ['13:45', '14:30']
    ],
    asmAfternoon: [
      ['13:45', '14:30'],
      ['14:30', '15:15']
    ]
  },
  // Date overrides: null = no classes; otherwise explicit [start,end] pairs,
  // numbered from period 1. Use these for exam / assembly / special schedules.
  overrides: {
    // 'YYYY-MM-DD': null, // no classes on that date
  },
  // F Tuesdays with ASM: add dates here if ASM is not a timed school event.
  fTuesdayAsmDates: [],
  noSchoolPattern:
    /\b(no (?:school|classes)|school closed|snow day|thanksgiving break|winter break|spring break)\b/i,
  specialSchedulePattern:
    /\b(special schedule|modified schedule|exam schedule|exam day|early dismissal)\b/i,
  absencePattern: /\b(out of office|ooo|sick leave|personal leave|vacation)\b/i
};
const MARKER = 'LFA_FREE_PERIODS_V1';

// Open the regular page, or the admin page when the URL asks for it.
function doGet(e) {
  const email = identity_();
  if (e && e.parameter && e.parameter.admin === '1') {
    admin_();
    return HtmlService.createHtmlOutputFromFile('Admin')
      .setTitle('LFA · Admin diagnostics')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  // Only this authenticated account gets admin markup in its page.
  const page = HtmlService.createTemplateFromFile('Index');
  page.isAdmin = SCHOOL.adminEmails.includes(email);
  return page
    .evaluate()
    .setTitle('LFA · Free Periods')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Make sure the app is using the signed-in LFA account.
function identity_() {
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  const active = Session.getActiveUser().getEmail().toLowerCase();
  if (!email.endsWith('@' + SCHOOL.allowedDomain))
    throw new Error('Please sign in with your LFA Google account.');
  // Reject a deployment running as its owner on another visitor's behalf.
  if (!active || active !== email)
    throw new Error('Deployment must execute as User accessing the web app.');
  return email;
}

function calendarList_() {
  let all = [],
    token;
  do {
    const page = Calendar.CalendarList.list({
      maxResults: 250,
      showHidden: true,
      pageToken: token
    });
    all = all.concat(page.items || []);
    token = page.nextPageToken;
  } while (token);
  return all.filter((c) => !c.deleted);
}
function schoolId_(all) {
  all = all || calendarList_();
  if (all.some((c) => c.id === SCHOOL.schoolCalendarId))
    return SCHOOL.schoolCalendarId;
  const matches = all.filter((c) =>
    [c.summary, c.summaryOverride].some((name) =>
      ['all lfa events', 'all school events'].includes(
        (name || '').trim().toLowerCase()
      )
    )
  );
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1)
    throw new Error(
      'More than one All LFA Events calendar was found. Set the correct schoolCalendarId in the code.'
    );
  return SCHOOL.schoolCalendarId;
}
// Subscribe to the existing shared calendar; never copy its events or change
// its sharing permissions. Calendar ID, not a personal display name, is used.
function ensureSchoolSubscribed_() {
  const id = SCHOOL.schoolCalendarId;
  let entry;
  try {
    entry = Calendar.CalendarList.get(id);
  } catch (error) {
    if (!notFound_(error))
      throw new Error(
        'Cannot access the LFA letter-day calendar. Ask its owner to share it with your LFA account.'
      );
    try {
      entry = Calendar.CalendarList.insert(
        {
          id: id,
          selected: true,
          hidden: false,
          summaryOverride: 'All School Events',
          backgroundColor: '#8E24AA',
          foregroundColor: '#FFFFFF'
        },
        { colorRgbFormat: true }
      );
    } catch (insertError) {
      if (
        /\b409\b|already exists|duplicate/i.test(
          String(insertError.message || insertError)
        )
      )
        entry = Calendar.CalendarList.get(id);
      else
        throw new Error(
          'Could not add the LFA letter-day calendar. Ask its owner to share it with your LFA account, then try again.'
        );
    }
  }
  if (!['reader', 'writer', 'owner'].includes(entry.accessRole))
    throw new Error(
      'The LFA letter-day calendar must be shared with permission to see event details. Busy-only access cannot identify letter days.'
    );
  if (entry.selected !== true || entry.hidden === true) {
      Calendar.CalendarList.patch(
        { selected: true, hidden: false },
        id
      );
  }
  return id;
}

function sources_() {
  const p = PropertiesService.getUserProperties(),
    output = p.getProperty('OUTPUT_CALENDAR_ID');
  const all = calendarList_(),
    school = schoolId_(all),
    primary = all.find((c) => c.primary);
  if (!primary)
    throw new Error(
      'Your main Google Calendar is unavailable. Sign in with your LFA account and check Calendar access.'
    );
  const visible = all.filter(
    (c) =>
      !c.hidden &&
      c.selected === true &&
      c.id !== output &&
      c.id !== school &&
      !/^(LFA Free Periods|Free[- ]Break[- ]Periods?)$/i.test(c.summary || '')
  );
  const roles = ['reader', 'writer', 'owner', 'freeBusyReader'];
  if (visible.some((c) => !roles.includes(c.accessRole)))
    throw new Error(
      'A checked calendar cannot be read. Review its sharing permissions.'
    );
  const result = new Map([[primary.id, primary]]);
  visible.forEach((c) => result.set(c.id, c));
  result.delete(output);
  result.delete(school);
  return [...result.values()];
}

// Show this teacher their saved progress when they reopen the page.
function getSetup() {
  const email = identity_(),
    p = PropertiesService.getUserProperties();
  const output = p.getProperty('OUTPUT_CALENDAR_ID');
  return {
    isAdmin: SCHOOL.adminEmails.includes(email),
    email: email,
    enabled: p.getProperty('ENABLED') === 'yes',
    lastSync: p.getProperty('LAST_SYNC'),
    lastError: p.getProperty('LAST_ERROR'),
    issue: p.getProperty('LAST_ISSUE')
      ? JSON.parse(p.getProperty('LAST_ISSUE'))
      : null,
    lastStatus: p.getProperty('LAST_STATUS'),
    notificationError: p.getProperty('NOTIFICATION_ERROR'),
    diagnostics: p.getProperty('LAST_DIAGNOSTICS'),
    stage: p.getProperty('SYNC_STAGE'),
    calendarUrl: output ? calendarUrl_(output) : null
  };
}

// Record the setup request, then start setup for this account.
function activate(email) {
  const actual = identity_();
  if (typeof email !== 'string' || email.trim().toLowerCase() !== actual)
    throw new Error('Use the email of your signed-in LFA Google account.');
  const diagnosticRun = diagnosticBegin_('activate');
  monitor_('requested', 'Setup requested');
  try {
    return activate_(email);
  } catch (error) {
    monitor_('error', 'Activation / initial update', error);
    throw error;
  } finally {
    diagnosticFinish_(diagnosticRun);
  }
}

// Check calendar access and enable background updates.
function activate_(email) {
  const actual = identity_();
  if (typeof email !== 'string' || email.trim().toLowerCase() !== actual)
    throw new Error('Use the email of your signed-in LFA Google account.');
  diagnosticStep_('Checking school-calendar access', () => ensureSchoolSubscribed_());
  const p = PropertiesService.getUserProperties(),
    outputId = p.getProperty('OUTPUT_CALENDAR_ID');
  const sources = diagnosticStep_('Reading selected calendars', () => sources_());
  const schoolId = schoolId_();
  const start = new Date(),
    end = new Date(+start + 86400000);
  diagnosticStep_('Reading letter-day calendar', () => readCalendar_(schoolId, start, end, 'All LFA Events'));
  diagnosticStep_('Checking availability', () => sources.forEach((source) => sourceEvents_(source, start, end)));
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return busyResponse_();
  try {
    p.setProperty('ACCOUNT_EMAIL', actual);
    const output = diagnosticStep_('Preparing output calendar', () => outputCalendar_());
    diagnosticStep_('Preparing output calendar', () => color_(output));
    diagnosticStep_('Installing automatic triggers', () => installTriggers_([schoolId_()].concat(sources.map((c) => c.id))));
    p.setProperty('ENABLED', 'yes');
  } finally {
    lock.releaseLock();
  }
  return refreshNow();
}

// Return a readable status message to the page.
function refreshNow() {
  identity_();
  let result;
  try {
    result = syncFreePeriods();
  } catch (error) {
    const issue = classifyFailure_(error);
    return {
      message: issue.message,
      needsAttention: !issue.retryable,
      retrying: issue.retryable,
      calendarUrl: calendarUrl_(
        PropertiesService.getUserProperties().getProperty('OUTPUT_CALENDAR_ID')
      )
    };
  }
  return {
    message: result.message,
    calendarUrl: calendarUrl_(
      PropertiesService.getUserProperties().getProperty('OUTPUT_CALENDAR_ID')
    ),
    skipped: result.skipped || [],
    lastSync: result.lastSync,
    busy: !!result.busy,
    diagnostics: result.diagnostics
  };
}

// Pause this account without deleting its free periods.
function pauseUpdates() {
  identity_();
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return busyResponse_();
  try {
    PropertiesService.getUserProperties().setProperty('ENABLED', 'no');
    ScriptApp.getProjectTriggers()
      .filter((t) =>
        ['syncFreePeriods', 'calendarChanged'].includes(t.getHandlerFunction())
      )
      .forEach((t) => ScriptApp.deleteTrigger(t));
  } finally {
    lock.releaseLock();
  }
  monitor_('paused', 'Automatic updates paused');
  return {
    message:
      'Automatic updates paused. Existing entries remain in your calendar.'
  };
}

// Process one date range, save progress, and leave the rest for the next run.
function syncFreePeriods(e) {
  const startedAt = Date.now();
  const p = PropertiesService.getUserProperties();
  if (p.getProperty('ENABLED') !== 'yes')
    return { message: 'Updates are paused.' };
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  if (email !== p.getProperty('ACCOUNT_EMAIL')) {
    const error = new Error('Account mismatch. Open the website again.');
    monitor_('error', 'Checking account', error);
    throw error;
  }
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return busyResponse_();
  const diagnosticRun = diagnosticBegin_('syncFreePeriods', e);
  let stage = 'Preparing calendars';
  try {
    monitor_('running', stage);
    const retryAfter = Number(p.getProperty('NEXT_SYNC_AFTER') || 0);
    if (retryAfter > Date.now()) {
      monitor_('retrying', 'Waiting for scheduled retry');
      const savedIssue = p.getProperty('LAST_ISSUE')
        ? JSON.parse(p.getProperty('LAST_ISSUE'))
        : null;
      return {
        message:
          (savedIssue && savedIssue.category === 'temporary_service'
            ? 'Google is temporarily unavailable.'
            : 'Google temporarily limited requests.') +
          ' Progress is saved. Automatic checks will retry after ' +
          Utilities.formatDate(
            new Date(retryAfter),
            SCHOOL.timezone,
            'MMM d, h:mm:ss a'
          ) +
          ' Central.',
        retrying: true,
        pending: 0,
        setupPending: true,
        skipped: [],
        lastSync: p.getProperty('LAST_SYNC')
      };
    }
    if (!p.getProperty('OUTPUT_CALENDAR_ID'))
      throw new Error('Open the website and enable free periods.');
    const sources = diagnosticStep_('Reading selected calendars', () => sources_()),
      schoolId = schoolId_();
    diagnosticStep_('Installing automatic triggers', () => installTriggers_([schoolId].concat(sources.map((c) => c.id))));
    const today = Utilities.formatDate(
      new Date(),
      SCHOOL.timezone,
      'yyyy-MM-dd'
    );
    const selection = syncWindow_(today, p);
    const window = selection.window,
      nearby = selection.nearby;
    if (selection.fullState)
      p.setProperty('FULL_SCAN_STATE', JSON.stringify(selection.fullState));
    p.setProperty('SYNC_STARTED_AT', new Date(startedAt).toISOString());
    const startKey = window.start,
      endKey = window.end;
    const start = at_(startKey, '00:00'),
      end = at_(endKey, '00:00');
    stage = 'Reading letter-day calendar';
    p.setProperty('SYNC_STAGE', stage);
    monitor_('running', stage);
    const school = readCalendar_(schoolId, start, end, 'All LFA Events');
    stage = 'Reading personal and checked calendars';
    p.setProperty('SYNC_STAGE', stage);
    monitor_('running', stage);
    const sourceCounts = [];
    const personal = sources.flatMap((source) => {
      stage =
        'Reading calendar: ' +
        (source.summaryOverride || source.summary || 'Main calendar').slice(
          0,
          80
        );
      p.setProperty('SYNC_STAGE', stage);
      monitor_('running', stage);
      const events = sourceEvents_(source, start, end);
      sourceCounts.push({
        name: (source.summaryOverride || source.summary || 'Calendar').slice(
          0,
          100
        ),
        events: events.length
      });
      return events;
    });
    stage = 'Calculating free periods';
    p.setProperty('SYNC_STAGE', stage);
    monitor_('running', stage);
    const planned = plan_(startKey, endKey, school, personal);
    stage = 'Reading generated calendar';
    p.setProperty('SYNC_STAGE', stage);
    monitor_('running', stage);
    const output = outputCalendar_();
    const existing = readCalendar_(output, start, end, 'LFA Free Periods');
    color_(output);
    let added = 0,
      removed = 0,
      updated = 0;
    const desired = planned.events,
      plannedCount = desired.size;
    desired.forEach((want, key) => {
      want.extendedProperties = { private: { lfaApp: MARKER, lfaKey: key } };
    });
    const removals = [],
      changes = [];
    existing.forEach((event) => {
      const key = managedKey_(event);
      if (!key) return;
      const want = desired.get(key);
      if (!want) {
        removals.push(event);
        return;
      }
      const meta = (event.extendedProperties || {}).private || {};
      if (
        event.summary !== want.summary ||
        +new Date(event.start.dateTime) !== +new Date(want.start.dateTime) ||
        +new Date(event.end.dateTime) !== +new Date(want.end.dateTime) ||
        event.colorId ||
        event.transparency !== 'transparent' ||
        meta.lfaApp !== MARKER ||
        meta.lfaKey !== key
      ) {
        changes.push({ event: event, want: want });
      }
      desired.delete(key);
    });
    // Future entries first, while still supporting the whole August-May year.
    const priority = (a, b) => {
      const x = a.start.dateTime || a.start.date,
        y = b.start.dateTime || b.start.date;
      const xd = Utilities.formatDate(
        new Date(x),
        SCHOOL.timezone,
        'yyyy-MM-dd'
      );
      const yd = Utilities.formatDate(
        new Date(y),
        SCHOOL.timezone,
        'yyyy-MM-dd'
      );
      return (
        Number(xd < today) - Number(yd < today) || +new Date(x) - +new Date(y)
      );
    };
    removals.sort(priority);
    changes.sort((a, b) => priority(a.want, b.want));
    const additions = [...desired.values()].sort(priority);
    const room = () =>
      added + removed + updated < SCHOOL.maxMutationsPerRun &&
      Date.now() - startedAt < SCHOOL.maxRunMilliseconds;
    let ri = 0,
      ui = 0,
      ai = 0;
    // Remove newly blocked periods before spending quota on backfill.
    stage = 'Writing free-period changes';
    p.setProperty('SYNC_STAGE', stage);
    monitor_('running', stage);
    while (ri < removals.length && room()) {
      Calendar.Events.remove(output, removals[ri++].id);
      removed++;
    }
    while (ri === removals.length && ui < changes.length && room()) {
      const change = changes[ui++];
      Calendar.Events.update(change.want, output, change.event.id);
      updated++;
    }
    while (
      ri === removals.length &&
      ui === changes.length &&
      ai < additions.length &&
      room()
    ) {
      Calendar.Events.insert(additions[ai++], output);
      added++;
    }
    const pending =
      removals.length - ri + changes.length - ui + additions.length - ai;
    const lastSync = new Date().toISOString();
    p.setProperty('LAST_SYNC', lastSync);
    p.deleteProperty('LAST_ERROR');
    p.deleteProperty('LAST_ISSUE');
    p.deleteProperty('NEXT_SYNC_AFTER');
    p.deleteProperty('QUOTA_RETRY_COUNT');
    const academic = academicWindow_(today);
    let moreRanges = false,
      completedRanges = 0,
      totalRanges = 0;
    if (!nearby && selection.fullState) {
      const scan = selection.fullState;
      if (!pending) {
        scan.freeCount += plannedCount;
        scan.skippedCount += planned.skipped.length;
        scan.index++;
      }
      completedRanges = scan.index;
      totalRanges = scan.ranges.length;
      moreRanges = scan.index < scan.ranges.length;
      if (moreRanges) p.setProperty('FULL_SCAN_STATE', JSON.stringify(scan));
      else {
        p.deleteProperty('FULL_SCAN_STATE');
        p.setProperty(
          'FULL_SYNC_COMPLETE',
          academic.start + '/' + academic.end + '/' + output
        );
        p.setProperty('LAST_FULL_SYNC', lastSync);
        p.setProperty('FULL_FREE_COUNT', String(scan.freeCount));
        p.setProperty('FULL_SKIPPED_COUNT', String(scan.skippedCount));
      }
    } else if (!nearby && !pending) {
      p.setProperty(
        'FULL_SYNC_COMPLETE',
        academic.start + '/' + academic.end + '/' + output
      );
      p.setProperty('LAST_FULL_SYNC', lastSync);
      p.setProperty('FULL_FREE_COUNT', String(plannedCount));
      p.setProperty('FULL_SKIPPED_COUNT', String(planned.skipped.length));
    }
    const stalled = pending > 0 && added + removed + updated === 0;
    const diagnostics = {
      start: startKey,
      end: endKey,
      nearby: nearby,
      schoolEvents: school.length,
      sources: sourceCounts.slice(0, 40),
      planned: plannedCount,
      skipped: planned.skipped.length,
      added: added,
      removed: removed,
      updated: updated,
      pending: pending,
      moreRanges: moreRanges,
      completedRanges: completedRanges,
      totalRanges: totalRanges,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      stalled: stalled
    };
    p.setProperty('LAST_DIAGNOSTICS', JSON.stringify(diagnostics));
    p.setProperty('SYNC_STAGE', 'Finished current date range');
    const retryNotice = nearby && p.getProperty('NOTIFICATION_ERROR');
    const notification =
      pending || moreRanges
        ? ''
        : !nearby
          ? notifySetupComplete_(
              academic.start,
              academic.end,
              output,
              Number(p.getProperty('FULL_FREE_COUNT')),
              Number(p.getProperty('FULL_SKIPPED_COUNT'))
            )
          : retryNotice
            ? notifySetupComplete_(
                academic.start,
                academic.end,
                output,
                Number(p.getProperty('FULL_FREE_COUNT') || 0),
                Number(p.getProperty('FULL_SKIPPED_COUNT') || 0)
              )
            : '';
    const message =
      (nearby ? 'Nearby check: ' : 'Current setup range: ') +
      startKey +
      ' through ' +
      addDays_(endKey, -1) +
      '. Checked ' +
      (sources.length + 1) +
      ' calendars. ' +
      added +
      ' added, ' +
      updated +
      ' adjusted, ' +
      removed +
      ' removed.' +
      (pending
        ? ' ' + pending + ' changes remain in this date range.'
        : ' Current date range complete.') +
      (moreRanges
        ? ' School-year progress: ' +
          completedRanges +
          '/' +
          totalRanges +
          ' date ranges complete.'
        : '') +
      (stalled
        ? ' No changes were written despite pending work; check Executions for runtime or quota problems.'
        : '') +
      (notification ? '\n' + notification : '') +
      '\nLast successful check: ' +
      Utilities.formatDate(
        new Date(lastSync),
        SCHOOL.timezone,
        'MMM d, h:mm:ss a'
      ) +
      ' Central.';
    p.setProperty('LAST_STATUS', message);
    monitor_(
      stalled ? 'stalled' : pending || moreRanges ? 'in_progress' : 'idle',
      'Finished current date range',
      null,
      planned.skipped
    );
    return {
      message: message,
      skipped: planned.skipped,
      lastSync: lastSync,
      pending: pending,
      setupPending: !!(pending || moreRanges),
      diagnostics: diagnostics
    };
  } catch (error) {
    p.setProperty('LAST_ERROR', String(error.message || error));
    const issue = classifyFailure_(error);
    if (issue.retryable) {
      const attempt = Math.min(
        6,
        Number(p.getProperty('QUOTA_RETRY_COUNT') || 0) + 1
      );
      const delay =
        Math.min(15 * 60000, 30000 * Math.pow(2, attempt - 1)) +
        Math.floor(Math.random() * 15000);
      p.setProperty('QUOTA_RETRY_COUNT', String(attempt));
      p.setProperty('NEXT_SYNC_AFTER', String(Date.now() + delay));
      issue.retryAfter = new Date(Date.now() + delay).toISOString();
    }
    issue.stage = stage;
    p.setProperty('LAST_ISSUE', JSON.stringify(issue));
    monitor_(issue.retryable ? 'retrying' : 'error', stage, error);
    throw error;
  } finally {
    diagnosticFinish_(diagnosticRun);
    lock.releaseLock();
  }
}

// Rate limits may use HTTP 403, so classify them before permission failures.
// Delay future trigger attempts; never sleep while holding a user's lock.
// Turn a Google error into a message the teacher can understand.
function classifyFailure_(error) {
  const text = String((error && (error.message || error)) || '');
  if (/429|rate.?limit|quota|too many|usageLimits/i.test(text))
    return {
      category: 'rate_limit',
      retryable: true,
      message:
        'Google temporarily limited calendar requests. Your progress is saved and automatic updates will retry.'
    };
  if (
    /\b(500|502|503|504)\b|backend.?error|internal error|service unavailable|temporarily unavailable|timed? out|timeout|connection reset|network error/i.test(
      text
    )
  )
    return {
      category: 'temporary_service',
      retryable: true,
      message:
        'Google is temporarily unavailable. Your progress is saved and automatic updates will retry.'
    };
  if (
    /401|403|permission|authoriz|forbidden|access denied|must be shared|busy-only access/i.test(
      text
    )
  )
    return {
      category: 'access',
      retryable: false,
      message:
        'Calendar access needs attention. Open the app with your LFA account, approve requested permissions, and check sharing for your selected calendars.'
    };
  if (/404|not found|calendar.*unavailable/i.test(text))
    return {
      category: 'missing_calendar',
      retryable: false,
      message:
        'A calendar could not be found. Check that your selected calendars still exist and are shared with your LFA account.'
    };
  return {
    category: 'update_failure',
    retryable: false,
    message:
      'This update needs attention. Progress already written is kept. Check the diagnostic status before trying again.'
  };
}

// Fill the year first. Once complete, ordinary checks read only today plus
// the next 35 days. Six-hour full passes keep farther-out dates reconciled.
// Choose the next setup range, or a nearby range after setup is done.
function syncWindow_(today, p) {
  const year = academicWindow_(today);
  const key =
    year.start + '/' + year.end + '/' + p.getProperty('OUTPUT_CALENDAR_ID');
  const last = Date.parse(p.getProperty('LAST_FULL_SYNC') || '');
  let state;
  try {
    state = JSON.parse(p.getProperty('FULL_SCAN_STATE') || 'null');
  } catch (ignored) {}
  const valid =
    state &&
    state.key === key &&
    Array.isArray(state.ranges) &&
    state.index >= 0 &&
    state.index < state.ranges.length;
  if (
    valid ||
    !SCHOOL.nearbyDays ||
    p.getProperty('FULL_SYNC_COMPLETE') !== key ||
    !Number.isFinite(last) ||
    Date.now() - last >= SCHOOL.fullCheckMinutes * 60000
  ) {
    if (!valid) {
      const split = today > year.start && today < year.end ? today : year.start;
      const ranges = [];
      for (const span of [
        [split, year.end],
        [year.start, split]
      ]) {
        for (let start = span[0]; start < span[1]; ) {
          const next = addDays_(start, SCHOOL.scanChunkDays);
          const end = next < span[1] ? next : span[1];
          ranges.push({ start: start, end: end });
          start = end;
        }
      }
      state = {
        key: key,
        ranges: ranges,
        index: 0,
        freeCount: 0,
        skippedCount: 0
      };
    }
    return {
      window: state.ranges[state.index],
      nearby: false,
      fullState: state
    };
  }
  const start = today > year.start ? today : year.start;
  const end = addDays_(today, SCHOOL.nearbyDays + 1);
  if (end <= start) return { window: year, nearby: false };
  return {
    window: { start: start, end: end < year.end ? end : year.end },
    nearby: true
  };
}

// Called under the per-user sync lock, only after all planned writes finish.
// One confirmation per school-year/output pair, not one email per meeting.
// Email the teacher after all planned setup changes are finished.
function notifySetupComplete_(
  startKey,
  endKey,
  outputId,
  freeCount,
  skippedCount
) {
  const p = PropertiesService.getUserProperties();
  const key = startKey + '/' + outputId;
  if (p.getProperty('NOTIFIED_SETUP') === key)
    return 'Setup confirmation email has been sent to your LFA account.';
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  if (
    email !== p.getProperty('ACCOUNT_EMAIL') ||
    !email.endsWith('@' + SCHOOL.allowedDomain)
  )
    throw new Error('Cannot notify a different account.');
  try {
    if (MailApp.getRemainingDailyQuota() < 1)
      throw new Error('Email quota is temporarily unavailable.');
    MailApp.sendEmail({
      to: email,
      name: 'LFA Free Periods',
      subject: skippedCount
        ? 'LFA Free Periods: setup finished — some dates skipped'
        : 'Your LFA free periods are ready',
      body:
        'Your free-period setup has finished processing all currently planned changes.\n\n' +
        'School year: ' +
        startKey +
        ' through ' +
        addDays_(endKey, -1) +
        '\n' +
        'Free-period blocks calculated: ' +
        freeCount +
        '\n' +
        (skippedCount
          ? 'Dates skipped: ' +
            skippedCount +
            '. Missing/conflicting letter-day markers or unconfirmed special schedules prevent blocks on those dates. This email does not confirm coverage of every school date.\n'
          : '') +
        '\nOpen Google Calendar with your LFA account and keep LFA Free Periods checked:\n' +
        calendarUrl_(outputId) +
        '\n\nYou can keep the website closed. Automatic checks continue while authorization, triggers and Google quotas permit. Newly booked meetings remove overlapping free blocks after a successful update.'
    });
    p.setProperty('NOTIFIED_SETUP', key);
    p.deleteProperty('NOTIFICATION_ERROR');
    return 'Setup confirmation email sent to your LFA account.';
  } catch (error) {
    p.setProperty('NOTIFICATION_ERROR', String(error.message || error));
    return 'Your calendar update finished. The confirmation email is delayed; we will retry on the next successful check.';
  }
}

function managedKey_(event) {
  const meta = (event.extendedProperties || {}).private || {};
  if (
    meta.lfaApp === MARKER &&
    /^\d{4}-\d{2}-\d{2}\/[1-8]$/.test(meta.lfaKey || '')
  )
    return meta.lfaKey;
  // Older descriptions may contain spaces, HTML, or altered line breaks.
  const text = (event.description || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ');
  const match = text.match(
    /\bLFA_FREE_PERIODS_V1\s+(\d{4}-\d{2}-\d{2}\/[1-8])\b/
  );
  return match ? match[1] : null;
}

function events_(id, start, end) {
  let result = [],
    token;
  do {
    const page = Calendar.Events.list(id, {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      timeZone: SCHOOL.timezone,
      singleEvents: true,
      showDeleted: false,
      maxResults: 2500,
      pageToken: token
    });
    result = result.concat(page.items || []);
    token = page.nextPageToken;
  } while (token);
  const email = Session.getEffectiveUser().getEmail().toLowerCase();
  return result.filter(
    (e) =>
      e.status !== 'cancelled' &&
      !(e.attendees || []).some(
        (a) =>
          (a.self || (a.email || '').toLowerCase() === email) &&
          a.responseStatus === 'declined'
      )
  );
}
function color_(id) {
  ensureOutputListed_(id);
  Calendar.CalendarList.patch(
    {
      backgroundColor: SCHOOL.lightGray,
      foregroundColor: '#000000',
      selected: true
    },
    id,
    { colorRgbFormat: true }
  );
}
function calendarUrl_(id) {
  // Open Calendar for the authorized account. A cid link can launch an
  // Add calendar dialog, especially when account 0 is a personal account.
  return (
    'https://calendar.google.com/calendar/r?authuser=' +
    encodeURIComponent(Session.getEffectiveUser().getEmail().toLowerCase())
  );
}
function range_(e) {
  return [
    e.start.dateTime ? new Date(e.start.dateTime) : at_(e.start.date, '00:00'),
    e.end.dateTime ? new Date(e.end.dateTime) : at_(e.end.date, '00:00')
  ];
}
function overlaps_(a, b, c, d) {
  return +a < +d && +c < +b;
}
// Read the letter day and ignore extra notes in the title.
function letter_(s) {
  // Read the leading A-G day marker; ignore descriptive suffixes, including
  // "(Tuesday with Break)" and "with (Tuesday with Break)".
  if (typeof s !== 'string') return null;
  const text = s.trim();
  const m = text.match(
    /^(?:([A-G])\s*[-\u2010-\u2015\u2212]?\s*day\b|day\s*[-\u2010-\u2015\u2212]?\s*([A-G])\b)/i
  );
  if (!m) return null;
  const letter = (m[1] || m[2]).toUpperCase();
  // A title explicitly containing another letter-day marker is ambiguous.
  const other =
    text
      .slice(m[0].length)
      .match(
        /\b(?:([A-G])\s*[-\u2010-\u2015\u2212]?\s*day\b|day\s*[-\u2010-\u2015\u2212]?\s*([A-G])\b)/gi
      ) || [];
  if (
    other.some((value) => {
      const match = value.match(
        /^(?:([A-G])\s*[-\u2010-\u2015\u2212]?\s*day|day\s*[-\u2010-\u2015\u2212]?\s*([A-G]))/i
      );
      return (match[1] || match[2]).toUpperCase() !== letter;
    })
  )
    return null;
  return letter;
}
// Build free periods only where no selected calendar overlaps the block.
function plan_(today, endKey, schoolEvents, personalEvents) {
  const desired = new Map(),
    skipped = [];
  const overrides = Object.assign({}, SCHOOL.overrides, storedOverrides_());
  for (let key = today; key < endKey; key = addDays_(key, 1)) {
    const weekday = new Date(key + 'T12:00:00Z').getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const a = at_(key, '00:00'),
      b = at_(addDays_(key, 1), '00:00');
    const onDate = (e) => {
      const r = range_(e);
      return overlaps_(a, b, r[0], r[1]);
    };
    const school = schoolEvents.filter(onDate),
      personal = personalEvents.filter(onDate);
    const overridden = Object.prototype.hasOwnProperty.call(overrides, key);
    if (overridden && overrides[key] === null) continue;
    if (
      !overridden &&
      school.some((e) => SCHOOL.noSchoolPattern.test(e.summary || ''))
    )
      continue;
    const letters = [
      ...new Set(
        school
          .filter((e) => e.start.date)
          .map((e) => letter_(e.summary))
          .filter(Boolean)
      )
    ];
    if (letters.length !== 1) {
      skipped.push(key + ': no unique letter-day marker');
      continue;
    }
    if (
      !overridden &&
      school.some((e) => SCHOOL.specialSchedulePattern.test(e.summary || ''))
    ) {
      skipped.push(key + ': special bell schedule needs review');
      continue;
    }
    if (
      personal.some(
        (e) => e.start.date && SCHOOL.absencePattern.test(e.summary || '')
      )
    )
      continue;
    const letter = letters[0],
      asm =
        SCHOOL.fTuesdayAsmDates.includes(key) ||
        school.some(
          (e) =>
            e.start.dateTime &&
            /\b(ASM|all[ -]school meeting)\b/i.test(e.summary || '')
        );
    const slots = overridden
      ? overrides[key]
      : bellSchedule_(letter, weekday, asm);
    const busy = school
      .concat(personal)
      .filter((e) => e.start.dateTime)
      .map(range_);
    slots.forEach((slot, index) => {
      const start = at_(key, slot[0]),
        end = at_(key, slot[1]);
      if (!(end > start)) throw new Error('Invalid bell schedule: ' + key);
      if (busy.some((r) => overlaps_(start, end, r[0], r[1]))) return;
      const eventKey = key + '/' + (index + 1);
      desired.set(eventKey, {
        summary: 'Free Period ' + letter + (index + 1),
        start: { dateTime: start.toISOString(), timeZone: SCHOOL.timezone },
        end: { dateTime: end.toISOString(), timeZone: SCHOOL.timezone },
        description:
          MARKER +
          '\n' +
          eventKey +
          '\nCalculated from your selected calendars, All LFA Events, and the LFA bell schedule.',
        transparency: 'transparent',
        reminders: { useDefault: false }
      });
    });
  }
  return { events: desired, skipped: skipped };
}
// Choose the bell times for the letter day and actual weekday.
function bellSchedule_(letter, weekday, asm) {
  const t = SCHOOL.bellTimes;
  if (letter === 'G') return t.lateMorning;
  if (letter === 'D') return t.lateMorning.concat(t.normalAfternoon);
  if (letter === 'F' && (weekday !== 2 || asm))
    return t.normalMorning.concat(t.asmAfternoon);
  return t.normalMorning.concat(
    weekday === 2 ? t.tuesdayAfternoon : t.normalAfternoon
  );
}
function addDays_(key, n) {
  const d = new Date(key + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function at_(key, time) {
  const offset = Utilities.formatDate(
    new Date(key + 'T18:00:00Z'),
    SCHOOL.timezone,
    'Z'
  );
  return new Date(
    key + 'T' + time + ':00' + offset.slice(0, 3) + ':' + offset.slice(3)
  );
}

function admin_() {
  if (!SCHOOL.adminEmails.includes(identity_()))
    throw new Error(
      'Only a school schedule administrator can change shared bell times.'
    );
}
function dateKey_(key) {
  if (
    typeof key !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(key) ||
    new Date(key + 'T12:00:00Z').toISOString().slice(0, 10) !== key
  )
    throw new Error('Choose a valid date.');
  return key;
}
function getDateSchedule(key) {
  admin_();
  dateKey_(key);
  const school = events_(
    schoolId_(),
    at_(key, '00:00'),
    at_(addDays_(key, 1), '00:00')
  );
  const letters = [
    ...new Set(
      school
        .filter((e) => e.start.date)
        .map((e) => letter_(e.summary))
        .filter(Boolean)
    )
  ];
  if (letters.length !== 1)
    throw new Error(
      'This date needs exactly one A–G day marker in All LFA Events first.'
    );
  const letter = letters[0],
    weekday = new Date(key + 'T12:00:00Z').getUTCDay();
  const asm =
    SCHOOL.fTuesdayAsmDates.includes(key) ||
    school.some(
      (e) =>
        e.start.dateTime &&
        /\b(ASM|all[ -]school meeting)\b/i.test(e.summary || '')
    );
  const all = storedOverrides_();
  const has = Object.prototype.hasOwnProperty.call(all, key);
  return {
    date: key,
    letter: letter,
    closed: has && all[key] === null,
    custom: has,
    slots:
      has && all[key] !== null ? all[key] : bellSchedule_(letter, weekday, asm)
  };
}
function saveDateSchedule(key, slots) {
  admin_();
  dateKey_(key);
  if (slots !== null) {
    if (!Array.isArray(slots) || slots.length < 1 || slots.length > 8)
      throw new Error('Supply 1–8 periods.');
    let prior = '00:00';
    slots.forEach((slot) => {
      if (
        !Array.isArray(slot) ||
        slot.length !== 2 ||
        slot.some(
          (t) => typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)
        ) ||
        slot[1] <= slot[0] ||
        slot[0] < prior
      )
        throw new Error(
          'Period times must be valid, ordered, and non-overlapping.'
        );
      prior = slot[1];
    });
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    PropertiesService.getScriptProperties().setProperty(
      'OVERRIDE_' + key,
      JSON.stringify(slots)
    );
  } finally {
    lock.releaseLock();
  }
  return {
    message:
      'School schedule saved for ' +
      key +
      '. Each user receives it on their next successful update. Update the source class events to match these times too.'
  };
}
function resetDateSchedule(key) {
  admin_();
  dateKey_(key);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    PropertiesService.getScriptProperties().deleteProperty('OVERRIDE_' + key);
  } finally {
    lock.releaseLock();
  }
  return {
    message: 'Custom schedule removed. This date now uses the regular rules.'
  };
}

function storedOverrides_() {
  const props = PropertiesService.getScriptProperties().getProperties(),
    all = {};
  Object.keys(props)
    .filter((k) => k.startsWith('OVERRIDE_'))
    .forEach((k) => {
      all[k.slice(9)] = JSON.parse(props[k]);
    });
  return all;
}

// A calendar resource and the user's calendar-list entry are separate.
// Reuse the existing calendar; add its missing list entry before checking it.
function ensureOutputListed_(id) {
  try {
    return Calendar.CalendarList.get(id);
  } catch (error) {
    if (!/\b404\b|not found/i.test(String(error.message || error))) throw error;
  }
  // Confirm that the calendar itself still exists and is accessible.
  // Do not create a duplicate or erase its saved ID on an access failure.
  Calendar.Calendars.get(id);
  const entry = Calendar.CalendarList.insert({ id: id, selected: true });
  return entry.accessRole ? entry : Calendar.CalendarList.get(id);
}

// Busy-only calendars are supported without requesting event details.
function sourceEvents_(source, start, end) {
  if (source.accessRole !== 'freeBusyReader') {
    return readCalendar_(
      source.id,
      start,
      end,
      source.summary || 'your main calendar'
    );
  }
  // The free/busy endpoint cannot accept a full academic year in one call.
  // Read consecutive 28-day windows and combine all busy intervals.
  const chunkMilliseconds = 28 * 24 * 60 * 60 * 1000;
  const output = [],
    seen = new Set();
  for (let cursor = +start; cursor < +end; ) {
    const next = Math.min(cursor + chunkMilliseconds, +end);
    let result;
    try {
      result = Calendar.Freebusy.query({
        timeMin: new Date(cursor).toISOString(),
        timeMax: new Date(next).toISOString(),
        timeZone: SCHOOL.timezone,
        items: [{ id: source.id }]
      });
    } catch (error) {
      throw new Error(
        'Could not check availability for ' +
          (source.summary || 'a busy-only calendar') +
          ': ' +
          String(error.message || error)
      );
    }
    const calendar = (result.calendars || {})[source.id];
    if (!calendar || (calendar.errors || []).length) {
      throw new Error(
        'Could not read availability for ' +
          (source.summary || 'a visible busy-only calendar') +
          '. Check its Calendar sharing permissions.'
      );
    }
    (calendar.busy || []).forEach((block) => {
      const key = block.start + '/' + block.end;
      if (seen.has(key)) return;
      seen.add(key);
      output.push({
        start: { dateTime: block.start },
        end: { dateTime: block.end }
      });
    });
    cursor = next;
  }
  return output;
}

function calendarChanged() {
  // A calendar-change trigger signals a change; rebuild the current window.
  return syncFreePeriods();
}

// Keep this account’s background checks and calendar watches in place.
function installTriggers_(sourceIds) {
  const p = PropertiesService.getUserProperties();
  let all = ScriptApp.getProjectTriggers();
  let clocks = all.filter((t) => t.getHandlerFunction() === 'syncFreePeriods');
  const version = 'visible-calendars-one-minute-v1';
  if (p.getProperty('TRIGGER_VERSION') !== version || !clocks.length) {
    clocks.forEach((t) => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('syncFreePeriods')
      .timeBased()
      .everyMinutes(SCHOOL.refreshMinutes)
      .create();
    p.setProperty('TRIGGER_VERSION', version);
  } else clocks.slice(1).forEach((t) => ScriptApp.deleteTrigger(t));
  all = ScriptApp.getProjectTriggers();
  const other = all.filter(
    (t) =>
      !['syncFreePeriods', 'calendarChanged'].includes(t.getHandlerFunction())
  );
  const maximum = Math.max(0, 19 - other.length);
  const ids = [...new Set(sourceIds)].slice(0, maximum);
  const current = new Set();
  all
    .filter((t) => t.getHandlerFunction() === 'calendarChanged')
    .forEach((t) => {
      const id = t.getTriggerSourceId();
      if (!ids.includes(id) || current.has(id)) ScriptApp.deleteTrigger(t);
      else current.add(id);
    });
  const now = Date.now();
  ids
    .filter((id) => !current.has(id))
    .forEach((id) => {
      const key = 'WATCH_RETRY_' + encodeURIComponent(id);
      if (Number(p.getProperty(key) || 0) > now) return;
      try {
        ScriptApp.newTrigger('calendarChanged')
          .forUserCalendar(id)
          .onEventUpdated()
          .create();
        p.deleteProperty(key);
      } catch (error) {
        // Unsupported watch or policy restriction: the minute check still reads it.
        p.setProperty(key, String(now + 6 * 60 * 60 * 1000));
      }
    });
  diagnosticVerifyTriggers_();
}

function notFound_(error) {
  return /\b404\b|not found/i.test(String(error.message || error));
}
function readCalendar_(id, start, end, label) {
  try {
    return events_(id, start, end);
  } catch (error) {
    if (notFound_(error))
      throw new Error(
        'Cannot access ' +
          label +
          '. Its calendar ID may have changed or your account may not have permission. Check Google Calendar sharing/settings.'
      );
    throw new Error(
      'Could not read ' + label + ': ' + String(error.message || error)
    );
  }
}
function outputCalendar_() {
  const p = PropertiesService.getUserProperties();
  let id = p.getProperty('OUTPUT_CALENDAR_ID');
  if (id) {
    try {
      const entry = ensureOutputListed_(id);
      if (entry.accessRole !== 'owner')
        throw new Error(
          'The saved free-period calendar is not owned by this account.'
        );
      return id;
    } catch (error) {
      if (!notFound_(error)) throw error;
      // Only replace this user's unavailable output. Never alter source calendars.
      p.setProperty('PREVIOUS_OUTPUT_CALENDAR_ID', id);
    }
  }
  const created = Calendar.Calendars.insert({
    summary: 'LFA Free Periods',
    timeZone: SCHOOL.timezone,
    description: 'Automatically calculated free periods.'
  });
  id = created.id;
  p.setProperty('OUTPUT_CALENDAR_ID', id);
  const entry = ensureOutputListed_(id);
  if (entry.accessRole !== 'owner')
    throw new Error('Could not register your new free-period calendar.');
  return id;
}

function academicWindow_(today) {
  const year = Number(today.slice(0, 4)),
    month = Number(today.slice(5, 7));
  // In June/July, prepare the upcoming August-May school year.
  const firstYear = month >= 6 ? year : year - 1;
  return { start: firstYear + '-08-01', end: firstYear + 1 + '-06-01' };
}

function busyResponse_() {
  const p = PropertiesService.getUserProperties();
  const id = p.getProperty('OUTPUT_CALENDAR_ID');
  return {
    busy: true,
    message:
      'Your calendar is already updating. Please give it a moment; the update will continue automatically.',
    calendarUrl: id ? calendarUrl_(id) : null,
    lastSync: p.getProperty('LAST_SYNC'),
    skipped: []
  };
}

// Shared, bounded summaries only. Every public reader checks the signed-in
// admin on the server; private helpers cannot be invoked by google.script.run.
// Each account writes only its own key, avoiding a shared read/modify/write map.
// Only let an approved admin open the dashboard.
function getAdminUrl() {
  admin_();
  return ScriptApp.getService().getUrl() + '?admin=1';
}
// Save a small status record for this account. Reporting must not stop calendar work.
function monitor_(state, stage, error, skipped) {
  try {
    const email = Session.getEffectiveUser().getEmail().toLowerCase();
    if (!email.endsWith('@' + SCHOOL.allowedDomain)) return;
    const p = PropertiesService.getUserProperties(),
      shared = PropertiesService.getScriptProperties();
    const key = 'MONITOR_V1_' + email,
      now = new Date().toISOString();
    const old = safeMonitorRecord_(JSON.parse(shared.getProperty(key) || '{}'));
    const parse = (k) => {
      try {
        return JSON.parse(p.getProperty(k) || 'null');
      } catch (e) {
        return null;
      }
    };
    const d = parse('LAST_DIAGNOSTICS'),
      scan = parse('FULL_SCAN_STATE');
    const issue = error ? classifyFailure_(error) : parse('LAST_ISSUE');
    const diagnostic = diagnosticReport_(old, state, stage, error);
    stage = diagnostic.failureStage || stage;
    const academic = academicWindow_(
      Utilities.formatDate(new Date(), SCHOOL.timezone, 'yyyy-MM-dd')
    );
    const setupKey =
      academic.start +
      '/' +
      academic.end +
      '/' +
      p.getProperty('OUTPUT_CALENDAR_ID');
    const completed = p.getProperty('FULL_SYNC_COMPLETE') === setupKey;
    const record = {
      diagnostic: diagnostic,
      email: email,
      firstSeen: old.firstSeen || now,
      updatedAt: now,
      requestedAt: state === 'requested' ? now : old.requestedAt || null,
      state: state,
      stage: stage,
      enabled: p.getProperty('ENABLED') === 'yes',
      lastSuccessfulCheck: p.getProperty('LAST_SYNC'),
      lastFullScan: p.getProperty('LAST_FULL_SYNC'),
      setupPeriod: academic.start + '/' + academic.end,
      setupCompleted: completed,
      setupCompletedAt: p.getProperty('LAST_FULL_SYNC'),
      initialCompletionAt: completed
        ? (old.setupPeriod === academic.start + '/' + academic.end &&
            old.initialCompletionAt) ||
          p.getProperty('LAST_FULL_SYNC')
        : null,
      calculatedFullYear: Number(p.getProperty('FULL_FREE_COUNT') || 0),
      skippedFullYear: Number(p.getProperty('FULL_SKIPPED_COUNT') || 0),
      completedRanges: scan ? scan.index : d ? d.completedRanges : 0,
      totalRanges: scan ? scan.ranges.length : d ? d.totalRanges : 0,
      currentRange:
        (scan && scan.ranges[scan.index]) ||
        (d ? { start: d.start, end: d.end } : null),
      pending: d ? d.pending : null,
      planned: d ? d.planned : null,
      seconds: d ? d.seconds : null,
      retryAt: p.getProperty('NEXT_SYNC_AFTER'),
      confirmationEmail: p.getProperty('NOTIFICATION_ERROR')
        ? 'Delayed; automatic retry'
        : p.getProperty('NOTIFIED_SETUP')
          ? 'Send accepted by Google (delivery unverified)'
          : 'Not sent yet',
      lastIssue: old.lastIssue || null,
      history: old.history || []
    };
    if (error || state === 'stalled') {
      record.lastIssue = {
        at: now,
        stage: stage,
        category:
          state === 'stalled'
            ? 'work_budget'
            : /unable to talk to trigger service/i.test(
                  String((error && (error.message || error)) || '')
                )
              ? 'trigger_service'
              : /server error occurred/i.test(String((error && (error.message || error)) || ''))
                ? 'temporary_service'
                : issue.category,
        message:
          state === 'stalled'
            ? 'Read/calculation work used the work budget; pending calendar changes were not written.'
            : issue.message,
        technical: error ? diagnosticTechnical_(error) : null,
        code: error
          ? (String(error.message || error).match(
              /\b(400|401|403|404|409|429|500|502|503|504)\b/
            ) || [])[1] || null
          : null
      };
    }
    // Preserve the last failure after recovery so the admin can trace it.
    if (old.state !== state || old.stage !== stage || state === 'requested' || error) {
      record.history.unshift({ at: now, state: state, stage: stage });
      record.history = record.history.slice(0, 6);
    }
    // ASCII encoding makes the byte cap deterministic even for Unicode names.
    const encode = () =>
      JSON.stringify(safeMonitorRecord_(record)).replace(
        /[\u007f-\uffff]/g,
        (c) => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4)
      );
    let json = encode();
    if (json.length > 6500) {
      record.history = record.history.slice(0, 3);
      json = encode();
    }
    shared.setProperty(key, json);
    p.deleteProperty('MONITOR_ERROR');
  } catch (reportError) {
    // Dashboard failures must never interrupt calendar processing.
    try {
      PropertiesService.getUserProperties().setProperty(
        'MONITOR_ERROR',
        'Admin status reporting failed.'
      );
    } catch (ignore) {}
  }
}
// Read the saved account reports for the admin table.
function getAdminStatus() {
  admin_();
  const shared = PropertiesService.getScriptProperties();
  const all = shared.getProperties(),
    now = Date.now();
  const users = [];
  Object.keys(all)
    .filter((k) => k.startsWith('MONITOR_V1_'))
    .forEach((key) => {
      try {
        const row = safeMonitorRecord_(JSON.parse(all[key]));
        // Clean old shared reports too, including accounts that have stopped running.
        const safeJSON = JSON.stringify(row);
        if (safeJSON !== all[key]) {
          try {
            shared.setProperty(key, safeJSON);
          } catch (ignore) {}
        }
        row.ageMinutes = Math.max(
          0,
          Math.floor((now - Date.parse(row.updatedAt)) / 60000)
        );
        row.attention = ['error', 'stalled'].includes(row.state);
        row.displayState = row.state;
        const recovered = row.lastIssue && row.lastSuccessfulCheck &&
          Date.parse(row.lastSuccessfulCheck) > Date.parse(row.lastIssue.at);
        row.recoveredAt = recovered ? row.lastSuccessfulCheck : null;
        row.health = recovered ? 'Recovered after error' :
          row.attention ? 'Needs attention' :
          row.state === 'retrying' ? 'Waiting to retry' :
          row.state === 'running' ? 'Running' : 'No active issue recorded';
        if (recovered && !['error', 'stalled'].includes(row.state)) row.displayState = row.health;
        row.nextAction = diagnosticNextAction_(row);
        if (row.state === 'running' && row.ageMinutes > 10) {
          row.displayState = 'No recent heartbeat';
          row.attention = true;
        } else if (
          row.enabled &&
          row.ageMinutes > 30 &&
          row.state !== 'paused'
        ) {
          row.displayState = 'No recent check';
          row.attention = true;
        }
        if (row.attention && /No recent/.test(row.displayState)) {
          row.health = row.displayState;
          row.nextAction = 'Inspect Apps Script Executions at the last run start time. A missing report does not establish the cause.';
        }
        // A stale heartbeat is a symptom, not proof of a timeout or its cause.
        users.push(row);
      } catch (ignore) {}
    });
  users.sort(
    (a, b) =>
      Number(b.attention) - Number(a.attention) ||
      a.email.localeCompare(b.email)
  );
  return { generatedAt: new Date(now).toISOString(), users: users };
}

// Keep only technical status fields. Never return source calendar names or IDs.
function safeMonitorRecord_(raw) {
  const stamp = (value) =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
      ? value
      : null;
  const count = (value) =>
    Number.isFinite(Number(value)) && value !== null && value !== undefined
      ? Math.max(0, Number(value))
      : null;
  const state = (value) =>
    [
      'requested',
      'running',
      'retrying',
      'in_progress',
      'idle',
      'stalled',
      'error',
      'paused'
    ].includes(value)
      ? value
      : 'unknown';
  const stage = (value) => {
    const text = String(value || '');
    if (/^Reading calendar:|^Reading personal/.test(text))
      return 'Checking availability';
    const stages = [
      'Setup requested',
      'Activation / initial update',
      'Preparing calendars',
      'Reading letter-day calendar',
      'Calculating free periods',
      'Reading generated calendar',
      'Writing free-period changes',
      'Finished current date range',
      'Waiting for scheduled retry',
      'Automatic updates paused',
      'Checking account',
      'Checking school-calendar access',
      'Reading selected calendars',
      'Checking availability',
      'Preparing output calendar',
      'Installing automatic triggers'
    ];
    return stages.includes(text) ? text : 'Processing update';
  };
  const causes = {
    access:
      'Access or authorization needs attention. Ask the user to review permissions.',
    missing_calendar:
      'A required calendar is unavailable. Ask the user to review their calendar access.',
    rate_limit:
      'Google temporarily limited requests. A later attempt may succeed.',
    temporary_service: 'A Google service was temporarily unavailable.',
    trigger_service: 'The background-trigger service could not be reached.',
    work_budget:
      'The work budget was used before pending changes could be written.',
    update_failure:
      'The update stopped with an unclassified error. Check Apps Script Executions.'
  };
  let issue = null;
  if (raw.lastIssue) {
    const value = raw.lastIssue,
      category = Object.prototype.hasOwnProperty.call(causes, value.category)
        ? value.category
        : 'update_failure';
    issue = {
      technical: diagnosticSafeTechnical_(value.technical),
      at: stamp(value.at),
      stage: stage(value.stage),
      category: category,
      message: causes[category],
      code: /^(400|401|403|404|409|429|500|502|503|504)$/.test(
        String(value.code)
      )
        ? String(value.code)
        : null
    };
  }
  const period = String(raw.setupPeriod || raw.setupKey || '')
    .split('/')
    .slice(0, 2)
    .join('/');
  const date = (value) =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : null;
  const mail = [
    'Delayed; automatic retry',
    'Send accepted by Google (delivery unverified)',
    'Not sent yet'
  ];
  return {
    diagnostic: diagnosticSafeReport_(raw.diagnostic),
    email:
      typeof raw.email === 'string' && /^[^\s@]+@lfanet\.org$/.test(raw.email)
        ? raw.email
        : 'Unknown account',
    firstSeen: stamp(raw.firstSeen),
    updatedAt: stamp(raw.updatedAt),
    requestedAt: stamp(raw.requestedAt),
    state: state(raw.state),
    stage: stage(raw.stage),
    enabled: raw.enabled === true,
    lastSuccessfulCheck: stamp(raw.lastSuccessfulCheck),
    lastFullScan: stamp(raw.lastFullScan),
    setupPeriod: /^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/.test(period)
      ? period
      : null,
    setupCompleted: raw.setupCompleted === true,
    setupCompletedAt: stamp(raw.setupCompletedAt),
    initialCompletionAt: stamp(raw.initialCompletionAt),
    calculatedFullYear: count(raw.calculatedFullYear),
    skippedFullYear: count(raw.skippedFullYear),
    completedRanges: count(raw.completedRanges),
    totalRanges: count(raw.totalRanges),
    currentRange: raw.currentRange
      ? { start: date(raw.currentRange.start), end: date(raw.currentRange.end) }
      : null,
    pending: count(raw.pending),
    planned: count(raw.planned),
    seconds: count(raw.seconds),
    retryAt: count(raw.retryAt),
    confirmationEmail: mail.includes(raw.confirmationEmail)
      ? raw.confirmationEmail
      : 'Not sent yet',
    lastIssue: issue,
    history: (Array.isArray(raw.history) ? raw.history : [])
      .slice(0, 6)
      .map((item) => ({
        at: stamp(item.at),
        state: state(item.state),
        stage: stage(item.stage)
      }))
  };
}

// Diagnostics are best-effort only: reporting must never change sync outcomes.
// Change this label when releasing source so reported lines can be matched to it.
const DIAGNOSTIC_BUILD = 'admin-diagnostics-2026-12-12-v1';
let diagnosticCurrent_ = null;
function diagnosticBegin_(fn, event) {
  try {
    diagnosticCurrent_ = {
      id: Utilities.getUuid(), functionName: fn,
      startedAt: new Date().toISOString(), finishedAt: null,
      triggerId: diagnosticId_(event && event.triggerUid),
      failureStage: null, failed: false
    };
    return diagnosticCurrent_;
  } catch (ignore) { diagnosticCurrent_ = null; return null; }
}
function diagnosticId_(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null;
}
function diagnosticStep_(stage, action) {
  monitor_('running', stage);
  try { return action(); }
  catch (error) {
    // Keep the earliest operation that caught the error, even if outer catches
    // later report a generic activation stage. Never attach private text.
    if (diagnosticCurrent_ && !diagnosticCurrent_.failureStage)
      diagnosticCurrent_.failureStage = stage;
    if (stage === 'Installing automatic triggers') {
      try {
        PropertiesService.getUserProperties().setProperty('DIAGNOSTIC_TRIGGERS',
          JSON.stringify({status:'installation_failed', checkedAt:new Date().toISOString(), clockIds:[], watchCount:null}));
      } catch (ignore) {}
    }
    throw error;
  }
}
function diagnosticFinish_(run) {
  try {
    if (!run || run !== diagnosticCurrent_) return;
    run.finishedAt = new Date().toISOString();
    const email = Session.getEffectiveUser().getEmail().toLowerCase();
    const shared = PropertiesService.getScriptProperties();
    const old = JSON.parse(shared.getProperty('MONITOR_V1_' + email) || '{}');
    monitor_(old.state || 'unknown', old.stage || 'Processing update');
  } catch (ignore) {}
}
function diagnosticVerifyTriggers_() {
  try {
    const triggers = ScriptApp.getProjectTriggers();
    const clocks = triggers.filter(t => t.getHandlerFunction() === 'syncFreePeriods');
    const clockIds = clocks.map(t => typeof t.getUniqueId === 'function' ? diagnosticId_(String(t.getUniqueId())) : null).filter(Boolean).slice(0,3);
    PropertiesService.getUserProperties().setProperty('DIAGNOSTIC_TRIGGERS', JSON.stringify({
      status: clocks.length ? 'verified_installed' : 'not_found',
      checkedAt:new Date().toISOString(), clockIds:clockIds,
      watchCount:triggers.filter(t => t.getHandlerFunction() === 'calendarChanged').length
    }));
  } catch (ignore) {
    // Keep the previous verification time; never claim a current verification.
  }
}
function diagnosticTechnical_(error) {
  // Discard the message, URLs, file paths and unknown function names entirely.
  const frames = [];
  const allowed = ['activate','activate_','refreshNow','syncFreePeriods','installTriggers_',
    'ensureSchoolSubscribed_','schoolId_','sources_','sourceEvents_','readCalendar_',
    'events_','outputCalendar_','ensureOutputListed_','color_','plan_','bellSchedule_',
    'syncWindow_','calendarChanged','notifySetupComplete_','identity_','at_',
    'diagnosticStep_','diagnosticVerifyTriggers_'];
  String(error && error.stack || '').split('\n').slice(0,40).forEach(line => {
    const match = line.match(/^\s*at\s+([A-Za-z_$][\w$]*)\s*\((Code(?:\.gs)?):(\d+)(?::(\d+))?\)\s*$/);
    if (!match || !allowed.includes(match[1]) || frames.length >= 6) return;
    frames.push({functionName:match[1], file:'Code.gs', line:Number(match[3]), column:match[4] ? Number(match[4]) : null});
  });
  return {build:DIAGNOSTIC_BUILD, frames:frames,
    runId:diagnosticCurrent_ ? diagnosticCurrent_.id : null,
    startedAt:diagnosticCurrent_ ? diagnosticCurrent_.startedAt : null,
    entryFunction:diagnosticCurrent_ ? diagnosticCurrent_.functionName : null
  };
}
function diagnosticSafeTechnical_(value) {
  if (!value || typeof value !== 'object') return null;
  // Reuse the same strict parser on older/tampered stored reports.
  const lines = (Array.isArray(value.frames) ? value.frames : []).slice(0,6).map(frame => {
    if (!frame || frame.file !== 'Code.gs' || !Number.isInteger(frame.line) || frame.line < 1 || frame.line > 100000) return '';
    const column = Number.isInteger(frame.column) && frame.column > 0 && frame.column < 100000 ? ':' + frame.column : '';
    return 'at ' + String(frame.functionName) + ' (Code.gs:' + frame.line + column + ')';
  });
  const safe = diagnosticTechnical_({stack:lines.join('\n')});
  safe.runId = diagnosticId_(value.runId);
  safe.startedAt = typeof value.startedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(value.startedAt) && Number.isFinite(Date.parse(value.startedAt)) ? value.startedAt : null;
  safe.entryFunction = ['activate','syncFreePeriods'].includes(value.entryFunction) ? value.entryFunction : null;
  safe.build = value.build === DIAGNOSTIC_BUILD ? value.build : 'Earlier or unknown build';
  return safe;
}
function diagnosticSafeReport_(value) {
  value = value && typeof value === 'object' ? value : {};
  const stamp = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
  const triggers = value.triggers || {};
  return {
    build: value.build === DIAGNOSTIC_BUILD ? value.build : 'Earlier or unknown build',
    runId:diagnosticId_(value.runId),
    functionName:['activate','syncFreePeriods'].includes(value.functionName) ? value.functionName : null,
    startedAt:stamp(value.startedAt), finishedAt:stamp(value.finishedAt),
    triggerId:diagnosticId_(value.triggerId),
    consecutiveFailures:Number.isInteger(value.consecutiveFailures) && value.consecutiveFailures >= 0 ? Math.min(value.consecutiveFailures,999) : 0,
    triggers:{
      status:['verified_installed','installation_failed','not_found'].includes(triggers.status) ? triggers.status : 'not_verified',
      checkedAt:stamp(triggers.checkedAt),
      clockIds:(Array.isArray(triggers.clockIds) ? triggers.clockIds : []).slice(0,3).map(diagnosticId_).filter(Boolean),
      watchCount:Number.isInteger(triggers.watchCount) && triggers.watchCount >= 0 ? Math.min(triggers.watchCount,20) : null
    }
  };
}
function diagnosticReport_(old, state, stage, error) {
  const run = diagnosticCurrent_;
  let triggers;
  try { triggers = JSON.parse(PropertiesService.getUserProperties().getProperty('DIAGNOSTIC_TRIGGERS') || 'null'); } catch (ignore) {}
  const result = Object.assign({}, old.diagnostic || {}, run ? {
    build:DIAGNOSTIC_BUILD, runId:run.id, functionName:run.functionName,
    startedAt:run.startedAt, finishedAt:run.finishedAt, triggerId:run.triggerId
  } : {});
  if (triggers) result.triggers = triggers;
  if (error) {
    // Outer activation catches should not count the same nested error twice.
    if (!run || !run.failed) result.consecutiveFailures = (result.consecutiveFailures || 0) + 1;
    if (run) run.failed = true;
  } else if (['idle','in_progress'].includes(state) && (!run || !run.failed)) {
    result.consecutiveFailures = 0;
  }
  const safe = diagnosticSafeReport_(result);
  if (error && run && run.failureStage) safe.failureStage = run.failureStage;
  return safe;
}
function diagnosticNextAction_(row) {
  if (row.recoveredAt && !['error','stalled'].includes(row.state))
    return row.setupCompleted ? 'A later check succeeded. Review skipped dates if needed.' : 'A later check succeeded; initial setup is still unfinished.';
  if (!row.lastIssue) return row.enabled ? 'No action indicated by the latest report.' : 'Ask the teacher to open the app and enable setup.';
  switch (row.lastIssue.category) {
    case 'access': return 'Ask the teacher to open the app and review authorization and school-calendar access.';
    case 'missing_calendar': return 'Ask the teacher to verify the required calendar is available in their account.';
    case 'trigger_service': return 'Check the trigger verification below. If no automatic trigger is verified, ask the teacher to reopen the app and start setup again.';
    case 'temporary_service': case 'rate_limit': return row.enabled && row.retryAt > Date.now() && row.diagnostic.triggers.status === 'verified_installed' ? 'A retry delay is recorded and a trigger was verified at the time shown. Check for a later successful run.' : 'Check the trigger status and later runs; an automatic retry is not confirmed.';
    case 'work_budget': return 'Inspect the last stage and run duration. Repeated no-progress checks need investigation.';
    default: return 'Inspect Apps Script Executions using the run start time and function below. The cause is not identified.';
  }
}
