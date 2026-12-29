# Changelog

The full history of UHPPOTE Desk is in the
[project changelog](https://github.com/alexbn71/UHPPOTE-Desk/blob/main/CHANGELOG.md).

## 1.7.1

- The guest pass page lists only the doors near the phone, when doors have a position.
- Exit button, door and alarm events no longer show a card or a person: their card number is not a card.

## 1.7.0

- Guest passes can belong to a person, as a virtual card: their openings count as that person's accesses (history,
  persons inside, attendance, `access.granted`).
- Remote openings say who opened them (pass, operator, app, API token, MQTT, rule, plate, Telegram).
- Per door, guest passes can be limited to the local network, to a radius around the door, or to the NFC tag / QR
  code at the door.

## 1.6.0

- Card description: a short text for each card (e.g. the colour of a key fob or the vehicle a tag is on), shown in the
  event history and on the monitor.

## 1.5.1

- Fixed: the event collection no longer stops for good at an event the controller cannot return; such events are
  skipped, and the events still on the controller are downloaded after the update.

## 1.5.0

- Plates from Frigate: a plate camera can take the plates recognised by Frigate (through the same MQTT broker) and
  open the gate for known vehicles; just write the Frigate camera name in the plate camera settings.

## 1.4.0

- Door cameras: a photo of every swipe, exit button, remote opening and forced door (any still-image address, e.g.
  Frigate `latest.jpg`), and the plate read in front of the gate attached to the card swipe; both in the event
  history and the monitor. Access events have a `plate` field.

## 1.3.0

- Import from controllers used with the original software: cards, permissions, time profiles and doors read from
  each controller, with names from its database (`iCCard3000.mdb`) — see the
  [migration guide](https://github.com/alexbn71/UHPPOTE-Desk/blob/main/docs/MIGRATION.md).

## 1.2.10

- Controller clocks corrected within seconds after a power cut or a daylight saving change (checked at every status
  poll, before once an hour); *Sync time* button and *Clock drift* sensor on each controller.

## 1.2.9

- Home Assistant: *Mode* select per door (controlled, normally open, normally closed), to keep a door open from
  automations; saved like a change in *Doors*. Asked by a user coming from uhppoted-app-home-assistant.

## 1.2.8

- Scheduled tasks on several doors (with *All doors*): one task to create, edit and delete instead of one per
  door; the API has a `doors` list, `door` still works.

## 1.2.7

- Licence plates: one command per vehicle (passage of the plate instead of a fixed pause); gate controller input
  *Open* or *Step-by-step* with the gate cycle, so that a second pulse does not stop the gate.

## 1.2.6

- *Search network*: "Already configured" opens the controller found on the network, with a tooltip.

## 1.2.5

- A disabled controller is no longer queried when its page is opened (Diagnostics says it is disabled).
- *Silent reader on an invalid card*: verified on UHPPOTE firmware v9.f8; the hint explains the wiring.

## 1.2.4

- **Cards of every Wiegand format (26 to 40 bits)**: card numbers up to 4294967294 can be registered, also with one
  click from the cards read by a Wiegand-34 reader (before: Wiegand-26 only).
- Unknown cards always appear in "Capture from a reader" (they could be missing with some time zone settings).
- Dashboard: door names in the per-door chart on one line.

## 1.2.3

- **Events for the expansion board inputs A1–A3**: mark the inputs you use on the *Expansion board* tab; their
  openings and closings appear in the monitor and the event history and can trigger rules, notifications and
  webhooks (*Expansion input opened* / *closed again*).

## 1.2.2

- **Expansion board inputs A1–A3** as Home Assistant binary sensors *Expansion input A1–A3* (on = normally closed
  contact open), read every 2 s, and in the controller *Diagnostics*.
- Turning *Expansion board connected* on or off adds or removes its Home Assistant entities at once (before: only
  after restarting the add-on).
- Version shown in the footer of the web interface; user manual in Italian, German, French and Spanish.

## 1.2.1

- New option **Emergency access without two-factor authentication**: administrators log in with the password only
  and can switch off their own two-factor authentication (lost phone and recovery codes). Operators still need
  their code. Turn it off again right after.
- Italian: *Sincronizza orologio* instead of the ambiguous *Sincronizza ora*.

## 1.2.0

- **Two-factor authentication** for the operators (authenticator app), with recovery codes; administrators choose
  who must use it on the *Operators* page.
- **Expansion board UT0311-01A**: tested on hardware; new Home Assistant binary sensors *Expansion output 1–4*
  (controllers with *Expansion board connected*), followed live after alarms.
- **Fire alarm** sensor: on at once at the fire event and off a few seconds after the input is released (before:
  up to the next status check, or never for a short alarm).
- Licence plates (AgentDVR), guest links without card or app, persons inside, reader and door options.

## 1.1.0

- First version of the Home Assistant add-on (amd64 and aarch64): MQTT broker, network addresses and time zone
  configured automatically, database included in the Home Assistant backups.
