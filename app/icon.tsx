import { ImageResponse } from "next/og"

export const size = { width: 32, height: 32 }
export const contentType = "image/png"

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: 32,
          height: 32,
          background: "#241820",
          borderRadius: 7,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
          <path
            fill="#EDE6E0"
            fillRule="evenodd"
            d="M4 12.5 16 5l12 7.5v9L16 29 4 21.5v-9Zm8.5 3.2L16 13.6l3.5 2.1v3.6L16 21.4l-3.5-2.1v-3.6Z"
          />
        </svg>
      </div>
    ),
    { ...size },
  )
}
