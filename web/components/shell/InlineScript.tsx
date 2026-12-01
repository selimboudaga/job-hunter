/**
 * A script that runs while the HTML is parsed (before paint) on full page loads. On the client it renders as
 * text/plain so React neither warns nor re-runs it (see Next docs: "Preventing flash before hydration").
 */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
