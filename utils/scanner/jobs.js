// The heavy steps, shared by the worker and the main-thread fallback.
self.ScanJobs = {
    detect({ image, options }) { return DocScan.detect(image, options); },
    // flatten -> filter -> rotate
    page({ image, corners, filter, rotate, maxSide }) {
        let out = DocScan.warp(image, corners, { maxSide });
        out = DocScan.enhance(out, filter);
        if (rotate) out = DocScan.rotate90(out, rotate);
        return { image: { width: out.width, height: out.height, data: out.data } };
    },
};
