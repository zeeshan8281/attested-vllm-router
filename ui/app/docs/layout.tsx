import DocsNav from "./DocsNav";
import PrevNext from "./PrevNext";

// Shared shell for every /docs/* page: persistent sidebar + article + prev/next pager.
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="wrap docs-layout">
      <DocsNav />
      <article className="docs-body doc">
        {children}
        <PrevNext />
      </article>
    </div>
  );
}
