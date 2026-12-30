import { NextRequest, NextResponse } from "next/server";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import sharp from "sharp";
import { getAccountProfile } from "../../../lib/portfolio-lab/account-profile-server";
import { providerPhotoUrl, validProfileName } from "../../../lib/portfolio-lab/account-profile";
import { isProfileRevision, planLegacyProfileEdit } from "../../../lib/portfolio-lab/profile-storage-reference";
import { isLabOAuthProvider, labOAuthBindings } from "../../../lib/portfolio-lab/admission-policy";
import { firebaseQuota } from "../../../lib/portfolio-lab/firestore-quota";
import { getLabAdminAuth, getOwnerUid, isLabEnabled } from "../../../lib/portfolio-lab/firebase-server";
import { currentLabSession } from "../../../lib/portfolio-lab/project-access-server";
import { decideLabAdmission } from "../../../lib/portfolio-lab/lab-admission-server";
import { hasSameOrigin } from "../../../lib/portfolio-lab/session-origin";
import { hasLabJsonContent, readLabJson } from "../../../lib/portfolio-lab/request-json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function GET() {
  if (!isLabEnabled()) return reply({ error: "Not found" }, 404);
  try {
    const session = await currentLabSession();
    if (!session) return reply({ error: "Log In required" }, 401);
    return reply(await getAccountProfile(session.uid));
  } catch {
    return reply({ error: "Profile unavailable" }, 503);
  }
}

async function avatarImage(value: unknown): Promise<string> {
  if (typeof value !== "string" || value.length > 2_800_000 ||
      !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) {
    throw new Error("Invalid image");
  }
  const input = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
  if (input.byteLength > 2_000_000) throw new Error("Image too large");
  const image = sharp(input, { limitInputPixels: 16_000_000, animated: false });
  const metadata = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(metadata.format || "")) throw new Error("Unsupported image");
  const output = await image.rotate().resize(256, 256, { fit: "cover" }).webp({ quality: 78 }).toBuffer();
  if (output.byteLength > 100_000) throw new Error("Image too large");
  return "data:image/webp;base64," + output.toString("base64");
}

export async function POST(request: NextRequest) {
  if (!isLabEnabled()) return reply({ error: "Not found" }, 404);
  if (!hasSameOrigin(request) || !hasLabJsonContent(request)) return reply({ error: "Invalid request" }, 403);
  try {
    const session = await currentLabSession();
    if (!session) return reply({ error: "Log In required" }, 401);
    const body = await readLabJson(request, 3_000_000);
    if (body === "too_large") return reply({ error: "Image must be smaller than 2 MB" }, 413);
    if (!body || !validProfileName(body.firstName) || !validProfileName(body.lastName) ||
        !isProfileRevision(body.revision)) {
      return reply({ error: "Enter names of up to 80 characters" }, 400);
    }
    const revision = body.revision;
    const firstName = body.firstName.trim();
    const lastName = body.lastName.trim();
    const source = body.avatarSource;
    if (source !== "account" && source !== "none" && source !== "upload" &&
        !isLabOAuthProvider(source)) {
      return reply({ error: "Choose an available account photo" }, 400);
    }
    let uploaded: string | null = null;
    if (source === "upload" && body.avatarData) {
      try { uploaded = await avatarImage(body.avatarData); }
      catch { return reply({ error: "Choose a PNG, JPEG or WebP image smaller than 2 MB" }, 400); }
    }
    firebaseQuota.requireAvailable();
    const auth = await getLabAdminAuth();
    // An explicit provider choice must still match the currently approved
    // subject in the transaction. No profile pre-read is needed for uploads,
    // name edits, account/default photos or removal.
    let providerSubject: string | null = null;
    if (isLabOAuthProvider(source)) {
      const user = await auth.getUser(session.uid);
      const provider = user.providerData.find((item) => item.providerId === source && providerPhotoUrl(item.photoURL));
      if (user.disabled || !provider?.uid) return reply({ error: "Choose an available account photo" }, 400);
      providerSubject = provider.uid;
    }
    const db = getFirestore(auth.app);
    const ref = db.collection("portfolio_lab_profiles").doc(session.uid);
    const identity = db.collection("portfolio_lab_identities").doc(session.uid);
    const status = await firebaseQuota.run(() => db.runTransaction(async (transaction) => {
      const [stored, admission] = await transaction.getAll(ref, identity);
      const record = admission.data();
      if (decideLabAdmission(session, getOwnerUid(), record) !== "allowed") return 403;
      if (isLabOAuthProvider(source) && (!providerSubject || !record || record.uid !== session.uid ||
          record.status !== "active" || labOAuthBindings(record)[source] !== providerSubject)) return 400;
      const edit = planLegacyProfileEdit(stored.data(), { firstName, lastName, source, revision, uploaded });
      if (edit.status !== 200) return edit.status;
      // Merge only the self-edit fields. An explicit delete preserves the
      // previous pointer invalidation semantics without replacing the document.
      transaction.set(ref, {
        ...edit.fields,
        ...(edit.removeStorage ? { avatar_storage: FieldValue.delete() } : {}),
        updated_at_ms: Date.now(),
      }, { merge: true });
      return 200;
    }));
    if (status === 200) return reply({ ok: true, revision: revision + 1 });
    if (status === 400) return reply({ error: source === "upload" ? "Choose an image to upload" : "Choose an available account photo" }, status);
    return reply({ error: status === 409 ? "Profile changed. Reload before saving again." : "Log In again to update your profile." }, status);
  } catch {
    return reply({ error: "Unable to save your profile. Try again." }, 503);
  }
}
