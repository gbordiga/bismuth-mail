/**
 * Image limits shared by the document validator and the composer's uploads. They live in their
 * own module so the document model can enforce them without importing the attachment helpers,
 * which in turn walk the document.
 */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const

export function isAllowedImageMime(mime: string): boolean {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(mime)
}
