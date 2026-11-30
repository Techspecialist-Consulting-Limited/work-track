"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { Camera, ChevronDown, Loader2, LogOut, Settings2, X } from "lucide-react";
import Link from "next/link";
import { getSessionIsConfigAdmin, saveProfile } from "@/lib/worklog/repository";
import { notify } from "@/components/notify/store";
import "./profile.css";

interface ProfileMenuProps {
  name: string;
  role: string;
  avatarUrl?: string;
  jobTitle?: string;
  /** Staff can edit their own details. Management accounts have no employee record. */
  editable?: boolean;
  /** For screens that don't load the work log, which otherwise says this. */
  isAdministrator?: boolean;
  onSaved?: () => void;
  /** A larger button with a chevron, for the staff top bar. */
  large?: boolean;
}

function initialsOf(name: string) {
  return name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase() || "WT";
}

/** Loads a File into an HTMLImageElement (works everywhere createImageBitmap doesn't). */
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(url);
      reject(new Error("That image took too long to load. Try a smaller photo."));
    }, 20_000);
    img.onload = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error("That file is not a readable image."));
    };
    img.src = url;
  });
}

/**
 * Downscales an image file to a compact data URL for avatarUrl storage.
 * Steps quality/dimensions down until it fits the server's ~300KB limit.
 */
async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.type === "image/heic" || file.type === "image/heif" || /\.hei[cf]$/i.test(file.name)) {
    throw new Error("HEIC photos aren't supported — choose a JPG or PNG instead.");
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("Image is too large (max 10MB).");

  const img = await loadImage(file);
  const MAX_DIM = 512;
  const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  for (const quality of [0.85, 0.7, 0.55]) {
    for (const type of ["image/webp", "image/jpeg"] as const) {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not process the image.");
      ctx.drawImage(img, 0, 0, w, h);
      const url = canvas.toDataURL(type, quality);
      // Unsupported types return a PNG data URL — skip those.
      if (!url.startsWith(`data:${type}`)) continue;
      if (url.length <= 380_000) return url;
    }
  }
  throw new Error("Could not compress the image enough. Try a smaller photo.");
}

export function ProfileMenu({
  name,
  role,
  avatarUrl,
  jobTitle,
  editable = false,
  isAdministrator,
  onSaved,
  large = false,
}: ProfileMenuProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Drafts only hold unsaved edits; otherwise the saved props (which hydrate
  // asynchronously after mount) are the source of truth.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [jobTitleDraft, setJobTitleDraft] = useState<string | null>(null);
  const [photoDraft, setPhotoDraft] = useState<string | undefined>(undefined);
  const fullName = nameDraft ?? name;
  const currentJobTitle = jobTitleDraft ?? jobTitle ?? "";
  const photo = photoDraft ?? avatarUrl ?? null;
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(false);

  function closeDialog() {
    setOpen(false);
    setNameDraft(null);
    setJobTitleDraft(null);
    setPhotoDraft(undefined);
  }

  async function handleFile(file: File) {
    setProcessing(true);
    try {
      setPhotoDraft(await fileToAvatarDataUrl(file));
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not read that image.", "error");
    } finally {
      setProcessing(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    const result = await saveProfile({ fullName: fullName.trim(), jobTitle: currentJobTitle.trim(), avatarUrl: photo });
    setSaving(false);
    if (!result.ok) {
      notify(result.message ?? "Could not save your profile.", "error");
      return;
    }
    closeDialog();
    notify("Profile updated.");
    onSaved?.();
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Profile — ${name}`}
        aria-haspopup="dialog"
        className={large
          ? "flex shrink-0 items-center gap-1.5 rounded-full text-xs font-bold text-[#3B22B8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6C45F5]"
          : "relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-[#F0EDFF] text-[11px] font-bold text-[#5A3ED0] transition hover:ring-2 hover:ring-[#6C45F5]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6C45F5]"}
      >
        <span className={large ? "grid h-8 w-8 place-items-center overflow-hidden rounded-full bg-[#EBE6FF]" : "contents"}>
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            initialsOf(name)
          )}
        </span>
        {large ? <ChevronDown size={16} aria-hidden="true" className="text-[#12153D]" /> : null}
      </button>

      {open ? (
        <ProfileDialog onClose={closeDialog}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (editable) void handleSave();
            }}
          >
            <div className="wp-top">
              {editable ? (
                <label className="wp-photo">
                  <Photo photo={photo} name={fullName || name} />
                  <span aria-hidden="true">{processing ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}</span>
                  <span className="wp-sr">{photo ? "Change photo" : "Add a photo"}</span>
                  <input type="file" accept="image/*" disabled={processing}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void handleFile(file);
                    }} />
                </label>
              ) : (
                <>
                  <span className="wp-photo"><Photo photo={photo} name={name} /></span>
                  <strong>{name}</strong>
                  <span>{role}</span>
                </>
              )}
            </div>

            {editable ? (
              <div className="wp-fields">
                <label>
                  Full name
                  <input type="text" value={fullName} maxLength={120} autoComplete="name" onChange={(e) => setNameDraft(e.target.value)} />
                </label>
                <label>
                  Job title
                  <input type="text" value={currentJobTitle} maxLength={80} autoComplete="organization-title" onChange={(e) => setJobTitleDraft(e.target.value)} />
                </label>
                <button type="submit" className="wp-save" disabled={saving || processing || fullName.trim().length < 2}>
                  {saving ? "Saving…" : "Save"}
                </button>
              </div>
            ) : null}

            <div className="wp-foot">
              {(isAdministrator ?? getSessionIsConfigAdmin()) ? (
                <Link href="/admin/organisations">
                  <Settings2 size={15} aria-hidden="true" /> Administration
                </Link>
              ) : null}
              <button type="button" onClick={() => signOut({ redirectTo: "/login" })}>
                <LogOut size={15} aria-hidden="true" /> Sign out
              </button>
            </div>
          </form>
        </ProfileDialog>
      ) : null}
    </>
  );
}

function Photo({ photo, name }: { photo: string | null; name: string }) {
  return photo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photo} alt="" />
  ) : (
    <b aria-hidden="true">{initialsOf(name)}</b>
  );
}

/** On the native dialog element: centred, keeps the keyboard inside and closes on Escape. */
function ProfileDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={dialog} className="wp" aria-label="Profile"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="wp-card">
        {children}
        <button type="button" className="wp-close" aria-label="Close profile" onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </div>
    </dialog>
  );
}
