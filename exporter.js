// Client-side Excel (.xlsx) Export via SheetJS (with offline CSV fallback)

export function exportItemsToExcel(items, workspaceName = "Personal") {
  const safeName = workspaceName.replace(/[^a-z0-9_-]+/gi, "_").toLowerCase();
  const dateStamp = new Date().toISOString().slice(0, 10);

  const itemRows = items.map((item) => ({
    Title: item.title || "",
    URL: item.url || "",
    Platform: item.platform || "Website",
    Category: item.category || "General",
    Tags: (item.tags || []).join(", "),
    Status: formatStatusLabel(item.status),
    Notes: item.notes || "",
    "Extracted Content": item.extractedContent || "",
    "Extracted Prompts": (item.extractedPrompts || []).join(" | "),
    "AI Note": item.aiReason || "",
    "Drive Attachments": (item.attachments || [])
      .map((a) => `${a.name}${a.webViewLink ? " (" + a.webViewLink + ")" : ""}`)
      .join("; "),
    Workspace: workspaceName,
    "Saved At": item.createdAt ? new Date(item.createdAt).toLocaleString() : ""
  }));

  const promptRows = [];
  for (const item of items) {
    for (const p of item.extractedPrompts || []) {
      promptRows.push({
        Prompt: p,
        "Source Title": item.title || "",
        "Source URL": item.url || "",
        Platform: item.platform || "",
        Category: item.category || "",
        "Saved At": item.createdAt ? new Date(item.createdAt).toLocaleString() : ""
      });
    }
  }

  // Summary breakdown
  const byPlatform = {};
  const byStatus = {};
  for (const item of items) {
    byPlatform[item.platform] = (byPlatform[item.platform] || 0) + 1;
    const st = formatStatusLabel(item.status);
    byStatus[st] = (byStatus[st] || 0) + 1;
  }
  const summaryRows = [
    { Metric: "Workspace", Value: workspaceName },
    { Metric: "Total Saved Items", Value: items.length },
    { Metric: "Total Extracted Prompts", Value: promptRows.length },
    ...Object.entries(byPlatform).map(([k, v]) => ({ Metric: `Platform: ${k}`, Value: v })),
    ...Object.entries(byStatus).map(([k, v]) => ({ Metric: `Status: ${k}`, Value: v }))
  ];

  // Use SheetJS if loaded
  if (window.XLSX) {
    const wb = window.XLSX.utils.book_new();
    const wsItems = window.XLSX.utils.json_to_sheet(
      itemRows.length ? itemRows : [{ Info: "No items saved yet" }]
    );
    wsItems["!cols"] = [
      { wch: 34 }, { wch: 42 }, { wch: 12 }, { wch: 18 },
      { wch: 22 }, { wch: 14 }, { wch: 40 }, { wch: 40 },
      { wch: 36 }, { wch: 32 }, { wch: 16 }, { wch: 20 }
    ];
    window.XLSX.utils.book_append_sheet(wb, wsItems, "Saved Items");

    const wsPrompts = window.XLSX.utils.json_to_sheet(
      promptRows.length ? promptRows : [{ Info: "No prompts extracted yet" }]
    );
    wsPrompts["!cols"] = [{ wch: 56 }, { wch: 30 }, { wch: 38 }, { wch: 12 }, { wch: 18 }, { wch: 20 }];
    window.XLSX.utils.book_append_sheet(wb, wsPrompts, "Extracted Prompts");

    const wsSummary = window.XLSX.utils.json_to_sheet(summaryRows);
    wsSummary["!cols"] = [{ wch: 28 }, { wch: 24 }];
    window.XLSX.utils.book_append_sheet(wb, wsSummary, "Summary");

    window.XLSX.writeFile(wb, `recall-studio-${safeName}-${dateStamp}.xlsx`);
    return "xlsx";
  }

  // Graceful offline CSV fallback if SheetJS CDN is unavailable
  const headers = Object.keys(itemRows[0] || { Title: "", URL: "" });
  const csvLines = [
    headers.join(","),
    ...itemRows.map((row) =>
      headers.map((h) => `"${String(row[h] ?? "").replace(/"/g, '""')}"`).join(",")
    )
  ];
  const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `recall-studio-${safeName}-${dateStamp}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  return "csv";
}

export function formatStatusLabel(status) {
  if (status === "parsed") return "Organized";
  if (status === "needs_ai") return "Needs AI";
  return "Saved";
}
