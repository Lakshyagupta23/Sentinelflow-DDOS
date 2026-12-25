/**
 * Data export utilities for CSV and JSON formats (with CSV formula injection protection).
 */

function escapeCsvCell(value: unknown): string {
  let stringValue =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

  // Neutralize spreadsheet formula execution (CSV injection).
  if (/^[=+\-@\t\r]/.test(stringValue)) {
    stringValue = `'${stringValue}`;
  }

  return /[",\r\n]/.test(stringValue)
    ? `"${stringValue.replace(/"/g, '""')}"`
    : stringValue;
}

export function exportToCSV<T extends Record<string, any>>(
  data: T[],
  filename: string,
  columns?: (keyof T)[]
) {
  if (data.length === 0) return;

  const cols = columns || (Object.keys(data[0]) as (keyof T)[]);
  const header = cols.map((col) => escapeCsvCell(String(col))).join(",");
  const rows = data.map((item) =>
    cols.map((col) => escapeCsvCell(item[col])).join(",")
  );

  const csv = [header, ...rows].join("\n");
  downloadFile(csv, `${filename}.csv`, "text/csv;charset=utf-8");
}

export function exportToJSON<T>(data: T[], filename: string) {
  const json = JSON.stringify(data, null, 2);
  downloadFile(json, `${filename}.json`, "application/json");
}

export function exportToJSON_Lines<T extends Record<string, any>>(
  data: T[],
  filename: string
) {
  const jsonLines = data.map((item) => JSON.stringify(item)).join("\n");
  downloadFile(jsonLines, `${filename}.jsonl`, "application/x-ndjson");
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function generateReport<T extends Record<string, any>>(
  data: T[],
  title: string,
  metadata?: Record<string, any>
) {
  return {
    title,
    generatedAt: new Date().toISOString(),
    totalRecords: data.length,
    metadata,
    data,
  };
}
