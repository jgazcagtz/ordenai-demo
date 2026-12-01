// Small transactional test store: isolated reads, atomic commits, and no reads after writes.
// Serial transactions exercise deterministic retries; emulator tests cover Firestore authorization.
export class TransactionStore {
    constructor(seed = {}) { this.rows = new Map(Object.entries(seed)); this.sequence = 0; this.tail = Promise.resolve(); }
    read(path) { return structuredClone(this.rows.get(path)); }
    collection(path) { return new Query(this, path); }
    async getAll(...refs) { return Promise.all(refs.map(ref => ref.get())); }
    async runTransaction(callback) {
        const previous = this.tail;
        let release; this.tail = new Promise(resolve => { release = resolve; });
        await previous;
        const pending = [];
        try {
            const transaction = {
                get: async ref => { if (pending.length) throw new Error('Transaction read after write'); return ref.get(); },
                getAll: async (...refs) => { if (pending.length) throw new Error('Transaction read after write'); return Promise.all(refs.map(ref => ref.get())); },
                create: (ref, data) => { if (this.rows.has(ref.path) || pending.some(write => write.path === ref.path)) throw new Error('Already exists'); pending.push({ path: ref.path, data }); },
                set: (ref, data, options = {}) => pending.push({ path: ref.path, data, merge: options.merge }),
                update: (ref, data) => pending.push({ path: ref.path, data, merge: true }),
                delete: ref => pending.push({ path: ref.path, remove: true }),
            };
            const result = await callback(transaction);
            for (const write of pending) {
                if (write.remove) this.rows.delete(write.path);
                else this.rows.set(write.path, structuredClone(write.merge ? { ...this.rows.get(write.path), ...write.data } : write.data));
            }
            return result;
        } finally { release(); }
    }
}
class Document {
    constructor(db, path) { this.db = db; this.path = path; this.id = path.split('/').at(-1); }
    async get() { const row = this.db.read(this.path); return { id: this.id, ref: this, exists: row !== undefined, data: () => structuredClone(row) }; }
    collection(name) { return new Query(this.db, `${this.path}/${name}`); }
}
class Query {
    constructor(db, path, filters = [], order = [], count = Infinity, cursor = null, fields = null) { Object.assign(this, { db, path, filters, order, count, cursor, fields }); }
    doc(value) { return new Document(this.db, `${this.path}/${value || `generated-${++this.db.sequence}`}`); }
    where(field, op, value) { return new Query(this.db, this.path, [...this.filters, { field, op, value }], this.order, this.count, this.cursor); }
    orderBy(field, direction = 'asc') { return new Query(this.db, this.path, this.filters, [...this.order, { field, direction }], this.count, this.cursor); }
    select(...fields) { return new Query(this.db, this.path, this.filters, this.order, this.count, this.cursor, fields); }
    limit(count) { return new Query(this.db, this.path, this.filters, this.order, count, this.cursor, this.fields); }
    startAfter(cursor) { return new Query(this.db, this.path, this.filters, this.order, this.count, cursor, this.fields); }
    async get() {
        let rows = [...this.db.rows.entries()].filter(([path]) => path.startsWith(`${this.path}/`) && path.split('/').length === this.path.split('/').length + 1)
            .map(([path, row]) => ({ path, row, id: path.split('/').at(-1) }))
            .filter(({ row }) => this.filters.every(({ field, op, value }) => {
                if (op === '==') return row[field] === value;
                if (op === 'in') return value.includes(row[field]);
                if (op === '>=') return row[field] >= value;
                if (op === '>') return row[field] > value;
                if (op === '<=') return row[field] <= value;
                if (op === '<') return row[field] < value;
                throw new Error(`Unsupported operator ${op}`);
            }));
        rows.sort((left, right) => {
            for (const { field, direction } of this.order) {
                const a = field === '__name__' ? left.id : left.row[field]; const b = field === '__name__' ? right.id : right.row[field];
                const compared = a < b ? -1 : a > b ? 1 : 0;
                if (compared) return compared * (direction === 'desc' ? -1 : 1);
            }
            return 0;
        });
        if (this.cursor) rows = rows.slice(rows.findIndex(row => row.id === this.cursor.id) + 1);
        const docs = await Promise.all(rows.slice(0, this.count).map(row => new Document(this.db, row.path).get()));
        const projected = this.fields ? docs.map(doc => ({ ...doc, data: () => Object.fromEntries(this.fields.filter(field => Object.hasOwn(doc.data(), field)).map(field => [field, doc.data()[field]])) })) : docs;
        return { docs: projected, size: docs.length, empty: docs.length === 0 };
    }
}
