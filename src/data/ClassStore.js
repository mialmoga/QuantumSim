/** ClassStore.js — Las clases guardadas en este dispositivo (IndexedDB: funciona sin internet) */

const DB = 'qsim-clases', STORE = 'clases';
let _db = null;

function open() {
    return _db ??= new Promise((ok, no) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
        r.onsuccess = () => ok(r.result);
        r.onerror   = () => { _db = null; no(r.error); };
    });
}
async function run(mode, fn) {
    const tx = (await open()).transaction(STORE, mode), req = fn(tx.objectStore(STORE));
    return new Promise((ok, no) => {
        tx.oncomplete = () => ok(req.result);
        tx.onerror = tx.onabort = () => no(tx.error);
    });
}

export const ClassStore = {
    /** De la más reciente a la más vieja */
    list:   async () => (await run('readonly', s => s.getAll())).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)),
    save:   c  => run('readwrite', s => s.put({ ...c, updated: Date.now() })),
    remove: id => run('readwrite', s => s.delete(id)),
};
