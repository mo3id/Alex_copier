"use client";

import Link, { type LinkProps } from "next/link";
import { useRouter } from "next/navigation";
import type { AnchorHTMLAttributes, ReactNode } from "react";

type Props = LinkProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps> & { children?: ReactNode };

/**
 * A link that prefetches when the pointer or the keyboard reaches it, not when
 * it renders.
 *
 * The sidebar was the first offender; links inside a page had the same problem.
 * Every `<Link>` prefetches as soon as it is in view, so a dashboard with eight
 * cards fired eight prefetch requests — two per target, because the same route
 * is rendered by more than one card — on top of the page's own data. Waiting for
 * intent keeps the target warm for the click that is actually coming and costs
 * nothing for the ones that are not.
 */
export default function IntentLink({ href, children, onMouseEnter, onFocus, ...rest }: Props) {
  const router = useRouter();
  const target = typeof href === "string" ? href : href.pathname ?? "";
  return (
    <Link
      href={href}
      prefetch={false}
      onMouseEnter={(event) => {
        if (target) router.prefetch(target);
        onMouseEnter?.(event);
      }}
      onFocus={(event) => {
        if (target) router.prefetch(target);
        onFocus?.(event);
      }}
      {...rest}
    >
      {children}
    </Link>
  );
}
