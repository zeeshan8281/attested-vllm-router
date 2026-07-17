"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DOCS_NAV } from "./nav";

// Persistent docs sidebar; highlights the current page.
export default function DocsNav() {
  const pathname = usePathname();
  return (
    <aside className="docs-nav">
      <div className="eyebrow">Docs</div>
      <nav>
        {DOCS_NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={pathname === item.href ? "active" : ""}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
