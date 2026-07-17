"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DOCS_NAV } from "./nav";

// Prev/next pager at the foot of each docs page, derived from the current path.
export default function PrevNext() {
  const pathname = usePathname();
  const i = DOCS_NAV.findIndex((d) => d.href === pathname);
  const prev = i > 0 ? DOCS_NAV[i - 1] : null;
  const next = i >= 0 && i < DOCS_NAV.length - 1 ? DOCS_NAV[i + 1] : null;
  return (
    <div className="docs-pager">
      {prev ? (
        <Link href={prev.href} className="docs-pager__link">
          <span className="docs-pager__dir">← Previous</span>
          <span className="docs-pager__label">{prev.label}</span>
        </Link>
      ) : <span />}
      {next ? (
        <Link href={next.href} className="docs-pager__link docs-pager__link--next">
          <span className="docs-pager__dir">Next →</span>
          <span className="docs-pager__label">{next.label}</span>
        </Link>
      ) : <span />}
    </div>
  );
}
