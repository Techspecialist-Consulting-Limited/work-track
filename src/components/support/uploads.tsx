"use client";

import { useRef, useState } from "react";
import { FileText, Paperclip, X } from "lucide-react";
import { formatFileSize, validateEvidenceFile } from "@/components/worklog/EvidenceAttachments";
import { supportFetch } from "./client";

export interface PickedFile {
  key: string;
  name: string;
  size: number;
  status: "uploading" | "ready" | "error";
  error?: string;
}

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.jpg,.jpeg,.png,.webp";
const keyFor = (file: File) => `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;

export function AttachButton({ className, onFiles, label = "Attach files" }: { className: string; onFiles: (files: File[]) => void; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple hidden accept={ACCEPT}
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }} />
      <button type="button" className={className} onClick={() => input.current?.click()}>
        <Paperclip size={17} aria-hidden="true" /> {label}
      </button>
    </>
  );
}

export function FileList({ items, onRemove }: { items: PickedFile[]; onRemove: (key: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="sp-picked" aria-label="Files to send">
      {items.map((file) => (
        <li key={file.key} data-error={file.status === "error" || undefined}>
          <FileText size={15} aria-hidden="true" />
          <span>
            <strong>{file.name}</strong>
            <small role={file.status === "error" ? "alert" : undefined}>
              {file.status === "uploading" ? "Uploading…" : file.status === "error" ? file.error : formatFileSize(file.size)}
            </small>
          </span>
          <button type="button" className="sp-remove" aria-label={`Remove ${file.name}`} onClick={() => onRemove(file.key)}>
            <X size={15} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Files for a reply: each uploads at once and is linked to the message when it is sent. */
export function useUploads(complaintId: string) {
  const [items, setItems] = useState<(PickedFile & { id?: string })[]>([]);

  async function add(files: File[]) {
    for (const file of files) {
      const key = keyFor(file);
      const problem = validateEvidenceFile(file);
      setItems((list) => [...list, { key, name: file.name, size: file.size, status: problem ? "error" : "uploading", error: problem ?? undefined }]);
      if (problem) continue;
      const body = new FormData();
      body.set("complaintId", complaintId);
      body.set("file", file);
      const reply = await supportFetch("/api/complaints/attachments", { method: "POST", body });
      setItems((list) =>
        list.map((item) =>
          item.key !== key
            ? item
            : reply.ok && reply.attachment
              ? { ...item, id: reply.attachment.id, status: "ready" }
              : { ...item, status: "error", error: reply.message ?? "Upload failed." }
        )
      );
    }
  }

  function remove(key: string) {
    const item = items.find((entry) => entry.key === key);
    setItems((list) => list.filter((entry) => entry.key !== key));
    if (item?.id) void fetch(`/api/complaints/attachments/${item.id}`, { method: "DELETE" }).catch(() => {});
  }

  return {
    items,
    add,
    remove,
    clear: () => setItems([]),
    ids: items.flatMap((item) => (item.id ? [item.id] : [])),
    /** Why a message can't be sent yet. */
    blocker: items.some((item) => item.status === "uploading")
      ? "Wait for the uploads to finish."
      : items.some((item) => item.status === "error")
        ? "Remove the file that failed before sending."
        : null,
  };
}

/** Files for a new request, kept here until it is sent with them. */
export function pickFiles(current: File[], added: File[], limit: number): { files: File[]; problem: string | null } {
  const files = [...current];
  let problem: string | null = null;
  for (const file of added) {
    const wrong = validateEvidenceFile(file);
    if (wrong) problem = wrong;
    else if (files.length >= limit) problem = `Attach up to ${limit} files.`;
    else if (!files.some((f) => f.name === file.name && f.size === file.size)) files.push(file);
  }
  return { files, problem };
}
