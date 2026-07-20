// Bun supports `import body from "./file.md" with { type: "text" }` at runtime.
// This ambient declaration lets `tsc --noEmit` resolve those imports as strings.
declare module "*.md" {
  const content: string;
  export default content;
}
