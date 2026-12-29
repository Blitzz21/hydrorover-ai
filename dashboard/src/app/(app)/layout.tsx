import { LiveProvider } from "@/components/live";
import { Shell } from "@/components/Shell";

/** Every signed-in page: live farm data + the dashboard frame. (The proxy sends signed-out visitors to /welcome.) */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <LiveProvider>
      <Shell>{children}</Shell>
    </LiveProvider>
  );
}
