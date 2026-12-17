/** Dormant server-owned pointer. Legacy profile projection remains unchanged. */
type AvatarStorageReference = { asset_id: string; revision: number };

export function retainedAvatarStorage(
  current: Record<string, unknown> | undefined,
  source: unknown,
  hasNewUpload: boolean,
): AvatarStorageReference | null {
  if (source !== "upload" || hasNewUpload || current?.avatar_source !== "upload" ||
      typeof current.avatar_data_url !== "string" || current.avatar_data_url.length > 134_000 ||
      !/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(current.avatar_data_url)) {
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
