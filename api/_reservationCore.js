import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, getAdminDb } from './_firebaseAdmin.js';
import { OrderCoreError } from './_orderCore.js';
import { assertLocationCapability } from '../shared/businessProfiles.js';
import {
    businessHoursAllow,
    normalizeFulfillmentMethods,
} from './_locationAvailability.js';

const SCHEMA_VERSION = 1;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const SLOT_MINUTES = 15;
const MAX_TABLE_CANDIDATES = 20;
const TOP_LEVEL_FIELDS = new Set([
    'catalogSlug',
    'slug',
    'restaurantId',
    'catalogRevision',
    'orgId',
    'locationId',
    'idempotencyKey',
    'date',
    'time',
    'guests',
    'customer',
    'notes',
    'locale',
    'tableId',
]);
const CUSTOMER_FIELDS = new Set(['name', 'phone', 'email', 'marketingConsent']);

function reservationError(statusCode, code, message) {
    throw new OrderCoreError(statusCode, code, message);
}

function cleanString(value, maxLength, field, { required = false } = {}) {
    const result = typeof value === 'string' ? value.trim() : '';
    if (required && !result) {
        reservationError(400, 'invalid_reservation', `${field} is required`);
    }
    if (result.length > maxLength) {
        reservationError(400, 'invalid_reservation', `${field} is too long`);
    }
    return result;
}

function cleanIdentifier(value, field, { required = true } = {}) {
    const identifier = cleanString(value, 128, field, { required });
    if (!identifier && !required) return '';
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(identifier)) {
        reservationError(400, 'invalid_reservation', `${field} is invalid`);
    }
    return identifier;
}

function cleanPhone(value) {
    const raw = cleanString(value, 32, 'customer.phone', { required: true });
    const prefix = raw.startsWith('+') ? '+' : '';
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 18) {
        reservationError(400, 'invalid_reservation', 'customer.phone is invalid');
    }
    return `${prefix}${digits}`;
}

function cleanEmail(value) {
    const email = cleanString(value, 254, 'customer.email').toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        reservationError(400, 'invalid_reservation', 'customer.email is invalid');
    }
    return email;
}

function assertOnlyKeys(value, allowed, field) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        reservationError(400, 'invalid_reservation', `${field} must be an object`);
    }
    if (Object.keys(value).some((key) => !allowed.has(key))) {
        reservationError(400, 'invalid_reservation', `${field} contains unsupported fields`);
    }
}

function cleanDate(value) {
    const date = cleanString(value, 10, 'date', { required: true });
    const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) reservationError(400, 'invalid_reservation', 'date must use YYYY-MM-DD');
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const normalized = new Date(Date.UTC(year, month - 1, day));
    if (
        normalized.getUTCFullYear() !== year ||
        normalized.getUTCMonth() !== month - 1 ||
        normalized.getUTCDate() !== day
    ) {
        reservationError(400, 'invalid_reservation', 'date is invalid');
    }
    return date;
}

function cleanTime(value) {
    const time = cleanString(value, 5, 'time', { required: true });
    const match = time.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (!match) reservationError(400, 'invalid_reservation', 'time must use HH:mm');
    return {
        time,
        minutes: Number(match[1]) * 60 + Number(match[2]),
    };
}

function zonedParts(timezone, instant) {
    let formatter;
    try {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        });
    } catch {
        reservationError(409, 'location_invalid', 'The location timezone is invalid');
    }
    const parts = Object.fromEntries(
        formatter.formatToParts(instant).map((part) => [part.type, part.value])
    );
    return {
        year: Number(parts.year),
        month: Number(parts.month),
        day: Number(parts.day),
        hour: Number(parts.hour) % 24,
        minute: Number(parts.minute),
    };
}

function zonedDateTimeToInstant(date, startMinute, timezone) {
    const [year, month, day] = date.split('-').map(Number);
    const hour = Math.floor(startMinute / 60);
    const minute = startMinute % 60;
    const targetWallTime = Date.UTC(year, month - 1, day, hour, minute);
    let instantMs = targetWallTime;

    for (let attempt = 0; attempt < 4; attempt += 1) {
        const current = zonedParts(timezone, new Date(instantMs));
        const currentWallTime = Date.UTC(
            current.year,
            current.month - 1,
            current.day,
            current.hour,
            current.minute
        );
        const difference = targetWallTime - currentWallTime;
        if (difference === 0) break;
        instantMs += difference;
    }

    const resolved = zonedParts(timezone, new Date(instantMs));
    if (
        resolved.year !== year ||
        resolved.month !== month ||
        resolved.day !== day ||
        resolved.hour !== hour ||
        resolved.minute !== minute
    ) {
        reservationError(
            409,
            'reservation_time_unavailable',
            'Reservation time is unavailable'
        );
    }
    return new Date(instantMs);
}

function validateSchedule(date, startMinute, timezone, now) {
    const startAt = zonedDateTimeToInstant(date, startMinute, timezone);
    if (startAt.getTime() <= now.getTime()) {
        reservationError(409, 'reservation_time_unavailable', 'Reservation time is unavailable');
    }
    if (startAt.getTime() - now.getTime() > 366 * 24 * 60 * 60 * 1000) {
        reservationError(400, 'invalid_reservation', 'date is too far in the future');
    }
    return startAt;
}

function cleanDuration(value) {
    const duration = Number(value || 90);
    return Number.isSafeInteger(duration) && duration >= 30 && duration <= 240
        ? duration
        : 90;
}

function slotBuckets(startMinute, durationMinutes) {
    const endMinute = startMinute + durationMinutes;
    if (endMinute > 24 * 60) {
        reservationError(409, 'reservation_time_unavailable', 'Reservation time is unavailable');
    }
    const result = [];
    for (
        let minute = Math.floor(startMinute / SLOT_MINUTES) * SLOT_MINUTES;
        minute < endMinute;
        minute += SLOT_MINUTES
    ) {
        result.push(minute);
    }
    return result;
}

function hash(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function serializeReservation(id, reservation) {
    return {
        id,
        status: reservation.status,
        date: reservation.date,
        time: reservation.time,
        guests: reservation.guests,
        durationMinutes: reservation.durationMinutes,
        timezone: reservation.timezone,
        tableId: reservation.tableId,
        tableName: reservation.tableName,
    };
}

function normalizeReservationIntent(input, source) {
    assertOnlyKeys(input, TOP_LEVEL_FIELDS, 'reservation');
    assertOnlyKeys(input.customer, CUSTOMER_FIELDS, 'customer');
    const orgId = cleanIdentifier(input.orgId, 'orgId');
    const locationId = cleanIdentifier(input.locationId, 'locationId');
    const idempotencyKey = cleanString(
        input.idempotencyKey,
        128,
        'idempotencyKey',
        { required: true }
    );
    if (
        idempotencyKey.length < 8 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(idempotencyKey)
    ) {
        reservationError(400, 'invalid_reservation', 'idempotencyKey is invalid');
    }
    const date = cleanDate(input.date);
    const { time } = cleanTime(input.time);
    const guests = Number(input.guests);
    if (!Number.isSafeInteger(guests) || guests < 1 || guests > 50) {
        reservationError(
            400,
            'invalid_reservation',
            'guests must be an integer between 1 and 50'
        );
    }
    const locale = cleanString(input.locale, 20, 'locale');
    if (
        locale &&
        !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(locale)
    ) {
        reservationError(400, 'invalid_reservation', 'locale is invalid');
    }
    const catalogSlug = source === 'web'
        ? cleanString(input.catalogSlug, 120, 'catalogSlug', { required: true })
            .toLowerCase()
        : '';
    if (
        catalogSlug &&
        !/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(catalogSlug)
    ) {
        reservationError(400, 'invalid_reservation', 'catalogSlug is invalid');
    }
    const catalogRevision = source === 'web'
        ? cleanString(
            String(input.catalogRevision || ''),
            120,
            'catalogRevision',
            { required: true }
        )
        : '';
    const normalized = {
        orgId,
        locationId,
        date,
        time,
        guests,
        tableId: cleanIdentifier(input.tableId, 'tableId', { required: false }),
        customer: {
            name: cleanString(
                input.customer.name,
                120,
                'customer.name',
                { required: true }
            ),
            phone: cleanPhone(input.customer.phone),
            email: cleanEmail(input.customer.email),
            marketingConsent: input.customer.marketingConsent === true,
        },
        notes: cleanString(input.notes, 500, 'notes'),
        locale,
        source,
        catalogSlug,
        catalogRevision,
    };
    return {
        ...normalized,
        idempotencyKey,
        requestHash: hash(JSON.stringify(normalized)),
    };
}

async function loadReservationReplay(
    db,
    idempotencyRef,
    requestHash,
    orgId,
    locationId
) {
    const receiptSnapshot = await idempotencyRef.get();
    if (!receiptSnapshot.exists) return null;
    const receipt = receiptSnapshot.data() || {};
    if (
        receipt.orgId !== orgId ||
        receipt.locationId !== locationId ||
        receipt.requestHash !== requestHash
    ) {
        reservationError(
            409,
            'idempotency_conflict',
            'The idempotency key was already used for a different reservation'
        );
    }
    const reservationId = cleanIdentifier(
        receipt.reservationId,
        'reservationId'
    );
    const existingSnapshot = await db
        .collection('reservations')
        .doc(reservationId)
        .get();
    if (!existingSnapshot.exists) {
        reservationError(
            409,
            'idempotency_conflict',
            'Reservation receipt is incomplete'
        );
    }
    const reservation = existingSnapshot.data() || {};
    if (
        reservation.orgId !== orgId ||
        reservation.locationId !== locationId
    ) {
        reservationError(
            409,
            'idempotency_conflict',
            'Reservation receipt scope is invalid'
        );
    }
    return {
        created: false,
        replayed: true,
        confirmationToken: null,
        reservation: serializeReservation(
            existingSnapshot.id,
            reservation
        ),
    };
}

function validateInput(input, location, now) {
    assertOnlyKeys(input, TOP_LEVEL_FIELDS, 'reservation');
    assertOnlyKeys(input.customer, CUSTOMER_FIELDS, 'customer');
    const date = cleanDate(input.date);
    const { time, minutes } = cleanTime(input.time);
    const timezone = cleanString(location.timezone || 'UTC', 80, 'timezone');
    const startAt = validateSchedule(date, minutes, timezone, now);
    const durationMinutes = cleanDuration(location.reservationDurationMinutes);
    const guests = Number(input.guests);
    if (!Number.isSafeInteger(guests) || guests < 1 || guests > 50) {
        reservationError(
            400,
            'invalid_reservation',
            'guests must be an integer between 1 and 50'
        );
    }
    const idempotencyKey = cleanString(
        input.idempotencyKey,
        128,
        'idempotencyKey',
        { required: true }
    );
    if (
        idempotencyKey.length < 8 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(idempotencyKey)
    ) {
        reservationError(400, 'invalid_reservation', 'idempotencyKey is invalid');
    }

    return {
        orgId: cleanIdentifier(input.orgId, 'orgId'),
        locationId: cleanIdentifier(input.locationId, 'locationId'),
        catalogSlug: (() => {
            const slug = cleanString(
                input.catalogSlug,
                120,
                'catalogSlug',
                { required: true }
            ).toLowerCase();
            if (!/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(slug)) {
                reservationError(400, 'invalid_reservation', 'catalogSlug is invalid');
            }
            return slug;
        })(),
        catalogRevision: cleanString(
            String(input.catalogRevision || ''),
            120,
            'catalogRevision',
            { required: true }
        ),
        idempotencyKey,
        date,
        time,
        startMinute: minutes,
        startAt,
        endAt: new Date(startAt.getTime() + durationMinutes * 60_000),
        durationMinutes,
        guests,
        requestedTableId: cleanIdentifier(input.tableId, 'tableId', { required: false }),
        customer: {
            name: cleanString(input.customer.name, 120, 'customer.name', { required: true }),
            phone: cleanPhone(input.customer.phone),
            email: cleanEmail(input.customer.email),
            marketingConsent: input.customer.marketingConsent === true,
        },
        notes: cleanString(input.notes, 500, 'notes'),
        locale: (() => {
            const locale = cleanString(
                input.locale || location.locale || 'es',
                20,
                'locale'
            );
            if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(locale)) {
                reservationError(400, 'invalid_reservation', 'locale is invalid');
            }
            return locale;
        })(),
        timezone,
        slots: slotBuckets(minutes, durationMinutes),
    };
}

function tableBelongsToLocation(table, location, orgId, locationId) {
    const legacyRestaurantId = location.legacyRestaurantId || locationId;
    const scopedRestaurantIdIsCompatible =
        !table.restaurantId ||
        table.restaurantId === locationId ||
        table.restaurantId === legacyRestaurantId;
    return (
        (
            table.orgId === orgId &&
            table.locationId === locationId &&
            scopedRestaurantIdIsCompatible
        ) ||
        (
            !table.orgId &&
            table.restaurantId === legacyRestaurantId
        )
    );
}

async function loadCandidateTables(db, command, location) {
    const [scoped, legacy] = await Promise.all([
        db.collection('tables')
            .where('locationId', '==', command.locationId)
            .limit(100)
            .get(),
        db.collection('tables')
            .where(
                'restaurantId',
                '==',
                location.legacyRestaurantId || command.locationId
            )
            .limit(100)
            .get(),
    ]);
    const unique = new Map();
    for (const snapshot of [...scoped.docs, ...legacy.docs]) {
        unique.set(snapshot.id, snapshot);
    }
    const tables = [...unique.values()]
        .map((snapshot) => ({ id: snapshot.id, ...(snapshot.data() || {}) }))
        .filter((table) =>
            tableBelongsToLocation(table, location, command.orgId, command.locationId) &&
            table.status !== 'maintenance' &&
            Number.isSafeInteger(Number(table.seats)) &&
            Number(table.seats) >= command.guests
        )
        .sort((left, right) =>
            Number(left.seats) - Number(right.seats) ||
            String(left.name || left.id).localeCompare(String(right.name || right.id))
        );

    if (command.requestedTableId) {
        const selected = tables.find((table) => table.id === command.requestedTableId);
        return selected ? [selected] : [];
    }
    return tables.slice(0, MAX_TABLE_CANDIDATES);
}

export async function createReservation(input, options = {}) {
    const db = options.db || getAdminDb();
    const source = options.source === 'dashboard' ? 'dashboard' : 'web';
    const intent = normalizeReservationIntent(input, source);
    const idempotencyRef = db.collection('reservationIdempotency').doc(
        hash(`${intent.orgId}:${intent.locationId}:${intent.idempotencyKey}`)
    );
    const replay = await loadReservationReplay(
        db,
        idempotencyRef,
        intent.requestHash,
        intent.orgId,
        intent.locationId
    );
    if (replay) return replay;

    const locationRef = db.collection('locations').doc(
        intent.locationId
    );
    const locationSnapshot = await locationRef.get();
    if (!locationSnapshot.exists) {
        reservationError(404, 'catalog_not_found', 'Published location not found');
    }
    const location = locationSnapshot.data() || {};
    const requirePublished = options.requirePublished !== false;
    if (
        location.orgId !== intent.orgId ||
        (requirePublished && location.publishState !== 'published')
    ) {
        reservationError(404, 'catalog_not_found', 'Published location not found');
    }

    const organizationProfile = await db.collection('organizations').doc(intent.orgId).get();
    assertLocationCapability(location, 'reservations', organizationProfile.data());
    const normalizedInput = source === 'dashboard'
        ? {
            ...input,
            catalogSlug: location.slug || input.catalogSlug,
            catalogRevision: String(
                location.currentCatalogRevision ||
                'unpublished-draft'
            ),
        }
        : input;
    const now = options.now instanceof Date ? options.now : new Date();
    const command = validateInput(normalizedInput, location, now);
    if (source === 'web') {
        const catalogSnapshot = await db
            .collection('publicCatalogs')
            .doc(command.catalogSlug)
            .get();
        const catalog = catalogSnapshot.exists
            ? catalogSnapshot.data() || {}
            : null;
        if (
            !catalog ||
            catalog.published !== true ||
            catalog.orgId !== command.orgId ||
            catalog.locationId !== command.locationId
        ) {
            reservationError(
                404,
                'catalog_not_found',
                'Published location not found'
            );
        }
        if (String(catalog.revision || '') !== command.catalogRevision) {
            reservationError(
                409,
                'catalog_revision_changed',
                'The menu changed; refresh before reserving'
            );
        }
        if (!normalizeFulfillmentMethods(
            catalog.fulfillmentMethods
        ).includes('dine_in')) {
            reservationError(
                409,
                'fulfillment_unavailable',
                'This location is not accepting dine-in reservations'
            );
        }
        if (!businessHoursAllow(
            catalog.businessHours,
            command.timezone,
            command.startAt,
            { durationMinutes: command.durationMinutes }
        )) {
            reservationError(
                409,
                'reservation_time_unavailable',
                'Reservation time is outside business hours'
            );
        }
    } else {
        if (!normalizeFulfillmentMethods(
            location.fulfillmentMethods
        ).includes('dine_in')) {
            reservationError(
                409,
                'fulfillment_unavailable',
                'This location is not accepting dine-in reservations'
            );
        }
        if (!businessHoursAllow(
            location.businessHours ?? location.hours,
            command.timezone,
            command.startAt,
            { durationMinutes: command.durationMinutes }
        )) {
            reservationError(
                409,
                'reservation_time_unavailable',
                'Reservation time is outside business hours'
            );
        }
    }
    const tables = await loadCandidateTables(db, command, location);
    const requestHash = intent.requestHash;
    const reservationRef = db.collection('reservations').doc();
    const eventRef = db.collection('reservationEvents').doc(
        `${reservationRef.id}-${hash('reservation.created').slice(0, 20)}`
    );
    const outboxRef = db.collection('reservationOutbox').doc(eventRef.id);
    const tableLocks = tables.map((table) => ({
        table,
        tableRef: db.collection('tables').doc(table.id),
        refs: command.slots.map((slot) =>
            db.collection('reservationSlotLocks').doc(
                hash(`${command.locationId}:${command.date}:${table.id}:${slot}`)
            )
        ),
    }));

    return db.runTransaction(async (transaction) => {
        const idempotencySnapshot = await transaction.get(idempotencyRef);
        if (idempotencySnapshot.exists) {
            const receipt = idempotencySnapshot.data() || {};
            if (receipt.requestHash !== requestHash) {
                reservationError(
                    409,
                    'idempotency_conflict',
                    'The idempotency key was already used for a different reservation'
                );
            }
            const existingRef = db.collection('reservations').doc(
                cleanIdentifier(receipt.reservationId, 'reservationId')
            );
            const existingSnapshot = await transaction.get(existingRef);
            if (!existingSnapshot.exists) {
                reservationError(409, 'idempotency_conflict', 'Reservation receipt is incomplete');
            }
            return {
                created: false,
                replayed: true,
                confirmationToken: null,
                reservation: serializeReservation(
                    existingSnapshot.id,
                    existingSnapshot.data()
                ),
            };
        }

        const lockSnapshots = [];
        for (const candidate of tableLocks) {
            const tableSnapshot = await transaction.get(candidate.tableRef);
            const snapshots = [];
            for (const ref of candidate.refs) {
                snapshots.push(await transaction.get(ref));
            }
            lockSnapshots.push({ ...candidate, tableSnapshot, snapshots });
        }
        const selected = lockSnapshots.find((candidate) =>
            candidate.tableSnapshot.exists &&
            tableBelongsToLocation(
                candidate.tableSnapshot.data() || {},
                location,
                command.orgId,
                command.locationId
            ) &&
            candidate.tableSnapshot.data()?.status !== 'maintenance' &&
            Number(candidate.tableSnapshot.data()?.seats) >= command.guests &&
            candidate.snapshots.every((snapshot) => !snapshot.exists)
        );
        if (!selected) {
            reservationError(409, 'reservation_unavailable', 'No suitable table is available');
        }

        const timestamp = FieldValue.serverTimestamp();
        const confirmationToken = randomBytes(24).toString('base64url');
        const tableName = cleanString(
            selected.table.name || `Table ${selected.table.number || ''}`,
            120,
            'tableName'
        );
        const reservation = {
            orgId: command.orgId,
            locationId: command.locationId,
            restaurantId: location.legacyRestaurantId || command.locationId,
            catalogSlug: command.catalogSlug,
            catalogRevision: command.catalogRevision,
            customer: command.customer,
            customerName: command.customer.name,
            customerPhone: command.customer.phone,
            customerEmail: command.customer.email,
            date: command.date,
            time: command.time,
            startMinute: command.startMinute,
            startAt: command.startAt,
            endAt: command.endAt,
            durationMinutes: command.durationMinutes,
            guests: command.guests,
            tableId: selected.table.id,
            tableName,
            timezone: command.timezone,
            locale: command.locale,
            notes: command.notes,
            status: 'confirmed',
            source,
            createdBy: options.actor?.uid || null,
            slotLockIds: selected.refs.map((ref) => ref.id),
            confirmationTokenHash: hash(confirmationToken),
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        };
        transaction.set(reservationRef, reservation);
        transaction.set(idempotencyRef, {
            orgId: command.orgId,
            locationId: command.locationId,
            reservationId: reservationRef.id,
            requestHash,
            createdAt: timestamp,
            expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
            schemaVersion: SCHEMA_VERSION,
        });
        for (let index = 0; index < selected.refs.length; index += 1) {
            transaction.set(selected.refs[index], {
                orgId: command.orgId,
                locationId: command.locationId,
                reservationId: reservationRef.id,
                tableId: selected.table.id,
                date: command.date,
                slotMinute: command.slots[index],
                expiresAt: new Date(command.endAt.getTime() + 24 * 60 * 60 * 1000),
                createdAt: timestamp,
                schemaVersion: SCHEMA_VERSION,
            });
        }
        transaction.set(eventRef, {
            orgId: command.orgId,
            locationId: command.locationId,
            reservationId: reservationRef.id,
            type: 'reservation.created',
            source,
            actorUid: options.actor?.uid || null,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(outboxRef, {
            orgId: command.orgId,
            locationId: command.locationId,
            reservationId: reservationRef.id,
            eventId: eventRef.id,
            type: 'reservation.created',
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(),
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            created: true,
            replayed: false,
            confirmationToken,
            reservation: serializeReservation(reservationRef.id, reservation),
        };
    });
}

export async function createPublicReservation(input, options = {}) {
    return createReservation(input, {
        ...options,
        requirePublished: true,
        source: 'web',
    });
}

const RESERVATION_TRANSITIONS = Object.freeze({
    confirmed: new Set(['seated', 'cancelled', 'no-show']),
    seated: new Set(['completed', 'cancelled']),
    completed: new Set(),
    cancelled: new Set(),
    'no-show': new Set(),
});

export async function transitionReservation(input, options = {}) {
    const db = options.db || getAdminDb();
    const reservationId = cleanIdentifier(input?.reservationId, 'reservationId');
    const orgId = cleanIdentifier(input?.orgId, 'orgId');
    const locationId = cleanIdentifier(input?.locationId, 'locationId');
    const nextStatus = cleanString(input?.status, 32, 'status', { required: true });
    if (!Object.hasOwn(RESERVATION_TRANSITIONS, nextStatus)) {
        reservationError(400, 'invalid_reservation_status', 'Reservation status is invalid');
    }

    const reservationRef = db.collection('reservations').doc(reservationId);
    const eventRef = db.collection('reservationEvents').doc(
        `${reservationId}-${hash(`reservation.${nextStatus}`).slice(0, 20)}`
    );
    const outboxRef = db.collection('reservationOutbox').doc(eventRef.id);

    return db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reservationRef);
        if (!snapshot.exists) {
            reservationError(404, 'reservation_not_found', 'Reservation not found');
        }
        const reservation = snapshot.data() || {};
        if (reservation.orgId !== orgId || reservation.locationId !== locationId) {
            reservationError(404, 'reservation_not_found', 'Reservation not found');
        }
        const previousStatus = cleanString(
            reservation.status,
            32,
            'reservation.status',
            { required: true }
        );
        if (previousStatus === nextStatus) {
            return {
                changed: false,
                replayed: true,
                reservation: serializeReservation(reservationId, reservation),
            };
        }
        if (!RESERVATION_TRANSITIONS[previousStatus]?.has(nextStatus)) {
            reservationError(
                409,
                'reservation_transition_invalid',
                `Reservation cannot move from ${previousStatus} to ${nextStatus}`
            );
        }

        const timestamp = FieldValue.serverTimestamp();
        const update = {
            status: nextStatus,
            updatedAt: timestamp,
            ...(nextStatus === 'seated' ? { seatedAt: timestamp } : {}),
            ...(nextStatus === 'completed' ? { completedAt: timestamp } : {}),
            ...(nextStatus === 'cancelled' ? { cancelledAt: timestamp } : {}),
            ...(nextStatus === 'no-show' ? { noShowAt: timestamp } : {}),
        };
        transaction.update(reservationRef, update);

        if (['completed', 'cancelled', 'no-show'].includes(nextStatus)) {
            const slotLockIds = Array.isArray(reservation.slotLockIds)
                ? reservation.slotLockIds
                    .map((id) => cleanIdentifier(id, 'slotLockId', { required: false }))
                    .filter(Boolean)
                    .slice(0, 32)
                : [];
            slotLockIds.forEach((id) => {
                transaction.delete(db.collection('reservationSlotLocks').doc(id));
            });
        }

        const actor = options.actor || {};
        transaction.set(eventRef, {
            orgId,
            locationId,
            reservationId,
            type: `reservation.${nextStatus}`,
            fromStatus: previousStatus,
            toStatus: nextStatus,
            actorUid: actor.uid || null,
            actorRole: actor.role || null,
            requestId: options.requestId || null,
            createdAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });
        transaction.set(outboxRef, {
            orgId,
            locationId,
            reservationId,
            eventId: eventRef.id,
            type: `reservation.${nextStatus}`,
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(),
            createdAt: timestamp,
            updatedAt: timestamp,
            schemaVersion: SCHEMA_VERSION,
        });

        return {
            changed: true,
            replayed: false,
            reservation: serializeReservation(reservationId, {
                ...reservation,
                ...update,
            }),
        };
    });
}

export const __test__ = {
    slotBuckets,
    zonedDateTimeToInstant,
    RESERVATION_TRANSITIONS,
};
