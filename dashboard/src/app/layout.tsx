import type { Metadata } from "next";
import "./globals.css";
import "./styles/app.css";
import "./styles/hydro-v2.css";
import "./styles/hydro-farm.css";

export const metadata: Metadata = {
  title: "HydroRover AI",
  description: "Autonomous GPS-based monitoring for disease detection in hydroponic lettuce",
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%2316a34a'/%3E%3Cpath d='M11 18A6 6 0 0 1 10 6.6C14.6 5.8 16 5.4 17.5 3.5c.8 1.6 1.5 3.4 1.5 6.5 0 4.5-3.8 8-8 8zM5 19c0-2.4 1.5-4.3 4.2-4.9' fill='none' stroke='white' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <head>
        {/* Leaflet (farm map) is loaded from its CDN, as in the first dashboard. */}
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
