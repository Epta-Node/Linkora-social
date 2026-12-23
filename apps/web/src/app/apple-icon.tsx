import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0b1020",
          borderRadius: 36,
        }}
      >
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="140" height="140" fill="none">
          <defs>
            <linearGradient id="stellar-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#1E3A5F" />
              <stop offset="100%" stop-color="#6366F1" />
            </linearGradient>
          </defs>
          <g opacity="0.85">
            <circle cx="16" cy="14" r="1" fill="#FFFFFF" opacity="0.9" />
            <circle cx="48" cy="18" r="1.2" fill="#FFFFFF" opacity="0.8" />
            <circle cx="52" cy="46" r="1" fill="#FFFFFF" opacity="0.7" />
            <circle cx="20" cy="50" r="0.8" fill="#FFFFFF" opacity="0.9" />
          </g>
          <g>
            <rect x="12" y="8" width="20" height="38" rx="10" fill="url(#stellar-grad)" />
            <rect x="17" y="13" width="10" height="28" rx="5" fill="#1E3A5F" opacity="0.95" />
            <rect x="18" y="34" width="38" height="20" rx="10" fill="url(#stellar-grad)" />
            <rect x="23" y="39" width="28" height="10" rx="5" fill="#1E3A5F" opacity="0.95" />
          </g>
        </svg>
      </div>
    ),
    size
  );
}
