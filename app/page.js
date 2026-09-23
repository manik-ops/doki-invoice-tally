"use client";

import { useState, useCallback, useRef } from "react";
import { SKU_CODES, SKU_NAMES, TABLE_COLUMNS, detectPlatform } from "@/lib/skuConfig";
import { parseInvoiceText } from "@/lib/invoiceParser";

// ─── PDF text extraction (client-side) ───────────────────────────────────────

async function extractTextFromPDF(file) {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = "";
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => item.str).join(" ");
    fullText += pageText + "\n";
  }
  return fullText;
}

// ─── CSV/Excel text extraction ───────────────────────────────────────────────

async function extractTextFromSpreadsheet(file) {
  const XLSX = await import("xlsx");
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: "array" });
  let text = "";
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    text += XLSX.utils.sheet_to_csv(sheet) + "\n";
  }
  return text;
}

// ─── Transform API response into table rows ──────────────────────────────────

function invoicesToRows(invoices) {
  return invoices.map((inv) => {
    const row = {
      "Invoice #": inv.invoice_number || "",
      "PO #": inv.po_number || "",
      "Invoice Date": inv.invoice_date || "",
      Platform: inv.platform || detectPlatform(inv.bill_to_name),
      Location: inv.location || "",
      Vendor: inv.bill_to_name || "",
      "Invoice Total":
        typeof inv.invoice_total === "number" ? inv.invoice_total.toFixed(2) : "",
    };
    for (const code of SKU_CODES) {
      row[code] = "";
    }
    if (inv.line_items) {
      for (const item of inv.line_items) {
        const code = item.sku?.toUpperCase();
        if (SKU_CODES.includes(code)) {
          row[code] = (parseInt(row[code]) || 0) + (item.quantity || 0);
        }
      }
    }
    // Compute total quantity
    let total = 0;
    for (const code of SKU_CODES) {
      if (row[code]) total += parseInt(row[code]) || 0;
    }
    row["Total Quantity"] = total || "";
    // Convert numbers to strings for display, keep blanks
    for (const code of SKU_CODES) {
      if (row[code] === 0) row[code] = "";
      else if (row[code]) row[code] = String(row[code]);
    }
    if (row["Total Quantity"]) row["Total Quantity"] = String(row["Total Quantity"]);
    return row;
  });
}

// ─── XLSX export ─────────────────────────────────────────────────────────────

async function exportToXlsx(rows) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet(
    rows.map((r) => {
      const out = {};
      for (const col of TABLE_COLUMNS) {
        out[col] = r[col] || "";
      }
      // Write the total as a number so it can be summed in Excel
      const total = parseFloat(String(r["Invoice Total"]).replace(/,/g, ""));
      out["Invoice Total"] = isNaN(total) ? "" : total;
      return out;
    }),
    { header: TABLE_COLUMNS }
  );

  // Column widths
  ws["!cols"] = TABLE_COLUMNS.map((col) => {
    if (col === "Vendor") return { wch: 40 };
    if (col === "Location" || col === "Platform") return { wch: 15 };
    if (col === "Invoice #" || col === "PO #" || col === "Invoice Date") return { wch: 16 };
    if (col === "Total Quantity" || col === "Invoice Total") return { wch: 14 };
    return { wch: 8 };
  });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Invoice Data");

  const now = new Date();
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const filename = `Invoice_Data_${monthNames[now.getMonth()]}_${now.getFullYear()}.xlsx`;
  XLSX.writeFile(wb, filename);
}

// ─── File type helpers ───────────────────────────────────────────────────────

function getFileTypeLabel(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "pdf") return "PDF";
  if (["csv"].includes(ext)) return "CSV";
  if (["xlsx", "xls"].includes(ext)) return "XLS";
  return ext.toUpperCase();
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

const ACCEPTED_TYPES = ".pdf,.csv,.xlsx,.xls";

// ─── Main Component ──────────────────────────────────────────────────────────

export default function InvoiceTallyPage() {
  const [files, setFiles] = useState([]);
  const [rows, setRows] = useState([]);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0, filename: "" });
  const [errors, setErrors] = useState([]);
  const fileInputRef = useRef(null);

  // ── File handling ──

  const addFiles = useCallback((newFiles) => {
    const fileArray = Array.from(newFiles);
    setFiles((prev) => {
      const existingNames = new Set(prev.map((f) => f.name));
      const unique = fileArray.filter((f) => !existingNames.has(f.name));
      return [...prev, ...unique];
    });
  }, []);

  const removeFile = useCallback((index) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleDrop = useCallback(
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer.files?.length) {
        addFiles(e.dataTransfer.files);
      }
    },
    [addFiles]
  );

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  // ── Processing ──

  const processFiles = async () => {
    if (files.length === 0) return;
    setProcessing(true);
    setErrors([]);
    const allRows = [];
    const newErrors = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress({ current: i + 1, total: files.length, filename: file.name });

      try {
        const ext = file.name.split(".").pop().toLowerCase();
        let text;

        if (ext === "pdf") {
          text = await extractTextFromPDF(file);
        } else if (["csv", "xlsx", "xls"].includes(ext)) {
          text = await extractTextFromSpreadsheet(file);
        } else {
          newErrors.push({ filename: file.name, error: "Unsupported file type. Use PDF, CSV, or Excel." });
          continue;
        }

        const invoices = parseInvoiceText(text);
        if (invoices.length > 0) {
          allRows.push(...invoicesToRows(invoices));
        } else {
          newErrors.push({ filename: file.name, error: "No invoices found in file" });
        }
      } catch (err) {
        newErrors.push({ filename: file.name, error: err.message });
      }
    }

    setRows((prev) => [...prev, ...allRows]);
    setErrors(newErrors);
    setProcessing(false);
    setFiles([]);
  };

  // ── Cell editing ──

  const updateCell = (rowIndex, column, value) => {
    setRows((prev) => {
      const updated = [...prev];
      updated[rowIndex] = { ...updated[rowIndex], [column]: value };

      // Recalculate total if a SKU column changed
      if (SKU_CODES.includes(column)) {
        let total = 0;
        for (const code of SKU_CODES) {
          total += parseInt(updated[rowIndex][code]) || 0;
        }
        updated[rowIndex]["Total Quantity"] = total ? String(total) : "";
      }
      return updated;
    });
  };

  const deleteRow = (rowIndex) => {
    setRows((prev) => prev.filter((_, i) => i !== rowIndex));
  };

  // ── Render ──

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <header style={styles.header}>
        <div style={styles.headerLeft}>
          <span style={styles.logo}>DOKi</span>
          <div>
            <h1 style={styles.title}>Month End Invoice Tally</h1>
            <p style={styles.subtitle}>Tom & Jerky Pvt Ltd</p>
          </div>
        </div>
        {rows.length > 0 && (
          <button style={styles.exportBtn} onClick={() => exportToXlsx(rows)}>
            ↓ Export .xlsx
          </button>
        )}
      </header>

      <main style={styles.main}>
        {/* Error banner */}
        {errors.length > 0 && (
          <div style={styles.errorBanner}>
            <strong>Some files had errors:</strong>
            {errors.map((e, i) => (
              <div key={i} style={{ marginTop: 4 }}>
                {e.filename}: {e.error}
              </div>
            ))}
            <button
              style={styles.dismissBtn}
              onClick={() => setErrors([])}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Upload zone */}
        <div
          style={styles.uploadZone}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onClick={() => fileInputRef.current?.click()}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_TYPES}
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div style={styles.uploadIcon}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#e85d26" strokeWidth="1.5">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" />
            </svg>
          </div>
          <p style={styles.uploadText}>
            Drop invoice files here or <span style={{ color: "var(--accent)" }}>browse</span>
          </p>
          <p style={styles.uploadHint}>PDF, CSV, or Excel</p>
        </div>

        {/* File chips */}
        {files.length > 0 && (
          <div style={styles.fileChips}>
            {files.map((file, i) => (
              <div key={file.name} style={styles.chip}>
                <span style={styles.chipType}>{getFileTypeLabel(file)}</span>
                <span style={styles.chipName}>{file.name}</span>
                <span style={styles.chipSize}>{formatFileSize(file.size)}</span>
                <button
                  style={styles.chipRemove}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFile(i);
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Process button */}
        {files.length > 0 && !processing && (
          <button style={styles.processBtn} onClick={processFiles}>
            Extract from {files.length} file{files.length > 1 ? "s" : ""}
          </button>
        )}

        {/* Processing indicator */}
        {processing && (
          <div style={styles.processingBar}>
            <div style={styles.spinner} />
            <span>
              Processing {progress.filename} ({progress.current}/{progress.total})...
            </span>
          </div>
        )}

        {/* Results table or empty state */}
        {rows.length > 0 ? (
          <div style={styles.tableWrapper}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={{ ...styles.th, ...styles.stickyTh, left: 0, zIndex: 3 }}>#</th>
                  {TABLE_COLUMNS.map((col) => (
                    <th
                      key={col}
                      style={{
                        ...styles.th,
                        ...(SKU_CODES.includes(col) ? styles.skuTh : {}),
                      }}
                      title={SKU_NAMES[col] || col}
                    >
                      {col}
                    </th>
                  ))}
                  <th style={styles.th}></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri} style={styles.tr}>
                    <td style={{ ...styles.td, ...styles.stickyTd, left: 0, color: "var(--text-dim)" }}>
                      {ri + 1}
                    </td>
                    {TABLE_COLUMNS.map((col) => {
                      const isSku = SKU_CODES.includes(col);
                      const val = row[col] || "";
                      return (
                        <td
                          key={col}
                          style={{
                            ...styles.td,
                            ...(isSku && val ? styles.skuCellFilled : {}),
                          }}
                        >
                          <input
                            style={{
                              ...styles.cellInput,
                              ...(isSku ? styles.skuInput : {}),
                              ...(col === "Total Quantity" ? styles.totalInput : {}),
                            }}
                            value={val}
                            placeholder={isSku ? "–" : ""}
                            onChange={(e) => updateCell(ri, col, e.target.value)}
                            readOnly={col === "Total Quantity"}
                          />
                        </td>
                      );
                    })}
                    <td style={styles.td}>
                      <button style={styles.deleteRowBtn} onClick={() => deleteRow(ri)} title="Remove row">
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !processing && (
            <div style={styles.emptyState}>
              <div style={styles.steps}>
                <div style={styles.step}>
                  <div style={styles.stepNumber}>1</div>
                  <div style={styles.stepLabel}>Upload</div>
                  <p style={styles.stepDesc}>Drop invoice PDFs or spreadsheets</p>
                </div>
                <div style={styles.stepArrow}>→</div>
                <div style={styles.step}>
                  <div style={styles.stepNumber}>2</div>
                  <div style={styles.stepLabel}>Extract</div>
                  <p style={styles.stepDesc}>Parser reads & maps SKU quantities</p>
                </div>
                <div style={styles.stepArrow}>→</div>
                <div style={styles.step}>
                  <div style={styles.stepNumber}>3</div>
                  <div style={styles.stepLabel}>Export</div>
                  <p style={styles.stepDesc}>Download clean .xlsx sheet</p>
                </div>
              </div>
            </div>
          )
        )}
      </main>
    </div>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = {
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "16px 24px",
    borderBottom: "1px solid var(--border)",
    background: "var(--bg-secondary)",
  },
  headerLeft: {
    display: "flex",
    alignItems: "center",
    gap: 16,
  },
  logo: {
    fontSize: 22,
    fontWeight: 700,
    color: "var(--accent)",
    letterSpacing: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: 600,
    color: "var(--text-primary)",
  },
  subtitle: {
    fontSize: 12,
    color: "var(--text-secondary)",
    marginTop: 2,
  },
  exportBtn: {
    padding: "8px 20px",
    background: "var(--accent)",
    color: "#fff",
    borderRadius: 6,
    fontSize: 14,
    fontWeight: 600,
    transition: "background 0.15s",
  },
  main: {
    flex: 1,
    padding: 24,
    maxWidth: 1600,
    margin: "0 auto",
    width: "100%",
  },
  errorBanner: {
    background: "#2d1515",
    border: "1px solid #5c2020",
    borderRadius: 8,
    padding: "12px 16px",
    marginBottom: 20,
    fontSize: 13,
    color: "#fca5a5",
    position: "relative",
  },
  dismissBtn: {
    position: "absolute",
    top: 8,
    right: 12,
    background: "none",
    color: "#fca5a5",
    fontSize: 12,
    textDecoration: "underline",
  },
  uploadZone: {
    border: "2px dashed var(--border)",
    borderRadius: 12,
    padding: "48px 24px",
    textAlign: "center",
    cursor: "pointer",
    transition: "border-color 0.2s",
    marginBottom: 20,
  },
  uploadIcon: {
    marginBottom: 12,
  },
  uploadText: {
    fontSize: 15,
    color: "var(--text-primary)",
    marginBottom: 4,
  },
  uploadHint: {
    fontSize: 13,
    color: "var(--text-dim)",
  },
  fileChips: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 16,
  },
  chip: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "6px 12px",
    background: "var(--bg-tertiary)",
    border: "1px solid var(--border)",
    borderRadius: 6,
    fontSize: 13,
  },
  chipType: {
    fontSize: 10,
    fontWeight: 700,
    color: "var(--accent)",
    background: "rgba(232,93,38,0.15)",
    padding: "2px 6px",
    borderRadius: 3,
    textTransform: "uppercase",
  },
  chipName: {
    color: "var(--text-primary)",
    maxWidth: 200,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  chipSize: {
    color: "var(--text-dim)",
    fontSize: 12,
  },
  chipRemove: {
    background: "none",
    color: "var(--text-secondary)",
    fontSize: 16,
    lineHeight: 1,
    padding: "0 2px",
  },
  processBtn: {
    padding: "10px 28px",
    background: "var(--accent)",
    color: "#fff",
    borderRadius: 8,
    fontSize: 14,
    fontWeight: 600,
    marginBottom: 20,
  },
  processingBar: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "12px 16px",
    background: "var(--bg-tertiary)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    fontSize: 14,
    color: "var(--accent-amber)",
    marginBottom: 20,
  },
  spinner: {
    width: 16,
    height: 16,
    border: "2px solid var(--border)",
    borderTopColor: "var(--accent)",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
  tableWrapper: {
    overflowX: "auto",
    border: "1px solid var(--border)",
    borderRadius: 8,
    marginTop: 8,
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: 13,
    whiteSpace: "nowrap",
  },
  th: {
    padding: "10px 12px",
    background: "var(--bg-tertiary)",
    color: "var(--text-secondary)",
    fontWeight: 600,
    fontSize: 11,
    textTransform: "uppercase",
    letterSpacing: "0.5px",
    borderBottom: "1px solid var(--border)",
    textAlign: "left",
    position: "sticky",
    top: 0,
    zIndex: 1,
  },
  stickyTh: {
    position: "sticky",
    background: "var(--bg-tertiary)",
    zIndex: 2,
  },
  skuTh: {
    textAlign: "center",
    minWidth: 54,
  },
  tr: {
    borderBottom: "1px solid var(--border)",
  },
  td: {
    padding: "2px 4px",
    borderBottom: "1px solid var(--border)",
    background: "var(--bg-primary)",
  },
  stickyTd: {
    position: "sticky",
    background: "var(--bg-primary)",
    zIndex: 1,
  },
  skuCellFilled: {
    background: "rgba(232,93,38,0.06)",
  },
  cellInput: {
    width: "100%",
    minWidth: 60,
    padding: "6px 8px",
    background: "transparent",
    color: "var(--text-primary)",
    fontSize: 13,
    borderRadius: 4,
  },
  skuInput: {
    textAlign: "center",
    minWidth: 46,
    color: "var(--accent-amber)",
  },
  totalInput: {
    fontWeight: 700,
    color: "var(--accent)",
    textAlign: "center",
    cursor: "default",
  },
  deleteRowBtn: {
    background: "none",
    color: "var(--text-dim)",
    fontSize: 16,
    padding: "4px 8px",
    borderRadius: 4,
  },
  emptyState: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    minHeight: 300,
  },
  steps: {
    display: "flex",
    alignItems: "center",
    gap: 24,
  },
  step: {
    textAlign: "center",
    padding: "24px 20px",
    background: "var(--bg-secondary)",
    border: "1px solid var(--border)",
    borderRadius: 12,
    minWidth: 160,
  },
  stepNumber: {
    width: 32,
    height: 32,
    lineHeight: "32px",
    borderRadius: "50%",
    background: "var(--accent)",
    color: "#fff",
    fontWeight: 700,
    fontSize: 14,
    margin: "0 auto 8px",
  },
  stepLabel: {
    fontSize: 15,
    fontWeight: 600,
    color: "var(--text-primary)",
    marginBottom: 4,
  },
  stepDesc: {
    fontSize: 12,
    color: "var(--text-secondary)",
  },
  stepArrow: {
    fontSize: 24,
    color: "var(--text-dim)",
  },
};
