# Changelog

All notable changes to UHPPOTE Desk. Versions follow [Semantic Versioning](https://semver.org); every release is
also published as a Docker image `ghcr.io/alexbn71/uhppote-desk:<version>` (see [docs/DOCKER.md](docs/DOCKER.md)).

## [Unreleased]

## [1.7.1] - 2026-12-29

### Added
- **The pass page lists only the doors nearby.** When some doors of a pass open only near them, the pass page asks
  for the phone's position and lists only the doors in range, plus those without a position; *Show also the doors
  farther away* lists the others. Without the position every door is listed, as before. Suggested in #8.

### Fixed
- **No card and no person on events that are not card swipes.** In exit button, door and alarm events the controller
  fills the card field with a value that is not a card, often a low number: when a card with that number was
  registered (e.g. the programming card of a reader), the event showed its holder. Only card swipes now have a card
  and a person, in the event history, filters, CSV, webhooks, MQTT, notifications and rules; existing events are
  corrected by the update (the number stays stored). Reported in #8.

Tested with the automated tests (new: doors out of range in the pass page, events that are not card swipes) and in
the browser with the simulated controller: phones near each door, far from all and without position, and an exit
button event with the number of a registered card, also recorded before the update.

## [1.7.0] - 2026-12-29

### Added
- **Passes of a person (virtual cards).** A guest pass can belong to a person of the registry (*Person (virtual
  card)* in the pass, or *New pass* on the *Cards* tab of the person, which lists the person's passes). Its openings
  are that person's accesses, as if they had swiped their card: they show the person in the event history and on the
  monitor, count for persons inside and attendance, and reach webhooks, MQTT `last_access`, notifications and rules
  as `access.granted` with the person. Reported in #8.
- **Who opened.** Every remote opening sent by UHPPOTE Desk is noted before it is sent and linked to the event the
  controller records, which says only "remote opening" with a card number that means nothing. The event history,
  the monitor, the CSV export (new column *Opened by*), the webhooks (`openedBy`) and MQTT (`opened_by`) now say who
  asked for it: a pass, an operator, a phone with the app, an API token (e.g. Home Assistant), MQTT, a rule, a plate
  reader or the Telegram button. The meaningless card number of remote openings is no longer shown or sent.
- **Where a pass may open a door.** In the editor of a door, three rules for guest passes: *only from the local
  network* (the phone and every proxy on the way must have a private address; the forwarding headers cannot fake
  it), *only near the door* (the phone sends its position; radius 20–5000 m, with *Use my position*), and *only from
  the tag at the door* (the door is not listed in the pass page and opens from an NFC tag or a QR code at the door,
  whose address and printable QR code are in the door editor). Refused attempts are recorded and published as
  `guest.refused` with outcome `notLocal`, `tooFar` or `tagRequired`. See [docs/GUESTS.md](docs/GUESTS.md).

Tested with the automated tests (new: virtual card, who opened, the three door rules, local network detection,
distance) and in the browser with the simulated controller, including a phone near and far from the door, behind a
proxy, and the tag page. Not tested on real phones with real NFC tags and GPS.

## [1.6.0] - 2026-12-29

### Added
- **Card description.** Every card can have a short description (up to 100 characters) that tells it apart from the
  other cards of its holder: the colour of a key fob, the vehicle a windscreen tag is on, the serial number printed on
  the card. It is set when adding a card (person's *Cards* tab, *Cards* page) and edited in place in both lists; the
  *Cards* search looks in it too. It is shown under the person in the event history and on the monitor, and is in the
  events CSV export (new column *Card description*) and in the webhooks (`cardDescription`). Replacing a lost card
  gives the new one the description of the lost one, which can be changed in the same window. The people CSV import
  accepts an optional `card description` column. Requested in #7. Tested with the automated tests and in the browser
  with the simulated controller.

## [1.5.1] - 2026-12-28

### Fixed
- **Event collection stuck at an event the controller cannot return.** When a controller answered "not present" for
  an index below its last event (a hole in its numbering, seen on some boards), the collection stopped there for good,
  silently: newer events still arrived by push, but the ones lost in between were never downloaded and every push
  started a collection that stopped at the same place. Such an event is now read again a couple of times and then
  skipped, and the collection goes on; only the newest event, which may not be written yet, still waits for the next
  collection. One warning per collection lists the skipped indexes, and *Controllers → Diagnostics* shows a new row
  *Events collected* (up to which index, and how many were skipped), next to the last event of the controller.
  Controllers stuck by this catch up by themselves after the update. Reported in #6. Tested with the automated tests
  and the simulated controller (a hole of 490 events and a single one). Confirmed by the reporter on two real
  controllers: one recovered 475 of 477 missing events, the other is up to date.

## [1.5.0] - 2026-12-27

### Added
- **Plates from Frigate through MQTT.** A plate camera can now be fed by [Frigate](https://frigate.video)'s own
  licence plate recognition: new field *Frigate camera (MQTT)* in *Licence plates → Cameras*, with the camera name of
  the Frigate configuration. The plates Frigate publishes on `frigate/tracked_object_update` (type `lpr`) and
  `frigate/events` (`recognized_license_plate`) are readings of that camera, decided like the AgentDVR ones (owner,
  permission, time profile, passages, photo, notifications, plate on the card swipe of the door). A plate already
  taken for the same vehicle is ignored, a refined one is a new reading. Uses the broker of `MQTT_URL`; new variable
  `MQTT_FRIGATE_TOPIC` (default `frigate`, empty = off); *System* shows the topic read. See
  [docs/PLATES.md](docs/PLATES.md#frigate). Requested in #5. Tested with the automated tests and a real Frigate 0.18.4
  (CPU) recognising two cars from a video; not yet with a real camera at a real gate.

## [1.4.0] - 2026-12-27

### Added
- **Door cameras: a photo of every event.** New field *Camera (photo address)* when editing a door (administrators),
  with a *Test* button that shows the image: the address of a still image (JPEG), e.g. Frigate
  `http://<frigate>:5000/api/<camera>/latest.jpg` or AgentDVR `grab.jpg`. Every card swipe (granted or denied), exit
  button, remote opening and forced door of that door gets a photo, taken as soon as the event reaches the server;
  events arriving more than 60 s late (downloaded later, controller offline) get none, and events of the same door
  within 1 s share one photo. The address is shown only to administrators and its password is hidden in the audit log
  (`update-door-camera`); the door list shows a camera icon. Requested in #5. Tested with the automated tests and a
  real Frigate 0.18.4; not yet with a real camera on a real gate.
- **Plate on the card swipe.** When a plate reader is on the same door, the plate read from 30 s before to 10 s after
  a card swipe is attached to the swipe (a vehicle waiting in front of the camera counts until its last reading).
  With the plate camera's *Open the door* switch off, the gate still opens only with the card and every swipe carries
  the plate. If the door has no camera, the event shows the photo of the plate reading. See
  [docs/PLATES.md](docs/PLATES.md#plates-on-card-swipes).
- Event history and dashboard *Latest events*: new *Camera* column with the plate and a camera icon that opens the
  photo (shown only when some event on the page has one). The Monitor's *Last swipe* shows the plate and the photo.
- Access events (`access.granted` / `access.denied`) have a `plate` field in their webhook data (the plate read with
  the swipe, otherwise `null`); the MQTT topic `<serial>/event` has the new event fields. Photos are not attached to
  access-event notifications (only plate readings have a photo, as before).
- `EVENT_PHOTO_DAYS` (default 30, `0` = no photos): days the event photos (`<DATA_DIR>/events`) are kept; the events
  themselves are kept.
- API: `GET /api/events/:id/photo` (read-only users and up; 404 without a photo); `GET`/`PUT /api/doors/:id/camera`
  and `POST /api/doors/camera/test` (administrators). Events have `hasPhoto`, `plate` and `plateReadId`, doors
  `hasCamera`.

### Changed
- The photo address of plate readers also accepts a user and password (`http://user:password@host/...`, sent as basic
  authentication). Cameras that require digest authentication are not supported yet.

## [1.3.0] - 2026-12-23

### Added
- **Import from controllers used with the original software.** New *Import* tab on the controller page
  (administrators): *Read controller* reads every card (permissions with time profile, PIN, validity), the time
  profiles and the mode and opening time of each door, without writing anything to the controller. A preview shows
  how each card was matched before *Import* saves everything in one step; afterwards UHPPOTE Desk and the controller
  are aligned. Every import is in the audit log (`import-controller`). See [docs/MIGRATION.md](docs/MIGRATION.md).
  Tested with the simulated controller and on a UT0311-L04 (firmware v9.f8) with its real `iCCard3000.mdb`: 10 cards
  imported, 0 differences afterwards, controller unchanged.
- The database of the original software (`iCCard3000.mdb`, optional) gives names: cards become people with the name,
  employee number and department of the original software (or the person already in UHPPOTE Desk with that card or
  employee number), doors and time profiles get their names; cards not in the file become `Card <number>`. The file
  is read in memory and not stored; it can also add the people who are not on the controller, for sites with several
  controllers.
- A notice on the controller page when a controller already has cards and UHPPOTE Desk has none for it, since a full
  synchronisation would delete them.

### Changed
- New server dependency [mdb-reader](https://github.com/andipaetzold/mdb-reader) (MIT) to read Access files in pure
  JavaScript (no Access or drivers). The upload limit of the import route is 256 MB.

## [1.2.10] - 2026-12-22

### Changed
- **Controller clocks corrected within seconds.** The time in every status reply (every `HEALTH_INTERVAL_SEC`) is
  compared with the server, and beyond `TIME_SYNC_THRESHOLD_SEC` the clock is set again at once. Before, the clock
  was checked once an hour: after a power cut that reset a controller's clock, or a daylight saving change, people
  could be denied as outside their time profile for up to an hour. A controller reporting no valid date is corrected
  too. At most one such correction every 5 minutes per controller; each one is logged and in the audit log
  (`set-time`, `reason: clock`). Reported by a user whose controllers lost their time in a storm.

### Added
- Home Assistant: **Sync time** button on each controller (always available, it only sets the right time) and the
  *Clock drift* sensor enabled by default for new installations. MQTT command `<base>/<serial>/sync_time`.

## [1.2.9] - 2026-12-22

### Added
- **Door mode from Home Assistant.** Each door has a *Mode* select (*Controlled*, *Normally open*, *Normally
  closed*), so automations can keep a door open for as long as they need, not only open it for its delay. A change
  is the same as changing the mode in *Doors*: it is sent to the controller and saved once the controller accepts
  it (if it does not answer, the select goes back to the previous mode). Changes made in *Doors* appear in Home
  Assistant at once. Like the *Open* buttons, the selects exist only with `MQTT_DOOR_CONTROL=true`, and every change
  is in the audit log (`set-door-control`, `source: mqtt`). Asked by a user moving from uhppoted-app-home-assistant.
- MQTT topics `<base>/<serial>/door/<n>/mode` (retained: `controlled`, `normally_open`, `normally_closed`) and the
  command `…/door/<n>/mode/set`, for Node-RED and other systems.

## [1.2.8] - 2026-12-10

### Added
- **Scheduled tasks on several doors.** A task can act on several doors of the same controller, with an *All doors*
  shortcut: it is one row, edited, disabled or deleted once, and the controller receives one entry per door (it has
  no task for several doors). Suggested by a user who had to create the same task four times.

### Changed
- API: tasks have a `doors` list (`GET`, `POST`, `PUT /api/tasks`). The single `door` is still accepted when
  writing and is returned as the first door, so existing scripts keep working; a script that reads only `door`
  sees just the first door of a multi-door task.
- Database migration 13 (column `doors` on `tasks`; existing tasks keep their door). Going back to 1.2.7 after
  creating multi-door tasks would keep only their first door.

## [1.2.7] - 2026-12-09

### Changed
- **Licence plates: one command per vehicle.** The fixed *Pause after an opening* is replaced by the vehicle's
  **passage**: while the camera keeps reading the same plate (within *End of the passage* seconds of the previous
  reading) no new command is sent and the readings are counted on the first one (*Readings* shows "read N more
  times, until …"). Before, a car still in front of the camera after the 30 s pause opened the gate again, and the
  readings during the pause were not recorded. A vehicle parked in front of the camera no longer reopens the gate.
- During a passage the **other plates** are evaluated as usual: a second authorised car opens, an unknown car
  following the first is recorded and notified (before, every reading of the camera was ignored during the pause).
- A guest pass counts one opening per passage.

### Added
- **Gate controller input** of a plate camera: *Open* (a further pulse is harmless) or *Step-by-step* (a further
  pulse stops or reverses the gate). With step-by-step, no pulse is sent during the *gate cycle* (opening, pause,
  closing) after an opening; a second authorised car read meanwhile is recorded as "gate already moving" and opens
  at its next reading after the cycle. The `plate.granted` event has a new `gateBusy` field.

### Fixed
- A reading ignored right after an opening answered `"outcome": "granted"` even for an unknown plate; a further
  reading now answers with the outcome of its passage.

## [1.2.6] - 2026-11-08

### Changed
- *Search network*: "Already configured" next to a controller found on the network is now a button that opens that
  controller (to send it a new IP address or event destination), with a tooltip; before it was a truncated label.

## [1.2.5] - 2026-10-23

### Fixed
- A disabled controller is no longer queried when its page is opened: *Diagnostics* says it is disabled instead of
  waiting for an answer, *Network and configuration* starts from the saved values.

### Changed
- *Silent reader on an invalid card*: the hint says it is verified on UHPPOTE firmware v9.f8 (without the option a
  long and two short beeps, with it nothing) and that the reader LED wire, and the BEEP wire to hear it, go to the
  controller LED output.

## [1.2.4] - 2026-10-23

### Changed
- **Cards of every Wiegand format (26 to 40 bits)**: the controller stores a 32-bit number, so any card number from 1
  to 4294967294 can now be registered (before: Wiegand-26 only, facility ≤ 255 and code ≤ 65535). Cards read by a
  Wiegand-34 reader (e.g. `3049078276`) can be registered with one click from the unknown cards; Wiegand-26 numbers
  are still shown with facility and code. The real controller records Wiegand-34 numbers as they are (seen on a
  UT0311-L04).

### Fixed
- Unknown cards could be missing from "Capture from a reader" when the container's system time zone differed from
  `TZ`: the time an event is received is now written by the server, like the bounds it is compared with.
- Dashboard, swipes per door: long door names wrapped over the next bar; they are now on one line (cut with "…",
  full name in the tooltip), without the controller name in front when there is only one controller.

## [1.2.3] - 2026-10-22

### Added
- **Events for the expansion board inputs A1–A3**: inputs marked *in use* on the *Expansion board* tab are recorded
  when they open or close (new event type *Input*, reasons 201–203 / 211–213, recorded by the server since the
  controller sends none), shown in the monitor and the event history (new *Input* type filter) and available to
  rules, notifications, mobile-app push and webhooks as `input.opened` / `input.closed`.

## [1.2.2] - 2026-10-22

### Added
- **User manual in every language**: Italian, German, French and Spanish besides English
  (`docs/UHPPOTE-Desk-Manual-<lang>.pdf`), with the screenshots taken in that language. `npm run manual` builds all
  five; `docs/manual/renumber.py` renumbers parts, chapters, figures and contents of a translated source.
- **Expansion board inputs A1–A3**: shown live in the controller *Diagnostics* (*Open*/*Closed*) and as Home
  Assistant binary sensors *Expansion input A1–A3* (`opening`: on = normally closed contact open). Found with a
  probe on the real board (byte 58 of the console status, bits 4–6, set at rest); since they send no event, the
  board status is now read every 2 s for the controllers with *Expansion board connected*.
- **Version in the footer** of every page, linked to the release notes of that version.

### Fixed
- Turning *Expansion board connected* on or off now adds or removes its Home Assistant entities at once (before:
  only after a restart of the server or of the MQTT connection).
- The update notice never shrinks its *Reload* button.
- User manual: no thin piece of a chapter heading left at the bottom of the previous page; numbered steps and list
  items are never split across pages; no transparency (some PDF viewers showed the cover wrongly).

## [1.2.1] - 2026-10-22

### Added
- **Emergency access for administrators** (`ADMIN_2FA_BYPASS=true`, add-on option *Emergency access without
  two-factor authentication*): administrators log in with the password only and can switch off their own
  two-factor authentication without a code, also when it is mandatory — for the only administrator who lost phone
  and recovery codes. Operators and read-only users still need their code. Red banner in the app, warning at start,
  logins marked in the audit log.

### Fixed
- Italian: "Sincronizza ora" (clock) read as "synchronise now": it is now *Sincronizza orologio*.

## [1.2.0] - 2026-10-21

### Added
- **Expansion board outputs live**: for controllers with *Expansion board connected* UHPPOTE Desk reads the status
  of the manufacturer's console (long packet `0x20/0x20`, found in a capture of its *Monitor*), the only one that
  reports the four board outputs and its fire input. They are shown on the dashboard, in the controller
  *Diagnostics* and as Home Assistant binary sensors *Expansion output 1–4*; after an event, or while something is
  on, they are followed every 2 s until off. Hardware test L6.10 checks every output against it.
- **Two-factor authentication** for the operators (authenticator app, TOTP): activated by each operator from the new
  shield icon in the header with a QR code, then asked at login after the password; 10 single-use recovery codes;
  administrators see who has it, can reset it for a lost phone and choose on the *Operators* page who must use it
  (nobody, administrators, operators and administrators, everybody: set up at the next login) — see
  [docs/DOCKER.md](docs/DOCKER.md#two-factor-authentication).
- **Licence plates**: plate-reading cameras (tested with AgentDVR) open doors for known vehicles, replacing the
  Node-RED glue. Plates belong to people (*Plates* tab: their permissions and time profiles apply, evaluated by the
  server) or to guest passes (new *Vehicle plates* field). Cameras (*Operations → Licence plates → Cameras*,
  administrators) have a door, a secret key used in the two AgentDVR addresses (list of known plates and "Call URL"),
  a photo address (AgentDVR `grab.jpg`), a pause after an opening and a "record only" mode. Every reading is stored
  with its photo (kept `PLATE_PHOTO_DAYS`, default 30) and published as `plate.granted` / `plate.denied`; Telegram
  and email notifications include the photo; rules match the owner and have `{plate}`; persons inside counts vehicles
  — see [docs/PLATES.md](docs/PLATES.md).
- **Guests**: links that open some doors without a card or an app (*Registry → Guests*, operators and
  administrators). A pass has a validity period, optionally only some days and hours (e.g. every Tuesday
  09:00–12:00), a maximum number of openings, is bound to the first phone that opens a door with it and can require
  a PIN (blocked after 5 wrong ones). The guest page `/g/<code>` needs no login and has *hold to open* buttons; the
  link is shown once, with *Share* / WhatsApp / copy, and only its hash is stored. New events `guest.opened` and
  `guest.refused` for notifications, push, webhooks and rules; failed attempts are rate-limited per address — see
  [docs/GUESTS.md](docs/GUESTS.md).
- **Alarm expansion board (UT0311-01A), experimental**: new *Expansion board* tab on the controller page to
  configure the four alarm outputs (source door or burglar alarm, output mode, triggering events, signals, duration),
  the "door open too long" time and the duress code. The configuration is written with function `0xF2`
  (reconstructed from the manufacturer's software), only on controllers marked as having the board, and again by
  the full synchronisation — see [docs/EXPANSION-BOARD.md](docs/EXPANSION-BOARD.md).
- Expansion board **alarm options** (the matching vendor "extended functions"): door open too long raises an alarm,
  invalid card alarm only after 3 attempts, duress code only after a registered card.
- **Read from the controller** on the *Expansion board* tab: the parameter table is read back with the vendor
  long-packet request (0x24/0x10, CRC-16/ARC), shown next to the saved configuration and copied into the form if
  wanted; every save is verified by reading the table back.
- Hardware test level **L6** (`npm run hw -- --level 6`): parameter table read, address mapping check,
  configuration write verified by read-back and guided tests of the board relays (forced open, open too long,
  invalid card, fire input, duress code).
- FakeController: parameter table, simulated expansion relays, `raiseAlarm` and `setFireInput`.
- Wireshark dissector (`tools/wireshark/uhppote.lua`) and `npm run pcap`, which reconstructs the expansion board
  written in a capture and compares it with a configuration.
- **Persons inside** page: who is inside now, from the last granted swipe of each person on the doors set as
  *entry* or *exit* (new *Persons inside* field of the doors; exit readers of two-reader doors count as exits),
  for today or the last 8/24 hours, with CSV export.
- **Reader and door options** in *Advanced settings* (the vendor "extended functions"): four swipes = normally
  open, silent reader on invalid cards, minimum gap between two swipes of the same card, door as switch and
  multi-card access (cards needed per door). Multi-card access, door as switch and the swipe gap write the same
  bytes as the vendor software (checked on captures). Written with `0xF2` only when *Managed by UHPPOTE Desk* is on,
  verified by reading the table back, with *Read from the controller*; hardware test level **L7** restores the
  original bytes exactly.
- **Update notice**: a page opened before the server was updated shows *New version available* with a *Reload*
  button. `/api/health` now also reports `build`, the entry bundle of the web build being served.

### Fixed
- *Reader and door options*, after the hardware tests on a UT0311-L04 (firmware v9.f8): the "minimum gap between
  two swipes" does not refuse the card — the door opens, the repeated swipes of the same card within the interval
  are just not recorded; it is now called *Don't record repeated swipes of the same card*. *Four swipes = normally
  open* is stored by this firmware but has no effect; *Silent reader on invalid cards* can only affect the reader LED (the
  controller has no buzzer output: the beep comes from the reader) and needs the LED wire connected: the hints say
  so.
  Hardware tests L7.2–L7.4 now log the events and compare the reader with the option off and on.
- **Fire alarm** (Home Assistant *Fire alarm* sensor, live monitor): it turned on only at the next status check
  (up to `HEALTH_INTERVAL_SEC` later, or never for a short alarm) because the packet of the fire event still has the
  fire bit clear, and turned off late because releasing the fire input sends no event. It now turns on at the event
  and, while it lasts, the controller is polled every 2 s. Found with the UT0311-01A board fire input.
- The live connection (WebSocket of the monitor) was accepted also before the forced password change; it now
  waits, like every other request, for the password change and the mandatory two-factor setup.
- The header buttons *Change password* and *Log out* have an accessible name (screen readers, tests).
- *Network and configuration*: the "send new IP" form and the listener form start from the configuration read
  from the controller (address, netmask, gateway, listener) instead of a fixed netmask and an empty gateway.

## [1.1.0] - 2026-10-15

### Added
- **Home Assistant add-on**: install UHPPOTE Desk from the add-on store of Home Assistant OS (add this repository in
  *Settings → Add-ons → Add-on store → Repositories*). The MQTT broker of Home Assistant, the network addresses and
  the time zone are configured automatically; the database is included in the Home Assistant backups.
- **ARM64 image** (`linux/arm64`) besides `linux/amd64`: Raspberry Pi 4/5, ARM NAS and mini PCs.

## [1.0.0] - 2026-10-15

First public release: a web application that replaces the Windows "Access Control" software (N3000) for
**UHPPOTE UT0311-L0x** access controllers.

### Controllers and doors
- Discovery of the controllers on the network, configuration of address, listener and clock (UDP or TCP)
- Door modes and delays, interlock, anti-passback, keypads and door passcodes, first card
- Remote door opening, scheduled tasks, time profiles
- Diagnostics: device data, firmware, stored cards, door sensors and relays
- Automatic synchronisation of cards and permissions, full comparison and alignment; controllers that lost their
  memory are restored automatically

### People, cards and access
- People with photo, department, validity dates, keypad PIN and shift; CSV import
- Wiegand-26 cards, capture of unknown cards from a reader, lost-card replacement
- Permissions per door with time profiles, bulk grant and revoke
- Departments and zones; operators with roles (viewer, operator, administrator) limited to zones; audit log

### Monitoring and reports
- Dashboard with controller and door states, today's swipes and activity charts
- Live monitor with the photo of the person, event history with filters and CSV export
- Attendance: shifts, holidays, leave, manual punches and reports
- Anomaly detection: accesses at unusual times, repeated denied attempts, cards unused for months

### Integrations
- Home Assistant over MQTT with automatic discovery
- Signed outgoing webhooks with retries and a delivery log
- Notifications on Telegram (with an *Open door* button), email, ntfy and Gotify, and a daily report
- Automation rules: notifications, webhooks or door opening when an event matches the conditions
- API tokens for machine-to-machine access

### Mobile app
- PWA at `/m`, installable on the home screen: doors with live state, *hold to open* or fingerprint/Face ID,
  push notifications with an *Open* action, remembered devices revocable by the administrator

### Interface
- English, Italian, Spanish, French and German, including the errors reported by the controllers
- Light and dark theme

### Installation
- Docker image for `linux/amd64` with Unraid template; guide for Docker Compose, Unraid, Synology and QNAP
- `ADMIN_PASSWORD` to set the administrator password, automatic database creation and backups
- User manual in PDF with screenshots of every page

### License
- GNU Affero General Public License v3.0 or later, with the additional term of
  [ADDITIONAL-TERMS.md](ADDITIONAL-TERMS.md): the author credits shown in the application must stay visible

[1.2.6]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.6
[1.2.5]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.5
[1.2.4]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.4
[1.2.3]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.3
[1.2.2]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.2
[1.2.1]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.1
[1.2.0]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.2.0
[1.1.0]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.1.0
[1.0.0]: https://github.com/alexbn71/UHPPOTE-Desk/releases/tag/v1.0.0
