"use client";

import { useState, useTransition, useRef } from "react";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useFeedback } from "@/components/ui/feedback";
import { FileCheck, Download } from "lucide-react";
import { uploadDailyReportAction } from "@/app/dashboard/actions";
import { actionFailureMessage } from "@/lib/action-error";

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
  const feedback = useFeedback();
  const [isPending, startTransition] = useTransition();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Kept until the server confirms what it stored, so trying again can't add the report twice.
  const submissionId = useRef<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setSelectedFile(e.target.files[0]);
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedFile || isPending) return;
    const formData = new FormData();
    const id = (submissionId.current ??= crypto.randomUUID());
    formData.append("organizationId", organizationId);
    formData.append("submissionId", id);
    formData.append("reportFile", selectedFile);

    startTransition(async () => {
      let res: Awaited<ReturnType<typeof uploadDailyReportAction>>;
      try {
        res = await uploadDailyReportAction(formData);
      } catch (err) {
        feedback.error({ title: "Report not uploaded", message: actionFailureMessage(err) });
        return;
      }
      if (res.code === "already_saved") {
        submissionId.current = null;
        setUploadedReport({
          id,
          fileName: res.fileName,
          fileUrl: `/api/v1/manager/reports/${id}`,
          createdAt: new Date().toISOString(),
        });
        feedback.error({ title: "Report not replaced", message: res.error });
      } else if (res.error) {
        feedback.error({
          title: "Report not uploaded",
          message: "We could not upload the report. Check the file and try again.",
        });
      } else {
        submissionId.current = null;
        feedback.success("Daily report uploaded.");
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
        {uploadedReport && (
          <div className="flex items-center justify-between gap-4 rounded-lg bg-slate-50 p-4 text-sm">
            <div className="flex items-center gap-2 truncate">
              <FileCheck className="size-4 text-emerald-700 shrink-0" />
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
                <Download className="size-3.5" />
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
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200 "
              required
            />
          </div>

          <Button
            type="submit"
            size="sm"
            className="h-9 w-full rounded-lg px-4 text-sm font-semibold"
            loading={isPending}
            disabled={!selectedFile}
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
