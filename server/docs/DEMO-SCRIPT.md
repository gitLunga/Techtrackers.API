# Techtrackers — demo walkthrough script

A 13–15 minute run through the whole system, every role, one ticket end to
end. Written so it can be used two ways:

- **as narration** over the recorded walkthrough, or
- **as a script** to drive the system yourself while you talk.

The recorded version is produced by `demo/walkthrough.mjs` and carries the
short version of each line as an on-screen caption, so it is followable with
the sound off.

---

## Before you record

```bash
# API — the SLA sweep must be OFF, or a background escalation fires
# mid-take and changes the screen under you
cd server
SLA_JOB_ENABLED=false npm start

# Web
cd Techtrackers.Web && npm run dev

# Data: reference data plus ~40 believable tickets so dashboards and
# reports have something in them
npm run db:seed && npm run db:seed:demo
```

Sign-in details, all with password `Password123`:

| Role | Email |
|---|---|
| Staff | `staff@techtrackers.local` |
| Admin | `admin@techtrackers.local` |
| Technician | `tech1@techtrackers.local` |
| HOD | `hod@techtrackers.local` |

Two things worth setting up before you hit record:

- **Browser zoom at 100%**, window at 1600×900 or wider. The sidebar
  collapses below ~900px and the layout will look different from this script.
- **Decide your ticket beforehand.** The script uses a projector fault
  because it is easy to follow and obviously urgent.

---

## 0 · Opening — 40 seconds

**On screen:** the public landing page, scrolling slowly.

> Techtrackers is a technical support ticketing and SLA tracking system. Staff
> report faults, the service desk assigns them, technicians resolve them, and
> every one of those steps is measured against a service level agreement.
>
> I'm going to take one fault all the way through — logged, assigned, worked,
> resolved, closed and rated — and show what each role sees along the way.

---

## 1 · Staff logs a fault — 3 minutes

**Sign in as `staff@techtrackers.local`.**

> This is L Khumalo, a staff member in Human Resources. Their dashboard shows
> only their own tickets: how many they have logged, how many are still open,
> how many are resolved, and how many have gone past their SLA.

**Go to Log an Issue.**

> Reporting a fault asks three things: what is wrong, where it is, and how
> urgent it is.

**Type the title and description.**

- *Projector in Lecture Hall 3 will not power on*
- *No lights on the unit at all. I checked the wall socket with another device
  and it works. A full lecture of 120 students is scheduled in this hall at
  14:00.*

> The location is captured from the browser automatically — and note that it
> is optional. Geolocation fails over plain http, on locked-down lab machines,
> and whenever someone denies the permission. The person whose machine is
> broken is the least likely to get a clean fix, so a fault report can never
> depend on it. There is a free-text box as well.

**Pick the category, then set priority to HIGH.**

> Priority is what decides the SLA. HIGH means a 60 minute response target and
> eight working hours to resolve.

**Submit.**

> Logged. That reference — HR followed by a number — is what the user quotes
> when they phone the desk. References are per department and gapless, so a
> missing number means a missing ticket rather than a numbering quirk.

---

## 2 · A second fault, a different SLA — 1 minute

**Log an Issue again. Title:** *Office chair gas lift has stopped holding its
height.* **Priority: LOW.**

> The same person, a completely different kind of problem. This one is LOW
> priority, and its deadline is days away rather than hours.

**Go to My Issues.**

> Two tickets side by side. Same reporter, same system, very different
> deadlines — because the SLA is driven by priority, not by who shouted
> loudest.

---

## 3 · The administrator — 4 minutes

**Sign out, sign in as `admin@techtrackers.local`.**

> The administrator sees the whole organisation rather than one person's
> tickets.

Walk through the Administration section, pausing on each:

**Users** —
> Every account and its role. Admins create staff, technicians and heads of
> department here. Deleting a user deactivates them rather than removing them,
> because a user is referenced by every ticket they ever touched.

**Departments** —
> Each department has its own reference series — ICT-0001, HR-0001 — so the
> number tells you where the fault came from.

**Categories** —
> What kind of fault it is. This is what the reporting is grouped by.

**SLA Targets** — *spend time here*
> This is the table that made those two tickets behave differently. One row
> per priority: how long to respond, how long to resolve.
>
> These are **working hours**, not wall-clock hours. A ticket logged at four
> on a Friday afternoon with a four-hour target is not due at eight that
> evening — it is due on Monday morning, because the campus is shut in
> between. Without that, every breach figure would be inflated by every
> evening and weekend, and the numbers could not be shown to anyone.

**Assets** —
> The hardware inventory. A ticket can be linked to the exact machine that
> failed, so you can see which equipment keeps breaking.

**Audit Log** —
> Every administrative action, recorded: who did it, what they changed, when.

---

## 4 · Assigning the work — 1 minute 30

**Technicians.**
> Each technician with their live open-ticket count, so work goes to whoever
> actually has room for it.

**Assign Work → open the projector ticket.**
> Unassigned tickets waiting for an owner. Here is the full ticket:
> description, location on a map, the SLA countdown, and its history.

**Assign → pick S Nkosi → confirm.**
> The dialog suggests a technician and shows current workload. Assigning moves
> the ticket to ASSIGNED and notifies them immediately.

---

## 5 · The technician works it — 4 minutes

**Sign out, sign in as `tech1@techtrackers.local`. Assigned to Me.**

> S Nkosi's queue. The projector fault has just landed.

**Open it.**
> The service level panel is counting down against the response target.

**Update status → Mark as In Progress.**
> Starting work. This is the moment the response clock stops — the SLA
> records that the desk answered in time.

**Scroll to the conversation and send a message:**
*Hi — the power board has failed. Ordering a replacement now.*

> The technician can talk to the reporter on the ticket itself, so the
> conversation stays attached to the fault instead of living in somebody's
> inbox. The reporter is notified in real time.

**Update status → Mark as On Hold.** Reason: *Awaiting a replacement power
board from the supplier, 2 day lead time.*

> This is the part worth watching. A hold requires a reason — the application
> will not let you skip it — so nobody has to guess later why a ticket
> stalled.
>
> And **the SLA clock stops**. A ticket waiting on a supplier is not one
> anyone is failing to work on, and escalating it anyway only teaches people
> that escalations mean nothing. When work resumes, the deadline moves out by
> exactly the working time the hold consumed.

**Update status → Mark as In Progress**, then **Mark as Resolved**.

> The part arrives, the board is replaced, and the technician marks it
> resolved — which is the technician's opinion, not the user's. Only the
> person who reported it can close it.

**Open the History tab.**
> The full audit trail: every status change, who made it, when, and the note
> they left.

---

## 6 · The reporter confirms and rates — 2 minutes

**Sign out, sign in as staff.**

> Back as the reporter. The bell shows the ticket has been resolved.

**My Issues → open the ticket → read the resolution.**

**Update status → Mark as Closed.**
> The reporter closes it, confirming the fix actually held. That is what makes
> "resolved" mean something more than a technician's say-so.

**Feedback tab → five stars → comment.**
*Quick, communicative, and kept me informed while the part was on order.*

> And the rating. This is how the desk finds out whether it is actually
> helping people, rather than just closing tickets quickly.

---

## 7 · The technician sees it — 45 seconds

**Sign out, sign in as the technician. My Ratings.**

> The rating lands on the technician's own record: average score, how many
> tickets they have handled, and how much of their work met its SLA.

---

## 8 · Reporting — 1 minute 30

**Sign in as admin. Reports → Overview, then SLA Compliance, then Technician
Performance.**

> This is what the whole system exists to produce.
>
> SLA compliance: response and resolution measured against the targets we set
> at the start. Because the clock runs on working hours and stops for holds,
> these figures are defensible — you can put them in front of management and
> answer the follow-up questions.
>
> Per technician: workload, resolution times, SLA record and average rating.
>
> And every ticket in the organisation, filterable by status, priority and
> department. Anything past its deadline is escalated automatically by a
> background job, in three stages, without anyone having to notice.

---

## Closing — 20 seconds

> One fault: logged by a staff member, assigned by an administrator, worked
> through five status changes by a technician, confirmed and rated by the
> person who reported it — with a single audit trail and a single SLA running
> underneath the whole thing.

---

## If something does not match

The walkthrough script asserts the UI as it stands today. Two things changed
during its writing and are worth knowing if you adapt it:

- **Only ON_HOLD opens a dialog.** Every other status applies immediately
  from the menu, with no note. Do not narrate "and we add a note" on a
  resolve — the application does not ask for one.
- **The status menu items read "Mark as …"**, not the bare status name.
