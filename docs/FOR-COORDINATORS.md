# For Shelter Coordinators

> This page is written for shelter coordinators and volunteer coordinators. For technical details, see [FOR-DEVELOPERS.md](FOR-DEVELOPERS.md).
>
> **Note on personas:** Sandra Kim and Reverend Alicia Monroe are AI-generated personas defined in [PERSONAS.md](../PERSONAS.md) to guide design decisions. They represent the types of coordinators this platform is built for, not real individuals.

---

## What Is Finding A Bed Tonight?

Finding A Bed Tonight is free software that helps outreach workers find available shelter beds in real time. Instead of calling your shelter at midnight to ask "do you have beds?", an outreach worker can check a live dashboard and see your availability instantly.

Your job: keep your bed count up to date. That is the single most important thing you do in this system.

---

## What Does It Cost?

**The software is free.** It is open-source under the Apache 2.0 license, which means no one pays a licensing fee, ever.

**Someone pays for hosting.** The platform runs on a server, and that server costs money. Typically your Continuum of Care (CoC) or a local agency covers this. The smallest setup costs about $15-30 per month. Your shelter does not pay for hosting unless your organization chooses to.

For a plain-language breakdown, see [What Does Free Mean?](what-does-free-mean.md).

---

## How Do I Update My Bed Count?

Three taps. That is the entire flow.

1. **Open the coordinator dashboard** (you are already logged in if you used the app recently)
2. **Find your shelter** (it appears at the top of your list)
3. **Update the occupied count and tap Save**

The form shows your current numbers. You only change what changed. You get a clear confirmation when the save succeeds. The whole thing takes under 30 seconds.

If your total bed count changes (you added cots, closed a wing), you can update that too. But most days, you are only updating how many beds are currently occupied.

---

## How Often Should I Update?

As often as things change. Two to four times per day is a good rhythm: once in the morning, once in the evening, and any time a large group checks in or out. The more current your numbers, the more outreach workers trust the system and the fewer phone calls you get.

---

## What Does the Age Beside My Count Mean?

Every count shows how long ago a person last reported it. Outreach workers see the same age on search results and in chat.

| Label | Age of the last report |
|---|---|
| Fresh | Under 2 hours |
| Aging | 2 to 8 hours |
| Stale | 8 hours or more |
| Unknown | No report time is recorded |

Ages over 48 hours are shown in days ("Updated 3 days ago").

**The age counts from the last report by a person.** A hold that is placed, released or that expires changes the number of open beds but does not make the count look newer.

**What workers see when a count is old.** Beside a count that is 8 hours old or more, or of unknown age, the search page and the chat show a sentence: "This count is 20 hours old. Check with the shelter before sending anyone." The same sentence appears before a worker confirms a hold. The hold is not blocked. Expect a phone call when your count is old.

**If nothing changed, say so in one tap.** Open your shelter card and press **Counts are still right**. It reads your counts again and, if they match what is on your screen, reports them as checked now, so the age starts again from zero.

- If the counts changed since you opened the card (a hold was placed, another coordinator saved), nothing is sent. The card shows the new numbers so you can check them and press the button again.
- The button is switched off while you have unsaved edits. Save or undo them first.
- It needs a connection. It is not queued while you are offline.

---

## What About Bed Holds?

When an outreach worker finds a bed at your shelter, they can place a hold on it. This means they are bringing someone to you. The default hold lasts 90 minutes. If the person does not arrive, the hold expires automatically and the bed becomes available again.

**Hold duration is configurable.** Your CoC administrator can adjust the default. For hospital discharge planners who need more time, the hold can be set to 2-3 hours. You do not need to do anything to manage holds. They appear as a read-only count on your dashboard so you know how many beds are spoken for.

**When the person arrives, you can confirm it.** The worker who placed the hold can confirm the arrival, and so can you. In chat, type "the person with the hold arrived". The chat lists the active holds at your shelter by group and expiry time, with a "Client arrived" button on each, and asks you to confirm. The held bed then counts as occupied. Client names are not shown in chat. Each confirmation by shelter staff is recorded with who made it.

---

## Can I Use Chat Instead of the Forms?

Yes. The speech-bubble button in the header opens a chat panel that does the same things as the forms, in plain English or Spanish, with no AI service behind it. It understands a fixed set of commands, so it is predictable: the same sentence always does the same thing, nothing you type leaves your device except the action you confirm, and it works the same on a phone with one bar of signal.

**You never have to remember the wording.** When the panel opens it shows one button per thing you can do, and every follow-up question comes with buttons too. Typing is optional. If the chat does not understand you, it offers the regular form and stays open, so you keep what you were looking at.

**What coordinators can say** (English or Spanish, in any mix):

| You want to | Say something like |
|---|---|
| Record arrivals | "3 single adults arrived" · "2 families checked in" · "llegaron 3 adultos" |
| Record departures | "1 single adult left" · "se fue una familia" |
| Set a count directly | "beds 12 occupied" · "12 camas ocupadas" |
| See holds you placed | "show my holds" · "muestra mis reservas" |
| Release a hold | "release my hold" · "libera mi reserva" |
| Get help | "help" · "what can I say" · "ayuda" |
| Back out | "cancel" · "never mind" · "cancela" |

**Anything that changes a bed count or a hold asks you to confirm first.** For a count, the chat first loads the shelter's current number, then shows a short recap ("2 more people arrived, occupied becomes 7") with a Confirm button, and nothing is sent until you press it. Escape or "cancel" backs out from anywhere.

**More you can ask as a coordinator.** "What are my current counts" shows the counts as last reported. "Counts are still right" reports them again unchanged, after a card. "We are closed tonight" and "we are accepting guests again" switch "Accepting new guests" for the whole shelter (see below). "Any referrals waiting" gives the number of screening requests waiting, with a link to the page where you answer them.

**Outreach workers** see a different menu: find beds ("beds for a family with a dog in Wake County"), hold a bed ("hold number 2"), see their holds and referral requests. To hold a bed, search first, then choose a shelter from the results; this is the same for coordinators. Each card shows how long ago the count was updated. Each card also shows what could stop someone at the door (ID, referral or sobriety required) and has a Details button for the rest. "Call Oak Commons" gives a number to tap. "The client arrived" confirms the worker's own hold, and a note can be added when a hold is placed. Safety shelters never appear with their details in chat. For a worker with DV access, the chat offers the screening request two ways: open the form, or answer four questions in chat (household size, urgency, a callback number, and optional special needs). Those answers go only to the shelter's screening staff and are removed from the chat when the request is sent or cancelled.

**You can also report in everyday words.** "We are full", "we have 3 open beds", "someone just left", "2 people checked in", "estamos llenos", "tenemos 2 camas libres". You do not have to name the group: the chat loads your shelter's counts first, uses the only group, or asks which one. The confirmation card shows where the group ends up as three numbers, occupied, held and open, so you can check it before anything is sent.

**Total and temporary beds (v0.68.0).** You can also change how many beds a group has: "we now have 60 beds", "add 10 beds", "we lost 2 beds", "set the total to 45", "ahora tenemos 60 camas". During a surge you can set temporary beds the same way: "set overflow to 15", "we put out 10 cots", "pon las camas temporales en 15".

- The card shows the old and new number and where the group ends up, and nothing is sent until you press Confirm.
- "We have 60 beds" on its own could mean three things, so the chat asks whether that is the total, the open beds or the occupied beds.
- A total below the beds in use is refused, with the number it must be at least.
- Temporary beds can be set only while a surge is active. Starting and ending a surge is done by a CoC admin.

- **Held beds are never changed from chat.** "We are full" with one bed on hold gives one held bed and none open; the hold stays.
- **A number that cannot be right is refused.** "We have 3 open beds" when only 2 beds are left after holds gets an explanation and no Confirm button.
- **A number that does not fit is cut down, and the card shows it.** If two people arrive and one bed is free, the card shows the count the shelter can hold. Read the card before you confirm.
- **If the counts changed while the card was open**, nothing is sent. The chat shows a new card from the current counts and asks again.
- "Someone left, and we have 2 open beds" is treated as one change when the two agree. When they do not, the chat shows both numbers and asks which is right.

**Plain questions work for searching.** "Are there beds for a family tonight?", "What beds are available for men?", "¿Hay camas para mujeres?" all search. The reply says what was searched, and names any words it could not use before it gives the count, so you can tell when part of the question was left out. Shelters list beds by group and not by gender, so a question about men searches single adult beds and says so; a question about women searches women-only beds together with the groups that also take women. The **Open in form** link for a women search opens the form set to Women only, which can show fewer shelters than the chat did.

- After a list, "what about number 2" or "how many beds does the second one have" shows that shelter again.
- At a hold's confirmation card, "actually make it the second one", "for a family instead" or a shelter's full name replaces the choice and shows a new card. Nothing is held until you confirm the new card.
- When a question could mean two groups (a teenager, a couple, someone who is pregnant), the chat asks instead of guessing.
- **The chat does not give an address, directions or distance for any shelter**, and says so when asked. The search page shows the contact details each shelter shares.
- **If a message describes danger at home**, the chat does not search. It replies with the emergency number and the National Domestic Violence Hotline, and points to the search page.

**Questions about a shelter on the list.** After a search, a worker can ask "do they accept pets?", "what's the curfew at the second one?", "how long can someone stay at Oak Commons?" or "¿piden identificación?". The chat answers from the results already on screen, names the shelter, and ends with "Rules can change. Check with the shelter." When several shelters are listed and none is named, it asks which one. When a rule is not stored it says "not listed"; it does not say the rule does not apply. For a DV shelter it gives no rule and points to the screening request.

**"Is tonight a White Flag night?"** The chat says whether a surge is switched on in the system right now, since when, and its planned end and reason if they were entered. When none is on it says so, and adds that this does not tell you which shelters are open. If it cannot check, it says that; it does not answer "no".

**Voice.** On browsers that support it, a microphone button lets you speak one command instead of typing it. If your browser does recognition on the device, that is what is used. If it cannot, the button says so, because audio would go to your browser maker's speech service. The microphone is turned off whenever safety-shelter information is on screen.

**Offline.** You can still open the chat and search when the connection drops. Buttons that would change something are greyed out until you are back online, with a line saying why.

---

## Can I Edit My Shelter's Details?

Yes. From your dashboard, expand your shelter card and tap **Edit Details**. You can update your shelter's phone number, hours, and operational information — the things that change week to week.

Structural details like your shelter's name, address, and DV status are managed by your CoC administrator. If those need to change, contact them.

**Check your curfew and longest stay.** Search results and chat now show a shelter's curfew and longest stay, and the chat answers questions about pets, wheelchair access, ID, sobriety, referral, curfew, longest stay, intake hours and required papers from what you entered. Two things to know:

- **An unticked box reads as "not listed", not as "no".** If "ID required" is not ticked, workers see "No ID requirement listed" and are told to check with you. If a rule applies at your shelter, tick it.
- **Intake hours and required papers are shown word for word**, marked "as listed by the shelter", and cut at 200 characters. Keep them short and current.

For a DV shelter, none of these rules is shown on search results or given in chat.

---

## What If My Shelter Does Not Have WiFi?

The platform is built as a Progressive Web App (PWA). Some features work offline, others require a connection:

**Works offline (queued and sent when you reconnect):**
- Search for beds (cached results stay visible)
- Hold a bed for a client
- Update bed availability counts

**Requires a connection:**
- DV shelter referral requests (for safety — referral data is not stored on your device)
- Viewing real-time availability updates from other shelters

When you reconnect, queued actions send automatically. If a bed was taken while you were offline, you'll see a notification. Check the queue indicator in the header to see pending actions.

**If you need to request a DV referral while offline:** The app will show the shelter's phone number so you can call and request a referral directly. This is a safety decision — referral data (callback numbers, household details) is never stored on your device.

If your shelter has no internet at all, talk to your CoC administrator. The system can still list your shelter with a phone number so outreach workers know to call you directly.

---

## What About White Flag Nights and Emergency Capacity?

During an active surge event (White Flag night, cold weather emergency), you can report **temporary beds** — cots, mats, and emergency floor space — through your coordinator dashboard.

**How it works:**
1. Your CoC administrator activates a surge event when conditions warrant
2. A "Temporary Beds" stepper appears in your dashboard next to each population type
3. Set the number of temporary beds you've deployed (e.g., 20 cots)
4. Save — outreach workers immediately see the combined total available beds

**What outreach workers see:** A single available count that includes both your permanent beds and temporary beds. For example, if you have 5 permanent beds open and 20 cots, workers see "25 available (includes 20 temporary beds)." Workers can hold any available bed, whether permanent or temporary.

**When the surge ends:** The temporary beds stepper disappears from your dashboard. The next time you update availability, the temporary bed count resets to zero automatically.

---

## How Do I Set Up Sign-In Verification?

Sign-in verification (two-factor authentication) adds an extra security step when you log in. After entering your password, you'll be asked for a 6-digit code from your phone.

**Setting it up:**
1. Download **Google Authenticator** or **Authy** on your phone (free from App Store or Google Play)
2. Log into the platform, click **Security** in the top menu
3. Click **Set Up Sign-In Verification**
4. Scan the QR code with your authenticator app
5. Enter the 6-digit code shown in the app to confirm
6. **Save your backup codes** — print them, seal in an envelope, store in a locked drawer. Each code can only be used once if you lose your phone.

**If you lose your phone or authenticator app:**
- Use one of your 8 backup codes to log in
- Or ask your administrator to generate a temporary access code
- Or ask your administrator to disable sign-in verification so you can re-enroll

**If a worker is locked out at night:**
Your CoC administrator can generate a one-time access code from the admin panel. The worker enters the code on the login screen to regain access and set a new password. The code expires in 15 minutes.

---

## Can We Participate Without Using Reservations?

Yes. Your shelter can participate at whatever level makes sense. Some shelters only share bed count updates. Others allow bed holds and reservations. Others are view-only. See the [Partial Participation Guide](partial-participation-guide.md) for details.

---

## What If We Cannot Take Anyone Tonight?

On your shelter card, each group has an "Accepting new guests" switch. Switch it off, or type "we are closed tonight" in chat and confirm the card. While it is off:

- Search shows your shelter as not accepting new guests for that group, and nobody can hold a bed there.
- Holds already placed stay. You can still confirm an arrival.
- Your bed counts do not change, and using the switch does not count as reporting them.

Nothing switches it back for you. A banner on your shelter card reminds you while any group is off. Switch it on again, or type "we are accepting guests again" in chat, when you can take people.

---

## What If We Close for the Season?

If your shelter operates seasonally (like a cold-weather shelter), your CoC administrator can mark it as temporarily inactive. Your data stays in the system. When you reopen, everything picks up where you left off.

---

## How Do I Get My Shelter Added?

Contact your CoC administrator. They handle shelter setup, which typically takes about a week:

1. Your CoC admin creates the shelter profile
2. They create your coordinator account
3. You log in and verify your shelter's information
4. You start updating bed counts

You do not need any technical skills. If you can use a website, you can use this.

---

## Who Do I Call If Something Goes Wrong?

Your first contact is your CoC administrator. They manage the system for your community.

For broader issues, the project maintains community support through GitHub. See the [Support Model](support-model.md) for details.

---

## Quick Reference

| Question | Answer |
|---|---|
| What does it cost me? | Nothing. Hosting is covered by your CoC or agency. |
| How many taps to update beds? | Three. |
| How long does a bed hold last? | 90 minutes by default (configurable by your CoC admin). |
| What if I lose internet mid-update? | Updates are queued locally and sent when you reconnect. Check the queue indicator in the header. |
| Who sets up my shelter? | Your CoC administrator. |
| Can I just share bed counts, no reservations? | Yes. |

---

*Finding A Bed Tonight -- For Shelter Coordinators*
