// The database layer is exercised directly, so the test process needs an IndexedDB
// implementation. It must be installed before any module imports `lib/db.ts`.
import "fake-indexeddb/auto"
