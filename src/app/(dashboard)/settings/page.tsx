import { redirect } from "next/navigation";

/**
 * /settings used to be a second, full copy of the users screen: the same table,
 * the same modals, the same three controls, maintained twice. It is not in the
 * sidebar, so nobody reached it from the menu — but it was reachable by URL,
 * counted as a separate page to keep in step, and would drift from /users on the
 * first change made in one of them.
 *
 * One screen, one place to maintain it: send /settings to /users. Both already
 * answer to the same permission page ("settings" in route-access), so nothing
 * changes for the permission matrix.
 */
export default function SettingsPage() {
  redirect("/users");
}
