// ------------------------------------------------------------------
// api/storage-usage.js — client for the storage meter endpoint
// wraps Storage/usage.py
// ------------------------------------------------------------------

const StorageUsageApi = {
    // GET /storage/me -> { used_bytes, quota_bytes, remaining_bytes, percent_used, file_count }
    // Never cached: the meter must be right the moment an upload finishes.
    me() {
        return Api.get("/storage/me", { cache: false });
    },
};
