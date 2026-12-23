# Migrating from the original software

If your controllers are already managed with the Windows software supplied with them ("Access Control", N3000, called *the original software* here), UHPPOTE Desk can take over without typing anything again: it reads the cards, permissions, time profiles and door settings from each controller, and takes names, employee numbers and departments from the database of the original software.

The database of UHPPOTE Desk is the reference for the controllers. **Adding a controller deletes nothing**, but a full synchronisation of a controller whose cards are not in UHPPOTE Desk would delete those cards. That is why you import each controller first.

## Before you start

- Find the database of the original software: an Access file, usually `iCCard3000.mdb`, in the folder where the original software is installed.
- Close the original software, or copy the file somewhere else and use the copy. A file in use may not be readable.
- You need an administrator account in UHPPOTE Desk. The import is not available to operators.

The file is optional: without it every card is still imported, but the people are named after their card number.

## Step by step

1. **Install** UHPPOTE Desk (see [DOCKER.md](DOCKER.md)) on a server on the same network as the controllers.
2. **Add the controllers**: *Controllers → Search network*, then *Add* next to each one. Adding them does not change their cards. A controller that already has cards, while UHPPOTE Desk has none for it, shows a notice on its page pointing to the *Import* tab.
3. **Import each controller**, one at a time. On the controller page open the *Import* tab:
   1. attach the `.mdb` file (optional);
   2. click *Read controller*: UHPPOTE Desk reads every card (number, doors with their time profile, PIN, validity), the time profiles and the mode and opening time of each door. Nothing is written to the controller;
   3. check the preview: the cards and how each was matched to a person, the time profiles, the doors and the warnings. Choose whether to rename the doors with the names in the file (on by default) and whether to also import the people of the file who are not on this controller (without permissions on it; useful with several controllers);
   4. click *Import*. Everything is saved in one step. The result says how many differences remain between UHPPOTE Desk and the controller (normally none); *Synchronisation → Compare* shows them.
4. **Check** *People* and their *Permissions*, rename the people called "Card …" (see below) and give the doors and time profiles clearer names if you like.
5. **Synchronise**: from now on every change made in UHPPOTE Desk is sent to the controllers. Use *Synchronisation → Compare* on each controller to confirm there are no differences before any *Full synchronisation*.

Every import is recorded in the audit log (action `import-controller`).

## How cards are matched to people

| The card is… | Result |
|---|---|
| already in UHPPOTE Desk | It stays with its person, who receives the permissions read from the controller. Name and details do not change. |
| in the file | A person with the name, employee number and department of the original software. If a person with that employee number already exists in UHPPOTE Desk (for example from a CSV import or an earlier controller), the card goes to that person. |
| in neither | A new person named after the card number ("Card 12345678"), to rename later. |

New people take PIN and validity dates from the controller. With several controllers, people already imported are recognised by card or employee number, so a person with permissions on three controllers is still one person.

**Time profiles** missing in UHPPOTE Desk are created, with the names in the file if it is attached. If UHPPOTE Desk already has a profile with the same number but a different content, it is kept and reported in the preview; it will be sent to the controller at the next synchronisation.

## What is not imported

- attendance and shift settings of the original software;
- the swipe records stored in the file (UHPPOTE Desk downloads by itself the events still stored on the controller);
- the operators of the original software (create them in *Operators*);
- the controller options: interlock, anti-passback and the other advanced settings stay as configured in UHPPOTE Desk.

## Privacy and limits

The file is read in memory on the server and not stored. It is read as a read-only Access file by a JavaScript library: neither Access nor drivers are needed on the server. Maximum size 256 MB.

## Troubleshooting

| Problem | What to do |
|---|---|
| The file cannot be read | Close the original software and try again, or copy the file while the original software is closed and attach the copy. |
| "The file does not contain this controller" | It is the database of another installation, or the controller was registered in the original software under another serial number. Check the file, or import without it. |
| Many people are called "Card …" | Their cards are not in the file (or no file was attached). Rename them in *People*. |
| A time profile conflict is reported | UHPPOTE Desk already had a profile with that number and different content: it keeps its own and sends it to the controller at the next synchronisation. Edit it in *Time profiles* if the controller's version was the right one. |
| Differences remain after the import | Open *Synchronisation → Compare* on the controller to see them before aligning. |
