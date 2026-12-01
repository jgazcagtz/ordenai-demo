// In-memory behavioral fixture: rejects reads after writes and commits atomically.
class Snapshot {
    constructor(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this.value = data; }
    data() { return this.value; }
}
class Ref {
    constructor(db, path) { this.db = db; this.path = path; this.id = path.split('/').at(-1); }
    get() { return Promise.resolve(new Snapshot(this, this.db.read(this.path))); }
    collection(name) { return new Query(this.db, `${this.path}/${name}`); }
    set(data, options = {}) { this.db.write(this.path, data, options.merge); return Promise.resolve(); }
    update(data) { return this.set(data, { merge: true }); }
}
class Query {
    constructor(db, path, filters = [], options = {}) { this.db = db; this.path = path; this.filters = filters; this.options = options; }
    doc(id = `auto-${++this.db.sequence}`) { return new Ref(this.db, `${this.path}/${id}`); }
    where(field, op, value) { return new Query(this.db, this.path, [...this.filters, { field, op, value }], this.options); }
    orderBy(field) { return new Query(this.db, this.path, this.filters, { ...this.options, order: field }); }
    startAfter(after) { return new Query(this.db, this.path, this.filters, { ...this.options, after }); }
    limit(limit) { return new Query(this.db, this.path, this.filters, { ...this.options, limit }); }
    async get() {
        let rows = this.db.rows(this.path).filter(({ data }) => this.filters.every(({ field, op, value }) => {
            if (op === '==') return data[field] === value;
            if (op === 'in') return value.includes(data[field]);
            if (op === '>=') return data[field] >= value;
            if (op === '<=') return data[field] <= value;
            if (op === '<') return data[field] < value;
            if (op === '>') return data[field] > value;
            throw new Error(`Unsupported fixture filter ${op}`);
        }));
        rows.sort((a, b) => a.id.localeCompare(b.id));
        if (this.options.after) rows = rows.filter(row => row.id > this.options.after);
        if (this.options.limit) rows = rows.slice(0, this.options.limit);
        return { empty: !rows.length, size: rows.length, docs: rows.map(row => new Snapshot(new Ref(this.db, row.path), row.data)) };
    }
}
export class CommerceDb {
    constructor() { this.store = new Map(); this.sequence = 0; }
    collection(name) { return new Query(this, name); }
    read(path) { return this.store.get(path); }
    write(path, data, merge = false) { this.store.set(path, merge ? { ...this.store.get(path), ...data } : { ...data }); }
    rows(collection) { return [...this.store].filter(([path]) => path.startsWith(`${collection}/`) && !path.slice(collection.length + 1).includes('/')).map(([path, data]) => ({ path, data, id: path.split('/').at(-1) })); }
    batch() {
        const writes = [];
        return { set: (ref, data) => writes.push(() => this.write(ref.path, data)), delete: ref => writes.push(() => this.store.delete(ref.path)), commit: async () => writes.forEach(write => write()) };
    }
    async runTransaction(fn) {
        const writes = [];
        const result = await fn({
            get: async ref => { if (writes.length) throw new Error('Firestore transaction read after write'); return ref.get(); },
            set: (ref, data, options = {}) => writes.push(() => this.write(ref.path, data, options.merge)),
            update: (ref, data) => { if (!this.store.has(ref.path)) throw new Error('Update requires existing document'); writes.push(() => this.write(ref.path, data, true)); },
            create: (ref, data) => { if (this.store.has(ref.path)) throw new Error('Document already exists'); writes.push(() => this.write(ref.path, data)); },
            delete: ref => writes.push(() => this.store.delete(ref.path)),
        });
        writes.forEach(write => write());
        return result;
    }
}

export const scope = { orgId: 'org-1', locationId: 'location-1' };
export const actor = { uid: 'owner-1', role: 'org_owner' };
export const now = new Date('2026-09-05T18:00:00Z');
export function seedCommerce(db, { businessType = 'retail_packaged' } = {}) {
    const hours = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map(day => [day, [{ start: '00:00', end: '23:59' }]]));
    db.write('organizations/org-1', { status: 'active', defaultCurrency: 'MXN', defaultLocale: 'es', businessType });
    db.write('locations/location-1', { orgId: 'org-1', slug: 'tiendita', name: 'Tiendita', businessType, currency: 'MXN', locale: 'es', timezone: 'America/Mexico_City', taxMode: 'exclusive', taxRateBps: 1600, publishState: 'draft', publicPhone: '+525512345678', businessHours: hours, fulfillmentMethods: ['pickup', 'delivery'] });
}
export function command(db, overrides = {}) {
    return { ...scope, source: 'dashboard', catalogSlug: 'tiendita', catalogRevision: db.read('locations/location-1').currentCatalogRevision, idempotencyKey: 'audit-order-1', locale: 'es', items: [{ productId: 'milk', quantity: 2 }], fulfillment: { type: 'pickup' }, payment: { method: 'cash' }, ...overrides };
}
