// Runs the page detection and image processing off the UI thread.
importScripts("docscan.js", "jobs.js");
self.onmessage = (e) => {
    const { id, op, args } = e.data;
    try {
        const result = ScanJobs[op](args);
        self.postMessage({ id, result }, result.image ? [result.image.data.buffer] : []);
    } catch (err) {
        self.postMessage({ id, error: String(err?.message || err) });
    }
};
