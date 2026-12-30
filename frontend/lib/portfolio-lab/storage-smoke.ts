/** Fixed synthetic input shared with the backend diagnostic. No user files. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGMM6DnBwMDAxMDAwMDAAAATYgGoi/w1rQAAAABJRU5ErkJggg==";

export function syntheticSmokeBytes(): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(PNG), c => c.charCodeAt(0));
}

export function matchesSyntheticSmoke(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  const expected = syntheticSmokeBytes();
  return bytes.byteLength === expected.byteLength && expected.every((value, index) => bytes[index] === value);
}

/** Mutually exclusive, disabled-by-default deployment flags. */
export function storagePilotMode(account: string | undefined, smoke: string | undefined): "account" | "smoke" | null {
  if (account === "true" && smoke !== "true") return "account";
  if (smoke === "true" && account !== "true") return "smoke";
  return null;
}
