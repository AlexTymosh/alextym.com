/** Dormant server-owned pointer. Legacy profile projection remains unchanged. */
type AvatarStorageReference = { asset_id: string; revision: number };

export function isProfileRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** A legacy upload is the displayed fallback, not proof of an R2 object. */
function legacyAvatar(current: Record<string, unknown> | undefined): string | null {
  const value = current?.avatar_data_url;
  return current?.avatar_source === "upload" && typeof value === "string" &&
    value.length <= 134_000 && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null;
}

export function retainedAvatarStorage(
  current: Record<string, unknown> | undefined,
  source: unknown,
  hasNewUpload: boolean,
): AvatarStorageReference | null {
  if (!current || source !== "upload" || hasNewUpload || !legacyAvatar(current)) {
    return null;
  }
  const value = current.avatar_storage;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const revision = candidate.revision;
  const currentRevision = current.revision;
  if (Object.keys(candidate).length !== 2 ||
      typeof candidate.asset_id !== "string" || !/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/.test(candidate.asset_id) ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
      typeof currentRevision !== "number" || !Number.isSafeInteger(currentRevision) || revision > currentRevision) {
    return null;
  }
  return { asset_id: candidate.asset_id, revision };
}

type LegacyProfileEdit = {
  firstName: string;
  lastName: string;
  source: string;
  revision: number;
  /** Normalized WebP produced by the server image decoder, never raw client data. */
  uploaded: string | null;
};

/**
 * Plan a field-level write against the current transaction snapshot.
 * A valid existing pointer is left untouched; this path cannot create one.
 * Administrative and unfamiliar fields are not part of the patch.
 */
export function planLegacyProfileEdit(
  current: Record<string, unknown> | undefined,
  edit: LegacyProfileEdit,
) {
  const revision = current && Object.hasOwn(current, "revision") ? current.revision : 0;
  if (!isProfileRevision(revision) || revision !== edit.revision || revision === Number.MAX_SAFE_INTEGER) {
    return { status: 409 } as const;
  }
  const photo = edit.source === "upload" ? edit.uploaded ?? legacyAvatar(current) : null;
  if (edit.source === "upload" && !photo) return { status: 400 } as const;
  return {
    status: 200,
    fields: {
      first_name: edit.firstName,
      last_name: edit.lastName,
      avatar_source: edit.source,
      avatar_data_url: photo,
      revision: revision + 1,
    },
    removeStorage: Boolean(current && Object.hasOwn(current, "avatar_storage") &&
      !retainedAvatarStorage(current, edit.source, edit.uploaded !== null)),
  } as const;
}
