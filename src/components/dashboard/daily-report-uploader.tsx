"use client";

import { useState, useTransition, useRef } from "react";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { FileCheck, Download } from "lucide-react";
import { uploadDailyReportAction } from "@/app/dashboard/actions";

interface DailyReportUploaderProps {
  organizationId: string;
  todayReport?: {
    id: string;
    fileName: string;
    fileUrl: string;
    createdAt: string;
  } | null;
}

export function DailyReportUploader({
  organizationId,
  todayReport,
}: DailyReportUploaderProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadedReport, setUploadedReport] = useState(todayReport);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedFile) return;
    setMessage(null);

    const formData = new FormData();
    formData.append("organizationId", organizationId);
    formData.append("reportFile", selectedFile);

    startTransition(async () => {
      const res = await uploadDailyReportAction(formData);
      if (res.error) {
        setMessage({
          type: "error",
          text: "Could not upload the report. Please try again.",
        });
      } else {
        setMessage({
          type: "success",
          text: `Daily report "${res.fileName}" uploaded successfully.`,
        });
        setUploadedReport({
          id: "temp-" + Date.now(),
          fileName: res.fileName!,
          fileUrl: URL.createObjectURL(selectedFile),
          createdAt: new Date().toISOString(),
        });
        setSelectedFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    });
  };

  return (
    <Panel
      title="Daily report"
      description="Upload today's team progress report."
      action={
        uploadedReport ? (
          <StatusBadge tone="success" dot>Uploaded</StatusBadge>
        ) : (
          <StatusBadge tone="warning" dot>Due today</StatusBadge>
        )
      }
    >
      <div className="space-y-4">
        {message && (
          <div
            className={`flex items-center justify-between gap-4 rounded-xl px-4 py-3 text-sm font-medium ${
              message.type === "success"
                ? "bg-emerald-50 text-emerald-800"
                : "bg-rose-50 text-rose-800"
            }`}
          >
            <span>{message.text}</span>
            <button
              onClick={() => setMessage(null)}
              className="text-xs font-medium text-current underline-offset-4 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {uploadedReport && (
          <div className="flex items-center justify-between gap-4 rounded-xl bg-slate-50 p-4 text-sm">
            <div className="flex items-center gap-2 truncate">
              <FileCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <div className="truncate">
                <span className="font-semibold text-foreground">
                  {uploadedReport.fileName}
                </span>
              </div>
            </div>

            <a
              href={uploadedReport.fileUrl}
              download={uploadedReport.fileName}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0"
            >
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </Button>
            </a>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="flex flex-col items-stretch gap-3"
        >
          <div className="flex-1">
            <input
              ref={fileInputRef}
              type="file"
              id="reportFile"
              aria-label="Daily report file"
              name="reportFile"
              accept=".docx,.doc,.pdf,.xlsx,.csv"
              onChange={handleFileChange}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200 dark:file:bg-slate-800 dark:file:text-slate-200"
              required
            />
          </div>

          <Button
            type="submit"
            size="sm"
            className="h-9 w-full rounded-lg px-4 text-sm font-semibold"
            disabled={isPending || !selectedFile}
          >
            {isPending
              ? "Uploading..."
              : uploadedReport
                ? "Replace report"
                : "Upload report"}
          </Button>
        </form>
      </div>
    </Panel>
  );
}
