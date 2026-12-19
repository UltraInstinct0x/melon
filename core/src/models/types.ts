export interface ModelFile {
  /** Path inside the bundle, with `/`. */
  path: string;
  size: number;
  sha256: string;
}

/** A set of files the app downloads once, on first use (speech recognition, text recognition). */
export interface ModelBundle {
  id: string;
  version: string;
  title: string;
  /** Total bytes. */
  size: number;
  files: ModelFile[];
}

export type ModelState = "missing" | "downloading" | "ready" | "error";

export interface ModelStatus {
  id: string;
  title: string;
  state: ModelState;
  /** Bytes on disk for this bundle so far, and in all. */
  received: number;
  total: number;
  error?: string;
}
