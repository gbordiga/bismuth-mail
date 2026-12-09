/**
 * Image limits shared by the document validator and the composer's uploads. They live in their
 * own module so the document model can enforce them without importing the attachment helpers,
 * which in turn walk the document.
 */
/** Resend caps the base64 of every attachment together at 25 MB. There is no per-file cap. */
export const ATTACHMENT_TOTAL_MAX_BASE64_BYTES = 25 * 1024 * 1024

/** Largest raw file that still fits in that base64 budget on its own. */
export const IMAGE_MAX_BYTES = Math.floor((ATTACHMENT_TOTAL_MAX_BASE64_BYTES * 3) / 4)

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const

export function isAllowedImageMime(mime: string): boolean {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(mime)
}
