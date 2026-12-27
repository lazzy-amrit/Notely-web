// ------------------------------------------------------------------
// api/sharing.js — wraps Notes/sharing.py
//
// Public share links: the token travels in a POST body, never in the
// URL path or query string (see share.html).
// ------------------------------------------------------------------

const SharingApi = {
    // POST /sharing/link  {item_type, item_id, permission, require_login, expires_at?}
    createLink(item_type, item_id, { permission = "view", require_login = false, expires_at } = {}) {
        const body = { item_type, item_id, permission, require_login };
        if (expires_at) body.expires_at = expires_at;
        return Api.post("/sharing/link", body);
    },

    // POST /sharing/user  {item_type, item_id, target_user_id, permission}
    shareWithUser(item_type, item_id, target_user_id, permission = "view") {
        return Api.post("/sharing/user", {
            item_type, item_id, target_user_id, permission,
        });
    },

    // POST /sharing/class  {item_type, item_id, target_class_id, permission}
    shareWithClass(item_type, item_id, target_class_id, permission = "view") {
        return Api.post("/sharing/class", {
            item_type, item_id, target_class_id, permission,
        });
    },

    // GET /sharing/item/{item_type}/{item_id}  — list shares (owner only)
    listShares(item_type, item_id) {
        return Api.get(`/sharing/item/${encodeURIComponent(item_type)}/${encodeURIComponent(item_id)}`);
    },

    // DELETE /sharing/link/{id}
    revokeLink(share_id) {
        return Api.delete(`/sharing/link/${encodeURIComponent(share_id)}`);
    },

    // DELETE /sharing/user/{id}
    revokeUserShare(share_id) {
        return Api.delete(`/sharing/user/${encodeURIComponent(share_id)}`);
    },

    // DELETE /sharing/class/{id}
    revokeClassShare(share_id) {
        return Api.delete(`/sharing/class/${encodeURIComponent(share_id)}`);
    },

    // POST /sharing/validate  {token}  — validate a public link, returns item + presigned URL
    validateLink(token) {
        return Api.post("/sharing/validate", { token }, { skipAuth: true });
    },
};

window.SharingApi = SharingApi;
