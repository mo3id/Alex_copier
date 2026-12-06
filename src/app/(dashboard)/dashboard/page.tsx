import { redirect } from "next/navigation";

/**
 * The dashboard lives at "/". The old bookmark and any external link that
 * still says /dashboard used to land on the 404 page.
 */
export default function DashboardAliasPage() {
  redirect("/");
}
