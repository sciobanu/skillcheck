/** Small line icons for the landing page, drawn inline so nothing loads from outside. */
const PATHS = {
  check: ["M5 12.5l4.2 4.2L19 7"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3.2 2"],
  mail: ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M3.6 6.6L12 13l8.4-6.4"],
  file: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 14.5l2 2 4-4"],
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M12 11v5", "M9.5 13.5h5"],
  users: ["M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20a6.5 6.5 0 0 1 13 0", "M16 4.6a3.5 3.5 0 0 1 0 6.8", "M18 14.2a6.5 6.5 0 0 1 3.5 5.8"],
  send: ["M21 3L10 14", "M21 3l-6.5 18-4.5-7-7-4.5z"],
  stopwatch: ["M12 21a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z", "M12 10v3.5l2.5 1.5", "M9.5 2.5h5", "M18.5 6.5l1.5-1.5"],
  score: ["M4 20V11", "M10 20V5", "M16 20v-6", "M3 20h18"],
  shield: ["M12 3l8 3v6c0 4.8-3.4 8-8 9-4.6-1-8-4.2-8-9V6z", "M8.8 12.2l2.2 2.2 4.2-4.4"],
  eye: ["M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  keyboard: ["M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M6 10h.01M10 10h.01M14 10h.01M18 10h.01", "M7.5 14h9"],
  offline: ["M5 12.6a10 10 0 0 1 4.2-2.4", "M14.8 10.2A10 10 0 0 1 19 12.6", "M8.6 16a5 5 0 0 1 6.8 0", "M12 19.5h.01", "M1.8 8.6a15 15 0 0 1 4.4-2.7", "M11 4.5a15 15 0 0 1 11.2 4.1", "M3 3l18 18"],
  shuffle: ["M3 7h3.5c4.5 0 6.5 10 11 10H21", "M3 17h3.5c1.7 0 2.9-1.4 4-3.3", "M13.5 10.3C14.6 8.4 15.8 7 17.5 7H21", "M18 4l3 3-3 3", "M18 14l3 3-3 3"],
  bell: ["M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z", "M10 20.5a2 2 0 0 0 4 0"],
  saved: ["M7 18.5a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 17.8 8a4.8 4.8 0 0 1-.8 10.5z", "M9.4 13.2l2 2 3.6-3.6"],
  lock: ["M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z", "M8 11V7.5a4 4 0 0 1 8 0V11"],
  hourglass: ["M6.5 3h11", "M6.5 21h11", "M8 3v2.5c0 2.4 4 4 4 6.5s-4 4.1-4 6.5V21", "M16 3v2.5c0 2.4-4 4-4 6.5s4 4.1 4 6.5V21"],
  consent: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M8.5 12.5h7", "M8.5 16h4.5"],
  flag: ["M5.5 21V4", "M5.5 4.5h11l-2.2 4 2.2 4h-11"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  building: ["M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16", "M16 9h2a2 2 0 0 1 2 2v10", "M2.5 21h19", "M8 7.5h4M8 11.5h4M8 15.5h4"],
  swap: ["M7 4L3 8l4 4", "M3 8h14", "M17 12l4 4-4 4", "M21 16H7"],
  layers: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5"],
  repeat: ["M17 2.5l3.5 3.5-3.5 3.5", "M3.5 11.5V10a4 4 0 0 1 4-4h13", "M7 21.5L3.5 18 7 14.5", "M20.5 12.5V14a4 4 0 0 1-4 4h-13"],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `lp-icon ${className}` : "lp-icon"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
