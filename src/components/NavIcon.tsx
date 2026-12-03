import type { ReactNode } from "react";

const icons = {
  overview: <><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/></>,
  workout: <><path d="M4 10v4m4-7v10m8-10v10m4-7v4M8 12h8"/></>,
  history: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  plans: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4M8 15h2m4 0h2"/></>,
  health: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.5-4A8.5 8.5 0 1 1 21 11.5ZM8 12h.01m4 0h.01m4 0h.01"/>,
  library: <><path d="M8 9V6a4 4 0 0 1 8 0v3"/><path d="M19.2 14a7.3 7.3 0 0 0-3.8-4.9H8.6A7.3 7.3 0 0 0 4.8 14l-.6 3.4A3 3 0 0 0 7.1 21h9.8a3 3 0 0 0 2.9-3.6z"/></>,
  profile: <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="2.5"/><path d="M6.5 18a6 6 0 0 1 11 0"/></>,
} satisfies Record<string, ReactNode>;

export function NavIcon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}
