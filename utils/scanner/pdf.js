// Builds the PDF from finished pages: JPEG pages as they are, black & white
// pages as 1-bit Flate images (several times smaller, and crisper).
const ScanPdf = {
    async deflate(bytes) {
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    },

    // RGBA (already black/white) -> packed 1 bit per pixel, 1 = white
    pack(image) {
        const { width: w, height: h, data } = image;
        const row = Math.ceil(w / 8), out = new Uint8Array(row * h);
        for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++)
                if (data[(y * w + x) * 4] >= 128) out[y * row + (x >> 3)] |= 128 >> (x & 7);
        return out;
    },

    // pages: [{ width, height, bytes, bilevel }]
    build(pages) {
        const enc = new TextEncoder();
        const chunks = [], offsets = [];
        let length = 0;
        const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; chunks.push(b); length += b.length; };
        const object = (n, ...parts) => { offsets[n] = length; push(`${n} 0 obj\n`); parts.forEach(push); push("\nendobj\n"); };
        const count = 2 + pages.length * 3;

        push("%PDF-1.4\n");
        push(new Uint8Array([37, 226, 227, 207, 211, 10]));
        object(1, "<< /Type /Catalog /Pages 2 0 R >>");
        object(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] /Count ${pages.length} >>`);
        pages.forEach((p, i) => {
            const page = 3 + i * 3, img = page + 1, content = page + 2;
            const k = 842 / Math.max(p.width, p.height);          // long side = A4 long side
            const w = +(p.width * k).toFixed(2), h = +(p.height * k).toFixed(2);
            object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`);
            const format = p.bilevel
                ? "/ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode"
                : "/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode";
            object(img, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ${format} /Length ${p.bytes.length} >>\nstream\n`, p.bytes, "\nendstream");
            const draw = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ`;
            object(content, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
        });
        const xref = length;
        push(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
        for (let i = 1; i <= count; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
        push(`trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
        return new Blob(chunks, { type: "application/pdf" });
    },
};
window.ScanPdf = ScanPdf;
