"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { OAuthProvider, reauthenticateWithPopup } from "firebase/auth";
import type { AccountProfile } from "../lib/portfolio-lab/account-profile";
import { MAX_PHOTO_MB, MAX_PHOTO_MP, PhotoError, prepareProfilePhoto } from "../lib/portfolio-lab/profile-photo";
import { labProviderNames } from "../lib/portfolio-lab/auth-ui";
import { getLabAuth } from "../lib/portfolio-lab/firebase-client";
import { useClientReady } from "../lib/use-client-ready";
import { AccountAvatar } from "./account-avatar";
import { AvatarCropper } from "./avatar-cropper";
import authStyles from "./lab-auth.module.css";
import styles from "./settings.module.css";

export function AccountProfileForm({ profile }: { profile: AccountProfile }) {
  const router = useRouter();
  const ready = useClientReady();
  const [firstName, setFirstName] = useState(profile.firstName);
  const [lastName, setLastName] = useState(profile.lastName);
  const [source, setSource] = useState(profile.avatarSource);
  const [image, setImage] = useState<string | null>(null);
  const [cropInput, setCropInput] = useState<HTMLCanvasElement | null>(null);
  const [originalImage, setOriginalImage] = useState<HTMLCanvasElement | null>(null);
  const [revision, setRevision] = useState(profile.revision);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const photoAlert = useRef<HTMLParagraphElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingRead = useRef<AbortController | null>(null);
  const saveNotice = useRef<HTMLParagraphElement>(null);
  const preview = source === "none" ? null : source === "upload" ? image || profile.avatarUrl
    : profile.providerPhotos.find((photo) => photo.provider === source)?.url
      || profile.providerPhotos[0]?.url || null;

  useEffect(() => {
    if (photoError) photoAlert.current?.scrollIntoView({ block: "center" });
  }, [photoError]);

  useEffect(() => () => pendingRead.current?.abort(), []);

  useEffect(() => {
    if (notice) saveNotice.current?.scrollIntoView({ block: "nearest" });
  }, [notice]);

  function closeEditor() {
    setCropInput(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  function selectSource(next: string) {
    pendingRead.current?.abort();
    setReading(false);
    setPhotoError("");
    setNotice("");
    closeEditor();
    setOriginalImage(null);
    setSource(next);
    setImage(null);
  }

  async function choosePhoto(file?: File) {
    if (!file) return;
    pendingRead.current?.abort();
    const read = new AbortController();
    pendingRead.current = read;
    setNotice("");
    setPhotoError("");
    setCropInput(null);
    setReading(true);
    try {
      const copy = await prepareProfilePhoto(file, read.signal);
      if (!read.signal.aborted) setCropInput(copy);
    } catch (error) {
      if (!read.signal.aborted) {
        setPhotoError(error instanceof PhotoError ? error.message
          : "Could not read this photo. Save a smaller copy on this device and try again.");
      }
    } finally {
      if (pendingRead.current === read) {
        pendingRead.current = null;
        setReading(false);
      }
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || reading || cropInput) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/auth/profile", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, avatarSource: source, avatarData: image, revision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save your profile.");
      setRevision(result.revision);
      setFailed(false);
      setNotice("Profile saved.");
      window.dispatchEvent(new Event("account-profile-updated"));
      router.refresh();
    } catch (error) {
      setFailed(true);
      setNotice(error instanceof Error ? error.message : "Unable to save your profile.");
    } finally {
      setBusy(false);
    }
  }

  async function importMicrosoftPhoto() {
    setBusy(true);
    setNotice("");
    setPhotoError("");
    setReading(false);
    closeEditor();
    pendingRead.current?.abort();
    try {
      const user = getLabAuth().currentUser;
      if (!user) throw new Error("Log In again, then choose Use Microsoft photo.");
      const provider = new OAuthProvider("microsoft.com");
      provider.addScope("User.Read");
      const proof = await reauthenticateWithPopup(user, provider);
      const token = OAuthProvider.credentialFromResult(proof)?.accessToken;
      if (!token) throw new Error("Microsoft did not provide access to your photo. You can upload one instead.");
      const response = await fetch("https://graph.microsoft.com/v1.0/me/photo/$value", {
        headers: { Authorization: "Bearer " + token }, redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error("Your Microsoft photo is unavailable. You can upload one instead.");
      const blob = await response.blob();
      await choosePhoto(new File([blob], "microsoft-photo", { type: blob.type }));
    } catch (error) {
      setPhotoError(error instanceof Error && !(("code" in error))
        ? error.message : "Your Microsoft photo could not be imported. Try again or upload a photo.");
    } finally {
      setBusy(false);
    }
  }

  return <form className={styles.profileForm} onSubmit={(event) => void save(event)}>
    <div><h2>Profile</h2><p className={styles.description}>Your name and photo appear in your account menu.</p></div>
    <div className={styles.photo}>
      <AccountAvatar name={[firstName, lastName].join(" ").trim() || profile.email || "Account"} url={preview} size={84} />
      <div className={styles.photoActions}>
        <label htmlFor="account-photo">Profile photo</label>
        <input ref={fileInput} id="account-photo" className={styles.fileInput} type="file"
          accept=".jpg,.jpeg,.png,.webp,image/png,image/jpeg,image/webp" disabled={!ready || busy}
          aria-invalid={Boolean(photoError)} aria-describedby={photoError ? "photo-help photo-error" : "photo-help"}
          onClick={(event) => { event.currentTarget.value = ""; }}
          onChange={(event) => void choosePhoto(event.currentTarget.files?.[0])} />
        <p id="photo-help" className={authStyles.hint}>PNG, JPEG or WebP. Up to {MAX_PHOTO_MB} MB and {MAX_PHOTO_MP} megapixels.</p>
      </div>
    </div>
    {reading && <p className={authStyles.hint} role="status">Reading photo…</p>}
    {photoError && <p ref={photoAlert} id="photo-error" role="alert"
      className={authStyles.notice + " " + authStyles.error}>{photoError}</p>}
    {cropInput && <AvatarCropper image={cropInput}
      onCancel={closeEditor} onApply={(cropped) => {
        setOriginalImage(cropInput); setImage(cropped); setSource("upload"); closeEditor();
        setFailed(false); setNotice("Photo ready. Select Save profile to keep it.");
      }} />}
    <div className={styles.photoChoices}>
      {source === "upload" && originalImage && !cropInput && <button type="button"
        className={authStyles.secondaryButton} disabled={!ready || busy || reading}
        onClick={() => { setPhotoError(""); setNotice(""); setCropInput(originalImage); }}>Adjust crop</button>}
      {profile.providerPhotos.map((photo) => <button key={photo.provider}
        className={authStyles.secondaryButton} type="button" disabled={!ready || busy}
        aria-pressed={source === photo.provider} onClick={() => selectSource(photo.provider)}>
        Use {labProviderNames[photo.provider]} photo
      </button>)}
      {profile.linkedProviders.some((provider) => provider === "microsoft.com") &&
        !profile.providerPhotos.some((photo) => photo.provider === "microsoft.com") &&
        <button className={authStyles.secondaryButton} type="button" disabled={!ready || busy}
          onClick={() => void importMicrosoftPhoto()}>Use Microsoft photo</button>}
      {preview && <button className={authStyles.secondaryButton} type="button" disabled={!ready || busy}
        onClick={() => selectSource("none")}>Remove photo</button>}
    </div>
    <div className={styles.names}>
      <div className={authStyles.field}>
        <label htmlFor="first-name">First name</label>
        <input id="first-name" autoComplete="given-name" maxLength={80} value={firstName} disabled={!ready || busy}
          onChange={(event) => setFirstName(event.target.value)} />
      </div>
      <div className={authStyles.field}>
        <label htmlFor="last-name">Last name</label>
        <input id="last-name" autoComplete="family-name" maxLength={80} value={lastName} disabled={!ready || busy}
          onChange={(event) => setLastName(event.target.value)} />
      </div>
    </div>
    <div><p className={authStyles.hint}>Email</p><p className={styles.email}>{profile.email}</p></div>
    <button className={authStyles.primaryButton} type="submit" disabled={!ready || busy || reading || Boolean(cropInput)}>{busy ? "Saving…" : "Save profile"}</button>
    {notice && <p ref={saveNotice} className={authStyles.notice} role={failed ? "alert" : "status"}>{notice}</p>}
  </form>;
}
