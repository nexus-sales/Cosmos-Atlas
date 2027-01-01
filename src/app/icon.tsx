import { ImageResponse } from "next/og";

export const size = { width: 192, height: 192 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "radial-gradient(circle at 50% 45%, #0c1f44 0%, #020611 78%)",
          borderRadius: "36px",
        }}
      >
        <svg width="152" height="152" viewBox="0 0 120 120" fill="none">
          <defs>
            <linearGradient id="starGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fde047" />
              <stop offset="55%" stopColor="#fbbf24" />
              <stop offset="100%" stopColor="#fb7185" />
            </linearGradient>
            <linearGradient id="rimGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.85" />
              <stop offset="50%" stopColor="#334155" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#1e293b" stopOpacity="0.8" />
            </linearGradient>
          </defs>
          <polygon
            points="60,8 106,34 106,86 60,112 14,86 14,34"
            fill="#050b16"
            stroke="url(#rimGrad)"
            strokeWidth="3.5"
          />
          <circle cx="60" cy="60" r="34" stroke="#38bdf8" strokeOpacity="0.22" strokeWidth="1" />
          {/* Hero star */}
          <path d="M68 35 C70 50, 74 54, 89 56 C74 58, 70 62, 68 77 C66 62, 62 58, 47 56 C62 54, 66 50, 68 35 Z" fill="url(#starGrad)" />
          {/* Upper-left companion star */}
          <path d="M46 37 C47 43, 49 45, 55 46 C49 47, 47 49, 46 55 C45 49, 43 47, 37 46 C43 45, 45 43, 46 37 Z" fill="url(#starGrad)" />
          {/* Lower-left companion star */}
          <path d="M43 60 C44.5 68, 46.5 70, 54.5 71.5 C46.5 73, 44.5 75, 43 83 C41.5 75, 39.5 73, 31.5 71.5 C39.5 70, 41.5 68, 43 60 Z" fill="url(#starGrad)" />
        </svg>
      </div>
    ),
    { ...size }
  );
}
