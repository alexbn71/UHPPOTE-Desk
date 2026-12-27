# Licence plates

UHPPOTE Desk can open a gate for known vehicles. A camera with plate recognition (tested with **AgentDVR** and **Frigate**) sends every plate it reads; UHPPOTE Desk decides whether the vehicle may enter, opens the door, takes a photo from the camera and records the reading. No Node-RED or other glue is needed.

```
Camera ──video──► AgentDVR (plate recognition) ──"Call URL"──► UHPPOTE Desk ──► controller ──► gate
                        ▲                                          │
                        └──────── list of known plates ◄───────────┘
                                                                   └── photo: AgentDVR grab.jpg

Camera ──video──► Frigate (licence plate recognition) ──MQTT──► UHPPOTE Desk ──► controller ──► gate
```

## Who may enter

Plates belong to **people** or to **guest passes**:

- **People**: *Registry → People → (person) → Plates*. The vehicle passes the doors where the person has a **permission**, within the permission's **time profile** (checked by UHPPOTE Desk with the same rules as the controller: validity dates, weekdays, segments, linked profile). The person must be active and within their validity dates. A plate can be given to several people (a shared company car).
- **Guests**: the *Vehicle plates* field of a [guest pass](GUESTS.md). The vehicle passes the doors of the pass while the pass is active (period, days and hours, maximum openings). An opening by plate counts towards the maximum openings and shows in the pass history.

Plates are compared ignoring spaces, dashes and the characters that readers confuse most: B/8, O/0, I/1, Z/2, S/5 (`AB123CD` matches a reading `A8123CD`).

## Cameras

Administrators add the cameras in *Operations → Licence plates → Cameras*:

| Field | Meaning |
|---|---|
| **Name** | Shown in the readings and in the audit log (`plate:<name>`) |
| **Door** | The door opened for authorised plates |
| **Frigate camera (MQTT)** | Name of the camera in the Frigate configuration: the plates Frigate recognises on it are readings of this camera (see [Frigate](#frigate)). Empty for AgentDVR and the other systems that call the camera's address |
| **Photo address** | A still image taken at every reading. AgentDVR: `http://<server>:8090/grab.jpg?oid=<camera id>&size=1920x1080` (without `size` the image is 320×240). A user and password can be written in the address (`http://user:password@host/...`, sent as basic authentication; digest authentication is not supported). Empty = no photo |
| **End of the passage** | Seconds without readings of a plate that end its passage (default 30, see below). Must be longer than the time between two readings of the camera. 0 = every reading is evaluated |
| **Gate controller input** | How the controller's relay drives the gate: **Open** (an "open" input: a further pulse is harmless) or **Step-by-step** (open, stop, close…: a further pulse would stop or reverse the gate) |
| **Gate cycle** | Step-by-step input only: seconds of the whole gate cycle (opening, pause, closing). After a pulse no other is sent for this time, not even for another plate (default 60) |
| **Open the door** | Off = the readings are only recorded: useful to test a new camera without opening the gate |
| **Enabled** | Off = the camera's calls are refused |

### One vehicle, one command

A vehicle stays in front of the camera for a while: it waits for the gate, then moves on, and the camera keeps reading its plate. UHPPOTE Desk treats all these readings as one **passage**:

- The first reading of a plate is evaluated: the door opens (or the plate is refused) and the reading is recorded.
- Every further reading of the same plate within the *End of the passage* seconds of the previous one sends **no command**: it is counted on the first reading (*Readings* shows "read N more times, until …"). A vehicle parked in front of the camera therefore never reopens the gate.
- The passage ends when the camera has not read the plate for those seconds; the next reading is a new arrival.
- **Other plates** are evaluated as usual during a passage: a second authorised vehicle opens, an unknown one following the first is recorded and notified.
- With a **step-by-step** input, a pulse during the gate cycle would stop or reverse the gate. A second authorised vehicle read during the cycle is recorded as granted with "not opened: gate already moving"; if it is still in front of the camera after the cycle, its next reading opens.
- A guest pass counts one opening per passage.
- If the opening fails (controller error), the next reading tries again.

With AgentDVR in *Motion detected* mode the plate is read while the vehicle moves; 20–30 s is a good passage time. In *Interval* mode, set the passage time to at least twice the interval.

After saving, UHPPOTE Desk shows **two addresses** that contain the camera's secret key. Copy them into AgentDVR right away: the key is shown only once (only its hash is stored). *New key* replaces it; the old addresses stop working.

Set **Address of UHPPOTE Desk** to the address AgentDVR uses to reach UHPPOTE Desk, e.g. `http://192.168.178.61:8080`. If AgentDVR runs in Docker, use the IP address, not a host name.

The camera ID (`oid`) is shown in AgentDVR, or in `http://<server>:8090/command.cgi?cmd=getObjects` (`"id"` of each camera).

## Setting up AgentDVR

AgentDVR raises the "plate recognised" event only for the plates in its own list, so the list is given by UHPPOTE Desk:

1. **Camera → Edit → AI → LPR (license plate recognition)**:
   - *Plates*: the first address, `http://<UHPPOTE Desk>/api/plates/agentdvr.csv?key=uhp_…`
   - *Reload interval*: 60 seconds (a new plate is known to AgentDVR within a minute)
   - *Mode*: alert
2. **Camera → Edit → Actions → Add**:
   - *If*: `AI: License Plate Recognized`
   - *Then*: `Call URL`
   - *URL*: the second address, `http://<UHPPOTE Desk>/api/plates/read?key=uhp_…&plate={AI}`
3. Optional: the same action on `AI: License Plate Not Recognized`, so that unknown vehicles are recorded (and notified) too.

`{AI}` may contain several readings and object labels separated by commas: UHPPOTE Desk takes the readings with at least 5 letters or digits including a digit, and uses the first one that belongs to someone.

Other systems can call the same endpoint: `GET` or `POST /api/plates/read` with `key` and `plate` in the query string or in a JSON body, or the key in an `X-Reader-Key` header. The reply is `{ "outcome": "granted", "opened": true, "plate": "AB123CD", "ignored": false }`; `ignored` is true for a further reading of a plate in its passage (no command sent).

## Frigate

[Frigate](https://frigate.video) (0.16 or later) recognises plates itself and publishes them through MQTT; UHPPOTE Desk reads them from the broker it already uses for [Home Assistant](HOME-ASSISTANT.md). No address or key is needed.

1. In Frigate, turn plate recognition on (it runs on the CPU too; vehicles must be detected, so `car` must be among the tracked objects of the camera):

   ```yaml
   lpr:
     enabled: true
   cameras:
     gate:
       objects:
         track: [car]
   ```

   Frigate and UHPPOTE Desk must use the **same MQTT broker** (`MQTT_URL`; in Home Assistant both normally use the Mosquitto add-on).
2. In UHPPOTE Desk, *Operations → Licence plates → Cameras → New camera*: choose the door and write the Frigate camera name (here `gate`) in **Frigate camera (MQTT)**. For the photo, use the camera's still image: `http://<frigate>:5000/api/gate/latest.jpg`.

UHPPOTE Desk listens to `frigate/tracked_object_update` (messages of type `lpr`) and `frigate/events` (`recognized_license_plate`). Frigate sends the plate of a vehicle many times while it is in front of the camera and refines it: a plate already taken for the same vehicle (Frigate's tracked object) is ignored, a different one (a better reading) is evaluated as a new reading. The passages described above apply as with AgentDVR. Partial readings that Frigate sometimes publishes before the full plate (`ES·304` before `ES·304SS`) are recorded as unknown plates; text that is not a plate (`NISSAN`) is ignored.

The plates are decided by UHPPOTE Desk: Frigate's `known_plates` are not needed (they only give names in Frigate). If Frigate's MQTT `topic_prefix` is not `frigate`, set `MQTT_FRIGATE_TOPIC` (empty = Frigate is not read). *System* shows the topic read.

Tested with Frigate 0.18.4 on the CPU, with a video of two cars (one known plate, one unknown); not yet with a real camera at a real gate.

## Readings

*Operations → Licence plates → Readings* lists every reading: photo (click to enlarge), time, plate and what the camera sent, owner, outcome and camera. Filters: granted / refused, plate or name.

| Outcome | Meaning |
|---|---|
| Granted | The door was opened (or, with *Open the door* off, it would have been: "not opened"; with a step-by-step input during the gate cycle: "gate already moving") |
| Unknown plate | No person or guest has this plate |
| Person not active | The person is disabled or outside their validity dates |
| No permission on the door | The owner has no permission on the camera's door |
| Outside the time profile | The permission's time profile does not allow this moment |
| Pass not yet valid / outside hours / expired / used up / blocked / revoked | The guest pass cannot be used now |
| Controller error | The door could not be opened; the next reading tries again |

Openings also appear in the audit log as `plate-open-door` and in the event history as the controller's remote opening. **Persons inside** counts a vehicle let in on an entry door like a card swipe (the plate is shown instead of the card).

### Photos

Photos are kept in `<DATA_DIR>/plates` for **30 days** by default; the readings themselves are kept. Change it with the `PLATE_PHOTO_DAYS` variable (`0` = no photos are taken). Photos of vehicles and people are personal data: keep only what you need and inform the people concerned.

## Plates on card swipes

A plate camera can also just record who drove in with a card. When a plate camera is on the same door as a reader, the plate read from **30 s before to 10 s after** a card swipe is attached to the swipe; a vehicle waiting in front of the camera counts until its last reading. The plate shows in the *Camera* column of the event history and on the monitor's *Last swipe*, and it is the `plate` field of the `access.granted` / `access.denied` events ([webhooks](WEBHOOKS.md), MQTT, notifications).

To keep the card as the only way in, turn the camera's *Open the door* off: the readings are recorded, the gate opens only with the card, and every swipe carries the plate of the vehicle. Remember that AgentDVR raises the "plate recognised" event only for the plates in its list; add *AI: License Plate Not Recognized* (step 3 above) to record the others too.

If the door has no [door camera](#door-cameras), the event shows the photo of the plate reading.

## Door cameras

Any door can have a camera that takes a photo of its events, with or without plate recognition. In *Configuration → Doors*, edit the door (administrators) and fill in *Camera (photo address)*: the address of a still image (JPEG). *Test* shows the image the camera returns.

- Frigate: `http://<frigate>:5000/api/<camera>/latest.jpg` (tested with Frigate 0.18.4)
- AgentDVR: `http://<server>:8090/grab.jpg?oid=<camera id>&size=1920x1080`
- A user and password can be written in the address (`http://user:password@host/...`): they are sent as basic authentication. Cameras that require digest authentication are not supported yet.

Every card swipe (granted or denied), exit button, remote opening and forced door of that door then gets a photo, taken as soon as the event reaches the server. Events that arrive more than 60 s after they happened (downloaded later, controller offline) get no photo, since it would show something else; events of the same door within 1 s share one photo. The photo opens from the camera icon in the *Camera* column of the event history and appears on the monitor's *Last swipe* a moment after the swipe. It is not attached to the access-event notifications.

The address is shown only to administrators, since it can contain a password; the door list shows a camera icon, and the audit log (`update-door-camera`) hides the password.

Photos are kept in `<DATA_DIR>/events` for **30 days** by default (`EVENT_PHOTO_DAYS`, `0` = no photos are taken); the events themselves are kept. Like the plate photos, they are personal data.

Not available yet: Frigate's own plate recognition via MQTT.

## Notifications, webhooks and rules

| Type | When |
|---|---|
| `plate.granted` | A plate was let in (or would have been, in "record only" mode or with the step-by-step gate still moving: `opened` is false, `gateBusy` tells the second case) |
| `plate.denied` | A plate was refused or the opening failed |

**Telegram** and **email** notifications include the photo. The webhook `data` is:

```json
{
  "readId": 42,
  "plate": "AB123CD",
  "ownerName": "Rossi Mario",
  "personId": 12,
  "guestPassId": null,
  "outcome": "granted",
  "opened": true,
  "gateBusy": false,
  "reader": "Gate camera",
  "timestamp": "2026-10-20 08:01:12",
  "photoPath": "/api/plates/reads/42/photo"
}
```

`photoPath` needs a login or an API token. In [rules](RULES.md) the person conditions match the owner of the plate, `{person}` is the owner's name and `{plate}` the plate.

## Moving from the Node-RED flow

The Node-RED flow "Cancello targhe" did the same with `TARGHE_AUTORIZZATE`. To move:

1. Add the plates to the people (or guest passes) and check their permission on the gate.
2. Create the camera in UHPPOTE Desk and replace, in AgentDVR, the *Plates* list address and the *Call URL* of the action with the two new addresses.
3. In Node-RED keep only the day/night profile of the camera; the `/targa` and `/targhe.csv` nodes are no longer needed.
