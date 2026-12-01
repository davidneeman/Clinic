// The admin panel's setup walkthrough, and adding many clients at once.
//
// - The walkthrough ("מדריך הגדרה"): a few short questions, one at a time: the days and hours
//   he works, how long before a session it can still be booked, days off coming up, and his
//   clients from before the site. Each is saved as soon as he answers it, each can be skipped,
//   and everything stays changeable in its own tab afterwards.
// - Adding clients at once: a pasted list (a line per client: a name and a phone number, in any
//   order, from WhatsApp, Excel or a note), or a contacts file (.vcf) or a table (.csv). He sees
//   what was understood, unticks anyone who isn't a client, and adds the rest. A number already in
//   the list stays as it is. With them in the list, a "first treatment" from one of them is
//   marked before he approves it (worker/index.js → known_client).
//
// It only uses the panel's own buttons, fields and panels, so it looks like the rest of it.

import { api, el, t } from './site.js';
import { clearDraft, formatRange, loadDraft, rangeField, saveDraft, timeSelect, todayIn } from './admin-pickers.js';
import { asLines, IMPORT_CHUNK, parseClients, prettyPhone, readText } from './client-list.js';

// ---------------------------------------------------------------------------
// The form: paste a list or choose a file, see what's understood, add it
// ---------------------------------------------------------------------------

/**
 * @param {object} o
 * @param {string} o.id           a prefix for the fields' ids
 * @param {boolean} [o.heading]   with its own title (in the clients tab)
 * @param {() => void} [o.onClose]
 * @param {(result: {added:number, already:number}) => void} [o.onAdded]
 * @param {() => void} o.onUnauthorized
 */
export function clientImport({ id, heading = false, onClose, onAdded, onUnauthorized }) {
  const DRAFT = 'client-import';
  const area = el('textarea', { id: `${id}-list`, name: 'list', rows: 8, dir: 'auto', spellcheck: 'false', placeholder: t('admin.importPlaceholder') });
  const file = el('input', { id: `${id}-file`, type: 'file', accept: '.vcf,.csv,.txt,text/vcard,text/x-vcard,text/csv,text/plain' });
  const summary = el('p', { class: 'field-hint', role: 'status' });
  const list = el('div', { class: 'import-list' });
  const skippedBox = el('div');
  const alert = el('div', { role: 'status' });
  const add = el('button', { type: 'submit', class: 'btn btn-primary' }, t('admin.importAdd'));
  const unticked = new Set();
  let parsed = { clients: [], skipped: [], repeated: 0 };

  const draft = loadDraft(DRAFT);
  if (draft?.data?.text) area.value = draft.data.text;

  const chosen = () => parsed.clients.filter((c) => !unticked.has(c.phone));

  const update = () => {
    parsed = parseClients(area.value);
    const n = chosen().length;
    add.textContent = n ? t('admin.importAddN', { n }) : t('admin.importAdd');
    add.disabled = !n;
    summary.textContent = parsed.clients.length
      ? [t('admin.importFound', { n: parsed.clients.length }), parsed.repeated ? t('admin.importRepeated', { n: parsed.repeated }) : '', n < parsed.clients.length ? t('admin.importUnticked', { n: parsed.clients.length - n }) : '']
          .filter(Boolean)
          .join(' · ')
      : area.value.trim()
        ? t('admin.importNoneFound')
        : '';
    list.hidden = !parsed.clients.length;
    list.replaceChildren(
      ...(parsed.clients.length > 1
        ? [
            el(
              'div',
              { class: 'toolbar' },
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => (unticked.clear(), update()) }, t('admin.importAll')),
              el('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => (parsed.clients.forEach((c) => unticked.add(c.phone)), update()) }, t('admin.importNone')),
            ),
          ]
        : []),
      ...parsed.clients.map((c) =>
        el(
          'label',
          { class: 'choice' },
          el('input', {
            type: 'checkbox',
            checked: !unticked.has(c.phone),
            onchange: (e) => {
              if (e.target.checked) unticked.delete(c.phone);
              else unticked.add(c.phone);
              update();
              list.querySelector(`input[data-phone="${c.phone}"]`)?.focus({ preventScroll: true });
            },
            'data-phone': c.phone,
          }),
          el('span', {}, c.name, ' · ', el('bdi', {}, prettyPhone(c.phone))),
        ),
      ),
    );
    skippedBox.replaceChildren(
      parsed.skipped.length
        ? el(
            'details',
            { class: 'field-hint' },
            el('summary', {}, t('admin.importSkipped', { n: parsed.skipped.length })),
            el('ul', { class: 'client-history' }, parsed.skipped.slice(0, 200).map((s) => el('li', {}, el('bdi', {}, s.line), ` · ${t(s.why === 'noPhone' ? 'admin.importNoPhone' : 'admin.importNoName')}`))),
          )
        : '',
    );
  };

  let timer = null;
  area.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (area.value.trim()) saveDraft(DRAFT, { text: area.value });
      else clearDraft(DRAFT);
      update();
    }, 200);
  });

  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    alert.replaceChildren();
    if (f.size > 40 * 1024 * 1024) {
      alert.replaceChildren(el('p', { class: 'alert alert-error' }, t('admin.importTooBig')));
      file.value = '';
      return;
    }
    let text = '';
    try {
      text = await readText(f);
    } catch {
      alert.replaceChildren(el('p', { class: 'alert alert-error' }, t('admin.importReadFailed')));
      return;
    }
    // A contacts file becomes lines he can read and change; a list or a table is added as it is.
    const fromFile = parseClients(text);
    const lines = /BEGIN:VCARD/i.test(text) ? asLines(fromFile.clients) : text.trim();
    area.value = [area.value.trim(), lines].filter(Boolean).join('\n');
    file.value = '';
    saveDraft(DRAFT, { text: area.value });
    update();
    if (/BEGIN:VCARD/i.test(text) && fromFile.skipped.length) {
      alert.replaceChildren(el('p', { class: 'alert alert-info' }, t('admin.importContactsSkipped', { n: fromFile.skipped.length })));
    }
  });

  const form = el(
    'form',
    { class: `form${heading ? ' panel client-form' : ''}`, novalidate: true },
    heading ? el('h2', { class: 'subhead' }, t('admin.importTitle')) : '',
    el('p', { class: 'panel-sub' }, t('admin.importSub')),
    el('div', { class: 'field' }, el('label', { for: `${id}-list` }, t('admin.importList')), area, el('small', { class: 'field-hint' }, t('admin.importListHint'))),
    el('div', { class: 'field' }, el('label', { for: `${id}-file` }, t('admin.importFile')), file, el('small', { class: 'field-hint' }, t('admin.importFileHint'))),
    summary,
    list,
    skippedBox,
    alert,
    el('div', { class: 'panel-actions' }, add, onClose ? el('button', { type: 'button', class: 'btn btn-ghost', onclick: onClose }, t('admin.close')) : ''),
  );

  /** Adds the ticked clients. → false if it couldn't (and says why), true when done or nothing to add. */
  async function addChosen() {
    const clients = chosen();
    if (!clients.length) return true;
    if (form.dataset.saving) return false;
    form.dataset.saving = '1';
    add.disabled = true;
    alert.replaceChildren();
    let added = 0;
    let already = 0;
    try {
      for (let i = 0; i < clients.length; i += IMPORT_CHUNK) {
        const r = await api('/api/admin/clients/import', { method: 'POST', body: { clients: clients.slice(i, i + IMPORT_CHUNK) } });
        added += r.added;
        already += r.already + r.invalid;
      }
    } catch (err) {
      delete form.dataset.saving;
      add.disabled = false;
      if (err.status === 401) {
        onUnauthorized();
        return false;
      }
      // (what was added before it stopped stays added; adding again skips it)
      alert.replaceChildren(el('p', { class: 'alert alert-error' }, t(added ? 'admin.importPartly' : 'common.error', { n: added })));
      return false;
    }
    delete form.dataset.saving;
    clearDraft(DRAFT);
    area.value = '';
    unticked.clear();
    update();
    alert.replaceChildren(
      el('p', { class: 'alert alert-success' }, [t('admin.importDone', { n: added }), already ? t('admin.importAlready', { n: already }) : ''].filter(Boolean).join(' · ')),
    );
    onAdded?.({ added, already });
    return true;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    addChosen();
  });
  // In the walkthrough, "next" adds what's ticked and not added yet: a pasted list isn't left behind.
  form.addChosen = addChosen;

  update();
  return form;
}

// ---------------------------------------------------------------------------
// The setup walkthrough
// ---------------------------------------------------------------------------

const DONE_KEY = 'admin-setup-done';
const NOTICE_CHOICES = [0, 1, 2, 3, 6, 12, 24, 48];

export const setupDone = () => {
  try {
    return Boolean(localStorage.getItem(DONE_KEY));
  } catch {
    return false;
  }
};
export const markSetupDone = () => {
  try {
    localStorage.setItem(DONE_KEY, new Date().toISOString());
  } catch {
    /* private mode */
  }
};

/**
 * @param {object} deps
 * @param {() => object} deps.getConfig
 * @param {() => boolean} deps.withClients     the client list is there (signing in with Face ID)
 * @param {(name: string, n: number) => string} deps.settingText   a setting in words
 * @param {(day: number) => string} deps.dayName
 * @param {(list: object[]) => object[]} deps.blockedRuns
 * @param {() => void} deps.onUnauthorized
 * @param {() => void} deps.onScheduleSaved    the availability tab shows what was saved
 * @param {() => void} deps.onClientsAdded
 * @param {() => void} deps.onClose
 */
export function createSetup(deps) {
  const box = el('section', { class: 'panel setup', 'aria-labelledby': 'setup-title' });
  let step = 0;
  let schedule = null; // as saved on the server
  let blocked = [];
  let days = null; // the working days being answered: [[from, to], …] per day
  let notice = null; // the notice chosen and not saved yet (kept through a language switch)
  const done = {}; // what was answered, for the last step
  let blockDays = null;

  const steps = () => ['intro', 'days', 'notice', 'off', ...(deps.withClients() ? ['clients'] : []), 'end'];
  const tz = () => deps.getConfig()?.timezone || 'Asia/Jerusalem';

  async function load() {
    const data = await api('/api/admin/schedule');
    schedule = data.schedule;
    blocked = data.blocked;
    resetDays();
  }
  function resetDays() {
    days = Array.from({ length: 7 }, (_, d) => (schedule.weeklyHours?.[d] ?? schedule.weeklyHours?.[String(d)] ?? []).map((r) => [r[0], r[1]]));
  }

  const fail = (err, alertBox) => {
    if (err?.status === 401) return deps.onUnauthorized();
    alertBox.replaceChildren(el('p', { class: 'alert alert-error' }, t('common.error')));
  };

  /** Saves the schedule with one change (the rest as it's saved on the server). */
  async function saveSchedule(change) {
    const body = {
      // (the days as saved, unless this is the days' own answer: a skipped step changes nothing)
      weeklyHours: schedule.weeklyHours,
      slotInterval: Number(schedule.slotInterval),
      bufferMinutes: Number(schedule.bufferMinutes),
      minNoticeHours: Number(schedule.minNoticeHours),
      maxDaysAhead: Number(schedule.maxDaysAhead),
      ...change,
    };
    const res = await api('/api/admin/schedule', { method: 'PUT', body });
    schedule = res.schedule;
    clearDraft('schedule'); // (the newest answer wins over changes left unsaved in the tab)
    deps.onScheduleSaved();
  }

  function frame({ title, sub, content = [], next, nextLabel = 'admin.setupNext', skip = true, alertBox = el('div', { role: 'status' }) }) {
    const all = steps();
    const name = all[step];
    const counted = all.filter((s) => s !== 'intro' && s !== 'end');
    const at = counted.indexOf(name);
    const go = el('button', { type: 'button', class: 'btn btn-primary' }, t(nextLabel));
    go.addEventListener('click', async () => {
      if (go.disabled) return;
      go.disabled = true;
      alertBox.replaceChildren();
      try {
        if ((await next?.(alertBox)) === false) return;
        move(1);
      } catch (err) {
        fail(err, alertBox);
      } finally {
        go.disabled = false;
      }
    });
    box.replaceChildren(
      at >= 0 ? el('p', { class: 'field-hint' }, t('admin.setupStep', { n: at + 1, of: counted.length })) : '',
      el('h2', { class: 'subhead', id: 'setup-title', tabindex: '-1' }, t(title)),
      sub ? el('p', { class: 'panel-sub' }, t(sub)) : '',
      ...content,
      alertBox,
      el(
        'div',
        { class: 'panel-actions' },
        go,
        skip && name !== 'end' ? el('button', { type: 'button', class: 'btn btn-outline', onclick: () => move(1) }, t(name === 'intro' ? 'admin.notNow' : 'admin.setupSkip')) : '',
        step > 0 && name !== 'end' ? el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => move(-1) }, t('admin.setupBack')) : '',
      ),
    );
  }

  function move(by) {
    const all = steps();
    // Leaving the days without saving them: back to the days as they're saved.
    if (all[step] === 'days') resetDays();
    if (all[step] === 'notice') notice = null;
    step = Math.max(0, Math.min(all.length - 1, step + by));
    render();
    box.querySelector('#setup-title')?.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ---- the steps ----

  function intro() {
    const n = steps().length - 2;
    frame({
      title: 'admin.setupTitle',
      sub: 'admin.setupIntro',
      content: [
        el('ol', { class: 'steps' }, el('li', {}, t('admin.setupQDays')), el('li', {}, t('admin.setupQNotice')), el('li', {}, t('admin.setupQOff')), deps.withClients() ? el('li', {}, t('admin.setupQClients')) : ''),
        el('p', { class: 'field-hint' }, t('admin.setupIntroNote', { n })),
      ],
      nextLabel: 'admin.setupStart',
      skip: false,
    });
    // (its "not now" closes the walkthrough)
    box.querySelector('.panel-actions').append(el('button', { type: 'button', class: 'btn btn-ghost', onclick: () => deps.onClose() }, t('admin.notNow')));
  }

  function daysStep() {
    const usual = () => days.find((r) => r.length === 1)?.[0] || ['09:00', '17:00'];
    const rows = Array.from({ length: 7 }, (_, d) => {
      const ranges = days[d];
      const open = ranges.length > 0;
      const box2 = el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: open, 'aria-label': t('admin.setupWorksOn', { day: deps.dayName(d) }) }), t('admin.setupWorks'));
      box2.querySelector('input').addEventListener('change', (e) => {
        days[d] = e.target.checked ? [[...usual()]] : [];
        daysStep();
        box.querySelectorAll('.hours-row input[type="checkbox"]')[d]?.focus({ preventScroll: true });
      });
      let hours = '';
      if (ranges.length === 1) {
        const from = timeSelect({ value: ranges[0][0], step: 15, label: t('admin.rangeFrom', { day: deps.dayName(d) }) });
        const to = timeSelect({ value: ranges[0][1], step: 15, label: t('admin.rangeTo', { day: deps.dayName(d) }) });
        from.addEventListener('change', () => (ranges[0][0] = from.value));
        to.addEventListener('change', () => (ranges[0][1] = to.value));
        hours = el('div', { class: 'range' }, from, el('span', { 'aria-hidden': 'true' }, '–'), to);
      } else if (ranges.length > 1) {
        // Two or more parts of the day stay as they are (changed in the availability tab).
        hours = el('span', { class: 'field-hint' }, ranges.map((r) => `${r[0]}–${r[1]}`).join(', '), ` · ${t('admin.setupManyRanges')}`);
      }
      return el('div', { class: 'hours-row' }, el('strong', {}, deps.dayName(d)), el('div', { class: 'ranges' }, box2, hours || el('span', { class: 'closed' }, t('admin.closed'))));
    });
    frame({
      title: 'admin.setupDaysTitle',
      sub: 'admin.setupDaysSub',
      content: [el('div', { class: 'hours' }, rows)],
      nextLabel: 'admin.setupSaveNext',
      next: async (alertBox) => {
        // No day ticked closes the whole calendar: only if that's what he means.
        if (!days.some((ranges) => ranges.length) && !confirm(t('admin.setupNoDays'))) return false;
        if (days.some((ranges) => ranges.some(([a, b]) => a >= b))) {
          alertBox.replaceChildren(el('p', { class: 'alert alert-error' }, t('admin.rangeOrder')));
          return false;
        }
        await saveSchedule({ weeklyHours: days });
        done.days = days.filter((r) => r.length).length;
      },
    });
  }

  function noticeStep() {
    let value = notice ?? (Number(schedule.minNoticeHours) || 0);
    const choices = NOTICE_CHOICES.includes(value) ? NOTICE_CHOICES : [...NOTICE_CHOICES, value].sort((a, b) => a - b);
    const group = el('div', { class: 'toolbar', role: 'group', 'aria-labelledby': 'setup-title' });
    const draw = () =>
      group.replaceChildren(
        ...choices.map((n) =>
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-outline btn-sm',
              'aria-pressed': String(n === value),
              onclick: () => {
                value = n;
                notice = n;
                draw();
                group.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
              },
            },
            deps.settingText('minNoticeHours', n),
          ),
        ),
      );
    draw();
    frame({
      title: 'admin.setupNoticeTitle',
      sub: 'admin.setupNoticeSub',
      content: [group, el('p', { class: 'field-hint' }, t('admin.minNoticeHoursHint'))],
      nextLabel: 'admin.setupSaveNext',
      next: async () => {
        await saveSchedule({ minNoticeHours: value });
        done.notice = value;
        notice = null;
      },
    });
  }

  function offStep() {
    const today = todayIn(tz());
    const { from = '', to = '' } = blockDays?.value || {};
    blockDays = rangeField({ id: 'setup-days', from, to, placeholder: t('admin.pickDays'), title: t('admin.pickBlockTitle'), min: today, today });
    const note = el('input', { id: 'setup-note', maxlength: 120, placeholder: t('admin.blockNotePlaceholder') });
    const alertBox = el('div', { role: 'status' });
    const listBox = el('div', { class: 'list' });
    const drawList = () =>
      listBox.replaceChildren(
        ...(blocked.length
          ? [
              el('p', { class: 'field-hint' }, t('admin.setupClosedSoFar')),
              ...deps.blockedRuns(blocked).map((run) => el('p', { class: 'item-notes' }, formatRange(run.from, run.to), run.note ? ` · ${run.note}` : '')),
            ]
          : []),
      );
    /** Closes the chosen days (also when he goes on without pressing the button: nothing is lost). */
    const closeChosen = async () => {
      const { from: f, to: tt } = blockDays.value || {};
      if (!f) return false;
      const data = await api('/api/admin/blocked', { method: 'POST', body: { from: f, to: tt || f, note: note.value } });
      blocked = data.blocked;
      done.off = (done.off || 0) + 1;
      blockDays.value = {};
      note.value = '';
      drawList();
      deps.onScheduleSaved();
      return true;
    };
    const closeBtn = el('button', { type: 'button', class: 'btn btn-outline' }, t('admin.block'));
    closeBtn.addEventListener('click', async () => {
      if (closeBtn.disabled) return;
      alertBox.replaceChildren();
      closeBtn.disabled = true;
      try {
        if (await closeChosen()) alertBox.replaceChildren(el('p', { class: 'alert alert-success' }, t('admin.daysClosed')));
        else alertBox.replaceChildren(el('p', { class: 'alert alert-error' }, t('admin.pickDaysFirst')));
      } catch (err) {
        fail(err, alertBox);
      } finally {
        closeBtn.disabled = false;
      }
    });
    drawList();
    frame({
      title: 'admin.setupOffTitle',
      sub: 'admin.setupOffSub',
      content: [
        el(
          'div',
          { class: 'inline-form block-form' },
          el('div', { class: 'field' }, el('label', { for: 'setup-days' }, t('admin.blockDays')), blockDays.element),
          el('div', { class: 'field' }, el('label', { for: 'setup-note' }, t('admin.blockNote')), note),
          closeBtn,
        ),
        listBox,
      ],
      alertBox,
      next: async () => {
        await closeChosen();
      },
    });
  }

  function clientsStep() {
    const importer = clientImport({
      id: 'setup-import',
      onUnauthorized: deps.onUnauthorized,
      onAdded: ({ added }) => {
        done.clients = (done.clients || 0) + added;
        deps.onClientsAdded();
      },
    });
    frame({
      title: 'admin.setupClientsTitle',
      sub: 'admin.setupClientsSub',
      content: [importer],
      next: () => importer.addChosen(),
    });
  }

  function endStep() {
    const lines = [
      done.days != null ? t('admin.setupDidDays', { n: done.days }) : '',
      done.notice != null ? t('admin.setupDidNotice', { when: deps.settingText('minNoticeHours', done.notice) }) : '',
      done.off ? t('admin.setupDidOff') : '',
      done.clients ? t('admin.setupDidClients', { n: done.clients }) : '',
    ].filter(Boolean);
    markSetupDone();
    frame({
      title: 'admin.setupEndTitle',
      sub: lines.length ? 'admin.setupEndSub' : 'admin.setupEndNothing',
      content: [lines.length ? el('ul', { class: 'steps' }, lines.map((l) => el('li', {}, l))) : '', el('p', { class: 'field-hint' }, t('admin.setupEndNote'))],
      nextLabel: 'admin.setupFinish',
      skip: false,
      next: async () => {
        deps.onClose();
        return false;
      },
    });
  }

  function render() {
    if (!schedule) return;
    ({ intro, days: daysStep, notice: noticeStep, off: offStep, clients: clientsStep, end: endStep })[steps()[step]]();
  }

  return {
    element: box,
    async open() {
      step = 0;
      blockDays = null;
      notice = null;
      for (const k of Object.keys(done)) delete done[k];
      box.replaceChildren(el('p', { class: 'field-hint' }, t('common.loading')));
      await load();
      render();
      box.querySelector('#setup-title')?.focus({ preventScroll: true });
    },
    /** Again in the other language (keeping the step and what's been answered). */
    render: () => box.isConnected && render(),
  };
}
