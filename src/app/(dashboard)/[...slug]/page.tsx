import { notFound } from "next/navigation";

/**
 * Any path that matches nothing lands here, inside the dashboard layout, so the
 * 404 page keeps the header and the sidebar instead of dropping the user onto a
 * bare screen with a single "back home" link.
 *
 * Next.js gives real routes priority over a catch-all, so nothing that exists
 * is shadowed by this.
 */
export default function CatchAllNotFoundPage() {
  notFound();
}
