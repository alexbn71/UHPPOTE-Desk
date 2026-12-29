# Home Assistant integration (MQTT)

UHPPOTE Desk can publish its controllers and doors to an MQTT broker using **Home Assistant MQTT discovery**: the devices appear in Home Assistant by themselves, with live door states, access events for automations, *Open* buttons and the door mode (controlled, normally open, normally closed). No custom component is needed.

## Home Assistant OS: the add-on

On Home Assistant OS (or Supervised) the simplest way is the **UHPPOTE Desk add-on**: add the repository
`https://github.com/alexbn71/UHPPOTE-Desk` in *Settings → Add-ons → Add-on store → ⋮ → Repositories* and install it.
With the **Mosquitto broker** add-on installed, the MQTT connection is configured automatically: skip the setup below
and go to [What appears in Home Assistant](#what-appears-in-home-assistant). Options:
[add-on documentation](../homeassistant-addon/DOCS.md).

The rest of this page is for UHPPOTE Desk running in Docker next to Home Assistant.

## Requirements

- An MQTT broker reachable from the UHPPOTE Desk server, e.g. the **Mosquitto broker** add-on of Home Assistant, or Mosquitto in Docker.
- The **MQTT** integration configured in Home Assistant, with discovery enabled (the default).

## Setup

1. In the broker, create a user for UHPPOTE Desk. With the Mosquitto add-on: *Settings → People → Users → Add user* (e.g. `uhppote-desk`). Any Home Assistant user can log in to the add-on.
2. Set the variables of the UHPPOTE Desk container and restart it:

   ```env
   MQTT_URL=mqtt://192.168.1.20:1883
   MQTT_USERNAME=uhppote-desk
   MQTT_PASSWORD=…
   MQTT_LANGUAGE=it        # entity names in Italian (en, it, es, fr, de)
   ```

   The full list is in [DOCKER.md](DOCKER.md#home-assistant-mqtt).
3. Check *System → Home Assistant (MQTT)* in UHPPOTE Desk: the status must be **connected**.
4. In Home Assistant, open *Settings → Devices & services → MQTT*: one device per controller and one per door appear.

Adding, renaming, disabling or deleting controllers and doors in UHPPOTE Desk updates Home Assistant automatically. Inactive doors and disabled controllers are removed from Home Assistant.

## What appears in Home Assistant

**Controller** device (name and firmware from UHPPOTE Desk):

| Entity | Type | Meaning |
|---|---|---|
| Connectivity | binary sensor (diagnostic) | Controller reachable |
| Fire alarm | binary sensor (`safety`) | Fire alarm input active |
| Forced lock | binary sensor | Forced lock active |
| Expansion output 1–4 | binary sensor | Output of the UT0311-01A expansion board on (only with *Expansion board connected*) |
| Expansion input A1–A3 | binary sensor (`opening`) | Input A1–A3 of the expansion board open, i.e. its normally closed contact is open (only with *Expansion board connected*; read every 2 s) |
| Problem | binary sensor (diagnostic) | Controller reports a system error (code in the attributes) |
| Clock drift | sensor (diagnostic) | Controller clock difference, seconds |
| Sync time | button | Sets the controller clock to the server time (always available, also with `MQTT_DOOR_CONTROL=false`) |

**Door** device (one per active door, linked to its controller):

| Entity | Type | Meaning |
|---|---|---|
| Door | binary sensor (`door`) | Door sensor: on = open |
| Lock | binary sensor (`lock`) | Relay: on = **unlocked** |
| Open | button | Opens the door (the relay is released for the door's delay). Only with `MQTT_DOOR_CONTROL=true` |
| Mode | select | Door control mode: *Controlled*, *Normally open*, *Normally closed*. Changing it is the same as changing the mode in *Doors*: it is sent to the controller and saved. Only with `MQTT_DOOR_CONTROL=true` |
| Access | event | Fires on each event of the door, see below |
| Last access | sensor | Name of the last person who swiped (or the card number); attributes: card, granted, direction, reason, time |
| Exit button | binary sensor (disabled by default) | Exit button pressed |

When the controller is offline, its entities become *unavailable*; when UHPPOTE Desk stops, all of them do.

### Controller clock

UHPPOTE Desk keeps the controller clocks right by itself: the time in every status reply (every `HEALTH_INTERVAL_SEC`, 15 s) is compared with the server, and beyond `TIME_SYNC_THRESHOLD_SEC` (30 s) the clock is set again. A controller that lost its time in a power cut, or a daylight saving change, is corrected within seconds; the time zone is the server's (`TZ`, taken from Home Assistant by the add-on). Every correction is in the log and in the audit log (*set-time*). *Sync time* does the same on demand, and *Clock drift* can trigger your own automations. On installations where *Clock drift* was created disabled by an earlier version, enable it in the entity settings.

### Door mode

The *Mode* select keeps a door open (or locked) for as long as you want, e.g. during opening hours. A change is sent to the controller first and saved only when the controller accepts it: if the controller does not answer, the select goes back to the previous mode and the log says why (`MQTT: setting the mode of door … failed`). Changes made in the *Doors* page appear in Home Assistant at once.

The select shows the mode saved in UHPPOTE Desk. A scheduled task (*Tasks* page) that switches the door mode acts directly on the controller and is not reflected in the select.

### Access events

The *Access* event entity has four event types:

| `event_type` | When |
|---|---|
| `granted` | Card swipe, access granted |
| `denied` | Card swipe, access denied (unknown card, no permission, outside the time profile…) |
| `door` | Door events: remote opening, exit button, door opened/closed (the last two only when the controller records special events) |
| `alarm` | Alarms: door open too long, forced open or closed, fire, theft prevention, 24×7 zone, emergency, exit button under threat |

Attributes: `person`, `personId`, `card`, `granted`, `direction` (`in`/`out`), `reason` (text in `MQTT_LANGUAGE`), `reasonCode`, `timestamp`. `card` and `person` are set only for card swipes (and openings by a pass that belongs to a person): the number the controller records in door and alarm events is not a card.

Only recent events (last 10 minutes by the controller clock) fire the entity: when a controller comes back online and its stored events are downloaded, Home Assistant is not flooded with old swipes. They are still published on the `<serial>/event` topic.

## Example automations

Notify on a denied card:

```yaml
alias: Denied card at the entrance
triggers:
  - trigger: state
    entity_id: event.entrance_door_1_access
conditions:
  - condition: state
    entity_id: event.entrance_door_1_access
    attribute: event_type
    state: denied
actions:
  - action: notify.mobile_app_phone
    data:
      message: >
        Denied card {{ trigger.to_state.attributes.card }}:
        {{ trigger.to_state.attributes.reason }}
```

Turn on the hall lights when a specific person comes in after dark:

```yaml
alias: Welcome lights
triggers:
  - trigger: state
    entity_id: event.entrance_door_1_access
conditions:
  - condition: template
    value_template: >
      {{ trigger.to_state.attributes.event_type == 'granted'
         and trigger.to_state.attributes.personId == 12 }}
  - condition: sun
    after: sunset
actions:
  - action: light.turn_on
    target:
      entity_id: light.hall
```

Open the gate from an automation or a dashboard: call `button.press` on the door's *Open* button.

Keep the shop door open during opening hours:

```yaml
alias: Shop door open during opening hours
triggers:
  - trigger: time
    at: "09:00:00"
    id: open
  - trigger: time
    at: "19:00:00"
    id: close
actions:
  - action: select.select_option
    target:
      entity_id: select.shop_door_1_mode
    data:
      option: "{{ 'Normally open' if trigger.id == 'open' else 'Controlled' }}"
```

The options are in `MQTT_LANGUAGE` (here English). To set the mode without depending on the language, publish `controlled`, `normally_open` or `normally_closed` on the `…/door/<n>/mode/set` topic (action `mqtt.publish`).

The entity ids depend on the device names: check them in *Settings → Devices & services → Entities*.

## Security

- Whoever can publish on the broker can open the doors through `…/door/<n>/open`, or leave them open through `…/door/<n>/mode/set`. Give the broker authentication, and with Mosquitto restrict the `uhppote-desk/+/door/#` topics with an ACL to the Home Assistant user and UHPPOTE Desk.
- To publish states and events without allowing openings, set `MQTT_DOOR_CONTROL=false`: the *Open* buttons and *Mode* selects are removed and the commands are ignored (with a warning in the log).
- Every opening and mode change from MQTT is recorded in the audit log (*open-door*, *set-door-control*, details `source: mqtt`).
- For a broker outside the local network use `mqtts://`.

## Topics

For Node-RED or other systems; `<base>` is `MQTT_BASE_TOPIC` (default `uhppote-desk`), `<serial>` the controller serial number, `<n>` the door number 1–4.

| Topic | Retained | Content |
|---|---|---|
| `<base>/status` | yes | `online` / `offline` (last will) |
| `<base>/<serial>/availability` | yes | `online` / `offline` of the controller |
| `<base>/<serial>/state` | yes | JSON: `online`, `lastSeenAt`, `controllerTime`, `driftSeconds`, `forceLock`, `fireAlarm`, `systemError`, `doors: { "1": { open, unlocked, button }, … }` |
| `<base>/<serial>/event` | no | Every event stored by UHPPOTE Desk, JSON (same fields as the events API) |
| `<base>/<serial>/door/<n>/event` | no | Recent events of the door, JSON with `event_type` (see above); `opened_by` says who asked for a remote opening sent by UHPPOTE Desk (see [GUESTS.md](GUESTS.md#who-opened)) |
| `<base>/<serial>/door/<n>/last_access` | yes | Last card swipe of the door (or opening by a guest pass that belongs to a person), JSON |
| `<base>/<serial>/sync_time` | — | **Command**: any payload sets the controller clock to the server time |
| `<base>/<serial>/door/<n>/open` | — | **Command**: any payload opens the door |
| `<base>/<serial>/door/<n>/mode` | yes | Door mode: `controlled`, `normally_open`, `normally_closed` |
| `<base>/<serial>/door/<n>/mode/set` | — | **Command**: sets the door mode (`controlled`, `normally_open`, `normally_closed`, or the protocol number 3, 1, 2) |

Discovery configs are published under `<MQTT_DISCOVERY_PREFIX>/<component>/uhppote_desk/<id>/config`, and are published again when Home Assistant restarts (`homeassistant/status` = `online`).

UHPPOTE Desk also reads the plates recognised by **Frigate** on the same broker (`frigate/tracked_object_update` and `frigate/events`, prefix `MQTT_FRIGATE_TOPIC`): see [Frigate](PLATES.md#frigate).

## Troubleshooting

| Symptom | Solution |
|---|---|
| *System* shows "not connected", log `MQTT: broker … unreachable` | Check host and port in `MQTT_URL`; the broker must be reachable from the UHPPOTE Desk server (with the Mosquitto add-on, port 1883 on the Home Assistant IP) |
| Log `MQTT: Connection refused: Not authorized` | Wrong `MQTT_USERNAME`/`MQTT_PASSWORD` |
| Connected but no devices in Home Assistant | Discovery prefix different from `homeassistant`, or discovery disabled in the MQTT integration options |
| Entities *unavailable* | The controller is offline (check *Controllers*), or UHPPOTE Desk is stopped |
| The *Mode* select goes back to the previous mode | The controller did not accept the change (offline or not answering): see the log (`MQTT: setting the mode of door … failed`) |
| The *Open* button does nothing | `MQTT_DOOR_CONTROL=false`, the door is inactive, or the controller does not reply: see the log (`MQTT: opening door … failed`) and the audit log |
| Old devices remain after changing `MQTT_BASE_TOPIC` or `MQTT_DISCOVERY_PREFIX` | Delete them from Home Assistant (*Device → Delete*). Otherwise stale devices are removed automatically at every connection |
