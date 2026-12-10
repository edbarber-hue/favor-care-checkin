# Favor Kids Care

A site for Favor Kids Manila leaders, in two halves.

**Kids rooms**: Junior Heroes, Big Heroes, Royals, Champions & Legends.
- Every leader sees each room's health: kids attending, and kids away 2 (yellow), 3 (orange) or 4+ Sundays (red).
- On Sundays, a live table shows kids checked in and volunteers checked in / rostered, per service.
- Room heads and service captains see their room's parents' contacts, health and needs, and can add care tags and notes (shared with the room team) and log that they contacted a family.
- A kid is "lacking info" unless one parent has a name, phone and email.

**Volunteers**
- Everyone on the team is shown as **Fit** (checked on in the last 4 weeks), **Check soon** (5–6 weeks) or **Overdue** (7+ weeks or never).
- Serving flags from the Rock roster: not served for 3+ Sundays (red, or yellow if they told us), 3+ Sundays in a row or 3+ services in one day (orange, unless marked "has capacity").
- This Sunday's roster per room, from Rock. Room heads and pastors tag each volunteer's room and team.
- Care notes are private to the leader who wrote them, and pastors.
- Anyone can raise a concern, and it shows at the top for everyone until someone marks it handled.

**Who sees what** (set in Admin → Leaders)

| Role | Sees |
|---|---|
| Admin | Everything, and edits lists |
| Pastor | Everything, including every leader's notes |
| Department head | Room health and volunteers, opens on their department |
| Room head | Their room's kids with contacts, health and notes; tags volunteers' rooms |
| Service captain | Same as the room head for their room, with their service highlighted |
| Leader | Room health and volunteers |
| Volunteer | Their room's kid names only, to post live updates (e.g. a parent mentions a fever at drop-off) |

**Pastoral care:** anyone signed in can tap **Report a pastoral care need** (header, kid sheet, volunteer sheet). Only pastors see reports and their updates (Pastoral tab, badge for open cases, status Open → In progress → Closed, CSV). Admin sees the report numbers only, no names or details.

**Connect leader / overseer:** volunteers and parents show who looks after them in Rock's connect structure: member → connect leader, connect leader → regional head, regional head → cluster head.

**Live updates:** a volunteer posts what a parent told them; the kid is flagged "New update" for the room team, who tap **Add to health info** (saved in this app, never written to Rock) or **Mark seen**. Every kid and volunteer card has a **+ Note** button that opens straight to a note.

**Try it without signing in:** add `?demo` to the address, for example `?demo=roomhead`, `?demo=captain&sunday` (pretends it's Sunday), `?demo=pastor` or `?demo=admin`. Demo mode uses made-up people and saves nothing.

## Rock sync (kids, parents, attendance, roster)

`sync/sync_rock.py` reads Rock (prod, read only) and writes into Firestore. The GitHub Action in `.github/workflows/sync.yml` runs it nightly, and every 5 minutes on Sundays 8AM–9PM Manila. It prints counts only, never names.

One-time setup:
1. Firebase console → gear icon → **Project settings → Service accounts → Generate new private key**. A JSON file downloads. Keep it private.
2. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**, add three:
   - `ROCK_API_URL` = `https://rock.favor.church/api`
   - `ROCK_API_TOKEN` = a Rock REST key that can read People, Groups, Attendance and Attribute Values
   - `FIREBASE_SERVICE_ACCOUNT` = the whole contents of the JSON file
3. Paste the new `firestore.rules` into Firebase → Firestore → Rules → **Publish**.
4. GitHub → **Actions → Rock sync → Run workflow** once to fill the kids.

To test locally without writing anything: `python3 sync/sync_rock.py --full --dry-run out.json`.

---

The site is plain HTML and JavaScript hosted on GitHub Pages. Logins and data live in a free Firebase project.

## One-time setup (about 10 minutes)

### 1. Create the Firebase project
1. Go to https://console.firebase.google.com and sign in with a Google account.
2. **Create a project** → name it `favor-care-checkin` → you can turn off Google Analytics → **Create**.

### 2. Turn on email and password logins
1. In the left menu: **Build → Authentication → Get started**.
2. **Sign-in method → Email/Password → Enable → Save**.
3. **Settings → Authorized domains → Add domain** → add `edbarber-hue.github.io`.

### 3. Create the database
1. **Build → Firestore Database → Create database**.
2. Pick a location near you (for example `asia-southeast1` Singapore) → **Start in production mode** → **Create**.
3. Open the **Rules** tab, delete what's there, paste everything from `firestore.rules` in this repo, and **Publish**.

### 4. Make yourself the first admin
1. In Firestore, open the **Data** tab → **Start collection** → Collection ID: `allowlist`.
2. Document ID: **your email in lowercase** (for example `ed@example.com`).
3. Add three fields (all type *string*):
   - `name` = `Ed`
   - `dept` = `All`
   - `role` = `admin`
4. **Save**.

### 5. Connect the site
1. Click the gear icon → **Project settings** → scroll to **Your apps** → click the **</>** (Web) icon.
2. Nickname `care-site` → **Register app** (skip Firebase Hosting).
3. Copy the `firebaseConfig = { ... }` block it shows.
4. Paste it into `config.js` in this repo so it reads `window.FIREBASE_CONFIG = { apiKey: "...", ... };` (or send it to Claude to do it).

These values are safe to be public. The Firestore rules decide who can read and write.

### 6. First sign-in
1. Open the site → **First time? Create an account** with your email → tap the link in the verification email → **Continue**.
2. **Admin → Settings → Set up departments**.
3. **Admin → People → Import a list** and paste the roster.
4. **Admin → Leaders** and add each department head's email. They can then open the site and create their own account.

## Files
- `index.html`, `style.css`, `app.js`: the site
- `config.js`: Firebase connection settings
- `firestore.rules`: who can see and change what (paste into Firebase)

## Today, check-in and people (v11)
- **Today** (room heads, captains, department heads, pastors, admin): live updates with action buttons, kids to call this week (Call / Text), volunteers to check on, room health.
- **Rooms** has sub-tabs: Overview, Kids, Volunteers, Trends. Kid rows are grouped by weeks away, with Call / Text on the row.
- **Check in**: a leader or volunteer taps *Check me in* for a service (one per service per day); leaders can also check a kid in. The time is the server's clock. Saved to Firestore (`selfCheckins`, `kidCheckins`), never to Rock.
- **People**: volunteers' and parents' phone, email and address (`peoplePrivate`, synced read-only from Rock). Admin, pastors and department heads see everyone; room heads and captains see their own room.
- The header shows how old the Rock copy is. The app itself is live; Rock arrives with each sync.
- Embedding rsvp.favor.church needs the RSVP site to send `Content-Security-Policy: frame-ancestors` for this app's address instead of `X-Frame-Options: sameorigin`.
