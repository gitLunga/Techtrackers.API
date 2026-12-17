/**
 * demo/walkthrough.mjs
 * -----------------------------------------------------------------------------
 * Records a full narrated-by-caption walkthrough of Techtrackers: one
 * continuous take, every role, from a staff member logging a fault to the
 * technician seeing their rating.
 *
 * WHY CAPTIONS
 *   The recording has no audio. Without something on screen saying what is
 *   happening and why, a silent 15-minute screen capture is unreadable. So a
 *   banner is injected over the page: who is signed in, which act this is,
 *   and one line explaining the step. It is injected outside React's root so
 *   re-renders cannot remove it.
 *
 * USAGE
 *   node demo/walkthrough.mjs <output-dir> [speed]
 *
 *   speed 1    full pace, roughly 15 minutes — the real take
 *   speed 0.1  a fast dry run, roughly 90 seconds, to prove every selector
 *              still resolves before committing to a long recording
 *
 * REQUIREMENTS
 *   API on :5000 and web on :3000, database seeded with `npm run db:seed`
 *   and `npm run db:seed:demo`. Run the API with SLA_JOB_ENABLED=false: a
 *   background escalation firing mid-take changes the screen under the
 *   camera.
 */
import { createRequire } from 'node:module';
const require = createRequire('/home/user/web/package.json');
const { chromium } = require('playwright');

const OUT = process.argv[2];
const SPEED = Number(process.argv[3] ?? 1);
const BASE = 'http://localhost:3000';

const PASSWORD = 'Password123';
const USERS = {
  staff: { email: 'staff@techtrackers.local', name: 'L Khumalo', role: 'STAFF' },
  admin: { email: 'admin@techtrackers.local', name: 'T Mokoena', role: 'ADMIN' },
  tech: { email: 'tech1@techtrackers.local', name: 'S Nkosi', role: 'TECHNICIAN' },
};

/* ------------------------------------------------------------------ helpers */

const log = (...a) => console.log('·', ...a);
const failures = [];

let browser;
let ctx;
let page;

/** Paced wait. Everything on screen needs time to be read. */
const beat = (seconds) => page.waitForTimeout(Math.max(40, seconds * 1000 * SPEED));

/**
 * The caption overlay. Added via addInitScript so it survives a full page
 * load, and re-asserted by caption() so it survives anything else.
 */
const OVERLAY = `
window.__demoPaint = function (role, act, line, step, total) {
  var id = '__demo_overlay';
  var el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.style.cssText = [
      'position:fixed','left:0','right:0','bottom:0','z-index:2147483647',
      'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
      'pointer-events:none'
    ].join(';');
    document.documentElement.appendChild(el);
  }
  el.innerHTML =
    '<div style="background:linear-gradient(180deg,rgba(8,40,40,0),rgba(8,40,40,.97) 38%);padding:46px 28px 20px">' +
      '<div style="display:flex;align-items:center;gap:14px;max-width:1500px;margin:0 auto">' +
        '<span style="background:#108484;color:#fff;font-weight:700;font-size:13px;letter-spacing:.09em;' +
               'padding:7px 13px;border-radius:7px;white-space:nowrap">' + role + '</span>' +
        '<span style="color:#7fe3e3;font-weight:650;font-size:15px;white-space:nowrap">' + act + '</span>' +
        '<span style="color:rgba(255,255,255,.35)">|</span>' +
        '<span style="color:#fff;font-size:16px;line-height:1.45">' + line + '</span>' +
        '<span style="margin-left:auto;color:rgba(255,255,255,.5);font-size:13px;white-space:nowrap">' +
               step + '/' + total + '</span>' +
      '</div>' +
    '</div>';
};
window.__demoClear = function () {
  var el = document.getElementById('__demo_overlay');
  if (el) el.remove();
};
`;

/**
 * The ticket this run creates, captured from the URL the app redirects to
 * after submitting.
 *
 * Every later act navigates straight to it. Searching by title looked fine
 * and was a trap: the demo seed contains "Projector in Lecture Hall 3 not
 * displaying", and repeated runs add more near-identical rows, so a
 * `.first()` match could quietly film somebody else's ticket.
 */
let ticketId = null;

const TOTAL_STEPS = 48;
let stepNo = 0;
let currentRole = '';
let currentAct = '';

/** Sets the banner and holds it long enough to read. */
async function say(line, seconds = 3.2) {
  stepNo += 1;
  await page
    .evaluate(
      ([r, a, l, s, t]) => window.__demoPaint?.(r, a, l, s, t),
      [currentRole, currentAct, line, stepNo, TOTAL_STEPS],
    )
    .catch(() => {});
  log(`[${currentRole}] ${line}`);
  await beat(seconds);
}

function act(role, title) {
  currentRole = role;
  currentAct = title;
}

/** A full-screen title card between acts, so the structure is obvious. */
async function titleCard(heading, sub, seconds = 3.4) {
  await page
    .evaluate(
      ([h, s]) => {
        const el = document.createElement('div');
        el.id = '__demo_card';
        el.style.cssText = [
          'position:fixed','inset:0','z-index:2147483646','background:#0c3a3a',
          'display:flex','flex-direction:column','align-items:center','justify-content:center',
          'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif','color:#fff',
          'transition:opacity .35s',
        ].join(';');
        el.innerHTML =
          `<div style="font-size:46px;font-weight:700;letter-spacing:-.5px">${h}</div>` +
          `<div style="font-size:20px;margin-top:14px;color:#7fe3e3;max-width:820px;text-align:center;line-height:1.5">${s}</div>`;
        document.documentElement.appendChild(el);
      },
      [heading, sub],
    )
    .catch(() => {});
  await beat(seconds);
  await page
    .evaluate(() => {
      const el = document.getElementById('__demo_card');
      if (el) {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 400);
      }
    })
    .catch(() => {});
  await beat(0.5);
}

/** Scrolls slowly so a long page is actually readable on film. */
async function slowScroll(toPx, seconds = 2.4) {
  await page
    .evaluate(
      ([target, ms]) =>
        new Promise((resolve) => {
          const start = window.scrollY;
          const distance = target - start;
          const t0 = performance.now();
          function frame(now) {
            const p = Math.min(1, (now - t0) / ms);
            // ease-in-out, so it does not jerk at either end
            const eased = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
            window.scrollTo(0, start + distance * eased);
            if (p < 1) requestAnimationFrame(frame);
            else resolve();
          }
          requestAnimationFrame(frame);
        }),
      [toPx, seconds * 1000 * SPEED],
    )
    .catch(() => {});
}

/** Types at human speed, so the viewer can read what is being entered. */
async function typeInto(locator, text, delay = 28) {
  await locator.click();
  await locator.fill('');
  await locator.type(text, { delay: delay * SPEED });
}

async function signIn(who) {
  const user = USERS[who];
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await beat(1.2);
  await typeInto(page.getByLabel(/email/i), user.email);
  await typeInto(page.getByRole('textbox', { name: /password/i }), PASSWORD);
  await beat(0.8);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.includes('login'), { timeout: 20000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(1.4);
}

async function signOut() {
  // The account menu lives in the header.
  await page.getByRole('button', { name: /account/i }).click().catch(() => {});
  await beat(0.8);
  const out = page.getByRole('menuitem', { name: /sign out|log ?out/i });
  if (await out.count()) {
    await out.first().click();
  } else {
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${BASE}/login`);
  }
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(0.8);
}

/** Clicks a sidebar item by its label. */
async function nav(label, settle = 1.6) {
  await page.getByRole('link', { name: new RegExp(`^${label}$`, 'i') }).first().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(settle);
}

/** Runs one act, and records rather than throws if it breaks. */
async function safely(name, fn) {
  try {
    await fn();
  } catch (error) {
    failures.push(`${name}: ${error.message.split('\n')[0]}`);
    console.error(`  !! ${name} failed: ${error.message.split('\n')[0]}`);
    await page.screenshot({ path: `${OUT}/FAILED-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
  }
}


/**
 * Drives one status change through the menu, and the hold dialog when the UI
 * actually shows one.
 *
 * The shape of this matters and was got wrong first time round. The menu
 * items read "Mark as In Progress", "Mark as On Hold" and so on, and ONLY
 * ON_HOLD opens a dialog — the rest apply immediately. A first version typed
 * a note after every change and looked for a generic confirm button; with no
 * dialog open the note went into the ticket's chat composer, and the confirm
 * regex matched the "Update status" trigger itself and simply reopened the
 * menu. Both were visible in the failure screenshot.
 *
 * So: everything is scoped to the dialog, and the dialog is only expected
 * where the application really shows one.
 */
async function changeStatus(label, holdReason) {
  const trigger = page.getByRole('button', { name: /update status/i });
  await trigger.waitFor({ state: 'visible' });
  await trigger.click();
  await beat(1.3);

  const item = page.getByRole('menuitem', { name: new RegExp(`mark as ${label}`, 'i') }).first();
  await item.waitFor({ state: 'visible' });
  await item.click();
  await page.locator('[role="menu"]').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  await beat(1.2);

  const dialog = page.locator('[role="dialog"]');
  if (await dialog.count()) {
    // Only the hold needs a reason, and the application enforces that.
    if (holdReason) {
      const reason = dialog.getByLabel(/reason/i);
      await typeInto(reason, holdReason, 15);
      await beat(1);
    }
    await dialog.getByRole('button', { name: /put on hold|confirm|save/i }).last().click();
    await dialog.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  }

  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(2.5);
}

/** Runs one STEP safely, so an optional flourish cannot skip what follows. */
async function step(name, fn) {
  try {
    await fn();
  } catch (error) {
    failures.push(`${name}: ${error.message.split('\n')[0]}`);
    console.error(`  !! step ${name} failed: ${error.message.split('\n')[0]}`);
    await page.screenshot({ path: `${OUT}/FAILED-${name}.png` }).catch(() => {});
  }
}

/* --------------------------------------------------------------------- run */

browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium',
  args: ['--headless=new', '--no-sandbox', '--force-device-scale-factor=1'],
});
ctx = await browser.newContext({
  viewport: { width: 1600, height: 900 },
  recordVideo: { dir: OUT, size: { width: 1600, height: 900 } },
  deviceScaleFactor: 1,
  // Deterministic geolocation, so the capture chip appears on film rather
  // than the browser silently failing to get a fix.
  permissions: ['geolocation'],
  geolocation: { latitude: -25.7313, longitude: 28.1876 }, // TUT Pretoria campus
  locale: 'en-ZA',
  timezoneId: 'Africa/Johannesburg',
});
await ctx.addInitScript(OVERLAY);
page = await ctx.newPage();
page.setDefaultTimeout(25000);

const started = Date.now();

/* ============================================================== 0. OPENING */
await safely('opening', async () => {
  act('TECHTRACKERS', 'Overview');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await beat(1);
  await titleCard(
    'Techtrackers',
    'Technical support ticketing and SLA tracking — a full walkthrough of every role',
    4.5,
  );
  await say('The public landing page. Staff sign in here to report a fault.', 3.4);
  await slowScroll(700, 3);
  await beat(1.4);
  await slowScroll(0, 2);
});

/* ======================================================== 1. STAFF — LOG #1 */
await safely('staff-high', async () => {
  await titleCard('1 — Staff', 'Logging a HIGH priority fault and watching its SLA start', 3.8);
  act('STAFF', 'Logging a fault');

  await signIn('staff');
  await say('Signed in as L Khumalo, a staff member in Human Resources.', 3.2);
  await say('The dashboard shows only their own tickets: total, still open, resolved, and past SLA.', 4.4);
  await beat(1.5);
  await slowScroll(500, 2.5);
  await beat(1.2);
  await slowScroll(0, 1.8);

  await nav('Log an Issue');
  await say('Reporting a fault. The form asks for what is wrong, where, and how urgent.', 4);

  await typeInto(page.getByLabel(/What's the problem/i), 'Projector in Lecture Hall 3 will not power on');
  await beat(1);
  await typeInto(
    page.getByLabel(/Describe what happened/i),
    'No lights on the unit at all. I checked the wall socket with another device and it works. A full lecture of 120 students is scheduled in this hall at 14:00.',
    14,
  );
  await beat(1.2);

  await say('The location is captured automatically, and can be described in words as well.', 4);
  await typeInto(page.getByLabel(/Where is it/i), 'Building 5, Lecture Hall 3, ceiling mount');
  await beat(1);

  await say('Category and priority decide which SLA target applies.', 3.6);
  await page.getByLabel(/^Category$/i).click();
  await beat(1.2);
  await page.getByRole('option').filter({ hasText: /audio|visual|hardware/i }).first().click()
    .catch(async () => { await page.getByRole('option').first().click(); });
  await beat(1.2);

  await page.getByLabel(/^Priority$/i).click();
  await beat(1.1);
  await page.getByRole('option', { name: /high/i }).first().click();
  await say('HIGH priority: a 60 minute response target and 8 working hours to resolve.', 4.4);
  await beat(1.2);

  await slowScroll(600, 2);
  await say('Submitting the ticket.', 2.4);
  await page.getByRole('button', { name: /submit issue/i }).click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(3);
  // The app lands on the new ticket, so its id is in the URL.
  const match = /\/tickets\/(\d+)/.exec(page.url());
  if (match) ticketId = match[1];
  log(`captured ticket id ${ticketId}`);
  await say('Logged. The reference is what the user quotes when they phone the desk.', 4.4);
});

/* ================================================ 2. STAFF — SECOND, LOW SLA */
await safely('staff-low', async () => {
  act('STAFF', 'A second fault, different SLA');
  await nav('Log an Issue');
  await say('A second fault — this one far less urgent, to show the SLA targets differ.', 4.2);

  await typeInto(page.getByLabel(/What's the problem/i), 'Office chair gas lift has stopped holding its height');
  await typeInto(
    page.getByLabel(/Describe what happened/i),
    'Not urgent at all. The chair slowly sinks when sat on. Happy to wait for the next maintenance round.',
    14,
  );
  await page.getByLabel(/^Category$/i).click();
  await beat(1);
  await page.getByRole('option').first().click();
  await beat(0.8);
  await page.getByLabel(/^Priority$/i).click();
  await beat(1);
  await page.getByRole('option', { name: /^low$/i }).first().click();
  await say('LOW priority: a much longer window than the projector fault.', 3.8);
  await slowScroll(600, 1.8);
  await page.getByRole('button', { name: /submit issue/i }).click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(2.6);

  await nav('My Issues');
  await say('Both tickets, side by side — same person, different urgency, different deadlines.', 4.6);
  await beat(2);
});

/* ======================================================= 3. ADMIN — THE DESK */
await safely('admin-tour', async () => {
  await signOut();
  await titleCard('2 — Administrator', 'Running the service desk: people, categories, SLA targets, audit', 3.8);
  act('ADMIN', 'Service desk administration');

  await signIn('admin');
  await say('Signed in as the administrator. This dashboard covers the whole organisation.', 4.2);
  await slowScroll(600, 2.4);
  await beat(1.4);
  await slowScroll(0, 1.8);

  await nav('Users');
  await say('Every account, with its role. Admins create staff, technicians and heads of department here.', 4.6);
  await beat(1.8);
  await slowScroll(400, 2);
  await beat(1.5);
  await slowScroll(0, 1.5);

  await nav('Departments');
  await say('Departments. Each one has its own ticket reference series — ICT-0001, HR-0001.', 4.4);
  await beat(1.6);

  await nav('Categories');
  await say('Categories classify what kind of fault it is, which drives reporting.', 4);
  await beat(1.6);

  await nav('SLA Targets');
  await say('THE SLA TARGETS. One row per priority — this is why the two tickets behave differently.', 4.8);
  await beat(2.2);
  await say('CRITICAL answers in minutes; LOW has days. These are working hours, not wall-clock.', 4.8);
  await beat(2);

  await nav('Assets');
  await say('The hardware inventory. A ticket can be linked to the exact machine that failed.', 4.2);
  await beat(1.6);

  await nav('Audit Log');
  await say('Every administrative action is recorded — who did what, and when.', 4.2);
  await beat(2);
});

/* ======================================================== 4. ADMIN — ASSIGN */
await safely('admin-assign', async () => {
  act('ADMIN', 'Assigning the work');
  await nav('Technicians');
  await say('Technicians, each with their live open-ticket count — so work goes to whoever has room.', 4.8);
  await beat(2);

  await nav('Assign Work');
  await say('Unassigned tickets waiting for an owner. The projector fault is at the top.', 4.4);
  await beat(1.6);

  await page.goto(`${BASE}/admin/tickets/${ticketId}`, { waitUntil: 'networkidle' });
  await beat(2);
  await say('The full ticket: description, location, SLA countdown, and its history so far.', 4.6);
  await slowScroll(500, 2.4);
  await beat(1.6);
  await slowScroll(0, 1.8);

  await page.getByRole('button', { name: /^assign$/i }).first().click();
  await beat(1.6);
  await say('Choosing a technician. The dialog suggests one and shows current workload.', 4.4);
  await beat(1.8);
  await page.getByText(/Nkosi/i).first().click();
  await beat(1.4);
  await page.getByRole('button', { name: /^assign$/i }).last().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(2.6);
  await say('Assigned to S Nkosi. The status moves to ASSIGNED and the technician is notified.', 4.6);
  await beat(1.8);
});

/* ================================================ 5. TECHNICIAN — LIFECYCLE */
await safely('technician-open', async () => {
  await signOut();
  await titleCard('3 — Technician', 'Working the ticket through every stage of its life', 3.8);
  act('TECHNICIAN', 'Working the ticket');

  await signIn('tech');
  await say('Signed in as S Nkosi, the assigned technician.', 3.2);
  await beat(1.4);

  await nav('Assigned to Me');
  await say('Their queue. The projector fault has just arrived.', 3.6);
  await beat(1.6);

  await page.goto(`${BASE}/technician/tickets/${ticketId}`, { waitUntil: 'networkidle' });
  await beat(2.2);
  await say('The SLA panel is counting down against the response target.', 4);
  await beat(2);
});

await step('tech-in-progress', async () => {
  await say('Starting work. This is the moment the response clock stops.', 4);
  await changeStatus('in progress');
  await say('IN PROGRESS. Responded in time — the response SLA is met and recorded.', 4.6);
  await beat(1.8);
});

await step('tech-chat', async () => {
  await say('The technician can talk to the reporter on the ticket itself.', 4);
  await slowScroll(850, 2.4);
  const composer = page.getByPlaceholder(/write a message/i).first();
  await composer.waitFor({ state: 'visible', timeout: 8000 });
  await typeInto(composer, 'Hi — the power board has failed. Ordering a replacement now.', 16);
  await beat(1);
  await page.locator('form button[type="submit"]').last().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(2.4);
  await say('The reporter is notified in real time, over an authenticated socket.', 4.2);
  await beat(1.6);
  await slowScroll(0, 2);
});

await step('tech-on-hold', async () => {
  await say('The part has to be ordered, so the ticket goes ON HOLD.', 4);
  await changeStatus('on hold', 'Awaiting a replacement power board from the supplier, 2 day lead time.');
  await say('THE SLA CLOCK IS NOW STOPPED. A ticket waiting on a supplier does not escalate.', 5);
  await beat(2.4);
  await say('A note is required for a hold, so nobody has to guess why it stalled.', 4.2);
  await beat(1.6);
});

await step('tech-resume', async () => {
  await say('The part arrives. Work resumes, and the deadline moves out by exactly the time held.', 5);
  await changeStatus('in progress');
  await beat(0.6);
});

await step('tech-resolve', async () => {
  await say('Fixed. Marking it RESOLVED — which is the technician saying so, not the user.', 4.6);
  await changeStatus('resolved');
  await say('RESOLVED, inside the SLA. Only the reporter can close it from here.', 4.6);
  await beat(2);
});

await step('tech-history', async () => {
  const historyTab = page.getByRole('tab', { name: /history/i });
  if (await historyTab.count()) {
    await historyTab.first().click();
    await beat(2);
  }
  await slowScroll(850, 2.6);
  await say('The full audit trail: every status change, who made it, and when.', 4.8);
  await beat(2.6);
  await slowScroll(0, 2);
});

/* ================================================= 6. STAFF — CLOSE AND RATE */
await safely('staff-return', async () => {
  await signOut();
  await titleCard('4 — Staff', 'Confirming the fix and rating the service', 3.6);
  act('STAFF', 'Confirming and rating');

  await signIn('staff');
  await say('Back as the reporter. The bell shows the ticket has been resolved.', 4);
  await beat(1.6);

  await nav('My Issues');
  await beat(1.4);
  await page.goto(`${BASE}/staff/tickets/${ticketId}`, { waitUntil: 'networkidle' });
  await beat(2.2);
  await say('The reporter reads what was done before accepting it.', 4);
  await beat(2);
});

await step('staff-close', async () => {
  await say('Closing the ticket — confirming the fix actually held.', 4.2);
  await changeStatus('closed');
  await say('CLOSED. That is the full lifecycle, start to finish.', 4);
  await beat(1.8);
});

await step('staff-rate', async () => {
  const feedbackTab = page.getByRole('tab', { name: /feedback/i });
  if (await feedbackTab.count()) {
    await feedbackTab.first().click();
    await beat(1.8);
  }
  await slowScroll(700, 2.4);
  await say('Now the rating. This is how the desk learns whether it is actually helping.', 4.6);

  // MUI Rating renders a label per star; the fifth is five stars.
  const star = page.locator('.MuiRating-root label').nth(4);
  await star.waitFor({ state: 'visible', timeout: 8000 });
  await star.click();
  await beat(1.8);

  const comment = page.getByLabel(/anything you.d like to add/i);
  if (await comment.count()) {
    await typeInto(comment, 'Quick, communicative, and kept me informed while the part was on order.', 15);
    await beat(1.2);
  }
  await page.getByRole('button', { name: /submit|send|rate/i }).last().click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await beat(2.6);
  await say('Five stars, submitted against this ticket and this technician.', 4.2);
  await beat(2);
});

/* ============================================== 7. TECHNICIAN — THE FEEDBACK */
await safely('tech-rating', async () => {
  await signOut();
  await titleCard('5 — Technician', 'Receiving the rating', 3.2);
  act('TECHNICIAN', 'Receiving the rating');

  await signIn('tech');
  await nav('My Ratings');
  await say('The rating has landed on the technician\'s own record.', 4.2);
  await beat(2.4);
  await slowScroll(400, 2.2);
  await say('Average score, ticket volume, and how much of their work met its SLA.', 4.6);
  await beat(2.4);
  await slowScroll(0, 1.8);
});

/* ================================================== 8. ADMIN — THE REPORTING */
await safely('admin-reports', async () => {
  await signOut();
  await titleCard('6 — Reporting', 'What the whole system exists to produce', 3.6);
  act('ADMIN', 'Reporting');

  await signIn('admin');
  await nav('Overview');
  await say('The reporting overview: volumes, status mix, and where time is going.', 4.6);
  await beat(2);
  await slowScroll(600, 2.6);
  await beat(2);
  await slowScroll(0, 1.8);

  await nav('SLA Compliance');
  await say('SLA compliance. Response and resolution, measured against the targets set earlier.', 5);
  await beat(2.4);
  await slowScroll(500, 2.4);
  await say('Because the clock runs on working hours, these figures are defensible.', 4.6);
  await beat(2.4);
  await slowScroll(0, 1.8);

  await nav('Technician Performance');
  await say('Per technician: workload, resolution times, SLA record and average rating.', 5);
  await beat(2.4);
  await slowScroll(400, 2.2);
  await beat(2.2);
  await slowScroll(0, 1.6);

  await nav('All Tickets');
  await say('And every ticket in the organisation, filterable by status, priority and department.', 4.8);
  await beat(2.4);
  await say('Tickets already past their deadline are escalated automatically, in the background.', 4.8);
  await beat(2.4);
});

/* ================================================================== CLOSING */
await safely('closing', async () => {
  await titleCard(
    'Techtrackers',
    'Staff → Administrator → Technician → back to Staff. One ticket, one audit trail, one SLA.',
    5.5,
  );
});

const minutes = ((Date.now() - started) / 60000).toFixed(1);
log(`run finished in ${minutes} minutes`);
if (failures.length) {
  console.log('\nSTEPS THAT FAILED (video still produced):');
  for (const f of failures) console.log('  -', f);
} else {
  console.log('\nevery step completed');
}

await ctx.close(); // finalises the video file
await browser.close();
console.log('video written to', OUT);
