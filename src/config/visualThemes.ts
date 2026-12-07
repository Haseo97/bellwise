/** The app's single visual theme: Glass Desk (frosted cards over a static pastel gradient, soft springs). */
export const GLASS_DESK = {
  name: "Glass Desk",
  palette: { mist: "#eef1fb", glass: "rgba(255,255,255,0.58)", indigo: "#5b5bf6", ink: "#1c2340", mint: "#14935f", red: "#d64545" },
  fonts: { display: "Nunito", body: "Nunito", numbers: "IBM Plex Mono" },
  /** Spring used for movement: floaty and soft. */
  spring: { stiffness: 120, damping: 18, mass: 1 },
  /** Stagger between list items, seconds. */
  stagger: 0.06,
} as const;

export type VisualTheme = typeof GLASS_DESK;
