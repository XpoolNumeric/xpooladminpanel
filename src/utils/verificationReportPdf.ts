// Zero-dependency PDF 1.4 generator for XPOOL Driver Verification Intelligence Reports.
// Produces valid multi-page binary PDF output (application/pdf) testable in Node and browsers.

export interface VerificationReportInput {
    driver: {
        id: string;
        full_name?: string;
        phone?: string;
        status?: string;
        vehicle_type?: string;
        vehicle_number?: string;
        dl_number?: string;
        aadhaar_pan_number?: string;
        rejection_reason?: string;
    };
    session: {
        id: string;
        reference_code?: string;
        classification?: string;
        completed_at?: string;
        created_at?: string;
    };
    trustScore: {
        total_score?: number;
        official_source_score?: number;
        cross_consistency_score?: number;
        document_integrity_score?: number;
        validity_expiry_score?: number;
        ocr_quality_score?: number;
        classification?: string;
        risk_level?: string;
    };
    documents: Array<{
        document_label?: string;
        detected_doc_type?: string;
        ocr_confidence?: number;
        integrity_status?: string;
        official_status?: string;
        expiry_status?: string;
        expiry_date?: string | null;
        model_name?: string | null;
    }>;
    checks: Array<{
        layer?: string;
        check_name?: string;
        status?: string;
        source_label?: string;
        reason?: string;
    }>;
    alerts: Array<{
        severity?: string;
        title?: string;
        reason?: string;
    }>;
}

function sanitizePdfText(raw: unknown): string {
    return String(raw ?? '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)')
        .replace(/\s+/g, ' ')
        .trim();
}

function wrapLine(text: string, maxChars = 84): string[] {
    const clean = sanitizePdfText(text);
    if (!clean) return [''];
    if (clean.length <= maxChars) return [clean];
    const words = clean.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const w of words) {
        if (!current) {
            current = w;
        } else if (current.length + 1 + w.length <= maxChars) {
            current += ` ${w}`;
        } else {
            lines.push(current);
            current = w;
        }
    }
    if (current) lines.push(current);
    return lines;
}

interface PdfLine {
    text: string;
    bold?: boolean;
    size?: number;
}

export function buildDriverVerificationPdfBytes(report: VerificationReportInput): Uint8Array {
    const lines: PdfLine[] = [];

    const pushWrapped = (text: string, opts?: { bold?: boolean; size?: number; indent?: string }) => {
        const prefix = opts?.indent || '';
        for (const chunk of wrapLine(`${prefix}${text}`, opts?.size && opts.size >= 13 ? 66 : 86)) {
            lines.push({ text: chunk, bold: opts?.bold, size: opts?.size || 10 });
        }
    };

    const driver = report.driver || ({} as VerificationReportInput['driver']);
    const session = report.session || ({} as VerificationReportInput['session']);
    const score = report.trustScore || {};
    const verifiedAt = session.completed_at || session.created_at || new Date().toISOString();

    pushWrapped('XPOOL DRIVER VERIFICATION & TRUST INTELLIGENCE REPORT', { bold: true, size: 14 });
    pushWrapped('INTERNAL ASSESSMENT ONLY - NOT A GOVERNMENT-ISSUED CERTIFICATE', { bold: true, size: 9 });
    pushWrapped('------------------------------------------------------------------------------------');

    pushWrapped(`Application ID: ${driver.id || 'N/A'}   |   Driver Name: ${driver.full_name || 'N/A'}`, { bold: true });
    pushWrapped(`Verification Ref: ${session.reference_code || session.id || 'N/A'}   |   Date: ${verifiedAt}`);
    pushWrapped(`Application Status: ${String(driver.status || 'pending').toUpperCase()}   |   Audit Classification: ${session.classification || score.classification || 'PENDING'}`, { bold: true });
    pushWrapped(`Vehicle: ${driver.vehicle_type || 'N/A'} (${driver.vehicle_number || 'N/A'})   |   DL: ${driver.dl_number || 'N/A'}`);
    pushWrapped('');

    pushWrapped('1. OVERALL TRUST SCORE & WEIGHTED BREAKDOWN', { bold: true, size: 11 });
    pushWrapped(`Overall Trust Score: ${score.total_score ?? 0} / 100`, { bold: true });
    pushWrapped(`- Government / Authorized Source Verification: ${score.official_source_score ?? 0} / 35`);
    pushWrapped(`- Cross-Document Consistency:                 ${score.cross_consistency_score ?? 0} / 25`);
    pushWrapped(`- Document Integrity Analysis (AI-Assisted):  ${score.document_integrity_score ?? 0} / 20`);
    pushWrapped(`- Validity & Expiry Checks:                   ${score.validity_expiry_score ?? 0} / 10`);
    pushWrapped(`- Image Quality & OCR Confidence:             ${score.ocr_quality_score ?? 0} / 10`);
    pushWrapped('');

    pushWrapped('2. DOCUMENT-WISE RESULTS (AI OBSERVATIONS VS OFFICIAL SOURCES)', { bold: true, size: 11 });
    for (const doc of report.documents || []) {
        pushWrapped(
            `* ${doc.document_label || 'Document'} [${doc.detected_doc_type || 'Not Detected'}]: OCR ${Math.round(Number(doc.ocr_confidence || 0))}%, AI Integrity=${doc.integrity_status || 'unknown'}, Official=${doc.official_status === 'not_connected' ? 'Not Connected' : doc.official_status || 'not_connected'}, Expiry=${doc.expiry_date || doc.expiry_status || 'N/A'}${doc.model_name ? ` (Model: ${doc.model_name})` : ''}`,
            { indent: '  ' }
        );
    }
    pushWrapped('');

    pushWrapped('3. CROSS-DOCUMENT & AUTHORITATIVE CHECKS', { bold: true, size: 11 });
    for (const chk of report.checks || []) {
        pushWrapped(
            `[${String(chk.status || '').toUpperCase()}] ${chk.check_name || ''} (${chk.source_label || ''}): ${chk.reason || ''}`,
            { indent: '  ' }
        );
    }
    pushWrapped('');

    pushWrapped('4. RISK & ALERT CENTER', { bold: true, size: 11 });
    if (!report.alerts || report.alerts.length === 0) {
        pushWrapped('  No verification risk alerts recorded.');
    } else {
        for (const a of report.alerts) {
            pushWrapped(`[${String(a.severity || 'info').toUpperCase()}] ${a.title || ''}: ${a.reason || ''}`, { indent: '  ' });
        }
    }
    pushWrapped('');

    pushWrapped('5. GOVERNANCE & AUDIT DISCLAIMER', { bold: true, size: 11 });
    pushWrapped(`Admin Decision: ${String(driver.status || 'pending').toUpperCase()}${driver.rejection_reason ? ` (Reason: ${driver.rejection_reason})` : ''}`);
    pushWrapped(`Audit Reference: ${session.id || 'N/A'}`);
    pushWrapped('Disclaimer: External public/free LLM vision OCR is disabled for KYC documents unless a DPA-approved provider is explicitly configured. Official points (35/100) are awarded only upon verified government provider responses.');

    // Paginate into standard US Letter 612x792 pages (~48 lines per page)
    const linesPerPage = 48;
    const pages: PdfLine[][] = [];
    for (let i = 0; i < lines.length; i += linesPerPage) {
        pages.push(lines.slice(i, i + linesPerPage));
    }
    if (pages.length === 0) pages.push([{ text: 'Empty verification report' }]);

    // Assemble PDF objects:
    // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, then per-page: Page obj & Content stream
    const objects: string[] = [];
    const pageObjIds: number[] = [];

    const firstPageObjId = 5;
    for (let p = 0; p < pages.length; p++) {
        pageObjIds.push(firstPageObjId + p * 2);
    }

    objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);
    objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
    objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n');

    for (let p = 0; p < pages.length; p++) {
        const pageId = firstPageObjId + p * 2;
        const streamId = pageId + 1;
        const ops: string[] = ['BT'];
        let y = 752;
        for (const ln of pages[p]) {
            const fontRef = ln.bold ? '/F2' : '/F1';
            const fontSize = ln.size || 10;
            ops.push(`${fontRef} ${fontSize} Tf`);
            ops.push(`1 0 0 1 42 ${y} Tm`);
            ops.push(`(${ln.text}) Tj`);
            y -= fontSize >= 13 ? 18 : 14;
        }
        ops.push(`1 0 0 1 42 28 Tm /F1 8 Tf (Page ${p + 1} of ${pages.length} - XPOOL Internal Verification Report) Tj`);
        ops.push('ET');
        const contentStr = ops.join('\n');

        objects.push(
            `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>\nendobj\n`
        );
        objects.push(
            `${streamId} 0 obj\n<< /Length ${contentStr.length} >>\nstream\n${contentStr}\nendstream\nendobj\n`
        );
    }

    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [0];
    for (const obj of objects) {
        offsets.push(pdf.length);
        pdf += obj;
    }

    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += '0000000000 65535 f \n';
    for (let i = 1; i <= objects.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) {
        bytes[i] = pdf.charCodeAt(i) & 0xff;
    }
    return bytes;
}

export function downloadDriverVerificationPdf(report: VerificationReportInput, fileName?: string) {
    const bytes = buildDriverVerificationPdfBytes(report);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || `XPOOL-Verification-${(report.driver?.id || 'driver').slice(0, 8)}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
