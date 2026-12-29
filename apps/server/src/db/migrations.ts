/**
 * SQL migrations in order. Each entry is applied only once (schema_migrations table).
 * Do not change migrations that have been released: append new ones at the end.
 */
export const migrations: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: 'schema iniziale',
    sql: /* sql */ `
      CREATE TABLE zones (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id INTEGER REFERENCES zones(id) ON DELETE CASCADE
      );

      CREATE TABLE controllers (
        id INTEGER PRIMARY KEY,
        serial INTEGER NOT NULL UNIQUE,
        name TEXT NOT NULL,
        host TEXT,
        port INTEGER NOT NULL DEFAULT 60000,
        transport TEXT NOT NULL DEFAULT 'udp' CHECK (transport IN ('udp', 'tcp')),
        zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        firmware TEXT,
        last_seen_at TEXT,
        last_collected_index INTEGER NOT NULL DEFAULT 0,
        event_epoch INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE doors (
        id INTEGER PRIMARY KEY,
        controller_id INTEGER NOT NULL REFERENCES controllers(id) ON DELETE CASCADE,
        door INTEGER NOT NULL CHECK (door BETWEEN 1 AND 4),
        name TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        attendance INTEGER NOT NULL DEFAULT 0,
        mode INTEGER NOT NULL DEFAULT 3 CHECK (mode IN (1, 2, 3)),
        delay INTEGER NOT NULL DEFAULT 5 CHECK (delay BETWEEN 0 AND 255),
        UNIQUE (controller_id, door)
      );

      CREATE TABLE controller_settings (
        controller_id INTEGER PRIMARY KEY REFERENCES controllers(id) ON DELETE CASCADE,
        settings TEXT NOT NULL
      );

      CREATE TABLE departments (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        parent_id INTEGER REFERENCES departments(id) ON DELETE CASCADE
      );

      CREATE TABLE shifts (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        break_minutes INTEGER NOT NULL DEFAULT 60,
        tolerance_minutes INTEGER NOT NULL DEFAULT 10,
        weekdays TEXT NOT NULL DEFAULT '1111100'
      );

      CREATE TABLE people (
        id INTEGER PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        first_name TEXT NOT NULL DEFAULT '',
        last_name TEXT NOT NULL,
        department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        pin INTEGER NOT NULL DEFAULT 0 CHECK (pin BETWEEN 0 AND 999999),
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        shift_id INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
        photo BLOB,
        photo_type TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE cards (
        id INTEGER PRIMARY KEY,
        number INTEGER NOT NULL UNIQUE,
        person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'lost', 'disabled')),
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
      CREATE INDEX cards_person ON cards(person_id);

      CREATE TABLE time_profiles (
        id INTEGER PRIMARY KEY CHECK (id BETWEEN 2 AND 254),
        name TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        weekdays TEXT NOT NULL,
        segments TEXT NOT NULL,
        linked_to INTEGER
      );

      CREATE TABLE permissions (
        person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        door_id INTEGER NOT NULL REFERENCES doors(id) ON DELETE CASCADE,
        profile_id INTEGER REFERENCES time_profiles(id) ON DELETE RESTRICT,
        first_card INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (person_id, door_id)
      );

      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY,
        controller_id INTEGER NOT NULL REFERENCES controllers(id) ON DELETE CASCADE,
        door INTEGER NOT NULL CHECK (door BETWEEN 1 AND 4),
        task INTEGER NOT NULL CHECK (task BETWEEN 0 AND 12),
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        weekdays TEXT NOT NULL,
        start_time TEXT NOT NULL,
        more_cards INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE events (
        id INTEGER PRIMARY KEY,
        controller_id INTEGER NOT NULL REFERENCES controllers(id) ON DELETE CASCADE,
        epoch INTEGER NOT NULL DEFAULT 0,
        idx INTEGER NOT NULL,
        type INTEGER NOT NULL,
        granted INTEGER NOT NULL,
        door INTEGER NOT NULL,
        direction INTEGER NOT NULL,
        card INTEGER NOT NULL,
        person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
        timestamp TEXT,
        reason INTEGER NOT NULL,
        received_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        UNIQUE (controller_id, epoch, idx)
      );
      CREATE INDEX events_timestamp ON events(timestamp);
      CREATE INDEX events_person ON events(person_id, timestamp);
      CREATE INDEX events_card ON events(card);

      CREATE TABLE holidays (
        date TEXT PRIMARY KEY,
        name TEXT NOT NULL
      );

      CREATE TABLE leaves (
        id INTEGER PRIMARY KEY,
        person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        from_date TEXT NOT NULL,
        to_date TEXT NOT NULL,
        type TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE manual_punches (
        id INTEGER PRIMARY KEY,
        person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
        timestamp TEXT NOT NULL,
        direction INTEGER NOT NULL,
        reason TEXT NOT NULL,
        operator_id INTEGER REFERENCES operators(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE operators (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
        active INTEGER NOT NULL DEFAULT 1,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        last_login_at TEXT
      );

      CREATE TABLE operator_zones (
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
        zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
        PRIMARY KEY (operator_id, zone_id)
      );

      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        ip TEXT,
        user_agent TEXT
      );

      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        operator_id INTEGER REFERENCES operators(id) ON DELETE SET NULL,
        operator_name TEXT,
        action TEXT NOT NULL,
        target TEXT,
        details TEXT,
        outcome TEXT NOT NULL DEFAULT 'ok',
        error TEXT
      );
      CREATE INDEX audit_at ON audit_log(at);

      CREATE TABLE sync_runs (
        id INTEGER PRIMARY KEY,
        controller_id INTEGER NOT NULL REFERENCES controllers(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        started_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        finished_at TEXT,
        status TEXT NOT NULL DEFAULT 'running',
        summary TEXT,
        operator_id INTEGER REFERENCES operators(id) ON DELETE SET NULL
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    id: 2,
    name: 'outgoing webhooks',
    sql: /* sql */ `
      CREATE TABLE webhooks (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        url TEXT NOT NULL,
        secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        events TEXT NOT NULL,
        door_ids TEXT NOT NULL DEFAULT '[]',
        headers TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE webhook_deliveries (
        id INTEGER PRIMARY KEY,
        webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
        delivery_id TEXT NOT NULL,
        event TEXT NOT NULL,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        ok INTEGER NOT NULL,
        status_code INTEGER,
        error TEXT,
        duration_ms INTEGER NOT NULL,
        attempts INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX webhook_deliveries_hook ON webhook_deliveries(webhook_id, id);
    `,
  },
  {
    id: 3,
    name: 'api tokens',
    sql: /* sql */ `
      CREATE TABLE api_tokens (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        prefix TEXT NOT NULL,
        access TEXT NOT NULL CHECK (access IN ('read', 'doors', 'operator', 'admin')),
        zone_ids TEXT NOT NULL DEFAULT '[]',
        door_ids TEXT NOT NULL DEFAULT '[]',
        expires_at TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        created_by TEXT,
        last_used_at TEXT,
        last_used_ip TEXT
      );
    `,
  },
  {
    id: 4,
    name: 'notification channels',
    sql: /* sql */ `
      CREATE TABLE notification_channels (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('telegram', 'email', 'ntfy', 'gotify')),
        enabled INTEGER NOT NULL DEFAULT 1,
        events TEXT NOT NULL DEFAULT '[]',
        door_ids TEXT NOT NULL DEFAULT '[]',
        language TEXT NOT NULL DEFAULT 'en',
        config TEXT NOT NULL,
        daily_report INTEGER NOT NULL DEFAULT 0,
        report_hour INTEGER NOT NULL DEFAULT 20 CHECK (report_hour BETWEEN 0 AND 23),
        last_report_date TEXT,
        last_sent_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );
    `,
  },
  {
    id: 5,
    name: 'automation rules',
    sql: /* sql */ `
      -- AUTOINCREMENT: ids are never reused, so in-memory state (cooldowns, timers) cannot leak to a new rule
      CREATE TABLE rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'alarm')),
        language TEXT NOT NULL DEFAULT 'en',
        trigger TEXT NOT NULL,
        conditions TEXT NOT NULL,
        actions TEXT NOT NULL,
        message TEXT NOT NULL DEFAULT '',
        cooldown_seconds INTEGER NOT NULL DEFAULT 0,
        last_fired_at TEXT,
        fire_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE rule_runs (
        id INTEGER PRIMARY KEY,
        rule_id INTEGER NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        text TEXT NOT NULL,
        errors TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX rule_runs_rule ON rule_runs(rule_id, id);
    `,
  },
  {
    id: 6,
    name: 'mobile app: devices, fingerprint/Face ID, push',
    sql: /* sql */ `
      CREATE TABLE devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        last_used_at TEXT,
        last_ip TEXT
      );

      CREATE TABLE webauthn_credentials (
        id TEXT PRIMARY KEY,
        device_id INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
        public_key BLOB NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        events TEXT NOT NULL DEFAULT '[]',
        door_ids TEXT NOT NULL DEFAULT '[]',
        rules INTEGER NOT NULL DEFAULT 1,
        language TEXT NOT NULL DEFAULT 'en',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        last_sent_at TEXT,
        last_error TEXT
      );
    `,
  },
  {
    id: 7,
    name: 'audit log: translatable error (code and params)',
    sql: /* sql */ `
      ALTER TABLE audit_log ADD COLUMN error_info TEXT;
    `,
  },
  {
    id: 8,
    name: 'doors: role for persons inside (entry, exit, none)',
    sql: /* sql */ `
      ALTER TABLE doors ADD COLUMN presence TEXT NOT NULL DEFAULT 'entry';
    `,
  },
  {
    id: 9,
    name: 'guest passes: door opening from a link',
    sql: /* sql */ `
      CREATE TABLE guest_passes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        token_hash TEXT NOT NULL UNIQUE,
        door_ids TEXT NOT NULL,
        valid_from TEXT NOT NULL,
        valid_to TEXT NOT NULL,
        weekdays TEXT NOT NULL DEFAULT '1111111',
        time_from TEXT,
        time_to TEXT,
        max_opens INTEGER,
        pin_hash TEXT,
        bind_device INTEGER NOT NULL DEFAULT 1,
        device_hash TEXT,
        bound_at TEXT,
        failed_pins INTEGER NOT NULL DEFAULT 0,
        locked INTEGER NOT NULL DEFAULT 0,
        revoked_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE guest_opens (
        id INTEGER PRIMARY KEY,
        pass_id INTEGER NOT NULL REFERENCES guest_passes(id) ON DELETE CASCADE,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        door_id INTEGER,
        door_name TEXT,
        outcome TEXT NOT NULL,
        ip TEXT
      );
      CREATE INDEX guest_opens_pass ON guest_opens(pass_id, id);
    `,
  },
  {
    id: 10,
    name: 'licence plates: plates of people and guests, plate readers, readings',
    sql: /* sql */ `
      -- a plate may be shared (a company car), so match_key is not unique
      CREATE TABLE plates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plate TEXT NOT NULL,
        match_key TEXT NOT NULL,
        person_id INTEGER REFERENCES people(id) ON DELETE CASCADE,
        guest_pass_id INTEGER REFERENCES guest_passes(id) ON DELETE CASCADE,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        CHECK ((person_id IS NULL) <> (guest_pass_id IS NULL))
      );
      CREATE INDEX plates_match ON plates(match_key);
      CREATE INDEX plates_person ON plates(person_id);
      CREATE INDEX plates_guest ON plates(guest_pass_id);

      CREATE TABLE plate_readers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        door_id INTEGER NOT NULL REFERENCES doors(id) ON DELETE CASCADE,
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        snapshot_url TEXT NOT NULL DEFAULT '',
        debounce_seconds INTEGER NOT NULL DEFAULT 30,
        open_door INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_read_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE plate_reads (
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        reader_id INTEGER REFERENCES plate_readers(id) ON DELETE SET NULL,
        reader_name TEXT NOT NULL,
        door_id INTEGER REFERENCES doors(id) ON DELETE SET NULL,
        door_name TEXT,
        raw TEXT NOT NULL,
        plate TEXT NOT NULL,
        plate_id INTEGER REFERENCES plates(id) ON DELETE SET NULL,
        person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
        guest_pass_id INTEGER REFERENCES guest_passes(id) ON DELETE SET NULL,
        owner_name TEXT,
        outcome TEXT NOT NULL,
        opened INTEGER NOT NULL DEFAULT 0,
        photo TEXT
      );
      CREATE INDEX plate_reads_at ON plate_reads(at);
      CREATE INDEX plate_reads_person ON plate_reads(person_id, at);
    `,
  },
  {
    id: 11,
    name: 'two-factor authentication of the operators (TOTP) and recovery codes',
    sql: /* sql */ `
      -- totp_secret set = two-factor authentication active; totp_pending = secret being set up, not confirmed yet
      ALTER TABLE operators ADD COLUMN totp_secret TEXT;
      ALTER TABLE operators ADD COLUMN totp_pending TEXT;
      -- last time step accepted, so that a code cannot be used twice
      ALTER TABLE operators ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE operators ADD COLUMN totp_enabled_at TEXT;

      CREATE TABLE operator_recovery_codes (
        id INTEGER PRIMARY KEY,
        operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        used_at TEXT
      );
      CREATE INDEX operator_recovery_codes_operator ON operator_recovery_codes(operator_id);
    `,
  },
  {
    id: 12,
    name: 'plate passages and the gate input of plate readers',
    sql: /* sql */ `
      -- debounce_seconds now means: seconds without readings of a plate that end its passage
      ALTER TABLE plate_readers ADD COLUMN gate_input TEXT NOT NULL DEFAULT 'open';
      ALTER TABLE plate_readers ADD COLUMN gate_cycle_seconds INTEGER NOT NULL DEFAULT 60;
      ALTER TABLE plate_reads ADD COLUMN repeats INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE plate_reads ADD COLUMN last_seen_at TEXT;
      ALTER TABLE plate_reads ADD COLUMN gate_busy INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 13,
    name: 'tasks on several doors',
    sql: /* sql */ `
      -- comma-separated door numbers (e.g. "1,2,3,4"); the column door keeps the first one
      ALTER TABLE tasks ADD COLUMN doors TEXT NOT NULL DEFAULT '';
      UPDATE tasks SET doors = CAST(door AS TEXT);
    `,
  },
  {
    id: 14,
    name: 'door cameras: photos and plates of the events',
    sql: /* sql */ `
      -- address of a still image of the door's camera, empty = no camera
      ALTER TABLE doors ADD COLUMN camera_url TEXT NOT NULL DEFAULT '';
      -- photo of the event (path under data/events), the plate read at the door around a card swipe
      ALTER TABLE events ADD COLUMN photo TEXT;
      ALTER TABLE events ADD COLUMN plate TEXT;
      ALTER TABLE events ADD COLUMN plate_read_id INTEGER REFERENCES plate_reads(id) ON DELETE SET NULL;
      CREATE INDEX plate_reads_door ON plate_reads(door_id, at);
    `,
  },
  {
    id: 15,
    name: 'plate readers fed by Frigate through MQTT',
    sql: /* sql */ `
      -- Frigate camera whose plate recognitions (MQTT) are readings of this reader, empty = none
      ALTER TABLE plate_readers ADD COLUMN frigate_camera TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    id: 16,
    name: 'events the controller cannot return',
    sql: /* sql */ `
      -- events skipped by the collection because the controller answers "not present" (current epoch)
      ALTER TABLE controllers ADD COLUMN missing_events INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    id: 17,
    name: 'card description',
    sql: /* sql */ `
      -- short text telling the card apart from the other cards of its holder (colour, vehicle, printed serial)
      ALTER TABLE cards ADD COLUMN description TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    id: 18,
    name: 'passes of a person, who opened a door remotely, door rules for passes',
    sql: /* sql */ `
      -- a pass can belong to a person (a virtual card): its openings count as that person's accesses
      ALTER TABLE guest_passes ADD COLUMN person_id INTEGER REFERENCES people(id) ON DELETE SET NULL;

      -- remote openings sent by UHPPOTE Desk, waiting for the event the controller records for them
      CREATE TABLE remote_opens (
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
        controller_id INTEGER NOT NULL REFERENCES controllers(id) ON DELETE CASCADE,
        door INTEGER NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        person_id INTEGER,
        guest_pass_id INTEGER,
        event_id INTEGER
      );
      CREATE INDEX remote_opens_door ON remote_opens(controller_id, door, at);

      -- who a remote opening came from (operator, app, API token, pass, MQTT, rule, plate reader)
      ALTER TABLE events ADD COLUMN opened_by_kind TEXT;
      ALTER TABLE events ADD COLUMN opened_by TEXT;
      ALTER TABLE events ADD COLUMN guest_pass_id INTEGER;

      -- where a pass may open the door: local network only, near the door, only from the tag at the door
      ALTER TABLE doors ADD COLUMN guest_local_only INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE doors ADD COLUMN guest_tag_only INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE doors ADD COLUMN guest_tag TEXT;
      ALTER TABLE doors ADD COLUMN guest_lat REAL;
      ALTER TABLE doors ADD COLUMN guest_lon REAL;
      ALTER TABLE doors ADD COLUMN guest_radius INTEGER;
    `,
  },
  {
    id: 19,
    name: 'no person on events that are not card swipes',
    sql: /* sql */ `
      -- the card number of an exit button, door or alarm event is not a card: it matched low card numbers
      UPDATE events SET person_id = NULL
       WHERE person_id IS NOT NULL
         AND (type <> 1 OR reason IN (44, 45))
         AND COALESCE(opened_by_kind, '') <> 'guest';
    `,
  },
]
